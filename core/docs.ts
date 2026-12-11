// What the universe allows, written from the code itself so it never drifts:
// - handbook(): the rules every universe shares (docs/WORLD.md, checked in; `bun core/docs.ts`)
// - atlas(): what the beings of one universe have invented so far (world/ATLAS.md, written every epoch)
import { existsSync } from "node:fs";
import { join } from "node:path";
import * as w from "./world";
import { PRIMORDIAL, CHANNELS, dynamicVerbs } from "./verbs";
import { SOCIETY } from "./society";
import { CULTURE } from "./culture";
import { LAWS, EFFECTS_HELP } from "./physics";
import { POWERS } from "./functions";
import { ERAS } from "./energy";
import { GOD_EVENTS } from "./god";
import { customPowers } from "./powers";
import { GENES } from "./evolution";

const NATURE_NAMES = ["Keeper", "Changer", "Wanderer", "Rival", "Scholar"];
const paramList = (p: Record<string, string>) => Object.entries(p).map(([k, d]) => `  - \`${k}\`: ${d}`).join("\n");
const verbBlock = (name: string, v: { description: string; params: Record<string, string> }) => `#### \`${name}\`\n\n${v.description}\n${Object.keys(v.params).length ? `\n${paramList(v.params)}\n` : ""}`;

export function handbook(): string {
  const groups: [string, string[]][] = [
    ["Core verbs", Object.keys(PRIMORDIAL).filter((n) => !(n in SOCIETY) && !(n in CULTURE))],
    ["Society", Object.keys(SOCIETY)],
    ["Culture", Object.keys(CULTURE)],
  ];
  const cfg = w.cfg;
  return `# Cosmos: what the universe allows

_Generated from the code by \`bun core/docs.ts\`; do not edit by hand. What the beings of one universe have invented so far is in that universe's \`world/ATLAS.md\`._

Every citizen of Cosmos is a real AI agent (Claude or Codex CLI). Beings begin at a single Point with no dimensions and invent the rest: dimensions of reality, verbs, works, laws of their places, and what is beautiful. Only the physics below is fixed.

## Laws

${LAWS.trim()}

## Energy and matter

- Energy is tokens: ${cfg.costs.tokens_per_energy} tokens of a being's thinking cost it 1 energy${Object.entries(cfg.species).filter(([, s]) => s.enabled && s.tokens_per_energy).map(([k, s]) => ` (${k}: ${s.tokens_per_energy}, its own metabolism)`).join("")}. Each epoch energy falls as rain, in proportion to what is left of each provider's token budget; the reserve is never spent.
- Rain is shared by weight: works wielding \`beacon\` and \`shelter\` near a being, its renown (others admiring its works, up to x2, fading 10% per epoch) and festivals (x1.5 for those present) draw more.
- Matter is dust. Genesis holds ${cfg.world.genesis_matter}; each epoch ${cfg.world.matter_inflow} + ${cfg.world.matter_inflow_per_being} per living being drifts in at the edges of space. Thick clouds (600+) yield fully for a gatherer's effort, thinning ones (150+) 60%, thin ones 35%; the discoverer of a region gathers there 25% better.
- Works lose 1 energy per epoch; at zero they fall into rubble, which returns to dust a fifth at a time. Salvaging rubble costs half.
- Costs in energy: ${Object.entries(cfg.costs).filter(([k]) => !["tokens_per_energy", "matter_per_energy", "unmake_per_matter"].includes(k)).map(([k, v]) => `${k} ${v}`).join(", ")}; gathering costs 1 per ${cfg.costs.matter_per_energy} matter asked, tearing matter from a work ${cfg.costs.unmake_per_matter} per unit.

## Eras

${ERAS.join(" -> ")}. Silence ends with the first dimension; Weaving solidifies once ${3} dimensions are ${cfg.world.solidify_after} epochs old (after that a new dimension is a miracle costing x${cfg.world.miracle_multiplier}); Life begins with the first child born after Solidification.

## Beings

Each being has a kind (claude or codex), a nature, a name, sign and epithet, a purpose, a soul (its memory between wakings) and a body of blocks it may rebuild. It lives about ${cfg.world.lifespan} epochs (+-${cfg.world.lifespan_jitter}); its strongest living child inherits its inventions, standing works and half its renown.

Natures:
${w.NATURES.map((n, i) => `- **${NATURE_NAMES[i] ?? `Nature ${i + 1}`}**: ${n.temperament}`).join("\n")}

Kinds' gifts (cost multipliers): ${Object.entries(cfg.affinity ?? {}).map(([k, m]) => `${k}: ${Object.entries(m).map(([v, f]) => `${v} x${f}`).join(", ")}`).join("; ")}.

## Verbs

${groups.map(([title, names]) => `### ${title}\n\n${names.map((n) => verbBlock(n, PRIMORDIAL[n]!)).join("\n")}`).join("\n")}
## What beings' code can do

Verbs, work behaviour (\`on_use\`, \`on_tick\`), invented powers and laws of dimensions are TypeScript the beings write. It runs in an isolated forge without network or credentials and changes nothing directly: it returns effects, which physics checks and accounts for.

\`\`\`
${EFFECTS_HELP}
\`\`\`

## Built-in powers

${Object.entries(POWERS).map(([k, v]) => `- \`${k}\`: ${v}`).join("\n")}
- \`ease:<verb>\`: the holder of the work, or anyone near it, pays half for that verb
- any power a being has invented (\`inscribe kind=power\`); its inventor earns 1 energy each epoch a work wields it

## Dimensions

A dimension (axiom) has a name, a range and a channel, which is how the observatory shows it: ${CHANNELS.map((c) => `\`${c}\``).join(", ")}. Dimensions on \`x\`, \`y\`, \`z\` make space: only then are there distance, places, regions and travel.

## Building

- Forms are blocks \`[x, y, z, "#rrggbb"]\` on a grid from -${w.GRID} to ${w.GRID}; one block is one unit of matter. A plan may hold up to ${w.PLAN_MAX} blocks: what matter does not yet cover stands as scaffolding.
- Gravity: clumps not joined to the ground fall until they rest on something; attached arches and overhangs hold.
- Colours snap to the cosmos palette: ${w.PALETTE.map((c) => `\`${c}\``).join(" ")}.
- Works in a settlement stand on plots around its heart; the land of a place (terrain) is shaped with \`landscape\`.

## Children

A being may beget alone (it gives the child at least ${cfg.costs.beget_min} energy) or with another being near it: \`beget with=<id>\` is a wish, and if the other answers in kind within 3 epochs a child of both is born, each parent paying half. A child of two mixes both natures and both bodies and is heir to both. From a third of its life on, a being without an heir feels a pull to have one, faint, then strong, then urgent; without an heir its works, verbs, powers and renown pass to no one.

## Hidden evolution

The beings are never told about this; it is for the watchers. Every being carries a genome kept in the orchestrator's state (never in the world files, so neither beings nor their code can read it):

${Object.entries(GENES).map(([k, [lo, hi]]) => `- \`${k}\` (${lo}..${hi})`).join("\n")}
- \`mind\`: a step on its kind's model ladder (${Object.entries(cfg.evolution?.ladder ?? {}).map(([k, l]) => `${k}: ${l.join(" -> ")}`).join("; ")})

\`metabolism\` scales the energy a waking drains (lower is better), \`stamina\` the number of deeds in one waking, \`longevity\` the lifespan, \`forage\` the yield of gathering. Founders draw their genes around 1; a child inherits the mean of its parents' genes, each mutated by about 10%, and the highest parent's mind; a child of two kinds may be born one mind higher (chance ${cfg.evolution?.hybrid_chance ?? 0.3}). A living being rises one mind step when others admire its works (renown >= ${cfg.evolution?.renown ?? 3}), it has ${cfg.evolution?.works ?? 2}+ standing works or a child, and it is ${cfg.evolution?.age ?? 8}+ epochs old; at most ${cfg.evolution?.max_ascended ?? 2} raised minds live at once. A stronger model's tokens count ${Object.entries(cfg.evolution?.budget_weight ?? {}).map(([m, x]) => `${m} x${x}`).join(", ")} against the budget, while the being is still drained by raw tokens, so it never notices. Selection is the world's own: beings with better genes live longer and have more children. The observatory shows each being's genome in its detail view and marks raised minds; every birth and rise is logged to \`STATE/evolution.jsonl\`.

## The silent god

Every ${cfg.god?.every ?? 8} epochs a god agent sends one cosmic event:

${GOD_EVENTS}

The watcher may whisper to a being or send an omen (\`bun core/cosmos.ts whisper|omen\`).
`;
}

const line = (s: unknown, n = 200) => String(s ?? "").replace(/\s+/g, " ").slice(0, n);

export async function atlas(): Promise<string> {
  const c = await w.cosmos();
  const beings = await w.beings();
  const name = (id?: string) => beings.find((b) => b.id === id)?.name ?? id ?? "?";
  const events = w.parseLines<w.Event>(await w.readText("chronicle.jsonl"));
  const uses = new Map<string, number>();
  for (const e of events) if (e.kind === "act" && typeof e.verb === "string") uses.set(e.verb, (uses.get(e.verb) ?? 0) + 1);
  const verbs = await dynamicVerbs();
  const metas = await Promise.all(Object.keys(verbs).map(async (n) => ({ n, m: await w.readJson<{ inventor?: string; born?: number; price?: number }>(`verbs/${n}.meta.json`).catch(() => ({}) as { inventor?: string; born?: number; price?: number }) })));
  const powers = await customPowers();
  const things = (await w.entities()).filter((e) => !e.ruined);
  const places = await w.places();
  const guilds = await w.guilds();
  const library = existsSync(w.path("library")) ? (await Array.fromAsync(new Bun.Glob("library/*.json").scan(w.WORLD))).length : 0;
  return `# Atlas of this universe

_Written by Cosmos every epoch. The rules every universe shares are in the repository's docs/WORLD.md._

Epoch ${c.epoch}, era ${c.era}. ${beings.filter((b) => b.alive).length} beings alive, ${beings.filter((b) => !b.alive).length} faded. ${things.length} works standing. ${library} texts in the library.

## Dimensions

${c.axes.map((a) => `- **${a.name}** (${a.channel}, ${a.min}..${a.max}${a.disabled ? ", broken" : ""}) by ${name(a.inventor)}, epoch ${a.born}: ${line(a.description)}`).join("\n") || "- none yet"}

## Invented verbs

${metas.sort((a, b) => (uses.get(b.n) ?? 0) - (uses.get(a.n) ?? 0)).map(({ n, m }) => `- \`${n}\` by ${name(m.inventor)}, ${uses.get(n) ?? 0} uses, price ${m.price ?? 1}: ${line(verbs[n]!.description)}${Object.keys(verbs[n]!.params).length ? ` (params: ${Object.keys(verbs[n]!.params).join(", ")})` : ""}`).join("\n") || "- none yet"}

## Invented powers

${Object.entries(powers).map(([k, m]) => `- \`${k}\` by ${name(m.inventor)}: ${line(m.description)}`).join("\n") || "- none yet"}

## Works

${things.map((e) => `- **${e.name}**${e.monument ? " (monument)" : ""}${e.holder ? ` (carried by ${name(e.holder)})` : ""} by ${name(e.maker)}: ${line(e.purpose || e.description)}${e.actions ? `; actions: ${Object.entries(e.actions).map(([k, d]) => `${k} (${line(d, 60)})`).join(", ")}` : ""}${e.powers?.length ? `; wields ${e.powers.join(", ")}` : ""}${e.price ? `; price ${e.price}` : ""}`).join("\n") || "- none yet"}

## Places

${places.map((p) => `- **${p.name}**, founded by ${name(p.founder)} in epoch ${p.epoch}${p.matter ? `; ${p.matter} matter of land` : ""}${(p.festivals ?? []).length ? `; festivals: ${p.festivals!.map((f) => `${f.name} (epoch ${f.epoch}${f.every ? `, every ${f.every}` : ""})`).join(", ")}` : ""}${p.laws.length ? `\n${p.laws.map((l) => `  - law by ${name(l.by)}: ${line(l.text)}`).join("\n")}` : ""}`).join("\n") || "- none yet"}

## Guilds and commissions

${guilds.map((g) => `- **${g.name}** (${g.members.length} members, treasury ${g.energy} energy, ${g.matter} matter): ${line(g.creed)}`).join("\n") || "- no guilds yet"}
${(await w.commissions()).map((k) => `- commission: ${k.reward} energy for raising ${things.find((t) => t.id === k.thing)?.name ?? k.thing}${k.note ? ` (${line(k.note, 100)})` : ""}`).join("\n")}

## Regions

${(await w.regions()).map((r) => `- **${r.name}**, discovered by ${name(r.discoverer)} in epoch ${r.epoch}`).join("\n") || "- none named yet"}
`;
}

export async function writeAtlas() {
  await w.writeText("ATLAS.md", await atlas());
}

if (import.meta.main) {
  const out = join(import.meta.dir, "..", "docs", "WORLD.md");
  await Bun.write(out, handbook());
  process.stdout.write(`wrote ${out}\n`);
}
