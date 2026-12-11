// Culture: guilds with shared treasuries and commissions, the land of places shaped by hand,
// festivals that gather beings, and regions named by those who reach them first.
import { existsSync, readdirSync, rmSync } from "node:fs";
import * as w from "./world";
import type { Verb } from "./verbs";

const str = (v: unknown, fallback = "") => (v === undefined || v === null ? fallback : String(v));
const int = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const isThing = (id: unknown): id is string => w.isId(id) && existsSync(w.path(`entities/${id}.json`));

const COMMISSION_EPOCHS = 20;
const TERRAIN_RANGE = 24;
const TERRAIN_FLOOR = -4;
const TERRAIN_MAX = 3000;
const REGION_BINS = 4;

async function placeHere(coords: Record<string, number>) {
  const axes = (await w.cosmos()).axes;
  return (await w.places()).find((p) => w.near(p.coords, coords, axes));
}

// ---------- regions: space cut into a coarse grid; whoever names a region first discovered it ----------
export function regionOf(coords: Record<string, number>, axes: w.Axis[]) {
  const spatial = axes.filter((a) => !a.disabled && ["x", "y", "z"].includes(a.channel));
  if (!spatial.length) return null;
  const bins = spatial.map((a) => Math.min(REGION_BINS - 1, Math.max(0, Math.floor(((w.coord(coords, a) - a.min) / (a.max - a.min || 1)) * REGION_BINS))));
  const centre = Object.fromEntries(spatial.map((a, i) => [a.name, a.min + ((bins[i]! + 0.5) / REGION_BINS) * (a.max - a.min)]));
  return { key: spatial.map((a, i) => `${a.name}${bins[i]}`).join("-").replace(/[^\w-]/g, "").slice(0, 60), centre };
}
export async function discovererBonus(b: w.Being) {
  const r = regionOf(b.coords, (await w.cosmos()).axes);
  if (!r || !existsSync(w.path(`regions/${r.key}.json`))) return 1;
  return (await w.readJson<w.Region>(`regions/${r.key}.json`)).discoverer === b.id ? 1.25 : 1;
}

const name_region: Verb = {
  description: "Name the region of space you stand in. If no one has named it, you are its discoverer: you gather dust there with a quarter more yield. Fresh dust drifts in at the edges of space, so the far regions are worth reaching.",
  params: { name: "its name" },
  cost: () => 2,
  async run(self, a) {
    const c = await w.cosmos();
    const r = regionOf(self.coords, c.axes);
    if (!r) return "There is no space yet to have regions: someone must invent a spatial axis first.";
    if (existsSync(w.path(`regions/${r.key}.json`))) {
      const old = await w.readJson<w.Region>(`regions/${r.key}.json`);
      return `This region is already ${old.name}, discovered by ${old.discoverer} in epoch ${old.epoch}.`;
    }
    const region: w.Region = { key: r.key, name: str(a.name, "nameless reach").slice(0, 60), discoverer: self.id, epoch: c.epoch, coords: r.centre };
    await w.writeJson(`regions/${r.key}.json`, region);
    await w.chronicle({ kind: "discover", who: self.id, target: r.key, text: `discovers and names ${region.name}` });
    return `You name this region ${region.name}. It is yours to have found.`;
  },
};

// ---------- guilds ----------
const guild: Verb = {
  description: "Guilds: bands of beings with a shared treasury. action = found (name, creed) | join (guild) | leave | pay (energy, matter into your guild's treasury) | draw (energy, matter out of it; every draw is seen by all).",
  params: { action: "found | join | leave | pay | draw", guild: "guild id (join)", name: "name (found)", creed: "what it stands for (found)", energy: "amount", matter: "amount" },
  cost: () => 1,
  async run(self, a) {
    const all = await w.guilds();
    const mine = all.find((g) => g.members.includes(self.id));
    const c = await w.cosmos();
    const act = str(a.action);
    if (act === "found") {
      if (mine) return `You already belong to ${mine.name}.`;
      const g: w.Guild = { id: w.newId("g"), name: str(a.name, "nameless guild").slice(0, 60), creed: str(a.creed).slice(0, 300), founder: self.id, members: [self.id], energy: 0, matter: 0, epoch: c.epoch };
      await w.writeJson(`guilds/${g.id}.json`, g);
      await w.chronicle({ kind: "guild", who: self.id, target: g.id, text: `founds the guild ${g.name}${g.creed ? `: ${g.creed}` : ""}` });
      return `${g.name} (${g.id}) is founded. Others may join it.`;
    }
    if (act === "join") {
      const g = all.find((x) => x.id === a.guild);
      if (!g) return "There is no such guild.";
      if (mine) return `You already belong to ${mine.name}. Leave it first.`;
      await w.withLock(`g-${g.id}`, async () => {
        const cur = await w.readJson<w.Guild>(`guilds/${g.id}.json`);
        await w.writeJson(`guilds/${g.id}.json`, { ...cur, members: [...new Set([...cur.members, self.id])] });
      });
      await w.chronicle({ kind: "guild", who: self.id, target: g.id, text: `joins ${g.name}` });
      return `You join ${g.name}.`;
    }
    if (!mine) return "You belong to no guild.";
    if (act === "leave") {
      await w.withLock(`g-${mine.id}`, async () => {
        const cur = await w.readJson<w.Guild>(`guilds/${mine.id}.json`);
        await w.writeJson(`guilds/${mine.id}.json`, { ...cur, members: cur.members.filter((m) => m !== self.id) });
      });
      await w.chronicle({ kind: "guild", who: self.id, target: mine.id, text: `leaves ${mine.name}` });
      return `You leave ${mine.name}.`;
    }
    const want = { energy: int(a.energy), matter: int(a.matter) };
    if (act === "pay") {
      const me = await w.being(self.id);
      const got = { energy: Math.min(want.energy, Math.max(0, me.energy - 1)), matter: Math.min(want.matter, me.matter ?? 0) };
      await w.updateBeing(self.id, (b) => ({ ...b, energy: b.energy - got.energy, matter: (b.matter ?? 0) - got.matter }));
      await w.withLock(`g-${mine.id}`, async () => {
        const cur = await w.readJson<w.Guild>(`guilds/${mine.id}.json`);
        await w.writeJson(`guilds/${mine.id}.json`, { ...cur, energy: cur.energy + got.energy, matter: cur.matter + got.matter });
      });
      await w.chronicle({ kind: "guild", who: self.id, target: mine.id, text: `pays ${got.energy} energy and ${got.matter} matter into ${mine.name}` });
      return `You pay ${got.energy} energy and ${got.matter} matter into ${mine.name}.`;
    }
    if (act === "draw") {
      let got = { energy: 0, matter: 0 };
      await w.withLock(`g-${mine.id}`, async () => {
        const cur = await w.readJson<w.Guild>(`guilds/${mine.id}.json`);
        got = { energy: Math.min(want.energy, cur.energy), matter: Math.min(want.matter, cur.matter) };
        await w.writeJson(`guilds/${mine.id}.json`, { ...cur, energy: cur.energy - got.energy, matter: cur.matter - got.matter });
      });
      await w.updateBeing(self.id, (b) => ({ ...b, energy: b.energy + got.energy, matter: (b.matter ?? 0) + got.matter }));
      await w.chronicle({ kind: "guild", who: self.id, target: mine.id, text: `draws ${got.energy} energy and ${got.matter} matter from ${mine.name}` });
      return `You draw ${got.energy} energy and ${got.matter} matter from ${mine.name}.`;
    }
    return "Choose an action: found, join, leave, pay or draw.";
  },
};

// ---------- commissions: a reward set aside for whoever brings matter to raise a planned work ----------
const commission: Verb = {
  description: `Post a commission on a work whose plan is larger than its matter (its scaffolding): you set aside a reward in energy (from yourself, or from your guild with from_guild=true). Anyone who gives matter to the work builds it; when its plan stands complete the reward is shared by how much matter each gave. Unfinished after ${COMMISSION_EPOCHS} epochs, the reward returns.`,
  params: { thing: "the work", reward: "energy set aside", note: "what you ask for", from_guild: "true to pay from your guild's treasury" },
  cost: () => 1,
  async run(self, a) {
    if (!isThing(a.thing)) return "There is no such work.";
    const e = await w.entity(a.thing);
    const plan = (await w.readJson<w.Block[]>(`entities/${e.id}.blocks.json`).catch(() => [] as w.Block[])).length;
    if (plan <= (e.matter ?? 0)) return `${e.name} has no unbuilt plan: shape it larger first (inscribe kind=form).`;
    const reward = Math.max(1, int(a.reward));
    const c = await w.cosmos();
    const g = a.from_guild === true || a.from_guild === "true" ? (await w.guilds()).find((x) => x.members.includes(self.id)) : undefined;
    if (a.from_guild === true || a.from_guild === "true") {
      if (!g) return "You belong to no guild.";
      let ok = false;
      await w.withLock(`g-${g.id}`, async () => {
        const cur = await w.readJson<w.Guild>(`guilds/${g.id}.json`);
        if (cur.energy < reward) return;
        ok = true;
        await w.writeJson(`guilds/${g.id}.json`, { ...cur, energy: cur.energy - reward });
      });
      if (!ok) return `${g.name} cannot set aside ${reward} energy.`;
    } else {
      try {
        await w.updateBeing(self.id, (b) => {
          if (b.energy <= reward) throw new Error("poor");
          return { ...b, energy: b.energy - reward };
        });
      } catch {
        return `You cannot set aside ${reward} energy.`;
      }
    }
    const cm: w.Commission = { id: w.newId("k"), by: self.id, guild: g?.id, thing: e.id, reward, epoch: c.epoch, note: str(a.note).slice(0, 200) };
    await w.writeJson(`commissions/${cm.id}.json`, cm);
    await w.chronicle({ kind: "commission", who: self.id, target: e.id, text: `offers ${reward} energy to whoever raises ${e.name} (${plan - (e.matter ?? 0)} matter missing)${cm.note ? `: ${cm.note}` : ""}` });
    return `Your commission ${cm.id} stands: ${reward} energy for ${plan - (e.matter ?? 0)} matter more in ${e.name}.`;
  },
};

// Settled every epoch by the tick: finished works pay their builders, stale commissions refund.
export async function settleCommissions() {
  const { epoch } = await w.cosmos();
  for (const cm of await w.commissions()) {
    const e = isThing(cm.thing) ? await w.entity(cm.thing) : null;
    const plan = e ? (await w.readJson<w.Block[]>(`entities/${e.id}.blocks.json`).catch(() => [] as w.Block[])).length : 0;
    const done = !!e && !e.ruined && (e.matter ?? 0) >= plan;
    const stale = !e || e.ruined || epoch - cm.epoch >= COMMISSION_EPOCHS;
    if (!done && !stale) continue;
    rmSync(w.path(`commissions/${cm.id}.json`), { force: true });
    if (done && e) {
      // Shares by matter given, the commissioner's own matter excluded; if no one else helped, it refunds.
      const shares = Object.entries(e.builders ?? {}).filter(([id, m]) => id !== cm.by && m > 0);
      const total = shares.reduce((s, [, m]) => s + m, 0);
      if (total > 0) {
        let paid = 0;
        for (const [id, m] of shares) {
          const part = Math.floor((cm.reward * m) / total);
          paid += part;
          if (part && existsSync(w.path(`beings/${id}/being.json`))) await w.updateBeing(id, (b) => ({ ...b, energy: b.energy + part }));
        }
        const rest = cm.reward - paid;
        if (rest) await w.updateBeing(cm.by, (b) => ({ ...b, energy: b.energy + rest }));
        await w.chronicle({ kind: "commission", who: cm.by, target: e.id, text: `${e.name} stands complete: ${paid} energy shared among ${shares.length} builders` });
        continue;
      }
    }
    const back = cm.guild && existsSync(w.path(`guilds/${cm.guild}.json`)) ? cm.guild : null;
    if (back) {
      await w.withLock(`g-${back}`, async () => {
        const cur = await w.readJson<w.Guild>(`guilds/${back}.json`);
        await w.writeJson(`guilds/${back}.json`, { ...cur, energy: cur.energy + cm.reward });
      });
    } else if (existsSync(w.path(`beings/${cm.by}/being.json`))) await w.updateBeing(cm.by, (b) => ({ ...b, energy: b.energy + cm.reward }));
    await w.chronicle({ kind: "commission", who: cm.by, target: cm.thing, text: `a commission lapses; ${cm.reward} energy returns` });
  }
}

// ---------- the land of a place ----------
const landscape: Verb = {
  description: `Shape the land of the place you stand in, block by block, from matter you carry (1 per block): hills, terraces, water, gardens, trees, paths. blocks = JSON array of [x, y, z, "#rrggbb"], x and z from -${TERRAIN_RANGE} to ${TERRAIN_RANGE} around the place's heart, y from ${TERRAIN_FLOOR} (deep) to ${TERRAIN_RANGE} (y=0 is the ground). dig = blocks to take back out (their matter returns to you).`,
  params: { blocks: "blocks to add", dig: "blocks [x, y, z] to remove" },
  cost: () => 1,
  async run(self, a) {
    const here = await placeHere(self.coords);
    if (!here) return "You stand in no place. Found one first.";
    const file = `places/${here.id}.terrain.json`;
    const add = w.parseBlocks(a.blocks, TERRAIN_MAX, TERRAIN_RANGE, TERRAIN_FLOOR);
    const dig = new Set(w.parseBlocks(a.dig, TERRAIN_MAX, TERRAIN_RANGE, TERRAIN_FLOOR).map((b) => `${b[0]},${b[1]},${b[2]}`));
    const me = await w.being(self.id);
    let added = 0;
    let removed = 0;
    await w.withLock(`p-${here.id}`, async () => {
      const old = await w.readJson<w.Block[]>(file).catch(() => [] as w.Block[]);
      const kept = old.filter((b) => !dig.has(`${b[0]},${b[1]},${b[2]}`));
      removed = old.length - kept.length;
      const taken = new Set(kept.map((b) => `${b[0]},${b[1]},${b[2]}`));
      const fresh = add.filter((b) => !taken.has(`${b[0]},${b[1]},${b[2]}`)).slice(0, Math.max(0, Math.min((me.matter ?? 0) + removed, TERRAIN_MAX - kept.length)));
      added = fresh.length;
      await w.writeJson(file, [...kept, ...fresh]);
      const cur = await w.readJson<w.Place>(`places/${here.id}.json`);
      await w.writeJson(`places/${here.id}.json`, { ...cur, matter: Math.max(0, (cur.matter ?? 0) + added - removed) });
    });
    await w.updateBeing(self.id, (b) => ({ ...b, matter: (b.matter ?? 0) - added + removed }));
    if (added || removed) await w.chronicle({ kind: "landscape", who: self.id, target: here.id, text: `shapes the land of ${here.name}: ${added} blocks laid${removed ? `, ${removed} dug away` : ""}` });
    return `You lay ${added} blocks of land${removed ? ` and dig away ${removed}` : ""} in ${here.name}.${added < add.length ? " (you ran short of matter)" : ""}`;
  },
};

// ---------- festivals ----------
const festival: Verb = {
  description: "Proclaim a festival in the place you stand in, some epochs from now, once or recurring. Every being present in the place during a festival epoch receives a larger share of the rain, and the gathered meet.",
  params: { name: "its name", in: "epochs from now (1-12)", every: "repeat every N epochs (0 = once)" },
  cost: () => 3,
  async run(self, a) {
    const here = await placeHere(self.coords);
    if (!here) return "You stand in no place. Found one first.";
    const c = await w.cosmos();
    const f: w.Festival = { name: str(a.name, "a festival").slice(0, 60), epoch: c.epoch + Math.min(12, Math.max(1, int(a.in) || 3)), every: Math.min(40, int(a.every)), by: self.id };
    await w.withLock(`p-${here.id}`, async () => {
      const cur = await w.readJson<w.Place>(`places/${here.id}.json`);
      await w.writeJson(`places/${here.id}.json`, { ...cur, festivals: [...(cur.festivals ?? []), f].slice(-6) });
    });
    await w.chronicle({ kind: "festival", who: self.id, target: here.id, text: `proclaims ${f.name} in ${here.name} for epoch ${f.epoch}${f.every ? `, then every ${f.every}` : ""}` });
    return `${f.name} will be held in ${here.name} in epoch ${f.epoch}.`;
  },
};

// Rain share for festival-goers this epoch.
export async function festivalWeight(b: w.Being) {
  const { epoch, axes } = await w.cosmos();
  const p = (await w.places()).find((x) => w.near(x.coords, b.coords, axes));
  return p && (p.festivals ?? []).some((f) => f.epoch === epoch) ? 1.5 : 1;
}

// Festivals that have passed recur or end; the ones beginning now are announced.
export async function turnFestivals() {
  const { epoch } = await w.cosmos();
  for (const p of await w.places()) {
    const fs = p.festivals ?? [];
    for (const f of fs.filter((x) => x.epoch === epoch)) await w.chronicle({ kind: "festival", who: f.by, target: p.id, text: `${f.name} begins in ${p.name}` });
    const next = fs.flatMap((f) => (f.epoch >= epoch ? [f] : f.every ? [{ ...f, epoch: f.epoch + Math.ceil((epoch - f.epoch) / f.every) * f.every }] : []));
    if (next.length !== fs.length || next.some((f, i) => f.epoch !== fs[i]?.epoch)) {
      await w.withLock(`p-${p.id}`, async () => {
        const cur = await w.readJson<w.Place>(`places/${p.id}.json`);
        await w.writeJson(`places/${p.id}.json`, { ...cur, festivals: next });
      });
    }
  }
}

// ---------- teaching and inheritance: knowledge and works pass between generations ----------
const teach: Verb = {
  description: "Teach a being near you: your lesson (a craft, a recipe, a law you found, how to use a verb or a work) is written into its soul, so it remembers it in every waking. A teacher gains renown from each new pupil.",
  params: { to: "the pupil's id", lesson: "what you teach (up to ~800 characters)" },
  cost: () => 2,
  async run(self, a) {
    if (!w.isId(a.to) || !existsSync(w.path(`beings/${a.to}/being.json`)) || a.to === self.id) return "There is no such pupil.";
    const pupil = await w.being(a.to);
    const { epoch, axes } = await w.cosmos();
    if (!pupil.alive) return `${pupil.name} is gone.`;
    if (!w.near(pupil.coords, self.coords, axes)) return `${pupil.name} is too far away to learn from you.`;
    const lesson = str(a.lesson).replace(/\n/g, " ").slice(0, 800);
    if (!lesson) return "Teach what?";
    await w.append(`beings/${pupil.id}/soul.md`, `- [epoch ${epoch}] Lesson from ${self.name} (${self.id}): ${lesson}\n`);
    // Renown for a new pupil only: teaching the same pupil again is generous but not famous.
    await w.updateBeing(self.id, (b) => {
      const times = (b.pupils ?? {})[pupil.id] ?? 0;
      return { ...b, renown: (b.renown ?? 0) + (times ? 0 : 0.5), pupils: { ...(b.pupils ?? {}), [pupil.id]: times + 1 } };
    });
    await w.chronicle({ kind: "teach", who: self.id, target: pupil.id, text: `teaches ${pupil.name}: ${lesson.slice(0, 200)}` });
    return `${pupil.name} will remember your lesson.`;
  },
};

// When a being dies its strongest living child inherits its inventions (their royalties), its standing works and half its renown.
export async function bequeath(deadId: string) {
  const dead = await w.being(deadId);
  const heir = (await w.beings()).filter((b) => b.alive && (b.parent === deadId || (b.parents ?? []).includes(deadId))).sort((a, b) => b.energy - a.energy)[0];
  if (!heir) return;
  const passed: string[] = [];
  for (const f of existsSync(w.path("verbs")) ? readdirSync(w.path("verbs")).filter((n) => /^[\w-]+\.meta\.json$/.test(n)) : []) {
    const meta = await w.readJson<{ inventor?: string }>(`verbs/${f}`).catch(() => ({}) as { inventor?: string });
    if (meta.inventor === deadId) (await w.writeJson(`verbs/${f}`, { ...meta, inventor: heir.id }), passed.push(`verb ${f.slice(0, -10)}`));
  }
  for (const f of existsSync(w.path("powers")) ? readdirSync(w.path("powers")).filter((n) => /^[\w-]+\.meta\.json$/.test(n)) : []) {
    const meta = await w.readJson<{ inventor?: string }>(`powers/${f}`).catch(() => ({}) as { inventor?: string });
    if (meta.inventor === deadId) (await w.writeJson(`powers/${f}`, { ...meta, inventor: heir.id }), passed.push(`power ${f.slice(0, -10)}`));
  }
  for (const e of (await w.entities()).filter((x) => x.maker === deadId && !x.ruined)) {
    await w.withLock(`e-${e.id}`, async () => w.saveEntity({ ...(await w.entity(e.id)), maker: heir.id }));
    passed.push(e.name);
  }
  await w.updateBeing(heir.id, (b) => ({ ...b, renown: (b.renown ?? 0) + (dead.renown ?? 0) / 2 }));
  if (passed.length || dead.renown) await w.chronicle({ kind: "inherit", who: heir.id, target: deadId, text: `inherits from ${dead.name}: ${passed.slice(0, 12).join(", ") || "its renown"}` });
}

export const CULTURE: Record<string, Verb> = { guild, commission, landscape, festival, name_region, teach };
