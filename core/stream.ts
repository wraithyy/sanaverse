// Observatory: live state, history (snapshots from git), details of every construct, and the viz.
import { genomes } from "./evolution";
import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import * as w from "./world";
import { libraryIndex } from "./verbs";
import index from "../viz/index.html";
import eyePage from "../viz/eye.html";

const PORT = Number(process.env.COSMOS_PORT ?? 7777);
const HOST = process.env.COSMOS_HOST ?? "127.0.0.1";

// ---------- chronicle cache (incremental; the file only grows, except on rewind) ----------
let chron = { size: 0, rest: "", events: [] as w.Event[] };
async function chronicle(): Promise<w.Event[]> {
  const p = w.path("chronicle.jsonl");
  const size = existsSync(p) ? statSync(p).size : 0;
  if (size < chron.size) chron = { size: 0, rest: "", events: [] };
  if (size > chron.size) {
    const text = chron.rest + (await Bun.file(p).slice(chron.size, size).text());
    const cut = text.lastIndexOf("\n") + 1;
    chron = { size, rest: text.slice(cut), events: [...chron.events, ...w.parseLines<w.Event>(text.slice(0, cut))] };
  }
  return chron.events;
}
const narration = async () => w.parseLines<w.Event>(await w.readText("narration.jsonl"));

// ---------- history ----------
let commits: { head: string; byEpoch: Map<number, string> } = { head: "", byEpoch: new Map() };
function epochCommits() {
  const head = w.git("rev-parse", "HEAD").trim();
  if (head !== commits.head) {
    const byEpoch = new Map<number, string>();
    for (const line of w.git("log", "--format=%H %s").split("\n")) {
      const m = /^(\w+) epoch (\d+):/.exec(line);
      if (m && !byEpoch.has(Number(m[2]))) byEpoch.set(Number(m[2]), m[1]!);
    }
    commits = { head, byEpoch };
  }
  return commits.byEpoch;
}

async function gitFiles(rev: string, paths: string[]): Promise<Map<string, string>> {
  const proc = Bun.spawn(["git", "-c", "safe.directory=*", "cat-file", "--batch"], {
    cwd: w.WORLD,
    env: { ...process.env, GIT_DIR: w.GITDIR, GIT_WORK_TREE: w.WORLD, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    stdin: new Blob([paths.map((p) => `${rev}:${p}\n`).join("")]),
    stdout: "pipe",
  });
  const buf = Buffer.from(await new Response(proc.stdout).arrayBuffer());
  const out = new Map<string, string>();
  let pos = 0;
  for (const p of paths) {
    const nl = buf.indexOf(10, pos);
    const header = buf.subarray(pos, nl).toString();
    pos = nl + 1;
    const size = Number(header.split(" ")[2]);
    if (header.endsWith("missing") || !Number.isFinite(size)) continue;
    out.set(p, buf.subarray(pos, pos + size).toString());
    pos += size + 1;
  }
  return out;
}

async function snapshot(epoch: number) {
  const rev = epochCommits().get(epoch);
  if (!rev) return null;
  const names = w.git("ls-tree", "-r", "--name-only", rev).split("\n");
  const wanted = names.filter((n) => n === "cosmos.json" || /^beings\/[\w-]+\/being\.json$/.test(n) || /^entities\/[\w-]+\.json$/.test(n));
  const files = await gitFiles(rev, wanted);
  const parse = <T>(s: string | undefined): T | null => {
    try {
      return s ? (JSON.parse(s) as T) : null; // files produced by world.ts at that epoch
    } catch {
      return null;
    }
  };
  const all = [...files.entries()];
  return {
    cosmos: parse<w.Cosmos>(files.get("cosmos.json")),
    beings: all.filter(([k]) => k.startsWith("beings/")).map(([, v]) => parse<w.Being>(v)).filter(Boolean),
    entities: all.filter(([k]) => k.startsWith("entities/")).map(([, v]) => parse<w.Entity>(v)).filter(Boolean),
  };
}

// ---------- live state ----------
async function auras() {
  const axes: Record<string, string> = {};
  const entities: Record<string, string> = {};
  const shapes: Record<string, string> = {};
  const beings: Record<string, string> = {};
  const forms: Record<string, string> = {};
  for (const b of existsSync(w.path("beings")) ? await readdir(w.path("beings")) : []) {
    if (w.isId(b) && existsSync(w.path(`beings/${b}/aura.glsl`))) beings[b] = await w.readText(`beings/${b}/aura.glsl`);
    if (w.isId(b) && existsSync(w.path(`beings/${b}/form.glsl`))) forms[b] = await w.readText(`beings/${b}/form.glsl`);
  }
  for (const a of existsSync(w.path("axioms")) ? await readdir(w.path("axioms")) : []) {
    if (w.isId(a) && existsSync(w.path(`axioms/${a}/aura.glsl`))) axes[a] = await w.readText(`axioms/${a}/aura.glsl`);
  }
  for (const f of existsSync(w.path("entities")) ? await readdir(w.path("entities")) : []) {
    if (/^[\w-]+\.aura\.glsl$/.test(f)) entities[f.slice(0, -10)] = await w.readText(`entities/${f}`);
    if (/^[\w-]+\.shape\.glsl$/.test(f)) shapes[f.slice(0, -11)] = await w.readText(`entities/${f}`);
    if (/^[\w-]+\.form\.glsl$/.test(f)) forms[f.slice(0, -10)] = await w.readText(`entities/${f}`);
  }
  const blocks: Record<string, unknown> = {};
  for (const b of existsSync(w.path("beings")) ? await readdir(w.path("beings")) : []) {
    if (w.isId(b) && existsSync(w.path(`beings/${b}/blocks.json`))) blocks[b] = await w.readJson(`beings/${b}/blocks.json`).catch(() => null);
  }
  for (const f of existsSync(w.path("entities")) ? await readdir(w.path("entities")) : []) {
    if (/^[\w-]+\.blocks\.json$/.test(f)) blocks[f.slice(0, -12)] = await w.readJson(`entities/${f}`).catch(() => null);
  }
  const terrain: Record<string, unknown> = {};
  for (const f of existsSync(w.path("places")) ? await readdir(w.path("places")) : []) {
    if (/^[\w-]+\.terrain\.json$/.test(f)) terrain[f.slice(0, -13)] = await w.readJson(`places/${f}`).catch(() => null);
  }
  return { axes, entities, shapes, beings, forms, blocks, terrain };
}

// Invented verbs with how often each was used: the market's ranking.
async function verbsMeta() {
  if (!existsSync(w.path("verbs"))) return [];
  const uses = new Map<string, number>();
  for (const e of await chronicle()) if (e.kind === "act" && typeof e.verb === "string") uses.set(e.verb, (uses.get(e.verb) ?? 0) + 1);
  const names = (await readdir(w.path("verbs"))).filter((f) => /^[\w-]+\.ts$/.test(f)).map((f) => f.slice(0, -3));
  const list = await Promise.all(names.map(async (name) => ({ name, uses: uses.get(name) ?? 0, ...(await w.readJson<Record<string, unknown>>(`verbs/${name}.meta.json`).catch(() => ({}))) })));
  return list.sort((a, b) => b.uses - a.uses);
}

// Roads: wherever beings keep going between settlements (or out to a work) to give, use, trade or travel.
const ERRANDS = new Set(["gift", "use", "trade", "travel", "unmake", "behold", "form"]);
function roads(evs: w.Event[], places: w.Place[], beings: w.Being[], things: w.Entity[], axes: w.Axis[]) {
  const coords = new Map<string, Record<string, number>>([...beings, ...things].map((x) => [x.id, x.coords]));
  const node = (id: string) => {
    const c = coords.get(id);
    if (!c) return undefined;
    return places.find((p) => w.near(p.coords, c, axes))?.id ?? (things.some((t) => t.id === id) ? id : undefined);
  };
  const count = new Map<string, number>();
  for (const e of evs.slice(-3000)) {
    const to = String(e.target ?? e.to ?? "");
    if (!ERRANDS.has(String(e.kind)) || !e.who || !to) continue;
    const a = node(String(e.who));
    const b = node(to);
    if (!a || !b || a === b) continue;
    const key = [a, b].sort().join(" ");
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count].map(([k, n]) => ({ a: k.split(" ")[0]!, b: k.split(" ")[1]!, n }));
}

async function state() {
  const evs = await chronicle();
  const [places, cosmos, beings, entities] = [await w.places(), await w.cosmos(), await w.beings(), await w.entities()];
  return {
    roads: roads(evs, places, beings, entities, cosmos.axes),
    library: await libraryIndex(500),
    places,
    guilds: await w.guilds(),
    minds: Object.fromEntries(Object.entries(await genomes()).filter(([, g]) => g.mind > 0).map(([id, g]) => [id, g.mind])),
    commissions: await w.commissions(),
    regions: await w.regions(),
    cosmos,
    beings,
    entities,
    verbs: await verbsMeta(),
    auras: await auras(),
    recent: evs.slice(-60),
    narration: (await narration()).slice(-30),
  };
}

// ---------- timeline & details ----------
const NOTABLE = new Set(["courtship", "power", "trigger", "teach", "inherit", "guild", "commission", "landscape", "festival", "discover", "admire", "burn", "found", "decree", "trade", "cosmic", "write", "unmake", "form", "monument", "axiom", "verb", "birth", "death", "era", "omen", "ruin", "make", "scene", "purpose", "naming", "handler", "aura"]);
async function timeline() {
  const byEpoch = new Map<number, { epoch: number; era: string; counts: Record<string, number>; highlights: string[] }>();
  let era = "Silence";
  for (const e of await chronicle()) {
    if (e.kind === "era") era = /era of (\w+) begins/.exec(String(e.text))?.[1] ?? era;
    const slot = byEpoch.get(e.epoch) ?? { epoch: e.epoch, era, counts: {}, highlights: [] };
    slot.era = era;
    slot.counts[e.kind] = (slot.counts[e.kind] ?? 0) + 1;
    if (NOTABLE.has(e.kind) && slot.highlights.length < 3) slot.highlights.push(`${e.kind}: ${String(e.text ?? e.target ?? "").slice(0, 90)}`);
    byEpoch.set(e.epoch, slot);
  }
  return [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch);
}

const code = async (f: string) => (existsSync(w.path(f)) ? (await w.readText(f)).slice(0, 20000) : null);

async function detail(kind: string, id: string) {
  if (!w.isId(id)) return null;
  const evs = await chronicle();
  if (kind === "being") {
    if (!existsSync(w.path(`beings/${id}/being.json`))) return null;
    const all = await w.beings();
    return {
      being: await w.being(id),
      // For the watchers only: the hidden genome (STATE is mounted in the observatory, never in the forge or eye).
      genome: (await genomes())[id] ?? null,
      soul: (await w.readText(`beings/${id}/soul.md`)).slice(-12000),
      aura: await code(`beings/${id}/aura.glsl`),
      form: await code(`beings/${id}/blocks.json`),
      children: all.filter((b) => b.parent === id).map((b) => ({ id: b.id, name: b.name, alive: b.alive })),
      made: (await w.entities()).filter((e) => e.maker === id).map((e) => ({ id: e.id, name: e.name })),
      invented: (await w.cosmos()).axes.filter((a) => a.inventor === id).map((a) => a.name),
      events: evs.filter((e) => e.who === id || e.to === id).slice(-40),
    };
  }
  if (kind === "thing") {
    if (!existsSync(w.path(`entities/${id}.json`))) return null;
    return {
      entity: await w.entity(id),
      on_tick: await code(`entities/${id}.on_tick.ts`),
      on_use: (await code(`entities/${id}.on_use.ts`)) ?? (await code(`entities/${id}.on_touch.ts`)),
      aura: await code(`entities/${id}.aura.glsl`),
      shape: await code(`entities/${id}.shape.glsl`),
      form: await code(`entities/${id}.blocks.json`),
      events: evs.filter((e) => e.target === id).slice(-40),
    };
  }
  if (kind === "law") {
    const c = await w.cosmos();
    const axis = c.axes.find((a) => a.name === id);
    if (!axis) return null;
    const alive = (await w.beings()).filter((b) => b.alive);
    const bins = Array.from({ length: 10 }, () => 0);
    for (const b of alive) {
      const v = b.coords[id] ?? (axis.min + axis.max) / 2;
      bins[Math.min(9, Math.max(0, Math.floor(((v - axis.min) / (axis.max - axis.min || 1)) * 10)))]! += 1;
    }
    return { axis, rule: await code(`axioms/${id}/rule.ts`), aura: await code(`axioms/${id}/aura.glsl`), distribution: bins, events: evs.filter((e) => e.target === id).slice(-40) };
  }
  if (kind === "place") {
    const p = (await w.places()).find((x) => x.id === id);
    if (!p) return null;
    const axes = (await w.cosmos()).axes;
    return {
      place: p,
      residents: (await w.beings()).filter((b) => b.alive && w.near(b.coords, p.coords, axes)).map((b) => ({ id: b.id, name: b.name })),
      works: (await w.entities()).filter((e) => !e.ruined && w.near(e.coords, p.coords, axes)).map((e) => ({ id: e.id, name: e.name, powers: e.powers ?? [] })),
      events: evs.filter((e) => e.target === id).slice(-30),
    };
  }
  if (kind === "text") {
    if (!existsSync(w.path(`library/${id}.json`))) return null;
    return { meta: await w.readJson<Record<string, unknown>>(`library/${id}.json`), text: await w.readText(`library/${id}.md`), events: evs.filter((e) => e.target === id).slice(-20) };
  }
  if (kind === "verb") {
    if (!existsSync(w.path(`verbs/${id}.ts`))) return null;
    const uses = evs.filter((e) => e.kind === "act" && e.verb === id);
    return {
      meta: await w.readJson<Record<string, unknown>>(`verbs/${id}.meta.json`).catch(() => ({})),
      code: await code(`verbs/${id}.ts`),
      uses: uses.length,
      events: [...evs.filter((e) => e.kind === "verb" && e.target === id), ...uses.slice(-30)],
    };
  }
  return null;
}

async function epochDetail(n: number) {
  return {
    epoch: n,
    events: (await chronicle()).filter((e) => e.epoch === n),
    narration: (await narration()).filter((e) => e.epoch === n),
    hasSnapshot: epochCommits().has(n),
  };
}

// ---------- SSE ----------
function tail(file: string, onLine: (l: string) => void) {
  let pos = existsSync(w.path(file)) ? statSync(w.path(file)).size : 0;
  let rest = "";
  return setInterval(async () => {
    if (!existsSync(w.path(file))) return;
    const size = statSync(w.path(file)).size;
    if (size < pos) {
      pos = size;
      rest = "";
    }
    if (size === pos) return;
    const text = rest + (await Bun.file(w.path(file)).slice(pos, size).text());
    pos = size;
    const cut = text.lastIndexOf("\n") + 1;
    rest = text.slice(cut);
    text.slice(0, cut).split("\n").filter(Boolean).forEach(onLine);
  }, 500);
}

function events(req: Request) {
  let timers: ReturnType<typeof setInterval>[] = [];
  const stream = new ReadableStream({
    start(ctl) {
      const send = (event: string) => (data: string) => ctl.enqueue(`event: ${event}\ndata: ${data}\n\n`);
      timers = [tail("chronicle.jsonl", send("chronicle")), tail("narration.jsonl", send("narration")), setInterval(() => ctl.enqueue(": ping\n\n"), 15000)];
      req.signal.addEventListener("abort", () => timers.forEach(clearInterval));
    },
    cancel() {
      timers.forEach(clearInterval);
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache" } });
}

const json = async (f: () => Promise<unknown>) => {
  try {
    const v = await f();
    return v === null ? new Response("not found", { status: 404 }) : Response.json(v);
  } catch (e) {
    return new Response(String(e), { status: 500 });
  }
};

export function serve(port = PORT, hostname = HOST) {
  const server = Bun.serve({
    port,
    hostname,
    idleTimeout: 0,
    routes: {
      "/": index,
      "/eye": eyePage,
      "/state": (req) => {
        const at = new URL(req.url).searchParams.get("at");
        return json(() => (at === null ? state() : snapshot(Number(at))));
      },
      "/timeline": () => json(timeline),
      "/history": () => json(async () => (await chronicle()).filter((e) => NOTABLE.has(e.kind) && e.kind !== "scene").slice(-600)),
      "/epoch/:n": (req) => json(() => epochDetail(Number(req.params.n))),
      "/detail/:kind/:id": (req) => json(() => detail(req.params.kind, req.params.id)),
      "/events": (req) => events(req),
    },
  });
  process.stdout.write(`observatory: http://${hostname === "0.0.0.0" ? "127.0.0.1" : hostname}:${server.port}\n`);
  return server;
}

if (import.meta.main) serve();
