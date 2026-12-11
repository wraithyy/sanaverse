// world-tick: the universe moves on its own between wakings. No tokens; laws, entropy and living things.
import { settleCommissions, turnFestivals } from "./culture";
import { runCustomPowers } from "./powers";
import { existsSync } from "node:fs";
import * as w from "./world";
import { runBeingCode } from "./run";
import { apply, parseOutcome, depositDust } from "./physics";
import { clearPowers, followHolders } from "./functions";

async function pool<T>(items: T[], k: number, fn: (x: T) => Promise<void>) {
  const q = [...items];
  await Promise.all(Array.from({ length: k }, async () => {
    for (let x = q.shift(); x !== undefined; x = q.shift()) await fn(x);
  }));
}

async function laws(epoch: number) {
  const c = await w.cosmos();
  // Laws act in order of invention: older physics acts first.
  for (const axis of c.axes.filter((a) => !a.disabled && existsSync(w.path(`axioms/${a.name}/rule.ts`)))) {
    const r = await runBeingCode(`axioms/${axis.name}/rule.ts`, [epoch]);
    if (r.ok) {
      const out = parseOutcome(r.value);
      await apply({ kind: "law", name: axis.name }, null, out.effects);
      if (out.say) await w.chronicle({ kind: "law", target: axis.name, text: out.say.slice(0, 300) });
      continue;
    }
    await w.updateCosmos((now) => ({ ...now, axes: now.axes.map((a) => (a.name === axis.name ? { ...a, disabled: true } : a)) }));
    await w.chronicle({ kind: "ruin", target: axis.name, text: `the law of ${axis.name} breaks: ${r.error.slice(0, 200)}` });
  }
}

// Entropy: every standing thing loses 1 energy; at zero it crumbles.
async function entropy() {
  for (const e of (await w.entities()).filter((x) => !x.ruined)) {
    const next = await w.withLock(`e-${e.id}`, async () => {
      const cur = await w.entity(e.id);
      const ruined = cur.energy - 1 <= 0;
      // A crumbling thing keeps its matter as rubble; rubble() returns it to the dust over epochs.
      const updated = { ...cur, energy: Math.max(0, cur.energy - 1), ruined };
      await w.saveEntity(updated);
      return updated;
    });
    if (next.ruined) await w.chronicle({ kind: "ruin", target: e.id, text: `${e.name} crumbles into rubble (${next.matter ?? 0} matter)` });
  }
}

// Rubble weathers: a fifth of it (at least 5) returns to the dust each epoch, so ruins linger a while.
async function rubble() {
  for (const e of (await w.entities()).filter((x) => x.ruined && (x.matter ?? 0) > 0)) {
    const freed = await w.withLock(`e-${e.id}`, async () => {
      const cur = await w.entity(e.id);
      if (!cur.ruined) return 0;
      const n = Math.min(cur.matter ?? 0, Math.max(5, Math.ceil((cur.matter ?? 0) * 0.2)));
      await w.saveEntity({ ...cur, matter: (cur.matter ?? 0) - n });
      return n;
    });
    await depositDust(e.coords, freed);
    if (freed >= (e.matter ?? 0)) await w.chronicle({ kind: "ruin", target: e.id, text: `the last rubble of ${e.name} returns to the dust` });
  }
}

async function living(epoch: number) {
  // ponytail: only the newest tick_max living things act each epoch; older ones lie dormant.
  const things = (await w.entities()).filter((x) => !x.disabled && !x.ruined && x.energy > 1 && x.handlers.includes("on_tick")).sort((a, b) => b.born - a.born).slice(0, w.cfg.world.tick_max);
  await pool(things, 4, async (e) => {
    const r = await runBeingCode(`entities/${e.id}.on_tick.ts`, [e, null, epoch]);
    if (r.ok) {
      const out = parseOutcome(r.value);
      await w.withLock(`e-${e.id}`, async () => {
        const cur = await w.entity(e.id);
        await w.saveEntity({ ...cur, energy: Math.max(0, cur.energy - 1) }); // each act of a living thing costs it
      });
      await apply({ kind: "thing", id: e.id }, null, out.effects);
      if (out.say) await w.chronicle({ kind: "speech", who: e.id, text: out.say.slice(0, 300) });
      return;
    }
    await w.withLock(`e-${e.id}`, async () => w.saveEntity({ ...(await w.entity(e.id)), disabled: true }));
    await w.chronicle({ kind: "ruin", target: e.id, text: `${e.name} falls still: ${r.error.slice(0, 200)}` });
  });
}

// Once space exists, big clouds slowly shed dust outward: the cosmic web spreads.
async function drift() {
  const c = await w.cosmos();
  const spatial = c.axes.filter((a) => !a.disabled && ["x", "y", "z"].includes(a.channel));
  if (!spatial.length) return;
  for (const cloud of (c.dust ?? []).filter((d) => d.amount > 400)) {
    if (Math.random() > 0.3) continue;
    const part = Math.floor(cloud.amount * 0.08);
    const coords = { ...cloud.coords };
    for (const a of spatial) coords[a.name] = Math.min(a.max, Math.max(a.min, w.coord(cloud.coords, a) + (Math.random() - 0.5) * (a.max - a.min) * 0.5));
    await w.updateCosmos((now) => ({ ...now, dust: (now.dust ?? []).map((d) => (d.id === cloud.id ? { ...d, amount: d.amount - part } : d)) }));
    await depositDust(coords, part);
  }
}

// Fresh dust condenses at the edges each epoch: matter never runs out, but new matter lies far from where beings live.
async function inflow() {
  const c = await w.cosmos();
  const alive = (await w.beings()).filter((b) => b.alive).length;
  const amount = Math.floor((w.cfg.world.matter_inflow ?? 0) + (w.cfg.world.matter_inflow_per_being ?? 0) * alive);
  const spatial = c.axes.filter((a) => !a.disabled && ["x", "y", "z"].includes(a.channel));
  const coords: Record<string, number> = {};
  for (const a of spatial) coords[a.name] = Math.random() < 0.5 ? a.min + (a.max - a.min) * Math.random() * 0.15 : a.max - (a.max - a.min) * Math.random() * 0.15;
  await depositDust(spatial.length ? coords : {}, amount);
}

// Renown fades a tenth each epoch: fame must be kept up by new admiration from many.
async function fade() {
  for (const b of (await w.beings()).filter((x) => (x.renown ?? 0) > 0)) await w.updateBeing(b.id, (cur) => ({ ...cur, renown: (cur.renown ?? 0) * 0.9 < 0.05 ? 0 : (cur.renown ?? 0) * 0.9 }));
}

export async function tick() {
  const { epoch } = await w.cosmos();
  await laws(epoch);
  await entropy();
  await rubble();
  await followHolders();
  await clearPowers();
  await living(epoch);
  await runCustomPowers(apply, parseOutcome);
  await drift();
  await inflow();
  await fade();
  await settleCommissions();
  await turnFestivals();
}
