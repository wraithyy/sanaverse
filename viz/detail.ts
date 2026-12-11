// Renders the drawer for every kind of construct. All being-authored text goes through esc().
import type { Ev, Ref } from "./types";

export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export type Ctx = { name: (id: string) => string | undefined; color: (id: string) => string; kindOf: (id: string) => Ref["kind"] | undefined };

const link = (ctx: Ctx, id: string | undefined | null, kind?: Ref["kind"]) => {
  if (!id) return "none";
  const k = kind ?? ctx.kindOf(id) ?? "being";
  return `<a data-ref="${k}:${esc(id)}" style="color:${ctx.color(id)}">${esc(ctx.name(id) ?? id)}</a>`;
};
const code = (title: string, src: string | null | undefined) => (src ? `<h4>${esc(title)}</h4><pre><code>${esc(src)}</code></pre>` : "");
const chips = (xs: (string | false | undefined)[]) => `<div class="chips">${xs.filter(Boolean).map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>`;

const VERB: Record<string, string> = {
  burn: "burns", found: "founds", decree: "decrees", offer: "offers a trade", trade: "trades", decline: "declines", travel: "travels", cosmic: "cosmic event", write: "writes", unmake: "tears apart", whisper: "whispers secretly to", monument: "raises a monument", gather: "gathers dust", form: "sculpts", admire: "admires", guild: "guild", commission: "commission", landscape: "shapes the land", festival: "festival", discover: "discovers", power: "invents a power", trigger: "sets a work going", teach: "teaches", inherit: "inherits", courtship: "wishes for a child with", thought: "thinks", speech: "says", axiom: "invents a dimension", verb: "invents a verb", birth: "is born", death: "fades", make: "builds", use: "uses",
  gift: "gives", act: "acts", shift: "moves", ruin: "ruin", era: "era", omen: "omen", naming: "takes a name", purpose: "finds a purpose",
  aura: "reshapes the look of", handler: "teaches behavior to", scene: "meeting", falter: "falters", hibernation: "sleep", law: "law",
};

export function events(ctx: Ctx, evs: Ev[], showEpoch = true) {
  if (!evs.length) return `<p class="dim">Nothing recorded.</p>`;
  return `<ol class="events">${[...evs].reverse().map((e) => {
    const who = e.who ? link(ctx, e.who) + " " : "";
    const target = e.target ? ` ${link(ctx, e.target)}` : e.verb ? ` ${link(ctx, e.verb, "verb")}` : e.to ? ` &rarr; ${link(ctx, e.to)}` : "";
    return `<li class="${e.kind === "whisper" ? "secret" : ""}">${showEpoch ? `<a class="k" data-ref="epoch:${e.epoch}">${e.epoch}</a>` : ""}<span class="k">${esc(VERB[e.kind] ?? e.kind)}</span>${who}${target}${e.text ? ` <span>${esc(e.text)}</span>` : ""}</li>`;
  }).join("")}</ol>`;
}

type BeingD = { being: { id: string; name: string; species: string; energy: number; generation: number; parent: string | null; born: number; alive: boolean; coords: Record<string, number>; purpose?: string; sigil?: string; epithet?: string }; soul: string; aura: string | null; children: { id: string }[]; made: { id: string }[]; invented: string[]; events: Ev[]; genome?: Record<string, number> | null };
export function being(ctx: Ctx, d: BeingD, axes: { name: string; min: number; max: number }[]) {
  const b = d.being;
  const coords = axes.length
    ? `<table>${axes.map((a) => {
      const v = b.coords[a.name] ?? (a.min + a.max) / 2;
      const pct = Math.round(((v - a.min) / (a.max - a.min || 1)) * 100);
      return `<tr><td>${link(ctx, a.name, "law")}</td><td>${v.toFixed(2)}<div class="bar"><i style="width:${pct}%;--c:${ctx.color(b.id)}"></i></div></td></tr>`;
    }).join("")}</table>`
    : `<p class="dim">No dimensions exist yet; it dwells in the Point.</p>`;
  return `<div class="kicker">${esc(b.species)}-kind being</div><h3 style="color:${ctx.color(b.id)}">${b.sigil ? `${esc(b.sigil)} ` : ""}${esc(b.name)}</h3>${b.epithet ? `<p><em>${esc(b.epithet)}</em></p>` : ""}
${chips([`gen ${b.generation}`, `energy ${b.energy}`, `carries ${(b as { matter?: number }).matter ?? 0} matter`, `born epoch ${b.born}`, b.alive ? "alive" : "faded", b.id])}
<p><em>Lives for:</em> ${esc(b.purpose ?? "unknown")}</p>
${(b as { temperament?: string }).temperament ? `<p><em>Nature:</em> ${esc((b as { temperament?: string }).temperament)}</p>` : ""}
${d.genome ? `<p class="dim"><em>Hidden genome</em> (the being never sees it): ${Object.entries(d.genome).map(([k, v]) => `${esc(k)} ${esc(v)}`).join(" · ")}</p>` : ""}
${(b as { renown?: number }).renown ? `<p class="dim">Renown ${((b as { renown?: number }).renown ?? 0).toFixed(1)}: others admire its works, so it draws more rain.</p>` : ""}
${(b as { lifespan?: number }).lifespan !== undefined ? `<p class="dim">Born in epoch ${b.born}; its time ends around epoch ${(b as { lifespan?: number }).lifespan}.</p>` : ""}
<table><tr><td>parent</td><td>${link(ctx, b.parent, "being")}</td></tr>
<tr><td>children</td><td>${d.children.map((c) => link(ctx, c.id, "being")).join(", ") || "none"}</td></tr>
<tr><td>built</td><td>${d.made.map((m) => link(ctx, m.id, "thing")).join(", ") || "nothing"}</td></tr>
<tr><td>dimensions invented</td><td>${d.invented.map((n) => link(ctx, n, "law")).join(", ") || "none"}</td></tr></table>
<h4>Position in reality</h4>${coords}
<h4>Life</h4>${events(ctx, d.events)}
${code("Its blocks [x, y, z, colour]", (d as { form?: string | null }).form)}${code("Its own aura (GLSL)", d.aura)}
<h4>Soul</h4><pre class="soul">${esc(d.soul)}</pre>`;
}

type ThingD = { entity: { id: string; name: string; description: string; purpose?: string; maker: string; born: number; energy: number; price: number; ruined?: boolean; disabled?: boolean; monument?: boolean; builders?: Record<string, number>; state?: Record<string, unknown>; powers?: string[]; holder?: string; link?: string; actions?: Record<string, string> }; on_tick: string | null; on_use: string | null; aura: string | null; shape: string | null; events: Ev[] };
export function thing(ctx: Ctx, d: ThingD) {
  const e = d.entity;
  return `<div class="kicker">${e.monument ? "monument" : "thing"}</div><h3>${esc(e.name)}</h3>
${chips([`made of ${(e as { matter?: number }).matter ?? 0} matter`, `energy ${e.energy}`, `price ${e.price}`, `built epoch ${e.born}`, e.ruined ? "crumbled" : e.disabled ? "fallen still" : "standing", e.id])}
<p>${esc(e.description)}</p><p><em>Purpose:</em> ${esc(e.purpose || "none declared")}</p>${e.actions ? `<p><em>What one can do with it:</em> ${Object.entries(e.actions).map(([k, v]) => `<b>${esc(k)}</b> (${esc(v)})`).join(", ")}</p>` : ""}
${e.powers?.length ? `<p><em>Wields this epoch:</em> ${e.powers.map((p) => esc(p)).join(", ")}${e.link ? ` &rarr; ${link(ctx, e.link, "thing")}` : ""}</p>` : `<p class="dim">Wields no power of the universe this epoch.</p>`}
${e.holder ? `<p><em>Carried by</em> ${link(ctx, e.holder, "being")}</p>` : ""}
<table><tr><td>maker</td><td>${link(ctx, e.maker, "being")}</td></tr>
<tr><td>raised by</td><td>${Object.entries(e.builders ?? {}).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${link(ctx, id, "being")} (${n})`).join(", ") || "its maker alone"}</td></tr></table>
${e.state && Object.keys(e.state).length ? `<h4>Inner state</h4><pre><code>${esc(JSON.stringify(e.state, null, 2))}</code></pre>` : ""}
${code("When used (on_use)", d.on_use)}${code("Every epoch (on_tick)", d.on_tick)}${code("Sculpted form (SDF)", (d as { form?: string | null }).form)}${code("Emblem (GLSL shape)", d.shape)}${code("Aura (GLSL)", d.aura)}
<h4>History</h4>${events(ctx, d.events)}`;
}

type LawD = { axis: { name: string; description: string; channel: string; min: number; max: number; inventor: string; born: number; disabled?: boolean }; rule: string | null; aura: string | null; distribution: number[]; events: Ev[] };
export function law(ctx: Ctx, d: LawD) {
  const a = d.axis;
  const peak = Math.max(1, ...d.distribution);
  return `<div class="kicker">dimension of reality</div><h3>${esc(a.name)}</h3>
${chips([`appears as ${a.channel}`, `range ${a.min}..${a.max}`, `since epoch ${a.born}`, a.disabled ? "broken law" : "in force"])}
<p>${esc(a.description)}</p>
<table><tr><td>invented by</td><td>${link(ctx, a.inventor, "being")}</td></tr></table>
<h4>Where the living stand on it</h4><div class="hist">${d.distribution.map((n) => `<i style="height:${(n / peak) * 100}%" title="${n}"></i>`).join("")}</div>
${code("Law (runs every epoch)", d.rule)}${code("Aura (GLSL)", d.aura)}
<h4>History</h4>${events(ctx, d.events)}`;
}

type VerbD = { meta: { description?: string; params?: Record<string, string>; inventor?: string; born?: number }; code: string | null; uses: number; events: Ev[] };
export function verb(ctx: Ctx, name: string, d: VerbD) {
  const params = Object.entries(d.meta.params ?? {});
  return `<div class="kicker">invented verb</div><h3>${esc(name)}</h3>
${chips([`used ${d.uses}x`, d.meta.born !== undefined && `since epoch ${d.meta.born}`])}
<p>${esc(d.meta.description ?? "")}</p>
<table><tr><td>inventor</td><td>${link(ctx, d.meta.inventor, "being")}</td></tr>
${params.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table>
${code("Code", d.code)}
<h4>Uses</h4>${events(ctx, d.events)}`;
}

type EpochD = { epoch: number; events: Ev[]; narration: Ev[]; hasSnapshot: boolean };
export function epoch(ctx: Ctx, d: EpochD, era: string | undefined) {
  return `<div class="kicker">${esc(era ?? "")}</div><h3>Epoch ${d.epoch}</h3>
${d.hasSnapshot ? `<p><a data-travel="${d.epoch}">See the universe as it was in this epoch</a></p>` : ""}
${d.narration.map((n) => `<p${n.kind === "chapter" ? ' style="border-left:1px solid #ffd98a;padding-left:10px;white-space:pre-line"' : ""}>${esc(n.text)}</p>`).join("") || `<p class="dim">The narrator was silent.</p>`}
<h4>Everything that happened</h4>${events(ctx, d.events, false)}`;
}

type TextD = { meta: { title?: string; genre?: string; author?: string; epoch?: number }; text: string; events: Ev[] };
export function text(ctx: Ctx, d: TextD) {
  return `<div class="kicker">${esc(d.meta.genre ?? "text")} in the library</div><h3>${esc(d.meta.title ?? "untitled")}</h3>
${chips([d.meta.epoch !== undefined && `written in epoch ${d.meta.epoch}`])}
<table><tr><td>author</td><td>${link(ctx, d.meta.author, "being")}</td></tr></table>
<h4>Text</h4><div class="scroll">${esc(d.text)}</div>`;
}

type PlaceD = { place: { id: string; name: string; founder: string; epoch: number; laws: { text: string; by: string; epoch: number }[] }; residents: { id: string }[]; works: { id: string; powers?: string[] }[]; events: Ev[] };
export function place(ctx: Ctx, d: PlaceD) {
  const p = d.place;
  return `<div class="kicker">place</div><h3>${esc(p.name)}</h3>
${chips([`founded in epoch ${p.epoch}`, `${d.residents.length} beings here`, `${d.works.length} works`])}
<table><tr><td>founder</td><td>${link(ctx, p.founder, "being")}</td></tr>
<tr><td>beings here</td><td>${d.residents.map((r) => link(ctx, r.id, "being")).join(", ") || "none"}</td></tr>
<tr><td>works</td><td>${d.works.map((w) => `${link(ctx, w.id, "thing")}${w.powers?.length ? ` (${esc(w.powers.join(", "))})` : ""}`).join(", ") || "none"}</td></tr></table>
<h4>Laws and customs</h4>${p.laws.length ? `<ol class="events">${[...p.laws].reverse().map((l) => `<li><span class="k">${l.epoch}</span>${link(ctx, l.by, "being")} ${esc(l.text)}</li>`).join("")}</ol>` : `<p class="dim">No laws yet.</p>`}
<h4>History</h4>${events(ctx, d.events)}`;
}
