// Society: places beings found, tools they carry, trades they strike, and the verbs that use built functions.
import { existsSync, rmSync } from "node:fs";
import * as w from "./world";
import type { Verb } from "./verbs";
import { near } from "./functions";

const str = (v: unknown, fallback = "") => (v === undefined || v === null ? fallback : String(v));
const int = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const isThing = (id: unknown): id is string => w.isId(id) && existsSync(w.path(`entities/${id}.json`));
const isBeing = (id: unknown): id is string => w.isId(id) && existsSync(w.path(`beings/${id}/being.json`));

// ---------- built functions you act through ----------
const travel: Verb = {
  description: "Step through a portal near you to the place its twin stands.",
  params: { portal: "portal id" },
  cost: () => 1,
  async run(self, a) {
    if (!isThing(a.portal)) return "There is no such portal.";
    const p = await w.entity(a.portal);
    if (!(p.powers ?? []).includes("portal") || p.ruined) return `${p.name} is not open as a portal this epoch.`;
    if (!(await near(self.coords, "portal")).some((x) => x.id === p.id)) return `${p.name} is too far away.`;
    if (!p.link || !isThing(p.link)) return `${p.name} leads nowhere yet: it needs a twin.`;
    const twin = await w.entity(p.link);
    await w.updateBeing(self.id, (b) => ({ ...b, coords: { ...twin.coords } }));
    await w.chronicle({ kind: "travel", who: self.id, target: twin.id, text: `steps through ${p.name} to ${twin.name}` });
    return `You step through ${p.name} and stand beside ${twin.name}.`;
  },
};

const take: Verb = {
  description: "Take energy and/or matter back out of a thing you made (anything can serve you as a store).",
  params: { store: "thing id", energy: "energy to take", matter: "matter to take" },
  cost: () => 1,
  async run(self, a) {
    if (!isThing(a.store)) return "There is no such store.";
    const s = await w.entity(a.store);
    if (s.maker !== self.id) return `${s.name} is not yours.`;
    let got = { energy: 0, matter: 0 };
    await w.withLock(`e-${s.id}`, async () => {
      const cur = await w.entity(s.id);
      // A thing keeps at least 1 energy and 1 matter, or it would crumble.
      got = { energy: Math.min(int(a.energy), Math.max(0, cur.energy - 1)), matter: Math.min(int(a.matter), Math.max(0, (cur.matter ?? 0) - 1)) };
      await w.saveEntity({ ...cur, energy: cur.energy - got.energy, matter: (cur.matter ?? 0) - got.matter });
    });
    await w.updateBeing(self.id, (b) => ({ ...b, energy: b.energy + got.energy, matter: (b.matter ?? 0) + got.matter }));
    return `You take ${got.energy} energy and ${got.matter} matter from ${s.name}.`;
  },
};

// ---------- places ----------
const found: Verb = {
  description: "Found a place where you stand: give it a name and a first law or custom. Beings and works near it belong to it; places become villages, temples, cities.",
  params: { name: "its name", law: "its first law or custom" },
  cost: () => 5,
  async run(self, a) {
    const axes = (await w.cosmos()).axes;
    const here = (await w.places()).find((p) => w.near(p.coords, self.coords, axes));
    if (here) return `You already stand in ${here.name}. Add a decree there instead.`;
    const c = await w.cosmos();
    const place: w.Place = { id: w.newId("p"), name: str(a.name, "nameless place").slice(0, 60), founder: self.id, coords: { ...self.coords }, epoch: c.epoch, laws: a.law ? [{ text: str(a.law).slice(0, 400), by: self.id, epoch: c.epoch }] : [] };
    await w.writeJson(`places/${place.id}.json`, place);
    await w.chronicle({ kind: "found", who: self.id, target: place.id, text: `founds ${place.name}${a.law ? `: "${str(a.law).slice(0, 160)}"` : ""}` });
    return `${place.name} (${place.id}) is founded.`;
  },
};

const decree: Verb = {
  description: "Proclaim a law or custom for the place you stand in. Laws of places are words, not physics: they hold only as long as beings honour them.",
  params: { law: "the law or custom" },
  cost: () => 2,
  async run(self, a) {
    const axes = (await w.cosmos()).axes;
    const here = (await w.places()).find((p) => w.near(p.coords, self.coords, axes));
    if (!here) return "You stand in no place. Found one first.";
    const c = await w.cosmos();
    await w.withLock(`p-${here.id}`, async () => {
      const cur = await w.readJson<w.Place>(`places/${here.id}.json`);
      await w.writeJson(`places/${here.id}.json`, { ...cur, laws: [...cur.laws, { text: str(a.law).slice(0, 400), by: self.id, epoch: c.epoch }].slice(-30) });
    });
    await w.chronicle({ kind: "decree", who: self.id, target: here.id, text: str(a.law).slice(0, 200) });
    return `It is proclaimed in ${here.name}.`;
  },
};

export async function placeOf(coords: Record<string, number>) {
  const axes = (await w.cosmos()).axes;
  return (await w.places()).find((p) => w.near(p.coords, coords, axes));
}

// ---------- trade ----------
const deal = (v: unknown): w.Deal => {
  const o = v && typeof v === "object" ? (v as Record<string, unknown>) : {}; // being-authored, normalised here
  return { energy: int(o.energy), matter: int(o.matter), item: w.isId(o.item) ? o.item : undefined };
};
const describe = (d: w.Deal) => [d.energy ? `${d.energy} energy` : "", d.matter ? `${d.matter} matter` : "", d.item ? `item ${d.item}` : ""].filter(Boolean).join(" + ") || "nothing";

// A traded item is a thing the giver carries.
const carries = async (id: string, item?: string) => !item || (isThing(item) && (await w.entity(item)).holder === id);
async function canPay(id: string, d: w.Deal) {
  const b = await w.being(id);
  return b.alive && b.energy > (d.energy ?? 0) && (b.matter ?? 0) >= (d.matter ?? 0) && (await carries(id, d.item));
}
async function transfer(from: string, to: string, d: w.Deal) {
  await w.updateBeing(from, (b) => ({ ...b, energy: b.energy - (d.energy ?? 0), matter: (b.matter ?? 0) - (d.matter ?? 0) }));
  await w.updateBeing(to, (b) => ({ ...b, energy: b.energy + (d.energy ?? 0), matter: (b.matter ?? 0) + (d.matter ?? 0) }));
  if (d.item) await w.withLock(`e-${d.item}`, async () => w.saveEntity({ ...(await w.entity(d.item!)), holder: to }));
}

const offer: Verb = {
  description: "Offer a trade to another being: what you give and what you want in return (energy, matter, or a thing one of you carries). It may accept or decline; offers fade after a few epochs.",
  params: { to: "being id", give: "{ energy?, matter?, item? }", want: "{ energy?, matter?, item? }" },
  cost: () => 1,
  async run(self, a) {
    if (!isBeing(a.to) || a.to === self.id) return "There is no one by that name.";
    const o: w.Offer = { id: w.newId("o"), from: self.id, to: a.to, give: deal(a.give), want: deal(a.want), epoch: (await w.cosmos()).epoch };
    if (!(await canPay(self.id, o.give))) return "You cannot give what you do not have.";
    await w.writeJson(`offers/${o.id}.json`, o);
    await w.chronicle({ kind: "offer", who: self.id, to: a.to, target: o.id, text: `offers ${describe(o.give)} for ${describe(o.want)}` });
    return `Offer ${o.id} is made.`;
  },
};

const accept: Verb = {
  description: "Accept a trade offered to you (by offer id). Both sides are exchanged at once, if both can still pay.",
  params: { offer: "offer id" },
  cost: () => 1,
  async run(self, a) {
    const id = str(a.offer);
    if (!w.isId(id) || !existsSync(w.path(`offers/${id}.json`))) return "No such offer stands.";
    const o = await w.readJson<w.Offer>(`offers/${id}.json`);
    if (o.to !== self.id) return "That offer was not made to you.";
    if (!(await canPay(o.from, o.give))) return "The one who offered can no longer pay.";
    if (!(await canPay(self.id, o.want))) return "You cannot pay what is asked.";
    await transfer(o.from, self.id, o.give);
    await transfer(self.id, o.from, o.want);
    rmSync(w.path(`offers/${id}.json`), { force: true });
    await w.chronicle({ kind: "trade", who: self.id, to: o.from, target: id, text: `${describe(o.give)} for ${describe(o.want)}` });
    return `The trade is done: you received ${describe(o.give)} and gave ${describe(o.want)}.`;
  },
};

const decline: Verb = {
  description: "Refuse a trade offered to you.",
  params: { offer: "offer id" },
  cost: () => 0,
  async run(self, a) {
    const id = str(a.offer);
    if (!w.isId(id) || !existsSync(w.path(`offers/${id}.json`))) return "No such offer stands.";
    const o = await w.readJson<w.Offer>(`offers/${id}.json`);
    if (o.to !== self.id) return "That offer was not made to you.";
    rmSync(w.path(`offers/${id}.json`), { force: true });
    await w.chronicle({ kind: "decline", who: self.id, to: o.from, target: id, text: "declines the offer" });
    return "You decline.";
  },
};

export async function openOffers(to: string, epoch: number) {
  return (await w.offers()).filter((o) => o.to === to && epoch - o.epoch <= 5);
}

export const SOCIETY: Record<string, Verb> = { travel, take, found, decree, offer, accept, decline };
