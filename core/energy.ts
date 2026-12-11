// Governor (real token budget -> in-world energy) and era physics. Pure functions are tested in core.test.ts.
import { appendFile } from "node:fs/promises";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import * as w from "./world";
import { rainWeight } from "./functions";

export type Budget = { window_hours: number; tokens_per_window: number; reserve: number };
export type LedgerRow = { t: number; species: string; tokens: number };

export const ERAS = ["Silence", "Weaving", "Solidification", "Life"] as const;

export function available(b: Budget, spent: number) {
  return Math.max(0, b.tokens_per_window * (1 - b.reserve) - spent);
}

// Energy rains down in proportion to how much of the window's budget is still unspent.
export function seed(b: Budget, spent: number, seedPerEpoch: number) {
  const limit = b.tokens_per_window * (1 - b.reserve);
  return limit <= 0 ? 0 : Math.round((seedPerEpoch * available(b, spent)) / limit);
}

export function spentInWindow(rows: LedgerRow[], species: string, windowHours: number, now: number) {
  const since = now - windowHours * 3600_000;
  return rows.filter((r) => r.species === species && r.t >= since).reduce((s, r) => s + r.tokens, 0);
}

export function axiomCost(era: string, base: number, miracleMultiplier: number) {
  return era === "Solidification" || era === "Life" ? base * miracleMultiplier : base;
}

export type EraInput = { era: string; epoch: number; eraSince: number; axes: w.Axis[]; beings: w.Being[] };

export function nextEra(s: EraInput, solidifyAfter: number): string {
  const live = s.axes.filter((a) => !a.disabled);
  if (s.era === "Silence" && live.length > 0) return "Weaving";
  if (s.era === "Weaving" && live.filter((a) => s.epoch - a.born >= solidifyAfter).length >= 3) return "Solidification";
  if (s.era === "Solidification" && s.beings.some((b) => b.alive && b.born > s.eraSince && b.generation > 0)) return "Life";
  return s.era;
}

// --- side-effecting part (ledger lives in STATE: being code cannot erase real spending) ---

const LEDGER = join(w.STATE, "ledger.jsonl");
const species_ = (s: string) => (s === "narrator" ? "claude" : s);
export const budgetFor = (species: string): Budget | undefined => w.cfg.budget[species_(species)];

async function ledger(): Promise<LedgerRow[]> {
  return existsSync(LEDGER) ? w.parseLines<LedgerRow>(await Bun.file(LEDGER).text()) : [];
}

export async function spend(species: string, tokens: number) {
  if (tokens <= 0) return;
  mkdirSync(w.STATE, { recursive: true });
  await appendFile(LEDGER, JSON.stringify({ t: Date.now(), species: species_(species), tokens }) + "\n");
}

export async function pruneLedger() {
  const keepMs = Math.max(...Object.values(w.cfg.budget).map((b) => b.window_hours)) * 3600_000;
  const rows = (await ledger()).filter((r) => r.t >= Date.now() - keepMs);
  if (existsSync(LEDGER)) await Bun.write(LEDGER, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
}

export async function canSpend(species: string) {
  const b = budgetFor(species);
  if (!b || species === "mock") return true;
  return available(b, spentInWindow(await ledger(), species_(species), b.window_hours, Date.now())) > 0;
}

// Energy is a shared pool per epoch, split among the living: more beings means thinner rain.
export async function seedEnergy() {
  const rows = await ledger();
  const alive = (await w.beings()).filter((x) => x.alive);
  // The rain is shared by weight: beacons draw it toward those near them, shelters let one rest.
  const weight = new Map<string, number>();
  for (const b of alive) weight.set(b.id, await rainWeight(b));
  const bySpecies = new Map<string, number>();
  for (const b of alive) bySpecies.set(b.species, (bySpecies.get(b.species) ?? 0) + weight.get(b.id)!);
  for (const b of alive) {
    const budget = budgetFor(b.species);
    const pool = budget ? seed(budget, spentInWindow(rows, b.species, budget.window_hours, Date.now()), w.cfg.world.seed_per_epoch) : w.cfg.world.seed_per_epoch;
    const gift = Math.floor((pool * weight.get(b.id)!) / (bySpecies.get(b.species) ?? 1));
    if (gift > 0) await w.updateBeing(b.id, (x) => ({ ...x, energy: x.energy + gift }));
  }
}

export async function advanceEra() {
  const c = await w.cosmos();
  const era = nextEra({ ...c, beings: await w.beings() }, w.cfg.world.solidify_after);
  if (era === c.era) return;
  await w.updateCosmos((now) => ({ ...now, era, eraSince: now.epoch }));
  await w.chronicle({ kind: "era", text: `The era of ${c.era} ends. The era of ${era} begins.` });
}
