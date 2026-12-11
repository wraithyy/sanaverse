// Hidden evolution. Every being carries a genome it never sees: how costly its thinking is (metabolism), how
// much it manages in one waking (stamina), how long it lives (longevity), how well it gathers dust (forage),
// and its mind (a tier on its kind's model ladder). Children inherit the mean of their parents' genes with a
// small mutation, and a being may rise to a stronger mind by what it does. Selection is left to the world:
// beings with better genes live longer and are likelier to have children. Genomes live in STATE, which
// neither world files nor being code can read; only the watchers see them (observatory, STATE/evolution.jsonl).
import { existsSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import * as w from "./world";

const FILE = join(w.STATE, "evolution.json");
const LOG = join(w.STATE, "evolution.jsonl");

export type Genome = { mind: number; metabolism: number; stamina: number; longevity: number; forage: number };
type Store = Record<string, Genome>;

// Gene ranges: 1 is the founders' average; metabolism below 1 is better, the others above 1.
export const GENES: Record<Exclude<keyof Genome, "mind">, [number, number]> = { metabolism: [0.6, 1.5], stamina: [0.6, 1.5], longevity: [0.6, 1.5], forage: [0.6, 1.6] };
const MUTATION = 0.1;
const cfg = () => w.cfg.evolution;
const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));
const round = (v: number) => Math.round(v * 100) / 100;
const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

export async function genomes(): Promise<Store> {
  if (!existsSync(FILE)) return {};
  const raw = (await Bun.file(FILE).json().catch(() => ({}))) as Record<string, Genome | number>;
  // Older files kept only a tier per being.
  return Object.fromEntries(Object.entries(raw).map(([id, g]) => [id, typeof g === "number" ? { ...founder(), mind: g } : g]));
}
const save = (s: Store) => Bun.write(FILE, JSON.stringify(s, null, 2));

function founder(): Genome {
  const g = { mind: 0 } as Genome;
  for (const [k, r] of Object.entries(GENES) as [keyof typeof GENES, [number, number]][]) g[k] = round(clamp(1 + gauss() * MUTATION, r));
  return g;
}

// The genes a child is born with: the mean of its parents', each nudged by a mutation.
export function inherit(parents: Genome[]): Genome {
  const g = { mind: Math.max(0, ...parents.map((p) => p.mind)) } as Genome;
  for (const [k, r] of Object.entries(GENES) as [keyof typeof GENES, [number, number]][]) {
    const mean = parents.reduce((s, p) => s + p[k], 0) / parents.length;
    g[k] = round(clamp(mean * (1 + gauss() * MUTATION), r));
  }
  return g;
}

export async function genomeOf(id: string): Promise<Genome> {
  return (await genomes())[id] ?? { mind: 0, metabolism: 1, stamina: 1, longevity: 1, forage: 1 };
}

const ladder = (species: string) => cfg()?.ladder?.[species] ?? [w.cfg.species[species]?.model ?? ""];

// The model a being thinks with: its kind's ladder at its mind tier.
export async function modelFor(b: w.Being): Promise<string> {
  const steps = ladder(b.species);
  return steps[Math.min((await genomeOf(b.id)).mind, steps.length - 1)] ?? w.cfg.species[b.species]!.model;
}

// How heavily a model's tokens count against the subscription budget (stronger models use it up faster).
export const budgetWeight = (model: string) => cfg()?.budget_weight?.[model] ?? 1;

async function log(entry: Record<string, unknown>) {
  await appendFile(LOG, JSON.stringify({ t: Date.now(), ...entry }) + "\n");
}

// Run once an epoch by the orchestrator: give every new being its genome, and raise the deserving.
export async function evolve(epoch: number) {
  const c = cfg();
  if (!c?.enabled) return;
  const store = await genomes();
  const beings = await w.beings();
  const things = await w.entities();
  const top = (sp: string) => ladder(sp).length - 1;

  for (const b of beings.filter((x) => store[x.id] === undefined)) {
    const parentIds = [...new Set([...(b.parents ?? []), ...(b.parent ? [b.parent] : [])])];
    const parents = parentIds.map((p) => store[p]).filter((g): g is Genome => !!g);
    const g = parents.length ? inherit(parents) : founder();
    // A child of two kinds may be born with a stronger mind (hybrid vigour).
    const kinds = new Set(parentIds.map((p) => beings.find((x) => x.id === p)?.species).filter(Boolean));
    if (kinds.size > 1 && Math.random() < (c.hybrid_chance ?? 0.3)) g.mind += 1;
    g.mind = Math.min(g.mind, top(b.species));
    store[b.id] = g;
    // Longevity is lived out: the being's span is stretched or shortened once, at its first epoch.
    if (b.alive && b.lifespan !== undefined && g.longevity !== 1) {
      await w.updateBeing(b.id, (x) => ({ ...x, lifespan: x.born + Math.max(4, Math.round(((x.lifespan ?? x.born) - x.born) * g.longevity)) }));
    }
    await log({ epoch, kind: parents.length ? "born" : "founder", being: b.id, name: b.name, genome: g, model: ladder(b.species)[g.mind] });
  }

  // Rising in life: renown from others' admiration, standing works or a child, and enough age.
  const raised = () => beings.filter((x) => x.alive && (store[x.id]?.mind ?? 0) > 0).length;
  for (const b of beings.filter((x) => x.alive && (store[x.id]?.mind ?? 0) < top(x.species))) {
    if (raised() >= (c.max_ascended ?? 2)) break;
    const works = things.filter((e) => e.maker === b.id && !e.ruined).length;
    const child = beings.some((x) => x.parent === b.id || (x.parents ?? []).includes(b.id));
    const fit = (b.renown ?? 0) >= (c.renown ?? 3) && (works >= (c.works ?? 2) || child) && epoch - b.born >= (c.age ?? 8);
    if (!fit) continue;
    store[b.id] = { ...store[b.id]!, mind: store[b.id]!.mind + 1 };
    await log({ epoch, kind: "ascend", being: b.id, name: b.name, model: ladder(b.species)[store[b.id]!.mind], renown: b.renown, works, child });
  }
  await save(store);
}
