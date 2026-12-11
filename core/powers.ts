// Powers beings invent: new behaviour of the world, written as code. A work wields one in its on_tick
// ({ power: "<name>" }) like a built-in power; then each epoch the power acts on every being near the work.
// The wielding fee (1 energy) goes to the power's inventor, so a useful power pays whoever thought of it.
import { existsSync, readdirSync } from "node:fs";
import * as w from "./world";
import { runBeingCode } from "./run";
import { POWERS } from "./functions";

const MAX_TARGETS = 6;
export type PowerMeta = { description: string; inventor?: string; born?: number };

export const isPowerName = (name: string) => /^[a-z][\w-]{1,23}$/.test(name) && !(name in POWERS) && !name.startsWith("ease");
export const customPowerExists = (name: string) => isPowerName(name) && existsSync(w.path(`powers/${name}.ts`));

export async function customPowers(): Promise<Record<string, PowerMeta>> {
  if (!existsSync(w.path("powers"))) return {};
  const out: Record<string, PowerMeta> = {};
  for (const f of readdirSync(w.path("powers")).filter((n) => /^[\w-]+\.ts$/.test(n))) {
    const name = f.slice(0, -3);
    out[name] = await w.readJson<PowerMeta>(`powers/${name}.meta.json`).catch(() => ({ description: `an invented power (${name})` }));
  }
  return out;
}

// Run by the tick after works have chosen their powers for the epoch.
export async function runCustomPowers(apply: (src: { kind: "thing"; id: string }, actor: string | null, effects: Record<string, unknown>[]) => Promise<string[]>, parse: (v: unknown) => { say: string; effects: Record<string, unknown>[] }) {
  const custom = await customPowers();
  if (!Object.keys(custom).length) return;
  const { axes } = await w.cosmos();
  const beings = (await w.beings()).filter((b) => b.alive);
  for (const e of (await w.entities()).filter((x) => !x.ruined && !x.disabled && (x.powers ?? []).some((p) => p in custom))) {
    const near = beings.filter((b) => w.near(e.coords, b.coords, axes)).slice(0, MAX_TARGETS);
    for (const p of (e.powers ?? []).filter((x) => x in custom)) {
      for (const b of near) {
        const r = await runBeingCode(`powers/${p}.ts`, [e, b]);
        if (!r.ok) {
          await w.chronicle({ kind: "ruin", target: p, text: `the power ${p} falters: ${r.error.slice(0, 200)}` });
          break;
        }
        const out = parse(r.value);
        // Effects come from the work; { do } needs a consenting user, so it is never run on a bystander's behalf.
        await apply({ kind: "thing", id: e.id }, null, out.effects.filter((x) => !("do" in x)));
        if (out.say) await w.chronicle({ kind: "speech", who: e.id, text: out.say.slice(0, 300) });
      }
    }
  }
}
