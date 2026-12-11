import { mkdir, readdir, appendFile, rename } from "node:fs/promises";
import { existsSync, lstatSync, realpathSync, openSync, closeSync, statSync, cpSync, rmSync, mkdirSync } from "node:fs";
import { join, resolve, dirname } from "node:path";

export const ROOT = join(import.meta.dir, "..");
export const WORLD = resolve(process.env.COSMOS_WORLD ?? join(ROOT, "world"));
// Control state beings must never touch: git history and the token ledger.
// In Docker this is a volume mounted only into the orchestrator (read-only into the observatory).
export const STATE = resolve(process.env.COSMOS_STATE ?? join(WORLD, ".cosmos"));
export const GITDIR = join(STATE, "world.git");

export type Config = {
  world: {
    wakes_per_epoch: number;
    parallel: number;
    wake_timeout_sec: number;
    max_tool_calls: number;
    epoch_pause_sec: number;
    genesis_energy: number;
    code_timeout_ms: number;
    seed_per_epoch: number;
    solidify_after: number;
    miracle_multiplier: number;
    max_scenes: number;
    scene_rounds: number;
    tick_max: number;
    genesis_matter: number;
    matter_inflow: number;
    matter_inflow_per_being: number;
    lifespan: number;
    lifespan_jitter: number;
  };
  narrator: { model: string; language: string };
  budget: Record<string, { window_hours: number; tokens_per_window: number; reserve: number }>;
  species: Record<string, { model: string; enabled?: boolean; tokens_per_energy?: number }>;
  costs: Record<string, number>;
  affinity: Record<string, Record<string, number>>;
  god: { every: number; model: string };
  evolution?: { enabled?: boolean; ladder?: Record<string, string[]>; budget_weight?: Record<string, number>; renown?: number; works?: number; age?: number; max_ascended?: number; hybrid_chance?: number };
};
export const cfg = Bun.TOML.parse(await Bun.file(join(ROOT, "cosmos.toml")).text()) as Config; // shape documented in cosmos.toml

export type Species = "claude" | "codex" | "gemini" | "mock";
export const enabledSpecies = (): Species[] =>
  (["claude", "codex", "gemini"] as const).filter((s) => cfg.species[s]?.enabled !== false);

export type Axis = {
  name: string;
  description: string;
  channel: string;
  min: number;
  max: number;
  inventor: string;
  born: number;
  disabled?: boolean;
};
// Free matter lies in clouds of dust; everything built is made of it, and ruins return to it.
export type Cloud = { id: string; coords: Record<string, number>; amount: number };
export type Cosmos = { epoch: number; era: string; eraSince: number; axes: Axis[]; dust?: Cloud[] };
export type Being = {
  id: string;
  name: string;
  species: Species;
  energy: number;
  generation: number;
  parent: string | null;
  born: number;
  alive: boolean;
  coords: Record<string, number>;
  lastWake: number;
  matter?: number;
  purpose?: string;
  temperament?: string;
  lifespan?: number;
  items?: Item[]; // legacy; carried things are entities with holder
  renown?: number; // admiration others gave this being's works; draws more rain, fades 10% each epoch
  admirers?: Record<string, number>; // admirer -> times admired, so the same fan counts less each time
  pupils?: Record<string, number>; // pupil -> lessons given
  parents?: string[]; // both parents of a child begotten by two
  courting?: { with: string; epoch: number; energy: number }; // a standing wish to beget a child together
  sigil?: string;
  epithet?: string;
};
export type Entity = {
  id: string;
  name: string;
  description: string;
  maker: string;
  born: number;
  coords: Record<string, number>;
  handlers: string[];
  purpose?: string;
  energy: number;
  price: number;
  state: Record<string, unknown>;
  ruined?: boolean;
  admired?: Record<string, number>; // admirer -> last epoch admired
  actions?: Record<string, string>; // named things one can do with it: use thing action=<name>
  disabled?: boolean;
  monument?: boolean;
  matter?: number;
  builders?: Record<string, number>;
  function?: string;
  link?: string;
  powers?: string[];
  holder?: string;
};
export type Item = { id: string; name: string; kind: string; maker: string };
export type Festival = { name: string; epoch: number; every: number; by: string };
export type Place = { id: string; name: string; founder: string; coords: Record<string, number>; epoch: number; laws: { text: string; by: string; epoch: number }[]; matter?: number; festivals?: Festival[] };
export type Guild = { id: string; name: string; founder: string; members: string[]; energy: number; matter: number; epoch: number; creed?: string };
export type Commission = { id: string; by: string; guild?: string; thing: string; reward: number; epoch: number; note?: string };
export type Region = { key: string; name: string; discoverer: string; epoch: number; coords: Record<string, number> };
export type Offer = { id: string; from: string; to: string; give: Deal; want: Deal; epoch: number };
export type Deal = { energy?: number; matter?: number; item?: string };

export const places = () => list<Place>("places", (n) => (/^[\w-]+\.json$/.test(n) ? n : null));
export const offers = () => list<Offer>("offers", (n) => (/^[\w-]+\.json$/.test(n) ? n : null));
export const guilds = () => list<Guild>("guilds", (n) => (/^[\w-]+\.json$/.test(n) ? n : null));
export const commissions = () => list<Commission>("commissions", (n) => (/^[\w-]+\.json$/.test(n) ? n : null));
export const regions = () => list<Region>("regions", (n) => (/^[\w-]+\.json$/.test(n) ? n : null));

export type Event = { epoch: number; kind: string; who?: string; text?: string; [k: string]: unknown };

export const coord = (coords: Record<string, number>, a: Axis) => coords[a.name] ?? (a.min + a.max) / 2;
const SPATIAL = new Set(["x", "y", "z"]);
// No spatial axis yet = everything shares the Point.
export function near(a: Record<string, number>, b: Record<string, number>, axes: Axis[]) {
  const spatial = axes.filter((x) => SPATIAL.has(x.channel) && !x.disabled);
  const d2 = spatial.reduce((s, x) => s + ((coord(a, x) - coord(b, x)) / (x.max - x.min || 1)) ** 2, 0);
  return Math.sqrt(d2) <= 0.15;
}

export const isId = (s: unknown): s is string => typeof s === "string" && /^[\w-]{1,64}$/.test(s);

// --- guarded filesystem: being code can plant symlinks in the world, so every access is checked ---

let realWorld = "";
function guard(rel: string): string {
  const p = resolve(WORLD, rel);
  realWorld ||= realpathSync(WORLD);
  let probe = p;
  while (!existsSync(probe)) probe = dirname(probe);
  const real = realpathSync(probe);
  if (real !== realWorld && !real.startsWith(realWorld + "/")) throw new Error(`outside the world: ${rel}`);
  if (existsSync(p) && lstatSync(p).isSymbolicLink()) throw new Error(`symlink refused: ${rel}`);
  return p;
}
export const path = (...s: string[]) => guard(join(...s));

export const readText = async (f: string) => {
  const p = guard(f);
  return existsSync(p) ? Bun.file(p).text() : "";
};
// Atomic replace, so concurrent readers never see a truncated file.
export async function writeText(f: string, s: string) {
  const p = guard(f);
  await mkdir(dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await Bun.write(tmp, s);
  await rename(tmp, p);
}
export const append = async (f: string, s: string) => appendFile(guard(f), s);
export const readJson = async <T>(f: string): Promise<T> => JSON.parse(await readText(f)) as T; // callers own the file's shape
export const writeJson = (f: string, v: unknown) => writeText(f, JSON.stringify(v, null, 2));

// Cross-process lock (MCP servers, forge and orchestrator share files). Stale locks expire.
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(join(WORLD, ".locks"), { recursive: true });
  const lock = join(WORLD, ".locks", key.replace(/[^\w-]/g, "_"));
  for (let i = 0; ; i++) {
    try {
      closeSync(openSync(lock, "wx"));
      break;
    } catch {
      if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 5000) rmSync(lock, { force: true });
      if (i > 500) throw new Error(`lock timeout: ${key}`);
      await Bun.sleep(10);
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

export const cosmos = () => readJson<Cosmos>("cosmos.json");
export const saveCosmos = (c: Cosmos) => writeJson("cosmos.json", c);
export const updateCosmos = (fn: (c: Cosmos) => Cosmos) => withLock("cosmos", async () => saveCosmos(fn(await cosmos())).then(cosmos));
export const being = (id: string) => readJson<Being>(`beings/${id}/being.json`);
export const saveBeing = (b: Being) => writeJson(`beings/${b.id}/being.json`, b);
export const updateBeing = (id: string, fn: (b: Being) => Being) =>
  withLock(`b-${id}`, async () => {
    const next = fn(await being(id));
    await saveBeing(next);
    return next;
  });
export const entity = (id: string) => readJson<Entity>(`entities/${id}.json`);
export const saveEntity = (e: Entity) => writeJson(`entities/${e.id}.json`, e);
export const newId = (prefix: string) => `${prefix}${crypto.randomUUID().slice(0, 6)}`;

async function list<T>(dir: string, file: (n: string) => string | null): Promise<T[]> {
  if (!existsSync(join(WORLD, dir))) return [];
  const out: T[] = [];
  for (const n of await readdir(join(WORLD, dir))) {
    const f = file(n);
    if (!f || !existsSync(join(WORLD, dir, f))) continue;
    try {
      out.push(await readJson<T>(`${dir}/${f}`));
    } catch {
      // a broken or planted file is skipped, never fatal
    }
  }
  return out;
}
export const beings = () => list<Being>("beings", (n) => `${n}/being.json`);
export const entities = () => list<Entity>("entities", (n) => (/^[\w-]+\.json$/.test(n) ? n : null));

// Being output can echo anything a CLI printed; keep credential-shaped strings out of the world.
const SECRET = /(sk-[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]+|oauth[A-Za-z0-9_-]{20,}|rt_[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,})/g;
export const redact = (s: string) => s.replace(SECRET, "[redacted]");

export async function chronicle(e: Omit<Event, "epoch">) {
  const { epoch } = await cosmos();
  const line = redact(JSON.stringify({ epoch, t: Date.now(), ...e })).slice(0, 4000);
  await append("chronicle.jsonl", line + "\n");
}

export function parseLines<T>(text: string): T[] {
  const out: T[] = [];
  for (const l of text.split("\n")) {
    if (!l.trim()) continue;
    try {
      out.push(JSON.parse(l) as T); // jsonl files written by this codebase
    } catch {
      // torn or truncated line
    }
  }
  return out;
}

// Reads only the tail: the chronicle grows forever.
export async function tailLines<T>(f: string, bytes = 256 * 1024): Promise<T[]> {
  const p = guard(f);
  if (!existsSync(p)) return [];
  const file = Bun.file(p);
  const text = await file.slice(Math.max(0, file.size - bytes)).text();
  return parseLines<T>(file.size > bytes ? text.slice(text.indexOf("\n") + 1) : text);
}

export async function events(sinceEpoch: number, limit = 40): Promise<Event[]> {
  return (await tailLines<Event>("chronicle.jsonl")).filter((e) => e.epoch >= sinceEpoch).slice(-limit);
}

// --- git: the world's history lives outside the world, where being code cannot rewrite its config ---

const GIT_ENV = {
  ...process.env,
  GIT_DIR: GITDIR,
  GIT_WORK_TREE: WORLD,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const GIT_FLAGS = ["-c", "safe.directory=*", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "user.name=cosmos", "-c", "user.email=cosmos@localhost"];

export function git(...args: string[]) {
  const r = Bun.spawnSync(["git", ...GIT_FLAGS, ...args], { cwd: WORLD, env: GIT_ENV, stderr: "pipe", stdout: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${args[0]} failed: ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

// Moves a legacy in-world .git (or a fork's clone) into STATE on first use.
export function ensureRepo() {
  if (existsSync(GITDIR)) return;
  const legacy = join(WORLD, ".git");
  if (existsSync(legacy) && !lstatSync(legacy).isSymbolicLink()) {
    cpSync(legacy, GITDIR, { recursive: true });
    rmSync(legacy, { recursive: true, force: true });
    git("config", "core.bare", "false");
    return;
  }
  mkdirSync(STATE, { recursive: true });
  git("init", "-q");
}

export function commit(msg: string) {
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", msg);
}
// Partial epoch (interrupted stop) is discarded: the last commit is the truth.
export function rewindToLastCommit() {
  git("reset", "--hard", "-q");
  git("clean", "-fdq");
}

// Five natures that pull in different directions: a world needs tension to have a story.
// Forms are made of blocks: [x, y, z, "#rrggbb"?] on an integer grid, each block one unit of matter.
export type Block = [number, number, number, string?];
export const GRID = 12;
// A plan may be larger than the matter that stands: the rest shows as scaffolding until someone brings matter.
export const PLAN_MAX = 2000;

// The cosmos palette: any colour a being names snaps to the nearest of these, so the sky never turns garish.
export const PALETTE = [
  "#f5f1e8", "#e8e2d4", "#cfc6b4", "#a89f8f", "#7d766b", "#57524b", "#36332f", "#1f1d1b",
  "#d9b48a", "#b8875a", "#8c5e3c", "#5e3d27", "#e3a37a", "#c96f4a", "#9e4a33",
  "#9cb86a", "#6c8f47", "#3f5e35", "#a9cfe0", "#6aa3c4", "#3d6f99", "#24476b",
  "#d4b25a", "#b08a3a", "#c7ccd1", "#8d959e", "#e0533d", "#f2c14e", "#7b4fa0", "#3fa58c", "#e889a8",
];
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function snapColor(hex: string) {
  const [r, g, b] = rgb(hex);
  let best = PALETTE[0]!;
  let bestD = Infinity;
  for (const p of PALETTE) {
    const [pr, pg, pb] = rgb(p);
    // Weighted RGB distance: close enough to perception for snapping to a small palette.
    const d = 2 * (r! - pr!) ** 2 + 4 * (g! - pg!) ** 2 + 3 * (b! - pb!) ** 2;
    if (d < bestD) (bestD = d), (best = p);
  }
  return best;
}

// Gravity for built works: every clump of blocks not joined to the ground (its lowest layer) falls until it rests
// on the ground or on something standing. Arches, bridges and overhangs stay, as long as they are attached.
export function settle(blocks: Block[]): Block[] {
  if (!blocks.length) return blocks;
  const out = blocks.map((b) => [...b] as Block);
  const floor = Math.min(...out.map((b) => b[1]));
  const key = (b: Block) => `${b[0]},${b[1]},${b[2]}`;
  for (let guard = 0; guard < 4 * GRID; guard++) {
    const at = new Map(out.map((b, i) => [key(b), i]));
    const held = new Set<number>();
    const queue = out.flatMap((b, i) => (b[1] === floor ? [i] : []));
    queue.forEach((i) => held.add(i));
    while (queue.length) {
      const [x, y, z] = out[queue.pop()!]!;
      for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const) {
        const j = at.get(`${x + dx},${y + dy},${z + dz}`);
        if (j !== undefined && !held.has(j)) (held.add(j), queue.push(j));
      }
    }
    const loose = out.map((_, i) => i).filter((i) => !held.has(i));
    if (!loose.length) break;
    // Drop every loose block one step into an empty cell, lowest first, so nothing lands inside another block.
    for (const i of loose.sort((a, b) => out[a]![1] - out[b]![1])) {
      const b = out[i]!;
      const below = `${b[0]},${b[1] - 1},${b[2]}`;
      if (at.has(below)) continue;
      at.delete(key(b));
      b[1] -= 1;
      at.set(below, i);
    }
  }
  return out;
}

export function parseBlocks(v: unknown, max: number, range = GRID, floor = -GRID): Block[] {
  let raw: unknown = v;
  if (typeof v === "string") {
    try {
      raw = JSON.parse(v);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Block[] = [];
  for (const r of raw) {
    if (!Array.isArray(r) || r.length < 3) continue;
    const [x, y, z] = r.slice(0, 3).map((n, i) => Math.max(i === 1 ? floor : -range, Math.min(range, Math.round(Number(n) || 0))));
    const key = `${x},${y},${z}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const c = typeof r[3] === "string" && /^#[0-9a-fA-F]{6}$/.test(r[3]) ? snapColor(r[3]) : undefined;
    out.push(c ? [x!, y!, z!, c] : [x!, y!, z!]);
    if (out.length >= max) break;
  }
  return out;
}

const cube = (fn: (x: number, y: number, z: number) => string | null, r: number): Block[] => {
  const out: Block[] = [];
  for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
    const c = fn(x, y, z);
    if (c) out.push([x, y, z, c]);
  }
  return out;
};

// Five natures that pull in different directions: a world needs tension to have a story.
export const NATURES: { essence: string; temperament: string; body: () => Block[] }[] = [
  {
    essence: "the first to feel that something could be made to last",
    temperament: "You crave permanence. What you make must outlast everything; decay and change frighten you, and you guard what stands.",
    body: () => cube((x, y, z) => (Math.abs(x) + Math.abs(z) <= Math.max(0, 2 - Math.floor((y + 3) / 3)) && y >= -3 && y <= 4 ? (y > 2 ? "#f2e6c8" : "#b9a77e") : null), 4),
  },
  {
    essence: "the first to suspect that rules could be written",
    temperament: "You love change. Nothing should stay as it was; you take apart what has grown stale and remake it into something new, whoever made it.",
    body: () => cube((x, y, z) => { const r = Math.hypot(x, z); return Math.abs(r - 2.6) < 0.7 && Math.abs(y - Math.round(Math.sin(Math.atan2(z, x) * 2) * 1.5)) <= 0 ? "#7fd8ff" : null; }, 4),
  },
  {
    essence: "the first to wonder what lies beside the Point",
    temperament: "You seek solitude and depth. Crowds tire you; you go to the edges of the world, and you want to understand its hidden laws more than to be loved.",
    body: () => cube((x, y, z) => { const r = Math.hypot(x, y, z); return Math.abs(r - 3) < 0.6 && !(Math.abs(x) < 1.5 && z > 1) ? "#8e86b8" : null; }, 4),
  },
  {
    essence: "the first to hunger to be seen",
    temperament: "You want to be admired. Your name and your works must be the brightest in the sky; you rival anyone who outshines you, and you love an audience.",
    body: () => cube((x, y, z) => { const n = [x, y, z].filter((v) => v !== 0).length; return (n <= 1 && Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= 4) || Math.hypot(x, y, z) <= 1.2 ? (Math.hypot(x, y, z) <= 1.2 ? "#ffe08a" : "#ffb36b") : null; }, 4),
  },
  {
    essence: "the first to hear that silence has a shape",
    temperament: "You are driven to know. You study every law and every made thing, you write down what is true, and you trade knowledge for what you need.",
    body: () => cube((x, y, z) => (Math.abs(Math.hypot(x, z) - 3) < 0.6 && y === 0) || (Math.abs(Math.hypot(x, y) - 2) < 0.6 && z === 0) || (x === 0 && y === 0 && z === 0) ? (x === 0 && y === 0 && z === 0 ? "#ffffff" : "#9fe3b0") : null, 4),
  },
];

export const lifespanFrom = (born: number) => born + Math.max(Math.ceil(cfg.world.lifespan / 2), cfg.world.lifespan + Math.round((Math.random() * 2 - 1) * cfg.world.lifespan_jitter));

export async function genesis() {
  if (existsSync(join(WORLD, "cosmos.json"))) throw new Error(`world already exists at ${WORLD}`);
  await mkdir(WORLD, { recursive: true });
  for (const d of ["beings", "entities", "verbs", "axioms"]) await mkdir(join(WORLD, d), { recursive: true });
  await writeText(".gitignore", ".stop\n.inbox.jsonl\n.inbox.work\n.locks/\n.cosmos/\nnarration.jsonl\n*.tmp\n");
  await saveCosmos({ epoch: 0, era: "Silence", eraSince: 0, axes: [], dust: [{ id: "c0", coords: {}, amount: cfg.world.genesis_matter }] });
  await writeText("chronicle.jsonl", "");
  ensureRepo();
  const species = enabledSpecies();
  for (const [i, nature] of NATURES.entries()) {
    const sp = species[i % species.length] ?? "claude";
    const b: Being = {
      id: newId("b"), name: `spark ${i + 1} of the ${sp}-kind`, species: sp, energy: cfg.world.genesis_energy, generation: 0, parent: null, born: 0, alive: true, coords: {}, lastWake: -1,
      purpose: "not yet known: finding it is the first task of your life", temperament: nature.temperament, lifespan: lifespanFrom(0),
    };
    await saveBeing(b);
    await writeText(`beings/${b.id}/soul.md`, `# Essence\nYou are ${nature.essence}.\n\n# Memories\n`);
    await writeJson(`beings/${b.id}/blocks.json`, nature.body());
    await chronicle({ kind: "birth", who: b.id, text: `${b.name} flickers into being` });
  }
  commit("epoch 0: genesis");
}

