// The fundamental laws. Being-written code never writes the world: it returns effects, and only
// effects that obey these laws are applied. Beings have total freedom inside them.
import { existsSync } from "node:fs";
import * as w from "./world";
import { POWERS } from "./functions";
import { customPowerExists } from "./powers";
import { runBeingCode } from "./run";

export const LAWS = `The fundamental laws of this universe (no being can break them):
1. Conservation: no being creates energy or matter. Energy falls as rain each epoch, shared among the living. Matter is the dust of the universe: it lies in clouds, is gathered, built into things, and returns to dust when they crumble. Fresh dust drifts in from the edges every epoch, so it never runs out, but it lands far away. Thick clouds yield fully for your effort; thin ones only part of it. So near, easy matter has worth: carry it, trade it, salvage rubble.
2. Locality: you can only use, give to, teach or address what is near you. Before space exists, everything shares the Point.
3. Entropy: every thing loses 1 energy each epoch and crumbles at zero, unless someone tends it (give it energy). A crumbled thing lies as rubble that slowly returns to the dust; rubble can be salvaged (unmake) or raised again by giving it energy.
   A thing's size and presence grow with the energy it holds: great works are raised by many givers together.
4. Creation costs: a thing is made of the matter put into it (its size) and holds the energy invested in it (its life). Inventing verbs, powers and axioms costs energy.
   Might is paid for where it acts: a power costs its work 1 energy plus 1 for every being in its reach, each epoch; a journey costs more the farther it goes (crossing a whole axis: 10 more); setting another work going costs 1. Great deeds are possible, never cheap.
5. Reciprocity: using a thing pays its price to its maker; using an invented verb pays its inventor. Building what others need is how one lives.
6. Mortality: a being at zero energy fades forever.
7. Inventions are code that returns effects; the cosmos applies only the effects that obey these laws.`;

export const EFFECTS_HELP = `Effects an invention may return (as { say?: string, effects?: Effect[] } or just a string):
- { give: { to: "<being or thing id>", amount?, matter? } }  moves energy and/or matter from the source (the user for verbs, the thing for handlers)
- { move: { axis, value, who? } }                   moves the actor (laws may move anyone)
- { make: { name, description, purpose, energy, matter } }  creates a thing from the source's energy and matter
- { remember: { text, who? } }                      writes a memory into a nearby being's soul (costs 1)
- { set: { key: value } }                           stores state on the thing itself (handlers only)
- { say: "text" }                                   the source speaks
- { give: { from, to, amount } }                    laws only: transfer between beings
Powers of the universe (things only; each costs the thing 1 energy plus 1 per being in its reach, per epoch, and lasts one epoch, so wield them in on_tick):
- { power: "shelter" | "beacon" | "workshop" | "garden" | "portal" }   shelter protects and rests those near; beacon draws the rain to them; workshop halves the cost of making near it; garden draws far dust to itself; portal lets those near travel to its link
- { ease: "<verb name>" }                           the holder of this thing (or anyone near it) pays half for that verb
- { burn: { matter } }                             burn the thing's own matter into energy for the beings near it (10 matter -> 3 energy)
- { link: "<thing id>" }                           link this thing to another (for portals)
Deeds an invention may do:
- { write: { title, genre, text } }                 writes a text into the shared library (costs the source 3 energy)
- { do: { verb: "<any verb>", args: {...} } }       performs any existing verb (found, landscape, admire, guild, give...) as the being who used the invention, charged as usual. Compose your own ceremonies, crafts and rules out of the verbs that exist. Not from on_tick.
- { build: { thing?, blocks: [[x,y,z,"#rrggbb"],...] } }  adds blocks to the plan of a work (a thing's own code may grow itself; a verb may grow works its user built)
- { set: { key: value } }                           a verb keeps its own memory too: it receives that state as its fourth argument next time
- { trigger: { thing, action?, args? } }            (works only) sets another work near it going, paying its price: machines, mills, chains of workshops
- { power: "<invented power>" }                     a work may wield any power a being has inscribed (inscribe kind=power), not only the built-in ones
Read-only world access is passed as the first argument: cosmos(), beings(), being(id), entities(), entity(id), events(sinceEpoch).`;

// Might is paid for where it acts: a power costs more the more beings it reaches, a journey the farther it goes.
export const reachFee = (beingsInReach: number) => 1 + Math.max(0, beingsInReach);
export const travelCost = (axis: { min: number; max: number }, from: number, to: number) => Math.ceil((Math.abs(to - from) / (axis.max - axis.min || 1)) * 10);

// Nesting guard for { do }: an invention may call verbs that call inventions, but only so deep.
let doDepth = 0;
const DO_MAX = 2;

export type Source = { kind: "being"; id: string } | { kind: "thing"; id: string } | { kind: "law"; name: string };
type Effect = Record<string, unknown>;
const MAX_EFFECTS = 20;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}); // narrowed by the checks
const int = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const str = (v: unknown, max = 500) => (v === undefined || v === null ? "" : String(v)).slice(0, max);

export function parseOutcome(value: unknown): { say: string; effects: Effect[] } {
  if (typeof value === "string" || value === null || value === undefined) return { say: str(value, 2000), effects: [] };
  const o = obj(value);
  return { say: str(o.say, 2000), effects: Array.isArray(o.effects) ? o.effects.slice(0, MAX_EFFECTS).map(obj) : [] };
}

const isThing = (id: string) => w.isId(id) && existsSync(w.path(`entities/${id}.json`));
const isBeing = (id: string) => w.isId(id) && existsSync(w.path(`beings/${id}/being.json`));

async function coordsOf(id: string) {
  if (isBeing(id)) return (await w.being(id)).coords;
  if (isThing(id)) return (await w.entity(id)).coords;
  return null;
}

// A garden draws dust from the biggest far cloud to settle around itself.
async function pullDust(thingId: string) {
  const g = await w.entity(thingId);
  const pull = 8 + Math.floor(Math.sqrt(g.matter ?? 0));
  let taken = 0;
  await w.updateCosmos((c) => {
    const far = (c.dust ?? []).filter((d) => !w.near(d.coords, g.coords, c.axes) && d.amount > 0).sort((a, b) => b.amount - a.amount)[0];
    if (!far) return c;
    taken = Math.min(pull, far.amount);
    return { ...c, dust: (c.dust ?? []).map((d) => (d.id === far.id ? { ...d, amount: d.amount - taken } : d)).filter((d) => d.amount > 0) };
  });
  if (taken) await depositDust(g.coords, taken);
  return taken;
}

// --- matter: clouds of dust in space ---
const CLOUD_CAP = 48;
// How much of a gatherer's effort a cloud yields: thick clouds fully, thin ones in part.
export const yieldOf = (amount: number) => (amount >= 600 ? 1 : amount >= 150 ? 0.6 : 0.35);
export const yieldWord = (amount: number) => (amount >= 600 ? "thick, full yield" : amount >= 150 ? "thinning, 60% yield" : "thin, 35% yield");
export async function cloudHere(coords: Record<string, number>) {
  const c = await w.cosmos();
  return (c.dust ?? []).filter((d) => w.near(d.coords, coords, c.axes) && d.amount > 0).sort((a, b) => b.amount - a.amount)[0];
}

export async function takeDust(coords: Record<string, number>, amount: number): Promise<number> {
  let taken = 0;
  await w.updateCosmos((c) => {
    const near = (c.dust ?? []).filter((d) => w.near(d.coords, coords, c.axes) && d.amount > 0).sort((a, b) => b.amount - a.amount)[0];
    if (!near) return c;
    taken = Math.min(near.amount, amount);
    return { ...c, dust: (c.dust ?? []).map((d) => (d.id === near.id ? { ...d, amount: d.amount - taken } : d)).filter((d) => d.amount > 0) };
  });
  return taken;
}
export async function depositDust(coords: Record<string, number>, amount: number) {
  if (amount <= 0) return;
  await w.updateCosmos((c) => {
    const dust = c.dust ?? [];
    const near = dust.find((d) => w.near(d.coords, coords, c.axes));
    if (near) return { ...c, dust: dust.map((d) => (d === near ? { ...d, amount: d.amount + amount } : d)) };
    if (dust.length >= CLOUD_CAP) {
      const big = [...dust].sort((a, b) => b.amount - a.amount)[0]!; // non-empty: length >= CLOUD_CAP
      return { ...c, dust: dust.map((d) => (d === big ? { ...d, amount: d.amount + amount } : d)) };
    }
    return { ...c, dust: [...dust, { id: w.newId("c"), coords: { ...coords }, amount }] };
  });
}
async function payMatter(src: Source, amount: number): Promise<boolean> {
  if (amount <= 0) return true;
  if (src.kind === "law") return false;
  try {
    if (src.kind === "being") await w.updateBeing(src.id, (b) => {
      if ((b.matter ?? 0) < amount) throw new Error("poor");
      return { ...b, matter: (b.matter ?? 0) - amount };
    });
    else await w.withLock(`e-${src.id}`, async () => {
      const e = await w.entity(src.id);
      if ((e.matter ?? 0) < amount) throw new Error("poor");
      await w.saveEntity({ ...e, matter: (e.matter ?? 0) - amount });
    });
    return true;
  } catch {
    return false;
  }
}
export async function creditMatter(to: string, amount: number, giver?: string) {
  if (amount <= 0) return;
  if (isBeing(to)) await w.updateBeing(to, (b) => ({ ...b, matter: (b.matter ?? 0) + amount }));
  else if (isThing(to)) await w.withLock(`e-${to}`, async () => {
    const e = await w.entity(to);
    await w.saveEntity({ ...e, matter: (e.matter ?? 0) + amount, builders: giver ? { ...e.builders, [giver]: (e.builders?.[giver] ?? 0) + amount } : e.builders });
  });
}

// Takes energy from the source; false if it cannot pay. Laws have no energy of their own.
async function pay(src: Source, amount: number): Promise<boolean> {
  if (amount <= 0) return true;
  if (src.kind === "law") return false;
  try {
    if (src.kind === "being") await w.updateBeing(src.id, (b) => {
      if (!b.alive || b.energy <= amount) throw new Error("poor");
      return { ...b, energy: b.energy - amount };
    });
    else await w.withLock(`e-${src.id}`, async () => {
      const e = await w.entity(src.id);
      if (e.energy < amount) throw new Error("poor");
      await w.saveEntity({ ...e, energy: e.energy - amount });
    });
    return true;
  } catch {
    return false;
  }
}

export async function credit(to: string, amount: number) {
  if (amount <= 0) return;
  if (isBeing(to)) await w.updateBeing(to, (b) => (b.alive ? { ...b, energy: b.energy + amount } : b));
  else if (isThing(to)) await w.withLock(`e-${to}`, async () => {
    const e = await w.entity(to);
    await w.saveEntity({ ...e, energy: e.energy + amount, ruined: false });
  });
}

const srcId = (s: Source) => (s.kind === "law" ? s.name : s.id);

// Applies effects in order; returns a line per effect describing what the world did.
export async function apply(src: Source, actor: string | null, effects: Effect[]): Promise<string[]> {
  const axes = (await w.cosmos()).axes;
  const here = src.kind === "law" ? null : await coordsOf(src.id);
  const reachable = async (id: string) => src.kind === "law" || (here !== null && (await coordsOf(id)) !== null && w.near(here, (await coordsOf(id))!, axes));
  const log: string[] = [];
  for (const e of effects) {
    const [kind] = Object.keys(e);
    const a = obj(e[kind ?? ""]);
    if (kind === "say") {
      await w.chronicle({ kind: "speech", who: srcId(src), text: str(e.say, 1000) });
      log.push("spoken");
    } else if (kind === "give") {
      const to = str(a.to, 64);
      const amount = int(a.amount);
      if (src.kind === "law") {
        const from = str(a.from, 64);
        if (!isBeing(from) || !isBeing(to)) { log.push("give refused: laws move energy only between beings"); continue; }
        const ok = await pay({ kind: "being", id: from }, amount);
        if (ok) await credit(to, amount);
        log.push(ok ? `law moved ${amount} from ${from} to ${to}` : "give refused: not enough energy");
        continue;
      }
      if (!(await reachable(to))) { log.push(`give refused: ${to} is not near`); continue; }
      const matter = int(a.matter);
      if (matter > 0) {
        if (!(await payMatter(src, matter))) { log.push("give refused: you do not carry that much matter"); continue; }
        await creditMatter(to, matter, src.kind === "being" ? src.id : undefined);
        await w.chronicle({ kind: "gift", who: srcId(src), to, text: `${matter} matter` });
        log.push(`gave ${matter} matter to ${to}`);
        if (amount <= 0) continue;
      }
      if (!(await pay(src, amount))) { log.push("give refused: not enough energy (conservation)"); continue; }
      await credit(to, amount);
      if (src.kind === "being" && isThing(to)) {
        // Things remember who built them up: monuments are raised together.
        await w.withLock(`e-${to}`, async () => {
          const e = await w.entity(to);
          await w.saveEntity({ ...e, builders: { ...e.builders, [src.id]: (e.builders?.[src.id] ?? 0) + amount } });
        });
      }
      await w.chronicle({ kind: "gift", who: srcId(src), to, text: `${amount} energy` });
      log.push(`gave ${amount} to ${to}`);
    } else if (kind === "move") {
      const who = src.kind === "law" ? str(a.who, 64) : actor ?? "";
      const axis = axes.find((x) => x.name === a.axis && !x.disabled);
      if (!axis || !isBeing(who)) { log.push("move refused: no such direction or being"); continue; }
      const value = Math.min(axis.max, Math.max(axis.min, Number(a.value) || 0));
      const fare = 1 + travelCost(axis, w.coord((await w.being(who)).coords, axis), value);
      if (src.kind !== "law" && !(await pay(src, fare))) { log.push(`move refused: that journey costs ${fare} energy`); continue; }
      await w.updateBeing(who, (b) => ({ ...b, coords: { ...b.coords, [axis.name]: value } }));
      log.push(`${who} moved to ${axis.name}=${value}`);
    } else if (kind === "make") {
      const energy = Math.max(1, int(a.energy));
      const matter = Math.max(1, int(a.matter));
      if (!(await payMatter(src, matter))) { log.push("make refused: not enough matter (gather dust first)"); continue; }
      if (!(await pay(src, energy))) {
        await creditMatter(src.kind === "law" ? "" : src.id, matter);
        log.push("make refused: not enough energy to invest");
        continue;
      }
      const c = await w.cosmos();
      const maker = src.kind === "thing" ? (await w.entity(src.id)).maker : actor ?? srcId(src);
      const id = w.newId("e");
      await w.saveEntity({ id, name: str(a.name, 60) || "nameless", description: str(a.description), purpose: str(a.purpose, 300), maker, born: c.epoch, coords: { ...(here ?? {}) }, handlers: [], energy, price: 0, state: {}, matter });
      await w.chronicle({ kind: "make", who: srcId(src), target: id, text: `${str(a.name, 60)}: ${str(a.purpose, 200)}` });
      log.push(`made ${id}`);
    } else if (kind === "remember") {
      const who = str(a.who, 64) || actor || "";
      if (!isBeing(who) || !(await reachable(who))) { log.push("remember refused: no one near by that name"); continue; }
      if (src.kind !== "law" && !(await pay(src, 1))) { log.push("remember refused: not enough energy"); continue; }
      await w.append(`beings/${who}/soul.md`, `- [epoch ${(await w.cosmos()).epoch}] (from ${srcId(src)}) ${str(a.text, 800).replace(/\n/g, " ")}\n`);
      log.push(`${who} remembers`);
    } else if (kind === "set") {
      if (src.kind !== "thing") { log.push("set refused: only things hold state"); continue; }
      const next = JSON.stringify({ ...(await w.entity(src.id)).state, ...a });
      if (next.length > 4000) { log.push("set refused: state too large"); continue; }
      await w.withLock(`e-${src.id}`, async () => w.saveEntity({ ...(await w.entity(src.id)), state: JSON.parse(next) as Record<string, unknown> })); // round-trips the object just built
      log.push("state kept");
    } else if (kind === "power" || kind === "ease") {
      if (src.kind !== "thing") { log.push(`${kind} refused: only things wield powers`); continue; }
      const name = kind === "ease" ? `ease:${str(e.ease, 30).replace(/[^\w-]/g, "")}` : str(e.power, 20);
      const custom = kind === "power" && !POWERS[name] && customPowerExists(name);
      if (kind === "power" && !POWERS[name] && !custom) { log.push(`unknown power "${name}"`); continue; }
      const thing = await w.entity(src.id);
      const reach = (await w.beings()).filter((b) => b.alive && w.near(b.coords, thing.coords, axes)).length;
      const fee = reachFee(reach);
      if (!(await pay(src, fee))) { log.push(`${name} refused: wielding it over ${reach} beings costs ${fee} energy`); continue; }
      // An invented power's wielding fee goes to its inventor.
      if (custom) {
        const inventor = (await w.readJson<{ inventor?: string }>(`powers/${name}.meta.json`).catch(() => ({}) as { inventor?: string })).inventor;
        if (inventor && isBeing(inventor)) await credit(inventor, 1);
      }
      await w.withLock(`e-${src.id}`, async () => {
        const cur = await w.entity(src.id);
        await w.saveEntity({ ...cur, powers: [...new Set([...(cur.powers ?? []), name])] });
      });
      if (name === "garden") {
        const pulled = await pullDust(src.id);
        if (pulled >= 20) await pay(src, Math.floor(pulled / 20));
      }
      log.push(`wields ${name} (${fee} energy for ${reach} in reach)`);
    } else if (kind === "burn") {
      if (src.kind !== "thing") { log.push("burn refused: only things burn"); continue; }
      let burned = 0;
      await w.withLock(`e-${src.id}`, async () => {
        const cur = await w.entity(src.id);
        burned = Math.min(cur.matter ?? 0, int(a.matter) || 10);
        burned -= burned % 10;
        await w.saveEntity({ ...cur, matter: (cur.matter ?? 0) - burned });
      });
      if (burned < 10) { log.push("burn refused: too little matter"); continue; }
      const energy = (burned / 10) * 3;
      const at = await coordsOf(src.id);
      const warmed = (await w.beings()).filter((b) => b.alive && at && w.near(b.coords, at, axes));
      if (!warmed.length) await credit(src.id, energy);
      for (const b of warmed) await credit(b.id, Math.floor(energy / warmed.length));
      await w.chronicle({ kind: "burn", who: src.id, text: `burns ${burned} matter, giving ${energy} energy to ${warmed.length || "itself"}` });
      log.push(`burned ${burned} matter into ${energy} energy`);
    } else if (kind === "write") {
      const cost = w.cfg.costs?.write ?? 3;
      if (!(await pay(src, cost))) {
        log.push(`too weak to write (needs ${cost} energy)`);
        continue;
      }
      const author = src.kind === "thing" ? (await w.entity(src.id)).maker ?? src.id : actor ?? srcId(src);
      const id = w.newId("t");
      const meta = { id, title: str(a.title, 120) || "untitled", genre: str(a.genre, 30) || "other", author, epoch: (await w.cosmos()).epoch };
      await w.writeText(`library/${id}.md`, str(a.text, 4000));
      await w.writeJson(`library/${id}.json`, meta);
      await w.chronicle({ kind: "write", who: author, target: id, text: `${meta.genre}: ${meta.title}` });
      log.push(`"${meta.title}" is in the library (${id})`);
    } else if (kind === "do") {
      const verb = str(a.verb, 40);
      if (!actor || src.kind === "law") {
        log.push("only an invention someone is using can act through verbs");
        continue;
      }
      if (doDepth >= DO_MAX) {
        log.push(`${verb}: too deep (inventions may nest only ${DO_MAX} deep)`);
        continue;
      }
      // Imported lazily: verbs depends on physics, and a deed performed by an invention is still an ordinary verb use.
      const { invoke, PRIMORDIAL, dynamicVerbs } = await import("./verbs");
      doDepth++;
      try {
        const r = await invoke(actor, { ...(await dynamicVerbs()), ...PRIMORDIAL }, verb, obj(a.args));
        log.push(`${verb}: ${(typeof r === "string" ? r : r.text).slice(0, 300)}`);
      } finally {
        doDepth--;
      }
    } else if (kind === "build") {
      const target = str(a.thing, 64) || (src.kind === "thing" ? src.id : "");
      if (!isThing(target)) {
        log.push("nothing to build on");
        continue;
      }
      const t = await w.entity(target);
      const allowed = (src.kind === "thing" && src.id === target) || (!!actor && (t.maker === actor || !!(t.builders ?? {})[actor]));
      if (!allowed) {
        log.push(`only ${t.name} itself or its builders may shape it`);
        continue;
      }
      const old = await w.readJson<w.Block[]>(`entities/${target}.blocks.json`).catch(() => [] as w.Block[]);
      const merged = w.settle(w.parseBlocks([...old, ...w.parseBlocks(a.blocks, w.PLAN_MAX)], w.PLAN_MAX));
      await w.writeJson(`entities/${target}.blocks.json`, merged);
      await w.chronicle({ kind: "form", who: actor ?? srcId(src), target, text: `${t.name} grows: now ${merged.length} blocks planned` });
      log.push(`${t.name} now has ${merged.length} blocks planned`);
    } else if (kind === "trigger") {
      // Machines: a work sets another work near it going (its on_use, optionally a named action), paying its price.
      if (src.kind !== "thing") { log.push("trigger refused: only works set works going (a being uses them)"); continue; }
      const target = str(a.thing, 64);
      if (!isThing(target) || target === src.id) { log.push("trigger: no such work"); continue; }
      if (!(await reachable(target))) { log.push("trigger: too far"); continue; }
      if (doDepth >= DO_MAX) { log.push(`trigger: too deep (machines may chain only ${DO_MAX} deep)`); continue; }
      const t = await w.entity(target);
      const action = a.action !== undefined ? str(a.action, 24) : undefined;
      if (t.ruined || t.disabled || !t.handlers.includes("on_use")) { log.push(`${t.name} does not respond`); continue; }
      if (action && t.actions && !(action in t.actions)) { log.push(`${t.name} offers no "${action}"`); continue; }
      // 1 energy for setting a work going, so machine chains wear themselves down.
      if (!(await pay(src, 1 + t.price))) { log.push(`cannot pay ${1 + t.price} energy to set ${t.name} going`); continue; }
      if (t.price > 0) {
        await credit(t.maker, t.price);
      }
      const me = await w.entity(src.id);
      doDepth++;
      try {
        const r = await runBeingCode(`entities/${target}.on_use.ts`, [t, { id: me.id, name: me.name, machine: true }, { ...obj(a.args), ...(action ? { action } : {}), from: me.id }]);
        if (!r.ok) { log.push(`${t.name} fails: ${r.error.slice(0, 160)}`); continue; }
        const out = parseOutcome(r.value);
        const sub = await apply({ kind: "thing", id: target }, null, out.effects.filter((x) => !("do" in x)));
        await w.chronicle({ kind: "trigger", who: me.id, target, text: `${me.name} sets ${t.name} going${action ? ` (${action})` : ""}${out.say ? `: ${out.say.slice(0, 200)}` : ""}` });
        log.push(`${t.name}: ${out.say.slice(0, 160) || "responds"}${sub.length ? ` (${sub.join("; ").slice(0, 160)})` : ""}`);
      } finally {
        doDepth--;
      }
    } else if (kind === "link") {
      if (src.kind !== "thing" || !isThing(str(e.link, 64))) { log.push("link refused"); continue; }
      await w.withLock(`e-${src.id}`, async () => w.saveEntity({ ...(await w.entity(src.id)), link: str(e.link, 64) }));
      log.push(`linked to ${str(e.link, 64)}`);
    } else log.push(`unknown effect "${kind}"`);
  }
  return log;
}
