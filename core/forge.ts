// Forge: runs being-written code in its own container (no network, no credentials).
import { path } from "./world";
import { runLocal } from "./run";

const PORT = Number(process.env.FORGE_PORT ?? 7788);

Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  routes: {
    "/run": {
      async POST(req) {
        const body = (await req.json()) as { file?: unknown; input?: unknown; exportName?: unknown }; // validated below
        const file = String(body.file ?? "");
        try {
          path(file); // realpath + symlink guard
        } catch (e) {
          return Response.json({ ok: false, error: String(e) });
        }
        const input = Array.isArray(body.input) ? body.input : [];
        return Response.json(await runLocal(file, input, String(body.exportName ?? "default")));
      },
    },
  },
});
process.stdout.write(`forge listening on ${PORT}\n`);
