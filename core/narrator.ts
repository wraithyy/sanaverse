// Narrator: an observer outside the world tells the human watching what is happening and why it matters.
// It keeps the thread: each telling sees the previous ones, and every few epochs it writes a chapter.
import { appendFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as w from "./world";
import { canSpend, spend } from "./energy";
import { cliHome } from "./species";

const CHAPTER_EVERY = 10;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {}); // narrowed by typeof
const num = (v: unknown) => (typeof v === "number" ? v : 0);

async function names() {
  const m = new Map<string, string>();
  for (const b of await w.beings()) m.set(b.id, `${b.name} (${b.species}-kind${b.alive ? "" : ", faded"}${b.purpose ? `, lives for: ${b.purpose.slice(0, 80)}` : ""})`);
  for (const e of await w.entities()) m.set(e.id, `${e.monument ? "monument" : "thing"} "${e.name}" (purpose: ${(e.purpose ?? "?").slice(0, 80)}, energy ${e.energy})`);
  return m;
}

async function facts(fromEpoch: number, toEpoch: number, limit: number) {
  const c = await w.cosmos();
  const n = await names();
  const evs = (await w.tailLines<w.Event>("chronicle.jsonl", 1024 * 1024)).filter((e) => e.epoch >= fromEpoch && e.epoch <= toEpoch && e.kind !== "falter" && e.kind !== "wake").slice(-limit);
  const lines = evs.map((e) => `[${e.epoch}] ${e.kind}${e.who ? ` | ${n.get(e.who) ?? e.who}` : ""}${e.target ? ` -> ${n.get(String(e.target)) ?? String(e.target)}` : ""}${e.to ? ` -> ${n.get(String(e.to)) ?? String(e.to)}` : ""}: ${String(e.text ?? "").slice(0, 280)}`);
  const alive = (await w.beings()).filter((b) => b.alive);
  return `Epochs covered: ${fromEpoch === toEpoch ? fromEpoch : `${fromEpoch} to ${toEpoch}`}. Era now: ${c.era}.
Dimensions of reality (now): ${c.axes.map((a) => `${a.name} (${a.channel}${a.disabled ? ", broken" : ""}): ${a.description}`).join("; ") || "none yet, only the Point"}.
Living beings now: ${alive.length}. Standing things now: ${(await w.entities()).filter((e) => !e.ruined).length}.
Events:
${lines.join("\n") || "nothing happened"}`;
}

const PHYSICS = `How this universe works (for your understanding; explain it to the watcher when it helps):
AI beings wake one by one each epoch. They start in a single Point with no dimensions and invent reality: dimensions (axes), laws that run every epoch, verbs anyone can use, things with a purpose and a price. Energy is conserved: it falls as rain and moves between beings and things. Things decay unless tended; monuments grow with the energy many beings give them. Using someone's thing or verb pays its maker. Beings beget children and fade at zero energy.`;

const EPOCH_PROMPT = (language: string, previous: string, f: string) => `You are the narrator of a living universe that AI beings are inventing from nothing. A human watches it as art and wants to really understand it.
${PHYSICS}

Your previous tellings (keep the thread, do not repeat them):
${previous || "(this is the beginning)"}

In ${language}, write 4 to 8 sentences about the latest epoch:
- what happened and who did it (use names, and name the things, laws and verbs they made),
- why it matters: what changed in the world, what a new invention makes possible, who now depends on whom,
- the story so far: rivalries, alliances, purposes, rising and falling works.
Write for a curious person, vivid but exact. Never invent events that are not in the facts. Plain prose, no headings, no lists.
Tell the story only: never comment on the facts themselves, their format, labels, gaps or quality.
Keep words apart from deeds: a proposal, promise or plan in speech is not something that happened; only events like axiom, make, give, birth, death are deeds.

${f}`;

const CHAPTER_PROMPT = (language: string, previous: string, f: string, from: number, to: number) => `You are the chronicler of a living universe that AI beings are inventing from nothing.
${PHYSICS}

Earlier tellings:
${previous || "(none)"}

In ${language}, write a chapter (2 short paragraphs, max 220 words) titled with a fitting name, covering epochs ${from} to ${to}: how the world has changed, the key inventions and works, the beings who shaped it, and where the story seems to be heading. Never invent events, and never comment on the facts themselves, their format or quality. Start with the title on its own line, without markdown.

${f}`;

async function ask(prompt: string): Promise<string | null> {
  if (!(await canSpend("narrator"))) return null;
  const dir = await mkdtemp(join(tmpdir(), "cosmos-narrator-"));
  const home = cliHome("claude");
  try {
    const proc = Bun.spawn(["claude", "-p", prompt, "--output-format", "json", "--model", w.cfg.narrator.model, "--tools", ""], {
      cwd: dir, stdout: "pipe", stderr: "pipe", stdin: "ignore", env: home ? { ...process.env, HOME: home } : process.env,
    });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    const j = obj(JSON.parse(out));
    const u = obj(j.usage);
    await spend("narrator", num(u.input_tokens) + num(u.output_tokens) + num(u.cache_creation_input_tokens) + Math.round(num(u.cache_read_input_tokens) / 10));
    return !j.is_error && j.result ? String(j.result) : null;
  } catch {
    return null; // a silent narrator never stops the universe
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const write = (epoch: number, kind: "narration" | "chapter", text: string) =>
  appendFile(w.path("narration.jsonl"), JSON.stringify({ epoch, t: Date.now(), kind, text }) + "\n");

async function previous(n: number) {
  const all = w.parseLines<w.Event>(await w.readText("narration.jsonl"));
  return all.slice(-n).map((e) => `[epoch ${e.epoch}${e.kind === "chapter" ? ", chapter" : ""}] ${e.text}`).join("\n\n");
}

export async function narrate(epoch: number, mock: boolean) {
  const real = !mock || process.env.COSMOS_NARRATOR === "real";
  const lang = w.cfg.narrator.language;
  if (!real) {
    await write(epoch, "narration", `[mock narrator] Epoch ${epoch} in the era of ${(await w.cosmos()).era}. Run with COSMOS_NARRATOR=real to hear the real one.`);
    return;
  }
  const text = await ask(EPOCH_PROMPT(lang, await previous(3), await facts(epoch, epoch, 150)));
  if (text) await write(epoch, "narration", text);
  const eraChanged = (await w.events(epoch, 200)).some((e) => e.epoch === epoch && e.kind === "era");
  if (epoch % CHAPTER_EVERY === 0 || eraChanged) {
    const from = Math.max(0, epoch - CHAPTER_EVERY + 1);
    const chapter = await ask(CHAPTER_PROMPT(lang, await previous(6), await facts(from, epoch, 300), from, epoch));
    if (chapter) await write(epoch, "chapter", chapter);
  }
}
