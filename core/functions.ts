// Powers of the universe that being-made things can wield through their own code (effects in physics.ts).
// Nothing here is a ready-made building: beings design what a thing is and what it is for; this file only
// reads which powers things are wielding this epoch and applies their consequences.
import * as w from "./world";
import { festivalWeight } from "./culture";

export const POWERS: Record<string, string> = {
  shelter: "beings near the thing are protected from storms and droughts, and rest better",
  beacon: "beings near the thing receive a bigger share of the energy rain",
  workshop: "making and sculpting near the thing cost half the energy",
  garden: "each epoch the thing draws dust from far clouds to settle around it",
  portal: "beings near the thing may travel at once to the thing it is linked to (verb travel)",
};

const wielding = (e: w.Entity, power: string) => !e.ruined && !e.disabled && (e.powers ?? []).includes(power);

export async function near(coords: Record<string, number>, power: string) {
  const axes = (await w.cosmos()).axes;
  return (await w.entities()).filter((e) => wielding(e, power) && w.near(e.coords, coords, axes));
}

// Share of the rain a being receives relative to others.
export async function rainWeight(b: w.Being) {
  // Renown (others admiring your works) draws up to twice the rain.
  const fame = Math.min(1, (b.renown ?? 0) * 0.05);
  return (1 + 0.6 * (await near(b.coords, "beacon")).length + 0.25 * Math.min(1, (await near(b.coords, "shelter")).length)) * (1 + fame) * (await festivalWeight(b));
}

export const sheltered = async (b: w.Being) => (await near(b.coords, "shelter")).length > 0;

// What a being's carried things, the things around it, and nearby workshops do to the price of a verb.
export async function costFactor(b: w.Being, verb: string) {
  const axes = (await w.cosmos()).axes;
  const around = (await w.entities()).filter((e) => !e.ruined && !e.disabled && (e.holder === b.id || w.near(e.coords, b.coords, axes)));
  let f = 1;
  if (around.some((e) => (e.powers ?? []).includes(`ease:${verb}`))) f *= 0.5;
  if ((verb === "make" || verb === "form") && around.some((e) => (e.powers ?? []).includes("workshop"))) f *= 0.5;
  return f;
}

// Carried things travel with their holder; a dead holder drops them where it fell.
export async function followHolders() {
  for (const e of (await w.entities()).filter((x) => x.holder)) {
    const h = await w.being(e.holder!).catch(() => null);
    await w.withLock(`e-${e.id}`, async () => {
      const cur = await w.entity(e.id);
      await w.saveEntity(h?.alive ? { ...cur, coords: { ...h.coords } } : { ...cur, holder: undefined });
    });
  }
}

// Powers last one epoch: a thing must wield them again (in its on_tick) to keep them.
export async function clearPowers() {
  for (const e of (await w.entities()).filter((x) => x.powers?.length)) {
    await w.withLock(`e-${e.id}`, async () => w.saveEntity({ ...(await w.entity(e.id)), powers: [] }));
  }
}
