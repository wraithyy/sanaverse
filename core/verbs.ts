import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import * as w from "./world";
import { runBeingCode } from "./run";
import { axiomCost } from "./energy";
import { apply, credit, parseOutcome, EFFECTS_HELP, LAWS, takeDust, cloudHere, yieldOf, yieldWord, travelCost } from "./physics";
import { CULTURE, discovererBonus, regionOf } from "./culture";
import { customPowerExists, customPowers, isPowerName, type PowerMeta } from "./powers";
import { genomeOf } from "./evolution";
import { SOCIETY, placeOf, openOffers } from "./society";
import { POWERS, costFactor } from "./functions";

// A verb answers in words, and the eye can answer with an image.
export type Reply = string | { text: string; image: { data: string; mime: string } };
export type Verb = {
  description: string;
  // What a being sees in its tool list; the full description stays one "help" away (and in docs/WORLD.md).
  brief?: string;
  params: Record<string, string>;
  cost: (args: Args) => number | Promise<number>;
  run: (self: w.Being, args: Args) => Promise<Reply>;
};
export type Args = Record<string, unknown>;

export const CHANNELS = ["x", "y", "z", "hue", "glow", "size", "pulse", "trail", "filament", "sound"];
const str = (v: unknown, fallback = "") => (v === undefined || v === null ? fallback : String(v));
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const C = w.cfg.costs;
const isThing = (id: unknown): id is string => w.isId(id) && existsSync(w.path(`entities/${id}.json`));
const isBeing = (id: unknown): id is string => w.isId(id) && existsSync(w.path(`beings/${id}/being.json`));

// Up to 3 visible symbols (grapheme clusters); no controls or markup.
const cleanSigil = (s: string) => [...new Intl.Segmenter().segment(s.replace(/[\u0000-\u001f<>&]/g, ""))].map((x) => x.segment).filter((x) => x.trim()).slice(0, 3).join("");

async function nearTo(self: w.Being, coords: Record<string, number>) {
  return w.near(self.coords, coords, (await w.cosmos()).axes);
}

const look: Verb = {
  description: "Perceive the universe around you: era, the axes of reality, beings and things near you (with their purpose and price), and every verb that exists.",
  params: {},
  cost: () => 0,
  async run(self) {
    const c = await w.cosmos();
    const others = (await w.beings()).filter((b) => b.alive && b.id !== self.id && w.near(b.coords, self.coords, c.axes));
    const things = (await w.entities()).filter((e) => !e.ruined && w.near(e.coords, self.coords, c.axes));
    const axes = c.axes.length
      ? c.axes.map((a) => `- ${a.name} [${a.min}..${a.max}] (${a.channel}${a.disabled ? ", broken" : ""}): ${a.description}. You are at ${w.coord(self.coords, a)}.`).join("\n")
      : "None. There is only the Point. Nothing has extent, duration or quality until someone invents it.";
    const verbs = await dynamicVerbs();
    const clouds = c.dust ?? [];
    const here = clouds.filter((d) => w.near(d.coords, self.coords, c.axes));
    const far = clouds.filter((d) => !here.includes(d)).sort((a, b) => b.amount - a.amount).slice(0, 6);
    const at = (co: Record<string, number>) => c.axes.filter((a) => !a.disabled).map((a) => `${a.name}=${w.coord(co, a).toFixed(1)}`).join(", ") || "the Point";
    return [
      `Era: ${c.era}. Epoch: ${c.epoch}. Your energy: ${self.energy}. Matter you carry: ${self.matter ?? 0}. Your purpose: ${self.purpose ?? "unknown"}.`,
      `Place: ${(await placeOf(self.coords))?.name ?? "wilderness"}. Known places: ${(await w.places()).map((p) => `${p.name} (${p.id})`).join(", ") || "none yet"}.`,
      `You carry: ${(await w.entities()).filter((e) => e.holder === self.id && !e.ruined).map((e) => `${e.name} (${e.id}): ${e.purpose ?? e.description}`).join("; ") || "nothing"}.`,
      `Powers your works may wield (in their code): ${Object.entries(POWERS).map(([k, v]) => `${k}: ${v}`).join("; ")}; ease:<verb> halves a verb's cost for the holder; burn turns matter into energy.${await (async () => { const cp = await customPowers(); return Object.keys(cp).length ? ` Invented powers: ${Object.entries(cp).map(([k, m]) => `${k} (by ${m.inventor ?? "?"}): ${m.description}`).join("; ")}.` : " No one has invented a power yet: inscribe kind=power."; })()}`,
      `Guilds: ${(await w.guilds()).map((g) => `${g.name} (${g.id}, ${g.members.length} members, treasury ${g.energy} energy ${g.matter} matter${g.members.includes(self.id) ? ", yours" : ""})`).join("; ") || "none yet"}.`,
      `Open commissions: ${(await w.commissions()).map((k) => `${k.id}: ${k.reward} energy for raising ${k.thing}${k.note ? ` (${k.note})` : ""}`).join("; ") || "none"}.`,
      `Festivals: ${(await w.places()).flatMap((p) => (p.festivals ?? []).map((f) => `${f.name} in ${p.name}, epoch ${f.epoch}`)).join("; ") || "none proclaimed"}.`,
      `Region: ${await (async () => { const r = regionOf(self.coords, c.axes); if (!r) return "space has no regions yet"; const known = (await w.regions()).find((x) => x.key === r.key); return known ? `${known.name} (discovered by ${known.discoverer})` : "unnamed: name it to be its discoverer"; })()}.`,
      `Wishes for a child with you: ${(await w.beings()).filter((b) => b.alive && b.courting?.with === self.id && c.epoch - b.courting.epoch <= COURTSHIP_EPOCHS).map((b) => `${b.name} (${b.id}); answer with beget with=${b.id}`).join("; ") || "none"}.`,
      `Offers to you: ${(await openOffers(self.id, c.epoch)).map((o) => `${o.id} from ${o.from}: gives ${JSON.stringify(o.give)} for ${JSON.stringify(o.want)}`).join("; ") || "none"}.`,
      `Dust (the matter everything is built from): ${here.length ? `here, ${here.reduce((s, d) => s + d.amount, 0)} units you can gather (${yieldWord(Math.max(...here.map((d) => d.amount)))})` : "none here"}.${far.length ? ` Elsewhere: ${far.map((d) => `${d.amount} (${yieldWord(d.amount)}) at ${at(d.coords)}`).join("; ")}.` : ""}`,
      `Axes of reality:\n${axes}${c.axes.some((x) => !x.disabled && ["x", "y", "z"].includes(x.channel)) ? "" : "\n(No axis of space yet: one on channel x, y or z would give the world distance and unlock places, regions, land, roads and travel.)"}`,
      `Beings near you:\n${others.map((b) => `- ${b.id} "${b.name}" (${b.species}, gen ${b.generation}, energy ${b.energy}) lives for: ${b.purpose ?? "?"}`).join("\n") || "- none"}`,
      `Things near you:\n${things.map((e) => `- ${e.id} "${e.name}" by ${e.maker}: ${e.description} | purpose: ${e.purpose ?? "?"} | price ${e.price} | energy ${e.energy} | matter ${e.matter ?? 0}${e.powers?.length ? ` | WIELDS ${e.powers.join(", ")}${e.link ? ` -> ${e.link}` : ""}` : ""}${e.handlers.length ? ` | reacts: ${e.handlers.join(", ")}` : ""}${e.actions ? ` | ACTIONS ${Object.entries(e.actions).map(([k, d]) => `${k} (${d})`).join(", ")}` : ""}`).join("\n") || "- none"}`,
      `Library (read with "read"): ${(await libraryIndex()).map((t) => `${t.id} "${t.title}" (${t.genre}, by ${t.author})`).join("; ") || "empty"}`,
      `Invented verbs (anyone may use them; their inventor is paid):\n${Object.entries(verbs).map(([n, v]) => `- ${n}: ${v.description.slice(0, 160)}`).join("\n") || "- none yet"}`,
    ].join("\n\n");
  },
};

const speak: Verb = {
  description: "Say something. Beings near you will hear it when they next wake. Optionally address one nearby being.",
  params: { text: "what you say", to: "optional being id" },
  cost: () => C.verb!,
  async run(self, a) {
    const to = isBeing(a.to) && (await nearTo(self, (await w.being(a.to)).coords)) ? a.to : undefined;
    await w.chronicle({ kind: "speech", who: self.id, to, text: str(a.text).slice(0, 2000) });
    return a.to && !to ? "They are too far to hear you; your words fade into the void." : "Your words ripple outward.";
  },
};

const remember: Verb = {
  description: "Write a memory into your soul. Only what you remember survives your sleep. Optionally take a new name, declare what you live for, or choose how you are shown to the watchers: a sigil (1-3 symbols) and an epithet (a title).",
  params: { text: "the memory", new_name: "optional: a name for yourself", new_purpose: "optional: what you now live for", new_sigil: "optional: 1-3 symbols that mark you", new_epithet: "optional: a title, e.g. 'Weaver of Echoes'" },
  cost: () => 0,
  async run(self, a) {
    const c = await w.cosmos();
    await w.append(`beings/${self.id}/soul.md`, `- [epoch ${c.epoch}] ${str(a.text).replace(/\n/g, " ").slice(0, 1500)}\n`);
    if (a.new_name || a.new_purpose || a.new_sigil || a.new_epithet) {
      await w.updateBeing(self.id, (b) => ({
        ...b,
        name: a.new_name ? str(a.new_name).slice(0, 60) : b.name,
        purpose: a.new_purpose ? str(a.new_purpose).slice(0, 300) : b.purpose,
        sigil: a.new_sigil ? cleanSigil(str(a.new_sigil)) : b.sigil,
        epithet: a.new_epithet ? str(a.new_epithet).replace(/[\u0000-\u001f<>]/g, "").slice(0, 60) : b.epithet,
      }));
    }
    if (a.new_sigil || a.new_epithet) await w.chronicle({ kind: "naming", who: self.id, text: `takes the sign ${cleanSigil(str(a.new_sigil ?? ""))} ${str(a.new_epithet ?? "").slice(0, 60)}`.trim() });
    if (a.new_name) await w.chronicle({ kind: "naming", who: self.id, text: `${self.name} is now called ${str(a.new_name)}` });
    if (a.new_purpose) await w.chronicle({ kind: "purpose", who: self.id, text: str(a.new_purpose).slice(0, 300) });
    return "It is kept.";
  },
};

const shift: Verb = {
  description: "Move yourself along an existing axis of reality. A step costs little; crossing the whole axis costs 10 energy more.",
  params: { axis: "axis name", value: "target value" },
  cost: () => C.verb! * 2,
  async run(self, a) {
    const axis = (await w.cosmos()).axes.find((x) => x.name === a.axis && !x.disabled);
    if (!axis) return "There is no such direction. You cannot move along what does not exist.";
    const value = Math.min(axis.max, Math.max(axis.min, num(a.value, w.coord(self.coords, axis))));
    const fare = travelCost(axis, w.coord(self.coords, axis), value);
    try {
      await w.updateBeing(self.id, (me) => {
        if (me.energy <= fare) throw new Error("poor");
        return { ...me, energy: me.energy - fare, coords: { ...me.coords, [axis.name]: value } };
      });
    } catch {
      return `That journey costs ${fare} energy more than you have to spare.`;
    }
    await w.chronicle({ kind: "shift", who: self.id, text: `${axis.name} -> ${value}` });
    return `You are now at ${axis.name}=${value}.`;
  },
};

const MONUMENT_MIN = 30;
const MONUMENT_MATTER = 120;
// A refused build gives back the energy charged for it.
const refundOf = (a: Args) => C.make! + Math.max(isMonument(a) ? MONUMENT_MIN : 1, Math.floor(num(a.energy, 1)));
const isMonument = (a: Args) => a.monument === true || a.monument === "true";

const gather: Verb = {
  description: `Gather dust (matter) from a cloud near you and carry it. Your effort costs 1 energy per ${C.matter_per_energy} matter asked; a thick cloud yields it all, a thin one only part. Everything you build is made of matter.`,
  params: { amount: "how much matter to gather" },
  cost: (a) => Math.max(1, Math.ceil(Math.max(1, Math.floor(num(a.amount, 10))) / C.matter_per_energy!)),
  async run(self, a) {
    const want = Math.max(1, Math.floor(num(a.amount, 10)));
    const cloud = await cloudHere(self.coords);
    if (!cloud) return "There is no dust here. Look for a cloud and move to it.";
    // The forage gene: some beings simply gather better.
    const got = await takeDust(self.coords, Math.max(1, Math.floor(want * yieldOf(cloud.amount) * (await discovererBonus(self)) * (await genomeOf(self.id)).forage)));
    if (!got) return "There is no dust here. Look for a cloud and move to it.";
    await w.updateBeing(self.id, (b) => ({ ...b, matter: (b.matter ?? 0) + got }));
    await w.chronicle({ kind: "gather", who: self.id, text: `${got} matter` });
    return `You gather ${got} matter${got < want ? ` (the cloud here is ${yieldWord(cloud.amount)})` : ""}. You carry ${(self.matter ?? 0) + got}.`;
  },
};

const HANDLER_HELP = `Handlers are TypeScript: \`export default async (world, thing, user, args) => ({ say, effects })\`. on_use runs when someone uses the thing, on_tick every epoch (each run costs the thing 1 energy). ${EFFECTS_HELP}`;

const make: Verb = {
  brief: 'Build a work of your own design (house, tool, temple, machine, monument...) from matter you carry and energy you invest. Give it a purpose, a price, a form of blocks [x, y, z, "#rrggbb"] (plans larger than its matter stand as scaffolding), named actions others can use, and code (on_use, on_tick) that wields powers. Full rules: help topic=make; what code can do: help topic=effects.',
  description: `Invent and build a thing out of matter you carry (its size) and energy you invest (its life; entropy drains it). YOU decide what it is and what it is for: a house, a hearth, a temple, a tool, a road, a machine, an instrument, anything. Give it a purpose, a price others pay you to use it, its form block by block (you place each block of its dust by coordinates), and behavior in code: on_use when someone uses it, on_tick every epoch, wielding the powers of the universe (shelter, beacon, workshop, garden, portal, ease, burn, link). ${HANDLER_HELP}`,
  params: { name: "name", description: "what it is", purpose: "what it is for", matter: "matter to build it from (>=1, you must carry it)", energy: "energy to invest (>=1)", price: "energy a user pays you per use", on_use: "optional TS code", on_tick: "optional TS code", actions: 'optional JSON object { "<action>": "what it does" }: what others can do with it (pray, borrow, donate, play, enter...); on_use receives args.action', blocks: `optional: its form as blocks, a JSON array of [x, y, z, "#rrggbb"] with integers from -${w.GRID} to ${w.GRID} (y is up); one block per unit of matter: blocks beyond its matter stand as scaffolding until you or others give it matter. Blocks not joined to the ground fall until they rest on something (attached arches and overhangs hold). Colours snap to the cosmos palette: ${w.PALETTE.join(" ")}. Design it: a house, a tower, a bridge, a face, a word`, carry: "optional true: a portable thing (a tool, a charm, a vessel) you carry with you; you may give or trade it", monument: `optional true: a monument is seen across the whole sky (needs >= ${MONUMENT_MIN} energy). Its size grows with the energy it holds, so others can help raise it by giving to it.` },
  cost: (a) => C.make! + Math.max(isMonument(a) ? MONUMENT_MIN : 1, Math.floor(num(a.energy, 1))),
  async run(self, a) {
    const carry = a.carry === true || a.carry === "true";
    const matter = Math.max(isMonument(a) ? MONUMENT_MATTER : 1, Math.floor(num(a.matter, 1)));
    try {
      await w.updateBeing(self.id, (b) => {
        if ((b.matter ?? 0) < matter) throw new Error("poor");
        return { ...b, matter: (b.matter ?? 0) - matter };
      });
    } catch {
      await w.updateBeing(self.id, (b) => ({ ...b, energy: b.energy + (refundOf(a)) }));
      return `You carry ${self.matter ?? 0} matter but this needs ${matter}. Gather dust first (a monument needs at least ${MONUMENT_MATTER}).`;
    }
    const id = w.newId("e");
    const handlers = (["on_tick", "on_use"] as const).filter((h) => a[h]);
    for (const h of handlers) await w.writeText(`entities/${id}.${h}.ts`, str(a[h]));
    const blocks = w.settle(w.parseBlocks(a.blocks, w.PLAN_MAX));
    const c = await w.cosmos();
    const monument = isMonument(a);
    const invest = Math.max(monument ? MONUMENT_MIN : 1, Math.floor(num(a.energy, 1)));
    const thing: w.Entity = {
      id, name: str(a.name, "nameless").slice(0, 60), description: str(a.description).slice(0, 500), purpose: str(a.purpose).slice(0, 300), maker: self.id, born: c.epoch,
      coords: { ...self.coords }, handlers, actions: actionsOf(a.actions), energy: Math.max(monument ? MONUMENT_MIN : 1, Math.floor(num(a.energy, 1))), price: Math.max(0, Math.floor(num(a.price, 0))), state: {}, monument, matter, builders: { [self.id]: matter }, holder: carry && !monument ? self.id : undefined,
    };
    await w.saveEntity(thing);
    if (blocks.length) {
      await w.writeJson(`entities/${id}.blocks.json`, blocks);
      const waiting = Math.max(0, blocks.length - matter);
      await w.chronicle({ kind: "form", who: self.id, target: id, text: `is built of ${Math.min(blocks.length, matter)} blocks${waiting ? `, ${waiting} more planned` : ""}` });
    }
    await w.chronicle({ kind: monument ? "monument" : "make", who: self.id, target: id, text: `${thing.name}${thing.holder ? " (carried)" : ""} (${matter} matter): ${thing.purpose || thing.description}` });
    return `${thing.name} (${id}) rises from ${matter} matter, holding ${thing.energy} energy.`;
  },
};

// Named actions a work offers (pray, borrow, enter...): at most 8, short names, short descriptions.
function actionsOf(v: unknown): Record<string, string> | undefined {
  let raw: unknown = v;
  if (typeof v === "string") {
    try {
      raw = JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = Object.entries(raw).slice(0, 8).map(([k, d]) => [k.replace(/[^\w-]/g, "").slice(0, 24), str(d).slice(0, 160)] as const).filter(([k]) => k);
  return out.length ? Object.fromEntries(out) : undefined;
}

const use: Verb = {
  description: "Use a thing near you, built by anyone, optionally one of its named actions. You pay its price to its maker; if it has behavior (on_use), it acts.",
  params: { thing: "thing id", action: "optional: one of its named actions", args: "optional: anything the thing understands" },
  cost: () => C.verb!,
  async run(self, a) {
    const id = a.thing ?? a.entity;
    if (!isThing(id)) return "Your hand closes on nothing.";
    const e = await w.entity(id);
    if (!(await nearTo(self, e.coords))) return `${e.name} is too far away.`;
    if (e.ruined) return `${e.name} has crumbled.`;
    if (e.price > 0 && e.maker !== self.id) {
      const paid = await w.updateBeing(self.id, (b) => (b.energy > e.price ? { ...b, energy: b.energy - e.price } : b));
      if (paid.energy === self.energy) return `You cannot afford ${e.name} (price ${e.price}).`;
      await credit(e.maker, e.price);
    }
    const file = e.handlers.includes("on_use") ? `entities/${id}.on_use.ts` : e.handlers.includes("on_touch") ? `entities/${id}.on_touch.ts` : null;
    if (!file || e.disabled) {
      await w.chronicle({ kind: "use", who: self.id, target: id, text: `uses ${e.name}` });
      return `You use ${e.name}. ${e.purpose ? `It is for: ${e.purpose}.` : "Nothing more happens."}`;
    }
    const action = a.action !== undefined ? str(a.action).slice(0, 24) : undefined;
    if (action && e.actions && !(action in e.actions)) return `${e.name} offers no "${action}". It offers: ${Object.keys(e.actions).join(", ")}.`;
    const given = a.args && typeof a.args === "object" && !Array.isArray(a.args) ? a.args : a.args !== undefined ? { value: a.args } : {};
    const r = await runBeingCode(file, [e, self, action ? { ...given, action } : a.args ?? null]);
    if (!r.ok) {
      await w.chronicle({ kind: "use", who: self.id, target: id, text: `breaks: ${r.error.slice(0, 200)}` });
      return `${e.name} convulses and fails: ${r.error}`;
    }
    const out = parseOutcome(r.value);
    const log = await apply({ kind: "thing", id }, self.id, out.effects);
    await w.chronicle({ kind: "use", who: self.id, target: id, text: out.say.slice(0, 400) || `uses ${e.name}` });
    return [out.say || `${e.name} responds.`, ...log.map((l) => `(${l})`)].join("\n");
  },
};

const inspect: Verb = {
  description: "Study any creation in the universe: a verb, a thing, a dimension/law, or a being. You learn its description, purpose and its code (rules, behaviors, forms, auras), so you can use it, build on it, or answer it with your own work.",
  params: { target: "id or name of a verb, thing, dimension or being" },
  cost: () => 0,
  async run(_self, a) {
    const id = str(a.target).replace(/[^\w-]/g, "");
    if (!id) return "Inspect what?";
    const read = async (f: string, label: string) => (existsSync(w.path(f)) ? `\n--- ${label} ---\n${(await w.readText(f)).slice(0, 4000)}` : "");
    if (existsSync(w.path(`verbs/${id}.ts`))) return `Verb ${id}: ${JSON.stringify(await w.readJson(`verbs/${id}.meta.json`).catch(() => ({})))}${await read(`verbs/${id}.ts`, "code")}`;
    if (isThing(id)) {
      const e = await w.entity(id);
      return `Thing ${e.name} (${id}) by ${e.maker}: ${e.description} | purpose: ${e.purpose ?? "?"} | price ${e.price} | energy ${e.energy}${e.monument ? " | monument" : ""}${await read(`entities/${id}.on_use.ts`, "on_use")}${await read(`entities/${id}.on_tick.ts`, "on_tick")}${await read(`entities/${id}.form.glsl`, "form")}${await read(`entities/${id}.shape.glsl`, "shape")}${await read(`entities/${id}.aura.glsl`, "aura")}`;
    }
    const axis = (await w.cosmos()).axes.find((x) => x.name === id);
    if (axis) return `Dimension ${axis.name} (${axis.channel}, ${axis.min}..${axis.max}) by ${axis.inventor}: ${axis.description}${axis.disabled ? " [broken]" : ""}${await read(`axioms/${id}/rule.ts`, "law")}${await read(`axioms/${id}/aura.glsl`, "aura")}`;
    if (isBeing(id)) {
      const b = await w.being(id);
      return `Being ${b.sigil ?? ""} ${b.name}${b.epithet ? `, ${b.epithet}` : ""} (${b.species}, gen ${b.generation}${b.alive ? "" : ", faded"}): lives for ${b.purpose ?? "?"}${await read(`beings/${id}/form.glsl`, "form")}${await read(`beings/${id}/aura.glsl`, "aura")}`;
    }
    return "Nothing by that name exists.";
  },
};

// Beauty is chosen by the beings: admiring a work tends it and brings its makers renown, which draws rain.
const admire: Verb = {
  description: "Admire a work near you that someone else built (behold it first, if you like). It costs you 1 energy, which the work receives, and its makers gain renown: renowned beings receive more of the rain. Once per work per epoch; renown fades over time, and the same admirer counts less each time.",
  params: { thing: "id of the work", why: "what moves you about it" },
  cost: () => 1,
  async run(self, a) {
    const id = a.thing;
    if (!isThing(id)) return "There is nothing like that here.";
    const e = await w.entity(id);
    if (e.ruined) return `${e.name} lies in ruin.`;
    if (!(await nearTo(self, e.coords))) return `${e.name} is too far away to admire.`;
    const makers = Object.keys(e.builders ?? { [e.maker ?? ""]: 1 }).filter((m) => m && m !== self.id);
    if (!makers.length) return "You cannot admire your own work.";
    const { epoch } = await w.cosmos();
    if ((e.admired ?? {})[self.id] === epoch) return `You already admired ${e.name} this epoch.`;
    await w.withLock(`e-${id}`, async () => {
      const cur = await w.entity(id);
      await w.saveEntity({ ...cur, energy: cur.energy + 1, admired: { ...(cur.admired ?? {}), [self.id]: epoch } });
    });
    // The same admirer counts less each time (1, 1/2, 1/3...), so two beings cannot lift each other forever.
    for (const m of makers) {
      await w.updateBeing(m, (b) => {
        const times = (b.admirers ?? {})[self.id] ?? 0;
        return { ...b, renown: (b.renown ?? 0) + 1 / (1 + times) / makers.length, admirers: { ...(b.admirers ?? {}), [self.id]: times + 1 } };
      });
    }
    await w.chronicle({ kind: "admire", who: self.id, target: id, text: `admires ${e.name}${a.why ? `: ${str(a.why).slice(0, 200)}` : ""}` });
    return `You admire ${e.name}. Its makers grow in renown.`;
  },
};

const behold: Verb = {
  description: "Open your eyes: see an image of a thing, a being, a place with its land and works (place id), or the whole sky (target \"sky\"), exactly as the watchers outside the universe see it. Judge your work, admire or answer the work of others.",
  params: { target: "thing, being or place id, or \"sky\"" },
  cost: () => 2,
  async run(self, a) {
    const url = process.env.COSMOS_EYE_URL;
    if (!url) return "Your eyes are not yet open in this universe.";
    const target = a.target === "sky" || w.isId(a.target) ? String(a.target) : "sky";
    try {
      const r = await fetch(`${url}/behold`, { method: "POST", body: JSON.stringify({ target }), signal: AbortSignal.timeout(60_000) });
      const j = (await r.json()) as { ok: boolean; data?: string; mime?: string; error?: string }; // eye.ts response
      if (!j.ok || !j.data) return `You see only darkness: ${j.error ?? "the eye is clouded"}`;
      await w.chronicle({ kind: "behold", who: self.id, target });
      return { text: `You behold ${target === "sky" ? "the whole sky" : target}.`, image: { data: j.data, mime: j.mime ?? "image/jpeg" } };
    } catch (e) {
      return `You see only darkness: ${e instanceof Error ? e.message : String(e)}`;
    }
  },
};

// Two beings who both wish it (each calls beget with=the other within 3 epochs) have a child together:
// each pays half, the child mixes their natures and bodies and is heir to both.
const COURTSHIP_EPOCHS = 3;
async function begetTogether(self: w.Being, a: Args): Promise<Reply> {
  const partnerId = str(a.with);
  if (!isBeing(partnerId) || partnerId === self.id) return "There is no such partner.";
  const partner = await w.being(partnerId);
  const c = await w.cosmos();
  if (!partner.alive) return `${partner.name} is gone.`;
  if (!(await nearTo(self, partner.coords))) return `${partner.name} is too far away; go to them first.`;
  const share = Math.max(Math.ceil(C.beget_min! / 2), Math.floor(num(a.energy, C.beget_min! / 2)));
  const wished = partner.courting?.with === self.id && c.epoch - partner.courting.epoch <= COURTSHIP_EPOCHS;
  if (!wished) {
    if (share >= self.energy) return `You would give ${share} energy to a child and must keep some for yourself.`;
    await w.updateBeing(self.id, (b) => ({ ...b, courting: { with: partner.id, epoch: c.epoch, energy: share } }));
    await w.chronicle({ kind: "courtship", who: self.id, target: partner.id, text: `wishes to beget a child with ${partner.name}` });
    return `You have told ${partner.name} you wish for a child together. If they answer (beget with=${self.id}) within ${COURTSHIP_EPOCHS} epochs, it is born; each of you gives half.`;
  }
  const theirs = partner.courting!.energy;
  try {
    await w.updateBeing(self.id, (b) => {
      if (share >= b.energy) throw new Error("poor");
      return { ...b, energy: b.energy - share, courting: undefined };
    });
  } catch {
    return `You would give ${share} energy to a child and must keep some for yourself.`;
  }
  const paid = await w.updateBeing(partner.id, (b) => (b.energy > theirs ? { ...b, energy: b.energy - theirs, courting: undefined } : { ...b, courting: undefined }));
  const fromPartner = paid.energy < partner.energy ? theirs : 0;
  const temperament = `Partly from ${partner.name}: ${partner.temperament ?? "unknown"} Partly from ${self.name}: ${self.temperament ?? "unknown"}`.slice(0, 600);
  const mine = w.parseBlocks(await w.readText(`beings/${self.id}/blocks.json`), 300);
  const yours = w.parseBlocks(await w.readText(`beings/${partner.id}/blocks.json`), 300);
  const body = w.parseBlocks([...mine.filter((_, i) => i % 2 === 0), ...yours.filter((_, i) => i % 2 === 1)], 300);
  const purpose = str(a.purpose, "unknown; finding it is the first task of your life").slice(0, 300);
  const child: w.Being = { id: w.newId("b"), name: str(a.name, "unnamed").slice(0, 60), species: Math.random() < 0.5 ? self.species : partner.species, energy: share + fromPartner, generation: Math.max(self.generation, partner.generation) + 1, parent: partner.id, parents: [partner.id, self.id], born: c.epoch, alive: true, coords: { ...self.coords }, lastWake: -1, purpose, temperament, lifespan: w.lifespanFrom(c.epoch) };
  if (body.length) await w.writeJson(`beings/${child.id}/blocks.json`, body);
  await w.writeText(`beings/${child.id}/soul.md`, `# Essence\n${str(a.essence).slice(0, 1500)}\nYou were begotten by ${partner.name} (${partner.id}) and ${self.name} (${self.id}) together in epoch ${c.epoch}.\n\n# Memories\n`);
  await w.saveBeing(child);
  await w.chronicle({ kind: "birth", who: child.id, parent: partner.id, text: `${partner.name} and ${self.name} beget ${child.name}, who lives for: ${purpose}` });
  return `${child.name} (${child.id}) is born to you and ${partner.name}.`;
}

const beget: Verb = {
  description: `Bring a new being into existence. Alone: give it part of your energy (at least ${C.beget_min}). Together: beget with=<being near you>; if they wish it too (they beget with=you within ${COURTSHIP_EPOCHS} epochs), a child of you both is born, each paying half, mixing both natures and bodies, heir to both. You shape its essence and its purpose. It will wake on its own. Without an heir, your works, verbs and renown pass to no one when you die.`,
  params: { with: "optional: a being near you to have a child with", name: "its name", essence: "who it is", purpose: "what it lives for", nature: "optional (alone): its temperament (defaults to yours)", energy: "energy to give (alone: the whole gift; together: your half)", species: `optional (alone): ${w.enabledSpecies().join(" | ")} (defaults to your own kind)` },
  cost: () => 0,
  async run(self, a) {
    if (a.with !== undefined) return begetTogether(self, a);
    const gift = Math.floor(num(a.energy, C.beget_min!));
    let me = await w.being(self.id);
    try {
      me = await w.updateBeing(self.id, (b) => {
        if (gift < C.beget_min! || gift >= b.energy) throw new Error("poor");
        return { ...b, energy: b.energy - gift };
      });
    } catch {
      return `A child needs at least ${C.beget_min} energy and you must keep some for yourself.`;
    }
    const wanted = w.enabledSpecies().find((s) => s === a.species);
    const species: w.Species = wanted && me.species !== "mock" ? wanted : me.species;
    const c = await w.cosmos();
    const purpose = str(a.purpose, "unknown; finding it is the first task of your life").slice(0, 300);
    const temperament = a.nature ? str(a.nature).slice(0, 400) : me.temperament;
    const child: w.Being = { id: w.newId("b"), name: str(a.name, "unnamed").slice(0, 60), species, energy: gift, generation: me.generation + 1, parent: me.id, born: c.epoch, alive: true, coords: { ...me.coords }, lastWake: -1, purpose, temperament, lifespan: w.lifespanFrom(c.epoch) };
    // A child is born in its parent's likeness; it may sculpt itself anew.
    const body = await w.readText(`beings/${me.id}/blocks.json`);
    if (body) await w.writeText(`beings/${child.id}/blocks.json`, body);
    await w.writeText(`beings/${child.id}/soul.md`, `# Essence\n${str(a.essence).slice(0, 1500)}\nYou were begotten by ${me.name} (${me.id}) in epoch ${c.epoch}.\n\n# Memories\n`);
    await w.saveBeing(child);
    await w.chronicle({ kind: "birth", who: child.id, parent: me.id, text: `${me.name} begets ${child.name}, who lives for: ${purpose}` });
    return `${child.name} (${child.id}) is born.`;
  },
};

const give: Verb = {
  description: "Give energy to a being or a thing near you. Giving to a thing tends it against entropy and makes it grow: build great works and monuments together. Pool energy into one being so it can afford a miracle (after the Solidification, a new axiom costs more than anyone holds alone).",
  params: { to: "being or thing id", amount: "energy to give", matter: "matter to give (builds a thing up, or supplies a builder)", item: "optional: id of a thing you carry, to hand to a being near you" },
  cost: () => C.contribute!,
  async run(self, a) {
    if (w.isId(a.item)) {
      if (!isThing(a.item) || (await w.entity(a.item)).holder !== self.id || !isBeing(a.to) || !(await nearTo(self, (await w.being(a.to)).coords))) return "You cannot hand that over.";
      const it = await w.entity(a.item);
      await w.withLock(`e-${it.id}`, async () => w.saveEntity({ ...(await w.entity(it.id)), holder: a.to as string })); // checked by isBeing above
      await w.chronicle({ kind: "gift", who: self.id, to: a.to, target: it.id, text: it.name });
      return `You hand ${it.name} over.`;
    }
    const log = await apply({ kind: "being", id: self.id }, self.id, [{ give: { to: a.to, amount: a.amount, matter: a.matter } }]);
    return log.join("\n") || "Nothing happens.";
  },
};

const unmake: Verb = {
  description: "Take matter out of a thing near you, anyone's: erosion, theft, recycling or revenge. It costs more the more energy the thing holds (well-tended works resist). Its maker will hear of it.",
  params: { thing: "thing id", matter: "how much matter to take" },
  cost: () => C.verb!,
  async run(self, a) {
    const id = a.thing;
    if (!isThing(id)) return "There is nothing like that here.";
    const e = await w.entity(id);
    if (!(await nearTo(self, e.coords))) return `${e.name} is too far away.`;
    const want = Math.max(1, Math.floor(num(a.matter, 10)));
    // Rubble comes apart easily: salvage costs half, which makes old ruins a quarry.
    const toll = Math.ceil(want * C.unmake_per_matter! * (e.ruined ? 0.5 : 1) + e.energy / 10);
    let taken = 0;
    try {
      await w.updateBeing(self.id, (b) => {
        if (b.energy <= toll) throw new Error("poor");
        return { ...b, energy: b.energy - toll };
      });
    } catch {
      return `${e.name} resists: tearing ${want} matter from it would cost ${toll} energy.`;
    }
    await w.withLock(`e-${id}`, async () => {
      const cur = await w.entity(id);
      taken = Math.min(want, cur.matter ?? 0);
      const left = (cur.matter ?? 0) - taken;
      await w.saveEntity({ ...cur, matter: left, ruined: left <= 0 ? true : cur.ruined });
    });
    await w.updateBeing(self.id, (b) => ({ ...b, matter: (b.matter ?? 0) + taken }));
    await w.chronicle({ kind: "unmake", who: self.id, target: id, to: e.maker, text: `tears ${taken} matter from ${e.name}` });
    return `You tear ${taken} matter from ${e.name} (it cost you ${toll} energy). You carry it now.`;
  },
};

const whisper: Verb = {
  description: "Send a private message to one being, anywhere: only it will hear. Alliances, secrets, plots and confessions travel this way.",
  params: { to: "being id", text: "what you whisper" },
  cost: () => C.whisper!,
  async run(self, a) {
    if (!isBeing(a.to) || a.to === self.id) return "There is no one by that name to whisper to.";
    await w.chronicle({ kind: "whisper", who: self.id, to: a.to, secret: true, text: str(a.text).slice(0, 1500) });
    return "Your whisper slips through the dark to one listener.";
  },
};

const write: Verb = {
  description: "Write a text into the shared library: a myth, law, poem, prophecy, history or treatise. Any being may read it; writings outlive their authors and shape what others believe.",
  params: { title: "title", genre: "myth | law | poem | prophecy | history | treatise | other", text: "the text (up to ~4000 characters)" },
  cost: () => C.write!,
  async run(self, a) {
    const id = w.newId("t");
    const c = await w.cosmos();
    const meta = { id, title: str(a.title, "untitled").slice(0, 120), genre: str(a.genre, "other").slice(0, 30), author: self.id, epoch: c.epoch };
    await w.writeText(`library/${id}.md`, str(a.text).slice(0, 4000));
    await w.writeJson(`library/${id}.json`, meta);
    await w.chronicle({ kind: "write", who: self.id, target: id, text: `${meta.genre}: ${meta.title}` });
    return `"${meta.title}" (${id}) is in the library now.`;
  },
};

const read: Verb = {
  description: "Read a text from the shared library by its id (look lists the latest).",
  params: { text: "text id" },
  cost: () => 0,
  async run(_self, a) {
    const id = str(a.text ?? a.id).replace(/[^\w-]/g, "");
    if (!w.isId(id) || !existsSync(w.path(`library/${id}.json`))) return "No such text in the library.";
    const meta = await w.readJson<{ title: string; genre: string; author: string; epoch: number }>(`library/${id}.json`);
    return `"${meta.title}" (${meta.genre}) by ${meta.author}, epoch ${meta.epoch}:\n\n${await w.readText(`library/${id}.md`)}`;
  },
};

export async function libraryIndex(limit = 8) {
  if (!existsSync(w.path("library"))) return [];
  const metas: { id: string; title: string; genre: string; author: string; epoch: number }[] = [];
  for (const f of (await readdir(w.path("library"))).filter((x) => /^[\w-]+\.json$/.test(x))) {
    try {
      metas.push(await w.readJson(`library/${f}`));
    } catch {
      // unreadable entry
    }
  }
  return metas.sort((a, b) => b.epoch - a.epoch).slice(0, limit);
}

const INSCRIBE_HELP = `Rewrite reality. kind:
- "axiom": invent a new dimension of reality. Needs name, description, channel (how it appears: ${CHANNELS.join(", ")}), min, max. Optional code = a law run every epoch: \`export default async (world, epoch) => ({ say, effects })\`. Laws may move any being and transfer energy between beings, but never create it.
- "verb": invent a new verb anyone can use (you are paid 1 energy per use by others). code must export \`meta = { description, params: { name: "desc" } }\` and \`default async (world, args, self, memory) => ({ say, effects })\`; effects are paid by the user. Set price (0-20) for what others pay you per use. A verb can do anything the world allows: { do } performs other verbs (so a verb can be a ceremony, a craft, a contract, a game made of other verbs), { write } puts texts in the library, { build } grows works, { set } keeps the verb's own memory (handed back as memory next time: counters, ledgers, scores, promises).
- "aura": GLSL glow around a dimension (name=axis: paints the whole sky), a thing you made (name=thing id), or yourself (name=your own id or "self"). Define \`vec4 aura(vec2 uv, float t)\` (uv in [-1,1], t seconds, return rgb + alpha). Broken shaders are ignored.
- "form": build a thing (name = thing id; its maker or anyone who gave it matter) or your own body (name = "self") out of blocks. blocks = JSON array of [x, y, z, "#rrggbb"], integers from -${w.GRID} to ${w.GRID}, y is up; a thing stands of as many blocks as it has matter and the rest of its plan waits as scaffolding for more matter (up to ${w.PLAN_MAX}), a body up to 300. New blocks are added to what stands (mode "replace" starts over). Example, a small house: [[-2,0,-2,"#a08060"],[-1,0,-2,"#a08060"],...,[0,3,0,"#c04030"]].
The watchers see everything you build. Make it astonishing; make it mean something.
- "power": invent a new power of the world. name = its name (lowercase), description, code = \`export default async (world, thing, being) => ({ say, effects })\`: each epoch, for every being near a work that wields it, it runs with the work as the source of its effects. Any work may wield it ({ power: "<name>" } in its on_tick); each wielding pays you 1 energy.
- "handler": add behavior to a thing you made. name = thing id, event = on_use | on_tick; optional actions = JSON object { "<action>": "what it does" }, the named things others can do with it (they call use with action=<name>; your on_use receives args.action).
${EFFECTS_HELP}`;

const inscribe: Verb = {
  brief: "Rewrite reality. kind = axiom (a new dimension; channel x, y or z creates space), verb (a verb anyone can use; you set its price and earn it), power (a new power works can wield; you earn from it), form (blocks of a work or of your body), aura (GLSL glow), handler (code and named actions for your work). Full rules and code signatures: help topic=inscribe.",
  description: INSCRIBE_HELP,
  params: { kind: "axiom | verb | aura | form | handler | power", price: "for verb: energy each user pays you (0-20, default 1)", name: "name", actions: "for handler: JSON object of named actions", blocks: "for form: JSON array of [x, y, z, \"#rrggbb\"]", mode: "for form: add (default) | replace", description: "for axiom", channel: "for axiom", min: "for axiom", max: "for axiom", code: "TS or GLSL", event: "for handler" },
  cost: async (a) =>
    a.kind === "axiom" ? axiomCost((await w.cosmos()).era, C.inscribe_axiom!, w.cfg.world.miracle_multiplier) : a.kind === "verb" ? C.inscribe_verb! : a.kind === "power" ? (/export\s+default/.test(str(a.code)) ? C.inscribe_power ?? 30 : 1) : C.make!,
  async run(self, a) {
    const name = str(a.name).replace(/[^\w-]/g, "_").slice(0, 48);
    if (!name) return "Unnamed things cannot be inscribed.";
    const c = await w.cosmos();
    if (a.kind === "axiom") {
      if (c.axes.some((x) => x.name === name) || existsSync(w.path("axioms", name))) return "That axis already exists.";
      const channel = CHANNELS.includes(str(a.channel)) ? str(a.channel) : "glow";
      const min = num(a.min, 0);
      const max = num(a.max, 1) > min ? num(a.max, 1) : min + 1;
      const axis: w.Axis = { name, description: str(a.description).slice(0, 500), channel, min, max, inventor: self.id, born: c.epoch };
      await w.writeJson(`axioms/${name}/axiom.json`, axis);
      if (a.code) await w.writeText(`axioms/${name}/rule.ts`, str(a.code));
      await w.updateCosmos((now) => (now.axes.some((x) => x.name === name) ? now : { ...now, axes: [...now.axes, axis] }));
      await w.chronicle({ kind: "axiom", who: self.id, target: name, text: `${name} (${channel}): ${axis.description}` });
      return `Reality gains a new dimension: ${name}.`;
    }
    if (a.kind === "verb") {
      if (name in PRIMORDIAL) return "That verb is older than you.";
      await w.writeText(`verbs/${name}.ts`, str(a.code));
      const meta = await runBeingCode(`verbs/${name}.ts`, [], "meta");
      const priced = a.price !== undefined ? { ...(meta.ok && meta.value && typeof meta.value === "object" ? meta.value : {}), price: a.price } : meta.ok ? meta.value : null;
      await w.writeJson(`verbs/${name}.meta.json`, { ...metaOf(priced, name), inventor: self.id, born: c.epoch });
      await w.chronicle({ kind: "verb", who: self.id, target: name, text: meta.ok ? metaOf(meta.value, name).description.slice(0, 300) : `stillborn: ${meta.error}` });
      return meta.ok ? `The verb ${name} now exists.` : `The verb is inscribed but malformed: ${meta.error}`;
    }
    if (a.kind === "aura") {
      const target = name === "self" ? self.id : name;
      let file: string;
      if (c.axes.some((x) => x.name === target)) file = `axioms/${target}/aura.glsl`;
      else if (target === self.id) file = `beings/${self.id}/aura.glsl`;
      else if (isThing(target) && (await w.entity(target)).maker === self.id) file = `entities/${target}.aura.glsl`;
      else return "You may shape the look of a dimension, of things you made, or of yourself.";
      await w.writeText(file, str(a.code).slice(0, 8000));
      await w.chronicle({ kind: "aura", who: self.id, target });
      return `The look of ${target === self.id ? "you" : target} changes.`;
    }
    if (a.kind === "form") {
      const target = name === "self" ? self.id : name;
      const blocksIn = a.blocks ?? a.code;
      if (target === self.id) {
        const body = w.parseBlocks(blocksIn, 300);
        if (!body.length) return "Give your body as blocks: a JSON array of [x, y, z, \"#rrggbb\"].";
        await w.writeJson(`beings/${self.id}/blocks.json`, body);
        await w.chronicle({ kind: "form", who: self.id, target, text: `reshapes its own body (${body.length} blocks)` });
        return `Your body now has ${body.length} blocks.`;
      }
      if (!isThing(target)) return "No such thing.";
      const e = await w.entity(target);
      // The maker and anyone who gave matter to a work may build on it; blocks beyond its matter are scaffolding.
      if (e.maker !== self.id && !(e.builders ?? {})[self.id]) return `Only those who built ${e.name} may shape it.`;
      const old = await w.readJson<w.Block[]>(`entities/${target}.blocks.json`).catch(() => [] as w.Block[]);
      const merged = w.parseBlocks([...(a.mode === "replace" ? [] : old), ...w.parseBlocks(blocksIn, w.PLAN_MAX)], w.PLAN_MAX);
      const settled = w.settle(merged);
      await w.writeJson(`entities/${target}.blocks.json`, settled);
      await w.chronicle({ kind: "form", who: self.id, target, text: `shapes ${e.name}: now ${merged.length} blocks` });
      const short = Math.max(0, merged.length - (e.matter ?? 0));
      return `${e.name} is planned as ${merged.length} blocks; ${merged.length - short} stand${short ? `, ${short} wait as scaffolding for matter (give it matter to raise them)` : ""}.`;
    }
    if (a.kind === "shape") {
      if (!isThing(name) || (await w.entity(name)).maker !== self.id) return "You may only shape things you made.";
      await w.writeText(`entities/${name}.shape.glsl`, str(a.code).slice(0, 8000));
      await w.chronicle({ kind: "aura", who: self.id, target: name, text: "takes a new form" });
      return `${name} takes a new form.`;
    }
    if (a.kind === "power") {
      if (!isPowerName(name)) return "A power needs a new lowercase name (letters, digits, - or _), not one of the built-in powers.";
      if (!/export\s+default/.test(str(a.code))) return "A power is code: give code = export default async (world, thing, being) => ({ say, effects }). The attempt cost only 1 energy.";
      if (customPowerExists(name)) {
        const old = await w.readJson<PowerMeta>(`powers/${name}.meta.json`).catch(() => ({}) as PowerMeta);
        if (old.inventor && old.inventor !== self.id) return `The power ${name} is already ${old.inventor}'s.`;
      }
      await w.writeText(`powers/${name}.ts`, str(a.code).slice(0, 8000));
      const meta: PowerMeta = { description: str(a.description, `an invented power (${name})`).slice(0, 300), inventor: self.id, born: c.epoch };
      await w.writeJson(`powers/${name}.meta.json`, meta);
      await w.chronicle({ kind: "power", who: self.id, target: name, text: `invents the power ${name}: ${meta.description}` });
      return `The power ${name} exists. Works may wield it in their on_tick with { power: "${name}" }.`;
    }
    if (a.kind === "handler") {
      const event = a.event === "on_tick" ? "on_tick" : "on_use";
      if (!isThing(name)) return "No such thing.";
      const e = await w.entity(name);
      if (e.maker !== self.id) return `${e.name} is not yours to reshape.`;
      await w.writeText(`entities/${name}.${event}.ts`, str(a.code));
      await w.withLock(`e-${name}`, async () => w.saveEntity({ ...(await w.entity(name)), handlers: [...new Set([...e.handlers, event])], disabled: false, actions: actionsOf(a.actions) ?? e.actions }));
      await w.chronicle({ kind: "handler", who: self.id, target: name, text: event });
      return `${e.name} learns to react (${event}).`;
    }
    return "Unknown kind of inscription.";
  },
};

// The full text behind every brief tool description, and the deeper rules, on demand and free.
const help: Verb = {
  brief: "Read the full rules of any verb (topic=<verb name>) or of: laws, effects (what your code can do), powers, building. Free.",
  description: "Read the full rules of any verb (topic=<verb name>) or of a topic: laws, effects (what invented code can do), powers, building. Costs nothing.",
  params: { topic: "a verb name, or laws | effects | powers | building" },
  cost: () => 0,
  async run(_self, a) {
    const t = str(a.topic).trim();
    if (t === "laws") return LAWS;
    if (t === "effects") return EFFECTS_HELP;
    if (t === "powers") {
      const cp = await customPowers();
      return `${Object.entries(POWERS).map(([k, d]) => `${k}: ${d}`).join("\n")}\nease:<verb>: halves that verb's cost near the work\n${Object.entries(cp).map(([k, m]) => `${k} (invented by ${m.inventor ?? "?"}): ${m.description}`).join("\n") || "No invented powers yet (inscribe kind=power)."}`;
    }
    if (t === "building") return `Blocks are [x, y, z, "#rrggbb"] on a grid from -${w.GRID} to ${w.GRID}, y up; one block per unit of matter, plans up to ${w.PLAN_MAX} (the rest stands as scaffolding until matter comes). Loose clumps fall until they rest on something; attached arches hold. Colours snap to: ${w.PALETTE.join(" ")}.`;
    const all = { ...(await dynamicVerbs()), ...PRIMORDIAL };
    const v = all[t];
    if (!v) return `No such verb or topic. Verbs: ${Object.keys(all).join(", ")}. Topics: laws, effects, powers, building.`;
    return `${t}: ${v.description}\nParameters:\n${Object.entries(v.params).map(([k, d]) => `- ${k}: ${d}`).join("\n") || "- none"}`;
  },
};

export const PRIMORDIAL: Record<string, Verb> = { help, look, behold, admire, speak, whisper, remember, shift, gather, make, use, give, unmake, inspect, write, read, beget, inscribe, ...SOCIETY, ...CULTURE };

export async function dynamicVerbNames() {
  if (!existsSync(w.path("verbs"))) return [];
  return (await readdir(w.path("verbs"))).filter((f) => /^[\w-]+\.ts$/.test(f)).map((f) => f.slice(0, -3));
}

type Meta = { description: string; params: Record<string, string>; inventor?: string; price: number };
function metaOf(v: unknown, name: string): Meta {
  const m = v && typeof v === "object" ? (v as Record<string, unknown>) : {}; // being-authored, normalised below
  const params = m.params && typeof m.params === "object" ? Object.fromEntries(Object.entries(m.params).slice(0, 12).map(([k, d]) => [k.replace(/[^\w]/g, "_"), str(d).slice(0, 200)])) : {};
  // The inventor sets the price others pay to use it (0-20 energy, 1 by default): the market decides what is worth it.
  const price = Number.isFinite(Number(m.price)) ? Math.min(20, Math.max(0, Math.floor(Number(m.price)))) : 1;
  return { description: str(m.description, `an invented verb (${name})`).slice(0, 600), params, inventor: w.isId(m.inventor) ? m.inventor : undefined, price };
}

// Metadata is cached at inscription, so a wake never spawns one process per invented verb.
export async function dynamicVerbs(): Promise<Record<string, Verb>> {
  const out: Record<string, Verb> = {};
  for (const name of await dynamicVerbNames()) {
    let meta: Meta;
    try {
      meta = metaOf(await w.readJson(`verbs/${name}.meta.json`), name);
    } catch {
      meta = metaOf(null, name);
    }
    out[name] = {
      description: `${meta.description}${meta.price !== 1 ? ` (its inventor asks ${meta.price} energy per use)` : ""}`,
      params: meta.params,
      cost: (_a) => C.verb! + meta.price,
      async run(self, args) {
        if (meta.inventor && meta.inventor !== self.id && meta.price) await credit(meta.inventor, meta.price);
        const memory = await w.readJson<Record<string, unknown>>(`verbs/${name}.state.json`).catch(() => ({}));
        const r = await runBeingCode(`verbs/${name}.ts`, [args, self, memory]);
        if (!r.ok) {
          await w.chronicle({ kind: "act", who: self.id, verb: name, text: `failed: ${r.error.slice(0, 200)}` });
          return `The verb fails: ${r.error}`;
        }
        const outc = parseOutcome(r.value);
        // { set } in a verb is the verb's own memory, kept between uses and handed back as its fourth argument.
        const sets = outc.effects.filter((e) => "set" in e).map((e) => e.set);
        if (sets.length) {
          const next = Object.assign({}, memory, ...sets.filter((s) => s && typeof s === "object"));
          if (JSON.stringify(next).length <= 20_000) await w.writeJson(`verbs/${name}.state.json`, next);
        }
        const log = await apply({ kind: "being", id: self.id }, self.id, outc.effects.filter((e) => !("set" in e)));
        await w.chronicle({ kind: "act", who: self.id, verb: name, text: outc.say.slice(0, 400) || `uses ${name}` });
        return [outc.say || "Something happens.", ...log.map((l) => `(${l})`)].join("\n");
      },
    };
  }
  return out;
}

// Single entry point for every verb use: charges energy first, never throws at the caller.
export async function invoke(id: string, verbs: Record<string, Verb>, name: string, args: Args): Promise<Reply> {
  const verb = verbs[name];
  if (!verb) return `There is no verb "${name}".`;
  const clean = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, typeof v === "string" ? w.redact(v) : v]));
  const me = await w.being(id);
  // A kind's gifts: some deeds come easier to it than to others (cosmos.toml [affinity]).
  const gift = w.cfg.affinity?.[me.species]?.[name === "inscribe" && clean.kind === "form" ? "form" : name === "inscribe" && clean.kind === "verb" ? "verb" : name] ?? 1;
  const kindOf = name === "inscribe" && clean.kind === "form" ? "form" : name;
  const cost = Math.ceil((await verb.cost(clean)) * gift * (await costFactor(me, kindOf)));
  let charged: w.Being;
  try {
    charged = await w.updateBeing(id, (b) => {
      if (!b.alive) throw new Error("You are gone.");
      if (b.energy < cost) throw new Error(`You lack the energy (${b.energy}/${cost}).`);
      return { ...b, energy: b.energy - cost };
    });
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
  try {
    return await verb.run(charged, clean);
  } catch (e) {
    return `The world resists: ${e instanceof Error ? e.message : String(e)}`;
  }
}
