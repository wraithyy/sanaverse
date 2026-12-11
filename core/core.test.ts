import { expect, test } from "bun:test";
import { available, seed, spentInWindow, axiomCost, nextEra } from "./energy";
import { castScenes } from "./scene";
import { settle, snapColor, type Axis, type Being } from "./world";

const budget = { window_hours: 5, tokens_per_window: 1000, reserve: 0.2 };
const axis = (name: string, born: number, channel = "x", disabled = false): Axis => ({ name, description: "", channel, min: 0, max: 10, inventor: "b", born, disabled });
const being = (o: Partial<Being>): Being => ({ id: "b", name: "n", species: "mock", energy: 10, generation: 0, parent: null, born: 0, alive: true, coords: {}, lastWake: -1, ...o });

test("budget keeps the reserve untouched", () => {
  expect(available(budget, 0)).toBe(800);
  expect(available(budget, 800)).toBe(0);
  expect(available(budget, 5000)).toBe(0);
});

test("energy seeding shrinks as the window is spent", () => {
  expect(seed(budget, 0, 10)).toBe(10);
  expect(seed(budget, 400, 10)).toBe(5);
  expect(seed(budget, 800, 10)).toBe(0);
});

test("only spending inside the window and of that species counts", () => {
  const now = 10 * 3600_000;
  const rows = [
    { t: now - 1000, species: "claude", tokens: 100 },
    { t: now - 6 * 3600_000, species: "claude", tokens: 999 },
    { t: now - 1000, species: "codex", tokens: 50 },
  ];
  expect(spentInWindow(rows, "claude", 5, now)).toBe(100);
});

test("axioms become miracles after solidification", () => {
  expect(axiomCost("Weaving", 40, 10)).toBe(40);
  expect(axiomCost("Solidification", 40, 10)).toBe(400);
  expect(axiomCost("Life", 40, 10)).toBe(400);
});

test("eras advance on their conditions only", () => {
  const base = { epoch: 20, eraSince: 0, axes: [] as Axis[], beings: [] as Being[] };
  expect(nextEra({ ...base, era: "Silence" }, 10)).toBe("Silence");
  expect(nextEra({ ...base, era: "Silence", axes: [axis("a", 19)] }, 10)).toBe("Weaving");
  expect(nextEra({ ...base, era: "Weaving", axes: [axis("a", 1), axis("b", 2), axis("c", 15)] }, 10)).toBe("Weaving");
  expect(nextEra({ ...base, era: "Weaving", axes: [axis("a", 1), axis("b", 2), axis("c", 5)] }, 10)).toBe("Solidification");
  expect(nextEra({ ...base, era: "Weaving", axes: [axis("a", 1), axis("b", 2), axis("c", 5, "x", true)] }, 10)).toBe("Weaving");
  const sol = { ...base, era: "Solidification", eraSince: 12 };
  expect(nextEra({ ...sol, beings: [being({ generation: 1, born: 5 })] }, 10)).toBe("Solidification");
  expect(nextEra({ ...sol, beings: [being({ generation: 1, born: 13 })] }, 10)).toBe("Life");
});

test("scenes form only among beings near each other", () => {
  const axes = [axis("x", 0)];
  const a = being({ id: "a", coords: { x: 1 } });
  const b = being({ id: "b", coords: { x: 1.5 } });
  const c = being({ id: "c", coords: { x: 9 } });
  const { scenes, solo } = castScenes([a, b, c], axes, 3);
  expect(scenes.map((s) => s.map((x) => x.id))).toEqual([["a", "b"]]);
  expect(solo.map((x) => x.id)).toEqual(["c"]);
  expect(castScenes([a, b, c], [], 3).scenes[0]!.length).toBe(3);
  expect(castScenes([a, b], axes, 0).scenes.length).toBe(0);
});

test("loose blocks fall onto what stands, attached overhangs stay", () => {
  // A pillar with an arm, and a stray block floating above empty ground beside it.
  const out = settle([[0, 0, 0], [0, 1, 0], [0, 2, 0], [1, 2, 0], [3, 5, 0]]);
  const at = new Set(out.map((b) => `${b[0]},${b[1]},${b[2]}`));
  expect(at.has("1,2,0")).toBe(true);
  expect(at.has("3,0,0")).toBe(true);
  expect(out.length).toBe(5);
});

test("colours snap to the cosmos palette", () => {
  expect(snapColor("#ff00ff")).toMatch(/^#[0-9a-f]{6}$/);
  expect(snapColor("#f5f1e8")).toBe("#f5f1e8");
});

test("docs/WORLD.md matches the code (run `bun core/docs.ts` after changing rules or verbs)", async () => {
  const { handbook } = await import("./docs");
  expect(await Bun.file(new URL("../docs/WORLD.md", import.meta.url)).text()).toBe(handbook());
});

test("might is paid for: reach and distance raise the cost", async () => {
  const { reachFee, travelCost } = await import("./physics");
  expect(reachFee(0)).toBe(1);
  expect(reachFee(6)).toBe(7);
  const axis = { min: 0, max: 10 };
  expect(travelCost(axis, 5, 5)).toBe(0);
  expect(travelCost(axis, 5, 6)).toBe(1);
  expect(travelCost(axis, 0, 10)).toBe(10);
});

test("children inherit the mean of their parents' genes, mutated within the gene ranges", async () => {
  const { inherit, GENES } = await import("./evolution");
  const a = { mind: 1, metabolism: 0.7, stamina: 1.4, longevity: 1, forage: 1 };
  const b = { mind: 0, metabolism: 0.9, stamina: 1.2, longevity: 1, forage: 1 };
  const kids = Array.from({ length: 400 }, () => inherit([a, b]));
  expect(kids.every((k) => k.mind === 1)).toBe(true);
  for (const [gene, [lo, hi]] of Object.entries(GENES) as [keyof typeof GENES, [number, number]][]) expect(kids.every((k) => k[gene] >= lo && k[gene] <= hi)).toBe(true);
  const mean = kids.reduce((s, k) => s + k.metabolism, 0) / kids.length;
  expect(Math.abs(mean - 0.8)).toBeLessThan(0.03);
  expect(new Set(kids.map((k) => k.stamina)).size).toBeGreaterThan(10);
});
