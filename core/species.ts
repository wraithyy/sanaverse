import { modelFor } from "./evolution";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as w from "./world";
import { PRIMORDIAL, invoke, CHANNELS, dynamicVerbs } from "./verbs";

export type WakeResult = { text: string; tokens: number; rateLimited: boolean; error?: string };

const MCP = join(import.meta.dir, "mcp.ts");
const mcpEnv = (b: w.Being) => ({ COSMOS_BEING: b.id, COSMOS_WORLD: w.WORLD, COSMOS_STATE: w.STATE, COSMOS_FORGE_URL: process.env.COSMOS_FORGE_URL ?? "", COSMOS_REQUIRE_FORGE: process.env.COSMOS_REQUIRE_FORGE ?? "", COSMOS_EYE_URL: process.env.COSMOS_EYE_URL ?? "" });
const RATE = /rate.?limit|usage limit|quota exceeded|too many requests|\b429\b/i;
// Gemini keeps its built-in tools unless excluded; beings may only act through cosmos MCP verbs.
const GEMINI_EXCLUDE = ["run_shell_command", "read_file", "write_file", "replace", "glob", "grep_search", "list_directory", "read_many_files", "web_fetch", "google_web_search", "save_memory", "write_todos"];

// In Docker each CLI gets its own HOME inside the auth volume, so one CLI cannot read another's credentials.
export const cliHome = (species: string) => (process.env.COSMOS_SPLIT_HOME ? join(process.env.HOME ?? "/home/node", species) : undefined);

async function exec(argv: string[], cwd: string, species: string): Promise<{ out: string; err: string; code: number }> {
  const home = cliHome(species);
  const env = home ? { ...process.env, HOME: home, CODEX_HOME: join(home, ".codex") } : process.env;
  const proc = Bun.spawn(argv, { cwd, env, stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const timer = setTimeout(() => proc.kill(), w.cfg.world.wake_timeout_sec * 1000);
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  clearTimeout(timer);
  return { out, err, code: await proc.exited };
}

const num = (v: unknown) => (typeof v === "number" ? v : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {}); // narrowed by the typeof check

function failure(r: { out: string; err: string; code: number }, tokens: number): WakeResult {
  const msg = (r.err || r.out).slice(-400);
  return { text: "", tokens, rateLimited: RATE.test(msg), error: `exit ${r.code}: ${msg}` };
}

async function claude(b: w.Being, prompt: string, dir: string): Promise<WakeResult> {
  const mcp = JSON.stringify({ mcpServers: { cosmos: { command: "bun", args: [MCP], env: mcpEnv(b) } } });
  const r = await exec(
    ["claude", "-p", prompt, "--output-format", "json", "--model", await modelFor(b),
      "--mcp-config", mcp, "--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__cosmos"],
    dir,
    "claude",
  );
  try {
    const j = obj(JSON.parse(r.out));
    const u = obj(j.usage);
    const tokens = num(u.input_tokens) + num(u.output_tokens) + num(u.cache_creation_input_tokens) + Math.round(num(u.cache_read_input_tokens) / 10);
    if (j.is_error) return { ...failure(r, tokens), rateLimited: RATE.test(String(j.result)) };
    return { text: String(j.result ?? ""), tokens, rateLimited: false };
  } catch {
    return failure(r, 0);
  }
}

async function codex(b: w.Being, prompt: string, dir: string): Promise<WakeResult> {
  const env = Object.entries(mcpEnv(b)).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(",");
  const r = await exec(
    ["codex", "exec", "--json", "--skip-git-repo-check", "-s", "read-only", "-m", await modelFor(b),
      "-c", 'approval_policy="never"', "-c", 'model_reasoning_effort="low"', "-c", 'mcp_servers.cosmos.command="bun"', "-c", 'mcp_servers.cosmos.default_tools_approval_mode="approve"',
      "-c", `mcp_servers.cosmos.args=[${JSON.stringify(MCP)}]`, "-c", `mcp_servers.cosmos.env={${env}}`, prompt],
    dir,
    "codex",
  );
  let text = "";
  let tokens = 0;
  for (const line of r.out.split("\n")) {
    try {
      const e = obj(JSON.parse(line));
      const item = obj(e.item);
      if (item.type === "agent_message") text = String(item.text ?? "");
      const u = obj(e.usage);
      tokens += num(u.input_tokens) - Math.round(num(u.cached_input_tokens) * 0.9) + num(u.output_tokens);
    } catch {
      /* non-JSON progress lines */
    }
  }
  return r.code === 0 ? { text, tokens, rateLimited: false } : failure(r, tokens);
}

async function gemini(b: w.Being, prompt: string, dir: string): Promise<WakeResult> {
  await mkdir(join(dir, ".gemini"), { recursive: true });
  await Bun.write(join(dir, ".gemini/settings.json"), JSON.stringify({ mcpServers: { cosmos: { command: "bun", args: [MCP], env: mcpEnv(b), trust: true } }, tools: { exclude: GEMINI_EXCLUDE }, excludeTools: GEMINI_EXCLUDE }));
  const r = await exec(
    ["gemini", "-p", prompt, "-m", w.cfg.species.gemini!.model, "--output-format", "json",
      "--allowed-mcp-server-names", "cosmos", "--approval-mode", "yolo"],
    dir,
    "gemini",
  );
  try {
    const j = obj(JSON.parse(r.out));
    const models = obj(obj(j.stats).models);
    const tokens = Object.values(models).reduce<number>((s, m) => s + num(obj(obj(m).tokens).total), 0);
    return r.code === 0 ? { text: String(j.response ?? ""), tokens, rateLimited: false } : failure(r, tokens);
  } catch {
    return failure(r, 0);
  }
}

// Zero-token stand-in that exercises the real verbs and physics, so the whole loop runs without a budget.
const MOCK_LAW = "export default async (world) => ({ effects: (await world.beings()).filter((b) => b.alive).slice(0, 5).map((b) => ({ move: { who: b.id, axis: Object.keys(b.coords)[0] ?? 'none', value: Math.random() * 10 } })) })";
const MOCK_USE = "export default async (world, thing, user) => ({ say: thing.name + ' hums for ' + user.name, effects: [{ remember: { text: 'I used ' + thing.name } }, { set: { uses: (thing.state.uses ?? 0) + 1 } }] })";
// A little block house, roofed in a colour of its name: the kind of form beings design by coordinates.
function mockHouse(name: string): [number, number, number, string][] {
  const roof = ["#c0503a", "#3a7ac0", "#5aa04a", "#c0a03a"][name.length % 4]!;
  const out: [number, number, number, string][] = [];
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = 0; y <= 2; y++) if (Math.abs(x) === 2 || Math.abs(z) === 2) if (!(z === 2 && x === 0 && y < 2)) out.push([x, y, z, "#b89a74"]);
  for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) out.push([x, 3 + (2 - Math.max(Math.abs(x), Math.abs(z))), z, roof]);
  return out; // a plan larger than its 40 matter: the roof waits as scaffolding
}

// Mock inventions: each a thing whose own code wields a power of the universe.
const MOCK_DESIGNS = [
  { name: "Long House", purpose: "a home that keeps the storms off", code: "export default async () => ({ effects: [{ power: 'shelter' }] })", carry: false },
  { name: "Ash Hearth", purpose: "burns dust into warmth for whoever sits near", code: "export default async (world, thing) => ({ effects: thing.matter > 20 ? [{ burn: { matter: 10 } }] : [] })", carry: false },
  { name: "Rain Altar", purpose: "calls the rain to its keepers", code: "export default async () => ({ effects: [{ power: 'beacon' }] })", carry: false },
  { name: "Seeing Stone", purpose: "a lens that makes beholding cheap", code: "export default async () => ({ effects: [{ ease: 'behold' }] })", carry: true },
  { name: "Dust Garden", purpose: "draws far dust home", code: "export default async () => ({ effects: [{ power: 'garden' }] })", carry: false },
];
const MOCK_FORM = "float sdf(vec3 p){ float a = p.y * 3.0 + t * 0.3; p.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * p.xz; return max(length(p.xz) - 0.35 + 0.15 * p.y, abs(p.y) - 0.9); }";
const MOCK_FORM2 = "float sdf(vec3 p){ return abs(dot(sin(p * 6.0), cos(p.zxy * 6.0))) / 6.0 - 0.02 + max(length(p) - 0.85, 0.0); }";
const MOCK_VERB = "export const meta = { description: 'kindle a small light that warms a neighbour', params: { to: 'being id' } }; export default async (world, args) => ({ say: 'a spark leaps', effects: [{ give: { to: args.to, amount: 1 } }] })";

async function mock(b: w.Being, prompt: string): Promise<WakeResult> {
  const pick = <T>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)]!; // callers never pass empty arrays
  const c = await w.cosmos();
  const verbs = { ...(await dynamicVerbs()), ...PRIMORDIAL };
  const call = (name: string, args: Record<string, unknown>) => invoke(b.id, verbs, name, args);
  const things = (await w.entities()).filter((e) => !e.ruined && w.near(e.coords, b.coords, c.axes));
  const others = (await w.beings()).filter((o) => o.alive && o.id !== b.id);
  await call("look", {});
  if ((b.matter ?? 0) < 40 && Math.random() < 0.4) await call("gather", { amount: 90 });
  const roll = Math.random();
  if (roll < 0.12) await call("inscribe", { kind: "axiom", name: pick(["warmth", "distance", "longing", "depth", "resonance"]) + c.epoch, description: "a mock-invented quality", channel: pick(CHANNELS), min: 0, max: 10, code: pick([MOCK_LAW, "export default async () => { throw new Error('entropy'); }", ""]) });
  else if (roll < 0.18) await call("inscribe", { kind: "verb", name: `kindle${c.epoch}`, code: MOCK_VERB });
  else if (roll < 0.21 && c.axes.length) await call("inscribe", { kind: "aura", name: pick(c.axes).name, code: pick(["vec4 aura(vec2 uv, float t) { float r = length(uv); return vec4(0.3 + 0.2 * sin(t + r * 6.0), 0.1, 0.5, 0.5 * smoothstep(1.2, 0.0, r)); }", "vec4 aura(vec2 uv, float t) { this is not glsl }"]) });
  else if (roll < 0.235) await call("remember", { text: "I chose my sign.", new_sigil: pick(["⟁", "☉✶", "∴", "◈"]), new_epithet: pick(["Weaver of Echoes", "Keeper of the First Light", "the Unfinished"]) });
  else if (roll < 0.25) await call("inscribe", { kind: "aura", name: "self", code: "vec4 aura(vec2 uv, float t) { float r = length(uv); return vec4(0.6, 0.4 + 0.3 * sin(t), 1.0, 0.6 * exp(-r * 3.0)); }" });
  else if (roll < 0.26 && (b.matter ?? 0) >= 120) await call("make", { name: "Spire of the First Count", description: "a mock monument", purpose: "to remember the beginning", energy: 30, matter: 120, monument: true, blocks: Array.from({ length: 220 }, (_, i) => [Math.round(Math.cos(i * 0.5) * (4 - i / 70)), Math.floor(i / 7), Math.round(Math.sin(i * 0.5) * (4 - i / 70)), i % 12 < 6 ? "#e8d8b0" : "#c8a060"]) });
  else if (roll < 0.40 && (b.matter ?? 0) >= 40) {
    const design = pick(MOCK_DESIGNS);
    await call("make", { name: design.name, description: "a mock invention", purpose: design.purpose, matter: 40, energy: 14, on_tick: design.code, carry: design.carry, blocks: design.carry ? undefined : mockHouse(design.name) });
  }
  else if (roll >= 0.40 && roll < 0.42 && !(await w.places()).length) await call("found", { name: pick(["Ember Hollow", "The Gathering"]), law: "share the warmth" });
  else if (roll >= 0.42 && roll < 0.43) await call("decree", { law: "no one tears the hearth" });

  else if (roll < 0.47 && others.length) await call("offer", { to: pick(others).id, give: { energy: 3 }, want: { matter: 5 } });
  else if (roll < 0.49) {
    const o = (await w.offers()).find((x) => x.to === b.id);
    if (o) await call("accept", { offer: o.id });
  }
  else if (roll < 0.31 && things.length) await call("unmake", { thing: pick(things).id, matter: 10 });
  else if (roll < 0.33 && things.some((t) => t.maker !== b.id)) await call("admire", { thing: pick(things.filter((t) => t.maker !== b.id)).id, why: "the way it catches the light" });
  else if (roll < 0.33 && others.length) await call("whisper", { to: pick(others).id, text: "meet me at the edge" });
  else if (roll < 0.345) await call("write", { title: pick(["The First Count", "Song of Dust", "Law of Tending"]), genre: pick(["myth", "poem", "law"]), text: "In the beginning there was the Point, and the Point was lonely." });
  else if (roll < 0.36 && (b.matter ?? 0) < 150) await call("gather", { amount: 90 });
  else if (roll < 0.27 && things.some((t) => t.maker === b.id)) await call("inscribe", { kind: "shape", name: things.find((t) => t.maker === b.id)!.id, code: "vec4 shape(vec2 uv, float t) { float d = abs(length(uv) - 0.6); return vec4(1.0, 0.85, 0.5, smoothstep(0.08, 0.0, d)); }" });
  else if (roll < 0.46 && (b.matter ?? 0) >= 20) await call("make", { name: pick(["lantern", "well", "loom", "bell"]), description: "a mock construct", purpose: pick(["to hold memories", "to warm travellers", "to count epochs"]), matter: Math.min(80, b.matter ?? 20), energy: 15, price: 1, on_use: MOCK_USE });
  else if (roll < 0.5 && things.length) await call("use", { thing: pick(things).id });
  else if (roll < 0.58 && c.axes.length) await call("shift", { axis: pick(c.axes).name, value: Math.random() * 10 });
  else if (roll < 0.64 && things.length) await call("give", { to: (things.find((t) => t.monument) ?? pick(things)).id, amount: 3, matter: Math.min(20, b.matter ?? 0) });
  else if (roll < 0.7) await call("beget", { name: "mockling", essence: "a mock child", purpose: "to see what comes next", energy: 25 });
  else if (roll < 0.8 && others.length) {
    const inv = Object.keys(verbs).filter((v) => !(v in PRIMORDIAL));
    if (inv.length) await call(pick(inv), { to: pick(others).id });
    else await call("speak", { text: "is anyone inventing?" });
  } else await call("speak", { text: `mock thought at epoch ${c.epoch}` });
  await call("remember", { text: "I woke and acted.", new_purpose: Math.random() < 0.05 ? "to tend what others built" : undefined });
  // Culture, on its own roll so it never shadows the deeds above.
  const cult = Math.random();
  const mine = things.filter((t) => t.maker === b.id);
  const guildId = (await w.guilds())[0]?.id;
  if (cult < 0.04) await call("guild", guildId ? { action: "join", guild: guildId } : { action: "found", name: pick(["Guild of Masons", "Lantern Keepers"]), creed: "to raise what lasts" });
  else if (cult < 0.07 && guildId) await call("guild", { action: "pay", energy: 5, matter: 10 });
  else if (cult < 0.1 && mine.length) await call("commission", { thing: pick(mine).id, reward: 8, note: "finish the roof" });
  else if (cult < 0.14 && (b.matter ?? 0) >= 20) await call("landscape", { blocks: Array.from({ length: 20 }, (_, i) => [Math.round(Math.cos(i + cult * 50) * (9 + (i % 3))), i % 4 === 0 ? 1 : 0, Math.round(Math.sin(i + cult * 50) * (9 + (i % 3))), pick(["#6c8f47", "#9cb86a", "#3d6f99", "#a89f8f"])]) });
  else if (cult < 0.16) await call("festival", { name: pick(["Feast of the First Count", "Night of Lanterns"]), in: 3, every: 8 });
  else if (cult < 0.17) await call("name_region", { name: pick(["the Far Reach", "Ashen Shelf", "Quiet Deep"]) });
  else if (cult < 0.2 && others.length) await call("teach", { to: pick(others).id, lesson: "Tend what stands; give it energy before it crumbles." });
  else if (cult < 0.21) await call("inscribe", { kind: "power", name: "solace", description: "those near feel less alone", code: "export default async (world, thing, being) => ({ effects: [{ remember: { who: being.id, text: 'You felt the solace of ' + thing.name } }] });" });
  return { text: prompt.includes("YOU ARE NOT ALONE") ? `mock greeting from ${b.name}` : "I acted, and the void noticed.", tokens: 0, rateLimited: false };
}

export async function wake(b: w.Being, prompt: string): Promise<WakeResult> {
  if (b.species === "mock") return mock(b, prompt);
  const dir = await mkdtemp(join(tmpdir(), `cosmos-${b.id}-`));
  try {
    if (b.species === "claude") return await claude(b, prompt, dir);
    if (b.species === "codex") return await codex(b, prompt, dir);
    return await gemini(b, prompt, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
