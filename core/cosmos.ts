// God CLI. whisper/omen go through an ignored inbox so they survive the rewind on start.
// Usage: bun core/cosmos.ts help
import { appendFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import * as w from "./world";
import { run } from "./orchestrator";
import { ERAS } from "./energy";
import { existsSync } from "node:fs";
import { join } from "node:path";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { epochs: { type: "string", default: "1000000" }, species: { type: "string" } },
});
const [cmd, ...rest] = positionals;
const SPECIES = ["claude", "codex", "gemini", "mock"];

switch (cmd) {
  case "genesis":
    await w.genesis();
    process.stdout.write(`A universe begins at ${w.WORLD}\n`);
    break;
  case "start": {
    const s = values.species;
    if (s && !SPECIES.includes(s)) throw new Error(`--species must be one of ${SPECIES.join(", ")}`);
    await run({ epochs: Number(values.epochs), speciesOverride: s as w.Species | undefined }); // validated against SPECIES above
    break;
  }
  case "stop":
    await w.writeText(".stop", "");
    process.stdout.write("The universe will hold its breath after this epoch.\n");
    break;
  case "status": {
    const c = await w.cosmos();
    const bs = await w.beings();
    process.stdout.write(`epoch ${c.epoch} | era ${c.era} | axes: ${c.axes.map((a) => a.name).join(", ") || "none"}\n`);
    for (const b of bs.filter((x) => x.alive)) process.stdout.write(`  ${b.id} ${b.name} (${b.species}, gen ${b.generation}) energy ${b.energy}\n`);
    process.stdout.write(`  dead: ${bs.filter((b) => !b.alive).length}\n`);
    break;
  }
  case "whisper": {
    const [id, ...words] = rest;
    if (!w.isId(id) || !words.length) throw new Error("usage: whisper <being-id> <text>");
    await appendFile(w.path(".inbox.jsonl"), JSON.stringify({ kind: "whisper", to: id, text: words.join(" ") }) + "\n");
    break;
  }
  case "omen":
    if (!rest.length) throw new Error("usage: omen <text>");
    await appendFile(w.path(".inbox.jsonl"), JSON.stringify({ kind: "omen", text: rest.join(" ") }) + "\n");
    break;
  case "narrate": {
    const n = Number(rest[0] ?? (await w.cosmos()).epoch);
    const { narrate } = await import("./narrator");
    await narrate(n, false);
    const last = w.parseLines<w.Event>(await w.readText("narration.jsonl")).filter((e) => e.epoch === n);
    process.stdout.write(last.map((e) => `[${e.kind}] ${e.text}`).join("\n\n") + "\n");
    break;
  }
  case "era": {
    const [era] = rest;
    if (!era || !ERAS.includes(era as (typeof ERAS)[number])) throw new Error(`usage: era <${ERAS.join("|")}>`); // checked against ERAS
    await appendFile(w.path(".inbox.jsonl"), JSON.stringify({ kind: "era", text: era }) + "\n");
    break;
  }
  case "fork": {
    const [name] = rest;
    if (!name || !/^[\w-]+$/.test(name)) throw new Error("usage: fork <name>");
    const dest = join(w.ROOT, "worlds", name);
    if (existsSync(dest)) throw new Error(`${dest} already exists`);
    Bun.spawnSync(["git", "clone", "-q", "--no-hardlinks", w.GITDIR, dest]);
    if (!existsSync(join(dest, "cosmos.json"))) throw new Error("fork failed");
    process.stdout.write(`Universe split. Run it with:\n  COSMOS_WORLD_DIR=./worlds/${name} COSMOS_PORT=7778 docker compose -p ${name} up -d\n`);
    break;
  }
  case "login": {
    const [species] = rest;
    const cmd = { claude: ["claude"], codex: ["codex", "login", "--device-auth"], gemini: ["gemini"] }[species ?? ""];
    if (!cmd) throw new Error("usage: login <claude|codex|gemini>  (credentials stay in the cosmos-auth docker volume)");
    const home = `/home/node/${species}`;
    const p = Bun.spawn(["./dc", "run", "--rm", "-it", "-e", `HOME=${home}`, "-e", `CODEX_HOME=${home}/.codex`, "--entrypoint", "sh", "cosmos", "-c", `mkdir -p ${home}/.codex && exec ${cmd.join(" ")}`], { cwd: w.ROOT, stdio: ["inherit", "inherit", "inherit"] });
    process.exit(await p.exited);
  }
  default:
    process.stdout.write(`commands:
  genesis                      create a new universe in $COSMOS_WORLD (default ./world)
  start [--epochs N] [--species mock]
  stop                         hold after the current epoch (resume with start)
  status
  whisper <being-id> <text>    a voice from nowhere in its next waking
  omen <text>                  a sign every being will notice
  narrate [epoch]              ask the real narrator about an epoch (spends claude tokens)
  era <${ERAS.join("|")}>
  fork <name>                  split the universe into ./worlds/<name>
  login <claude|codex|gemini>  log a species in, inside the container (gemini is disabled in cosmos.toml)
`);
}
