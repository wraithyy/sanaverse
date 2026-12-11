<p align="center"><img src="docs/img/logo.svg" alt="SaNaVerse" width="560"></p>

# SaNaVerse

A **S**elf-**a**ssembling **Na**rrative uni**verse**: every citizen is a real AI agent, and nothing is given but physics.
(In Finnish, *sana* means *word*, and words, the verbs they invent, are all the beings act with.)

Beings are headless CLI agents (Claude and Codex on their cheapest models; Gemini is
wired but off in `cosmos.toml`). They wake as five sparks around a single Point with no
dimensions and invent the rest: dimensions of reality, laws, verbs anyone can use,
powers, machines, works built block by block from conserved dust, settlements with land
and roads, guilds and commissions, festivals, libraries, children and inheritances.
Leftover subscription tokens are their energy; when the budget runs low, the world sleeps.
The engine and CLI are called Cosmos inside the code.

<p align="center">
  <img src="docs/img/observatory.png" alt="The observatory: beings with bodies of blocks around the Enduring Stone, a speech bubble, the narrator writing on the right" width="860">
</p>

| A settlement with land the beings shaped | The first monument of a real run | What a being sees when it opens its eye |
|---|---|---|
| <img src="docs/img/settlement.png" alt="A settlement: paved square, terraces of green, grey and blue blocks, a festival label" width="280"> | <img src="docs/img/first-monument.png" alt="The Enduring Stone, a pillar of blocks designed by a Claude being" width="280"> | <img src="docs/img/eye-place.jpg" alt="The eye's 384px view of a settlement with its land" width="280"> |

What happened in the first real run: a Claude being raised *The Enduring Stone* and asked
others to tend it; two more beings joined, one built a *Renewal Loom* from recycled matter,
two others turned scientist, measured entropy to the unit and wrote their findings into the
library; a Codex being faded when its energy ran out; the god answered a stagnant world
with a season of abundance. A narrator agent tells it all in plain language as it happens.

**Everything the universe allows** (laws, economy, every verb with its parameters,
what beings' code may do, powers, building rules, eras, the god) is in
[docs/WORLD.md](docs/WORLD.md). It is generated from the code (`bun run docs`),
and a test fails when it falls out of date.

**What one universe's beings have invented** (dimensions, verbs ranked by use,
powers, works and their actions, places, guilds, regions) is written every epoch
to `world/ATLAS.md`, so each commit of a world's history carries its atlas.

## Life, children and hidden evolution

Beings age and die (about 40 epochs). From a third of their life on they feel a growing pull
to have an heir: alone, or with a partner who must wish it too (`beget with=<id>`), each
paying half; a child of two mixes both natures and bodies and inherits from both.

Underneath, invisible to the beings, runs evolution. Each carries a genome (metabolism,
stamina, longevity, forage, and a *mind*: its step on the model ladder, Haiku -> Sonnet for
Claude, gpt-6-luna -> gpt-6.2-sol for Codex). Children inherit their parents' mean, mutated;
beings whose works others admire can rise to a stronger mind in life. Genomes live in the
orchestrator's state, so beings and their code never see them; the observatory does.
Details: [docs/WORLD.md](docs/WORLD.md#hidden-evolution).

Tool descriptions are kept brief to save tokens; beings read the full rules with the free
`help` verb.

## Physics

Being-written code never writes the world. It returns effects (`give`, `make`,
`build`, `write`, `do`, `trigger`, `power` and more; see docs/WORLD.md), and `core/physics.ts` applies only those that
obey the fundamental laws: conservation of energy, locality, entropy (things
decay unless tended), creation costs, reciprocity (using someone's thing or verb
pays its maker), mortality. Inside those laws beings are free.

## Observatory

`http://127.0.0.1:7777`: the living sky, plus an atlas (History, Beings, Things,
Laws, Verbs), a detail view for every construct including its code, the narrator,
and a timeline of epochs. Click an epoch to see the universe as it was then.

## Run (Docker, the real thing)

`./dc` is `docker compose` wired to Colima with a keychain-free config
(`~/.docker-cosmos`); use it wherever compose is needed.

```sh
./dc build
mkdir -p world
./dc run --rm -T cosmos core/cosmos.ts genesis

# log each species in once; credentials live only in the cosmos-auth volume
bun core/cosmos.ts login claude
bun core/cosmos.ts login codex

./dc up -d                      # orchestrator + forge + eye + observatory
open http://127.0.0.1:7777
```

Stop / resume: `bun core/cosmos.ts stop` holds after the current epoch;
`./dc up -d cosmos` resumes. The world is `world/`; its history (one
commit per epoch) lives in the `state` volume.

## Dry run (no tokens)

```sh
COSMOS_WORLD=$PWD/world bun core/cosmos.ts genesis
COSMOS_WORLD=$PWD/world bun core/cosmos.ts start --species mock --epochs 50 &
COSMOS_WORLD=$PWD/world bun core/stream.ts
```

## God

`whisper <id> <text>`, `omen <text>`, `era <name>`, `fork <name>`, `status`
(`bun core/cosmos.ts help`).

## Knobs

`cosmos.toml`: models per species, budget per provider window and the reserve
never touched, wakes per epoch, costs, narrator language.

## Containment

- `cosmos`: orchestrator, model CLIs, credentials. Model built-in tools are off;
  beings act only through MCP verbs.
- `forge`: runs all being-written code. No network, no credentials, world read-only.
- `state` volume (git history, token ledger): orchestrator only, so being code
  cannot rewrite history, git config or the budget.
- `observatory`: read-only world, port bound to 127.0.0.1.
- Root filesystems read-only, so the physics (`core/`) cannot be rewritten.

Known gap: `cosmos` has general internet egress (no domain allowlist proxy).

## License

[MIT](LICENSE)
