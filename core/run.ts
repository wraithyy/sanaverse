// Executes being-written code (verbs, axiom rules, handlers). With COSMOS_FORGE_URL set it is sent
// to the forge container (no network, no credentials); otherwise a local bun subprocess with timeout.
import { cfg, path } from "./world";

export type RunResult = { ok: true; value: unknown } | { ok: false; error: string };

export async function runBeingCode(file: string, input: unknown[], exportName = "default"): Promise<RunResult> {
  const forge = process.env.COSMOS_FORGE_URL;
  // Fail closed: where credentials live, being code may only run in the forge.
  if (!forge && process.env.COSMOS_REQUIRE_FORGE) return { ok: false, error: "the forge is cold (COSMOS_FORGE_URL missing)" };
  if (forge) {
    // A file written a moment ago by the orchestrator can still look empty through the forge's shared mount
    // (Colima's file sharing caches); a parse error of that kind is retried before it counts against the being.
    for (let attempt = 0; ; attempt++) {
      let r: RunResult;
      try {
        const res = await fetch(`${forge}/run`, { method: "POST", body: JSON.stringify({ file, input, exportName }) });
        r = (await res.json()) as RunResult; // forge returns the RunResult shape it got from runLocal
      } catch (e) {
        return { ok: false, error: `forge unreachable: ${String(e)}` };
      }
      if (r.ok || attempt >= 3 || !/Unexpected end of file/.test(r.error)) return r;
      await Bun.sleep(400 * (attempt + 1));
    }
  }
  return runLocal(file, input, exportName);
}

export async function runLocal(file: string, input: unknown[], exportName: string): Promise<RunResult> {
  const proc = Bun.spawn(["bun", import.meta.path, path(file), exportName], {
    stdin: new Blob([JSON.stringify(input)]),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, COSMOS_FORGE_URL: "" },
  });
  const timer = setTimeout(() => proc.kill(), cfg.world.code_timeout_ms);
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  clearTimeout(timer);
  await proc.exited;
  if (proc.signalCode) return { ok: false, error: `timed out after ${cfg.world.code_timeout_ms}ms` };
  const last = out.trim().split("\n").at(-1) ?? "";
  try {
    return JSON.parse(last) as RunResult; // child below always prints a RunResult as its last line
  } catch {
    return { ok: false, error: (err || out).trim().slice(-600) || "no output" };
  }
}

if (import.meta.main) {
  const [file, exportName = "default"] = process.argv.slice(2);
  const input = JSON.parse(await Bun.stdin.text()) as unknown[];
  try {
    const mod = (await import(file!)) as Record<string, unknown>;
    const exp = mod[exportName];
    const w = await import("./world");
    // Being code sees the world read-only; it changes things only by returning effects (core/physics.ts).
    const world = Object.freeze({ cosmos: w.cosmos, beings: w.beings, being: w.being, entities: w.entities, entity: w.entity, events: w.events });
    const value = typeof exp === "function" ? await exp(world, ...input) : exp;
    process.stdout.write(JSON.stringify({ ok: true, value: value ?? null }) + "\n");
  } catch (e) {
    process.stdout.write(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }) + "\n");
  }
}
