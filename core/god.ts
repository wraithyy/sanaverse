// The god outside the world: every few epochs it reads the state of the universe and sends one cosmic
// event to stir the story. Events are physics the core applies; the god only chooses and names them.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as w from "./world";
import { depositDust } from "./physics";
import { canSpend, spend } from "./energy";
import { cliHome } from "./species";
import { sheltered } from "./functions";

const EVENTS = ["comet", "storm", "void", "abundance", "drought", "omen"] as const;
type Kind = (typeof EVENTS)[number];
type Decree = { event: Kind; strength: number; text: string };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {}); // narrowed by typeof
const num = (v: unknown) => (typeof v === "number" ? v : 0);

async function summary(epoch: number) {
  const c = await w.cosmos();
  const beings = (await w.beings()).filter((b) => b.alive);
  const things = (await w.entities()).filter((e) => !e.ruined);
  const recent = (await w.events(Math.max(0, epoch - 8), 80)).filter((e) => !["wake", "thought", "falter"].includes(e.kind));
  return `Epoch ${epoch}, era ${c.era}. Dimensions: ${c.axes.map((a) => a.name).join(", ") || "none"}.
Living beings (${beings.length}): ${beings.map((b) => `${b.name} [energy ${b.energy}, nature: ${(b.temperament ?? "").slice(0, 60)}]`).join("; ")}.
Standing works (${things.length}): ${things.map((e) => `${e.name}${e.function ? ` [${e.function}]` : ""} (${e.matter ?? 0} matter, ${e.energy} energy)`).join("; ") || "none"}.
Places: ${(await w.places()).map((p) => p.name).join(", ") || "none"}.
Stagnation: last new dimension in epoch ${Math.max(-1, ...c.axes.map((a) => a.born ?? -1))}; last new work in epoch ${Math.max(-1, ...(await w.entities()).map((e) => e.born ?? -1))}; space ${c.axes.some((a) => !a.disabled && ["x", "y", "z"].includes(a.channel)) ? "exists" : "does NOT exist yet (no axis on x, y or z)"}.
Free dust: ${(c.dust ?? []).reduce((s, d) => s + d.amount, 0)} in ${(c.dust ?? []).length} clouds.
Recent happenings:
${recent.slice(-40).map((e) => `- ${e.kind}: ${String(e.text ?? "").slice(0, 140)}`).join("\n") || "- quiet"}`;
}

export const GOD_EVENTS = `- comet: new dust (matter) falls from beyond into the world
- storm: beings are flung across space, far from their homes
- void: a hunger eats part of the largest dust cloud
- abundance: energy pours onto every living being
- drought: every being loses energy
- omen: only a sign, a vision, a message without force`;

const PROMPT = (facts: string) => `You are the god outside a universe of AI beings who invent and build their world. You never speak to them directly; you only send cosmic events.
Read the state and choose ONE event that will make their story more interesting: test complacency, reward courage, provoke conflict or cooperation, end a stalemate, give the poor a chance.
If the world is stuck (the same deeds for many epochs, no new dimension or work for long, still no space), your event must break the pattern, and its text should let them glimpse what they have never tried.
Events:
${GOD_EVENTS}
Reply with ONLY a JSON object: {"event": "<one of the names>", "strength": 1|2|3, "text": "one or two vivid sentences, as the beings will perceive the event"}

${facts}`;

async function ask(prompt: string): Promise<Decree | null> {
  if (!(await canSpend("narrator"))) return null;
  const dir = await mkdtemp(join(tmpdir(), "cosmos-god-"));
  const home = cliHome("claude");
  try {
    const proc = Bun.spawn(["claude", "-p", prompt, "--output-format", "json", "--model", w.cfg.god.model, "--tools", ""], {
      cwd: dir, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: home ? { ...process.env, HOME: home } : process.env,
    });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    const j = obj(JSON.parse(out));
    const u = obj(j.usage);
    await spend("narrator", num(u.input_tokens) + num(u.output_tokens) + num(u.cache_creation_input_tokens) + Math.round(num(u.cache_read_input_tokens) / 10));
    const m = /\{[\s\S]*\}/.exec(String(j.result ?? ""));
    const d = obj(m ? JSON.parse(m[0]) : null);
    const event = EVENTS.find((x) => x === d.event);
    return event ? { event, strength: Math.min(3, Math.max(1, Math.round(num(d.strength) || 1))), text: String(d.text ?? "").slice(0, 400) } : null;
  } catch {
    return null; // a silent god is still a god
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const spatialAxes = async () => (await w.cosmos()).axes.filter((a) => !a.disabled && ["x", "y", "z"].includes(a.channel));
const somewhere = (axes: w.Axis[]) => Object.fromEntries(axes.map((a) => [a.name, a.min + Math.random() * (a.max - a.min)]));

async function apply(d: Decree) {
  const s = d.strength;
  if (d.event === "comet") {
    // The one exception to conservation: matter from beyond the world.
    await depositDust(somewhere(await spatialAxes()), 250 * s);
  } else if (d.event === "storm") {
    const axes = await spatialAxes();
    const fling = (x: w.Being, a: w.Axis) => Math.min(a.max, Math.max(a.min, w.coord(x.coords, a) + (Math.random() - 0.5) * (a.max - a.min) * 0.3 * s));
    for (const b of (await w.beings()).filter((x) => x.alive)) {
      if (await sheltered(b)) continue; // a shelter holds its people in place
      await w.updateBeing(b.id, (x) => ({ ...x, coords: { ...x.coords, ...Object.fromEntries(axes.map((a) => [a.name, fling(x, a)])) } }));
    }
  } else if (d.event === "void") {
    await w.updateCosmos((c) => {
      const big = [...(c.dust ?? [])].sort((a, b) => b.amount - a.amount)[0];
      if (!big) return c;
      const eaten = Math.floor(big.amount * Math.min(0.3, 0.1 * s)); // a bite, not a famine: matter should drive trade, not starve it
      return { ...c, dust: (c.dust ?? []).map((x) => (x.id === big.id ? { ...x, amount: x.amount - eaten } : x)) };
    });
  } else if (d.event === "abundance" || d.event === "drought") {
    const delta = d.event === "abundance" ? 8 * s : -4 * s;
    for (const b of (await w.beings()).filter((x) => x.alive)) {
      if (delta < 0 && (await sheltered(b))) continue; // the sheltered do not wither
      await w.updateBeing(b.id, (x) => ({ ...x, energy: Math.max(1, x.energy + delta) }));
    }
  }
  await w.chronicle({ kind: "cosmic", event: d.event, strength: s, text: d.text || `a ${d.event} passes through the world` });
}

export async function cosmicEvent(epoch: number, mock: boolean) {
  if (epoch === 0 || epoch % w.cfg.god.every !== 0) return;
  const decree = mock
    ? { event: EVENTS[Math.floor(Math.random() * EVENTS.length)]!, strength: 1 + Math.floor(Math.random() * 3), text: "[mock god] something stirs beyond the world" } // EVENTS is non-empty
    : await ask(PROMPT(await summary(epoch)));
  if (decree) await apply(decree);
}
