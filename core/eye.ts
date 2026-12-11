// The eye: a headless browser that photographs the universe for beings who ask to behold it.
// Runs in its own container: no network, no credentials, world read-only.
import { chromium, type Browser, type Page } from "playwright-core";
import { serve } from "./stream";
import { isId } from "./world";

const PORT = Number(process.env.EYE_PORT ?? 7791);
const VIEW_PORT = 7790;
const CHROMIUM = process.env.CHROMIUM_PATH ?? "/usr/bin/chromium";
const TIMEOUT_MS = 20_000;

serve(VIEW_PORT, "127.0.0.1");

let browser: Browser | null = null;
let page: Page | null = null;
async function eye(): Promise<Page> {
  if (page && browser?.isConnected()) return page;
  await browser?.close().catch(() => undefined);
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  page = await browser.newPage({ viewport: { width: 384, height: 384 } });
  return page;
}

// One look at a time: the browser is shared.
let queue: Promise<unknown> = Promise.resolve();
function behold(target: string): Promise<{ ok: true; mime: string; data: string } | { ok: false; error: string }> {
  const run = async () => {
    try {
      const p = await eye();
      await p.goto(`http://127.0.0.1:${VIEW_PORT}/eye?target=${encodeURIComponent(target)}`, { timeout: TIMEOUT_MS });
      await p.waitForFunction(() => (window as unknown as { __ready?: boolean }).__ready === true, null, { timeout: TIMEOUT_MS });
      const err = await p.evaluate(() => (window as unknown as { __error?: string }).__error);
      if (err) return { ok: false as const, error: err };
      const shot = await p.locator("canvas").screenshot({ type: "jpeg", quality: 70, timeout: TIMEOUT_MS });
      return { ok: true as const, mime: "image/jpeg", data: shot.toString("base64") };
    } catch (e) {
      // A shader that hangs the renderer must not blind the eye forever.
      await browser?.close().catch(() => undefined);
      browser = null;
      page = null;
      return { ok: false as const, error: String(e).slice(0, 300) };
    }
  };
  const next = queue.then(run, run);
  queue = next;
  return next;
}

Bun.serve({
  port: PORT,
  hostname: "0.0.0.0",
  routes: {
    "/behold": {
      async POST(req) {
        const body = (await req.json()) as { target?: unknown }; // validated below
        const target = body.target === "sky" || isId(body.target) ? String(body.target) : "sky";
        return Response.json(await behold(target));
      },
    },
  },
});
process.stdout.write(`eye open on ${PORT}\n`);
