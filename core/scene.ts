// Encounters: beings woken near each other share a scene instead of separate wakings.
import * as w from "./world";

export function groupByProximity<T extends { coords: Record<string, number> }>(xs: T[], axes: w.Axis[]): T[][] {
  const groups: T[][] = [];
  for (const x of xs) {
    const g = groups.find((gr) => w.near(gr[0]!.coords, x.coords, axes));
    if (g) g.push(x);
    else groups.push([x]);
  }
  return groups;
}

// Splits the epoch's chosen beings into scenes (2-4 beings) and solitary wakings.
export function castScenes<T extends { coords: Record<string, number> }>(xs: T[], axes: w.Axis[], maxScenes: number) {
  const scenes: T[][] = [];
  const solo: T[] = [];
  for (const g of groupByProximity(xs, axes)) {
    if (g.length >= 2 && scenes.length < maxScenes) {
      scenes.push(g.slice(0, 4));
      solo.push(...g.slice(4));
    } else solo.push(...g);
  }
  return { scenes, solo };
}

export const scenePrompt = (base: string, others: w.Being[], transcript: string[]) => `${base}

YOU ARE NOT ALONE. Beside you now: ${others.map((o) => `${o.name} (${o.id}, ${o.species}-kind)`).join(", ")}.
This is a shared moment. You may act with tools, together or against each other.
${transcript.length ? `What has been said so far:\n${transcript.join("\n")}` : "No one has spoken yet."}

Speak to them with the "speak" tool and act with the others; your final answer is only your private thought (one sentence), not repeated speech.`;
