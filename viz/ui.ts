// DOM layer: HUD, atlas, drawer with navigation history, timeline, subtitles, narrator.
import type { Being, Entity, Epoch, Ev, Ref, State, Verb } from "./types";
import * as D from "./detail";

const $ = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el;
};
const esc = D.esc;
// Big moments only: everyday deeds show as bubbles at the beings and in the Now panel.
const SHOWN = new Set(["cosmic", "monument", "axiom", "verb", "birth", "death", "omen", "era", "form", "write", "thought"]);
const ERA_COLOR: Record<string, string> = { Silence: "#5a6074", Weaving: "#8fb6ff", Solidification: "#ffd98a", Life: "#9fffc0" };

type Hooks = {
  color: (id: string) => string;
  open: (ref: Ref) => void;
  travel: (epoch: number | null) => void;
};

export function createUI(h: Hooks) {
  let state: State | null = null;
  let tab = "history";
  let history: Ev[] = [];
  let timeline: Epoch[] = [];
  const nav: Ref[] = [];

  const names = () => {
    const m = new Map<string, { name: string; kind: Ref["kind"] }>();
    for (const b of state?.beings ?? []) m.set(b.id, { name: b.name, kind: "being" });
    for (const e of state?.entities ?? []) m.set(e.id, { name: e.name, kind: "thing" });
    for (const a of state?.cosmos.axes ?? []) m.set(a.name, { name: a.name, kind: "law" });
    for (const v of state?.verbs ?? []) m.set(v.name, { name: v.name, kind: "verb" });
    for (const p of state?.places ?? []) m.set(p.id, { name: p.name, kind: "place" });
    for (const t of state?.library ?? []) m.set(t.id, { name: t.title, kind: "text" });
    return m;
  };
  const ctx = (): D.Ctx => {
    const m = names();
    return { name: (id) => m.get(id)?.name, kindOf: (id) => m.get(id)?.kind, color: h.color };
  };

  // ---------- atlas ----------
  function renderAtlas() {
    if (!state) return;
    const q = ($("atlas-search") as HTMLInputElement).value.toLowerCase(); // element declared in index.html
    const match = (...xs: (string | undefined)[]) => !q || xs.some((x) => x?.toLowerCase().includes(q));
    const counts: Record<string, number> = { guilds: (state.guilds?.length ?? 0) + (state.commissions?.length ?? 0), places: (state.places?.length ?? 0) + (state.regions?.length ?? 0), library: state.library?.length ?? 0, history: history.length, beings: state.beings.filter((b) => b.alive).length, things: state.entities.filter((e) => !e.ruined).length, laws: state.cosmos.axes.length, verbs: state.verbs?.length ?? 0 };
    document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) => {
      b.setAttribute("aria-selected", String(b.dataset.tab === tab));
      const span = b.querySelector("span");
      if (span) span.textContent = String(counts[b.dataset.tab ?? ""] ?? "");
    });
    const c = ctx();
    let items: string[] = [];
    if (tab === "history") {
      items = [...history].reverse().filter((e) => match(e.text, e.kind, c.name(e.who ?? ""))).slice(0, 300).map((e) => {
        const ref = e.target ? `${c.kindOf(e.target) ?? "thing"}:${e.target}` : e.who ? `${c.kindOf(e.who) ?? "being"}:${e.who}` : `epoch:${e.epoch}`;
        const who = e.who ? `<b style="color:${h.color(e.who)}">${esc(c.name(e.who) ?? e.who)}</b> ` : "";
        return `<li class="ev ${esc(e.kind)}" data-ref="${esc(ref)}"><span class="k">${e.epoch} &middot; ${esc(e.kind)}</span>${who}${esc(e.text ?? e.target ?? "")}</li>`;
      });
    } else if (tab === "beings") {
      items = [...state.beings].sort((a, b) => Number(b.alive) - Number(a.alive) || b.energy - a.energy).filter((b) => match(b.name, b.purpose, b.species)).map((b: Being) =>
        `<li class="${b.alive ? "" : "faded"}" data-ref="being:${esc(b.id)}"><span class="n" style="color:${h.color(b.id)}">${b.sigil ? `${esc(b.sigil)} ` : ""}${esc(b.name)}</span><span class="m">${b.alive ? `${b.energy}e` : "faded"} &middot; g${b.generation}</span></li>`);
    } else if (tab === "things") {
      items = [...state.entities].sort((a, b) => Number(!!a.ruined) - Number(!!b.ruined) || (b.born ?? 0) - (a.born ?? 0)).filter((e) => match(e.name, e.purpose, e.description)).map((e: Entity) =>
        `<li class="${e.ruined ? "faded" : ""}" data-ref="thing:${esc(e.id)}"><span class="n">${e.monument ? "&#9650; " : ""}${esc(e.name)}</span><span class="m">${esc((e.purpose ?? "").slice(0, 26))}</span></li>`);
    } else if (tab === "laws") {
      items = state.cosmos.axes.filter((a) => match(a.name, a.description)).map((a) =>
        `<li class="${a.disabled ? "faded" : ""}" data-ref="law:${esc(a.name)}"><span class="n">${esc(a.name)}</span><span class="m">${esc(a.channel)} &middot; e${a.born ?? "?"}</span></li>`);
    } else if (tab === "places") {
      items = [...(state.places ?? [])].filter((p) => match(p.name, ...p.laws.map((l) => l.text))).map((p) =>
        `<li data-ref="place:${esc(p.id)}"><span class="n">${esc(p.name)}</span><span class="m">${p.laws.length} laws &middot; e${p.epoch}${(p.festivals ?? []).length ? ` &middot; ${esc(p.festivals![0]!.name)} e${p.festivals![0]!.epoch}` : ""}</span></li>`);
      // Regions follow the settlements: named reaches of space, each with its discoverer.
      items.push(...(state.regions ?? []).filter((r) => match(r.name)).map((r) =>
        `<li data-ref="being:${esc(r.discoverer)}"><span class="n">&#8982; ${esc(r.name)}</span><span class="m">found by ${esc(c.name(r.discoverer) ?? r.discoverer)} &middot; e${r.epoch}</span></li>`));
    } else if (tab === "guilds") {
      items = [
        ...(state.guilds ?? []).filter((g) => match(g.name, g.creed)).map((g) =>
          `<li data-ref="being:${esc(g.founder)}"><span class="n">${esc(g.name)}</span><span class="m">${g.members.length} members &middot; ${g.energy}e ${g.matter}m</span></li>`),
        ...(state.commissions ?? []).filter((k) => match(k.note, c.name(k.thing))).map((k) =>
          `<li data-ref="thing:${esc(k.thing)}"><span class="n">Commission: ${esc(c.name(k.thing) ?? k.thing)}</span><span class="m">${k.reward}e reward &middot; e${k.epoch}</span></li>`),
      ];
    } else if (tab === "library") {
      items = [...(state.library ?? [])].filter((t) => match(t.title, t.genre, c.name(t.author))).map((t) =>
        `<li data-ref="text:${esc(t.id)}"><span class="n">${esc(t.title)}</span><span class="m">${esc(t.genre)} &middot; ${esc(c.name(t.author) ?? t.author)}</span></li>`);
    } else if (tab === "verbs") {
      items = (state.verbs ?? []).filter((v: Verb) => match(v.name, v.description)).map((v) =>
        `<li data-ref="verb:${esc(v.name)}"><span class="n">${esc(v.name)}</span><span class="m">${v.uses ?? 0}&times; used &middot; ${v.price ?? 1}e</span></li>`);
    }
    $("atlas-list").innerHTML = items.join("") || `<li class="empty">${tab === "history" ? "History has not begun." : "Nothing yet. It has to be invented."}</li>`;
  }

  // ---------- drawer ----------
  async function showDrawer(ref: Ref) {
    const body = $("drawer-body");
    $("drawer").hidden = false;
    $("narrator").hidden = true;
    body.innerHTML = `<p class="dim">...</p>`;
    const url = ref.kind === "epoch" ? `/epoch/${ref.id}` : `/detail/${ref.kind}/${encodeURIComponent(ref.id)}`;
    const r = await fetch(url);
    if (!r.ok) {
      body.innerHTML = `<p class="dim">It no longer exists in the present.</p>`;
      return;
    }
    const d = (await r.json()) as never; // shape matches core/stream.ts detail() for this kind
    const c = ctx();
    body.innerHTML =
      ref.kind === "being" ? D.being(c, d, state?.cosmos.axes ?? [])
      : ref.kind === "thing" ? D.thing(c, d)
      : ref.kind === "law" ? D.law(c, d)
      : ref.kind === "verb" ? D.verb(c, ref.id, d)
      : ref.kind === "text" ? D.text(c, d)
      : ref.kind === "place" ? D.place(c, d)
      : D.epoch(c, d, timeline.find((t) => String(t.epoch) === ref.id)?.era);
    body.scrollTop = 0;
  }

  function open(ref: Ref, push = true) {
    if (push) nav.push(ref);
    void showDrawer(ref);
    h.open(ref);
  }

  document.addEventListener("click", (ev) => {
    const t = ev.target instanceof Element ? ev.target.closest("[data-ref],[data-travel]") : null;
    if (!t) return;
    const travel = t.getAttribute("data-travel");
    if (travel !== null) return h.travel(Number(travel));
    const [kind, ...id] = (t.getAttribute("data-ref") ?? "").split(":");
    if (kind && id.length) open({ kind: kind as Ref["kind"], id: id.join(":") }); // data-ref values are written by this module
  });
  $("drawer-close").addEventListener("click", () => {
    $("drawer").hidden = true;
    $("narrator").hidden = false;
    nav.length = 0;
  });
  $("drawer-back").addEventListener("click", () => {
    nav.pop();
    const prev = nav.at(-1);
    if (prev) open(prev, false);
    else $("drawer-close").click();
  });
  document.querySelectorAll<HTMLButtonElement>(".tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      tab = b.dataset.tab ?? "history";
      renderAtlas();
    }));
  $("atlas-search").addEventListener("input", renderAtlas);
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") $("drawer-close").click();
  });

  // ---------- timeline ----------
  let viewing: number | null = null;
  function renderTimeline() {
    const peak = Math.max(1, ...timeline.map((t) => Object.values(t.counts).reduce((a, b) => a + b, 0)));
    $("tl-bars").innerHTML = timeline.map((t) => {
      const n = Object.values(t.counts).reduce((a, b) => a + b, 0);
      const cls = [t.counts.axiom ? "axiom" : "", t.counts.death ? "death" : "", viewing === t.epoch ? "on" : ""].join(" ");
      return `<div class="ep ${cls}" role="listitem" data-epoch="${t.epoch}" style="height:${12 + (n / peak) * 88}%;--c:${ERA_COLOR[t.era] ?? "#888"}"></div>`;
    }).join("");
    const bars = $("tl-bars");
    bars.scrollLeft = bars.scrollWidth;
  }
  $("tl-bars").addEventListener("mousemove", (ev) => {
    const el = ev.target instanceof HTMLElement ? ev.target.closest<HTMLElement>(".ep") : null;
    const tip = $("tl-tip");
    const t = el && timeline.find((x) => String(x.epoch) === el.dataset.epoch);
    tip.hidden = !t;
    if (!t) return;
    tip.innerHTML = `<b>EPOCH ${t.epoch} &middot; ${esc(t.era).toUpperCase()}</b>${t.highlights.map((x) => esc(x)).join("<br>") || "quiet"}`;
    tip.style.left = `${Math.min(ev.clientX, innerWidth - 380)}px`;
  });
  $("tl-bars").addEventListener("mouseleave", () => ($("tl-tip").hidden = true));
  $("tl-bars").addEventListener("click", (ev) => {
    const el = ev.target instanceof HTMLElement ? ev.target.closest<HTMLElement>(".ep") : null;
    if (!el?.dataset.epoch) return;
    open({ kind: "epoch", id: el.dataset.epoch });
    h.travel(Number(el.dataset.epoch));
  });
  $("live").addEventListener("click", () => h.travel(null));

  // ---------- subtitles ----------
  const queue: string[] = [];
  let showing = false;
  function pump() {
    const next = queue.shift();
    const el = $("subtitle");
    showing = !!next;
    el.style.opacity = next ? "1" : "0";
    if (!next) return;
    el.innerHTML = next;
    setTimeout(pump, Math.max(1400, 4200 - queue.length * 250));
  }
  function line(e: Ev) {
    const c = ctx();
    const name = e.who ? `<span class="who" style="color:${h.color(e.who)}">${esc(c.name(e.who) ?? e.who)}</span>` : "";
    const text = esc(e.text ?? "");
    if (e.kind === "thought") return `${name}<span class="thought">${text}</span>`;
    if (e.kind === "speech") return `${name}&ldquo;${text}&rdquo;`;
    if (e.kind === "axiom") return `${name}invents a dimension of reality: <b>${esc(e.target)}</b><br><small>${text}</small>`;
    if (e.kind === "make") return `${name}builds <b>${text}</b>`;
    if (e.kind === "monument") return `${name}raises a monument: <b>${text}</b>`;
    if (e.kind === "use") return `${name}uses <b>${esc(c.name(e.target ?? "") ?? e.target)}</b>${text ? `<br><small>${text}</small>` : ""}`;
    if (e.kind === "cosmic") return `<span class="who">the heavens</span><span class="omen">${text}</span>`;
    if (e.kind === "write") return `${name}writes <b>${text}</b>`;
    if (e.kind === "omen") return `<span class="who">omen</span><span class="omen">${text}</span>`;
    return `${name}${text || esc(e.kind)}`;
  }

  return {
    setState(s: State, isLive: boolean) {
      state = s;
      $("era").textContent = s.cosmos.era;
      const alive = s.beings.filter((b) => b.alive).length;
      $("meta").textContent = `epoch ${s.cosmos.epoch} · ${alive} alive · ${s.beings.length - alive} faded · ${s.entities.filter((e) => !e.ruined).length} things · ${s.cosmos.axes.length} dimensions`;
      $("mode").hidden = isLive;
      $("mode").textContent = isLive ? "" : `viewing the past: epoch ${s.cosmos.epoch}`;
      $("live").setAttribute("aria-pressed", String(!isLive));
      renderAtlas();
    },
    setHistory(evs: Ev[]) {
      history = evs;
      renderAtlas();
    },
    setTimeline(t: Epoch[], v: number | null) {
      timeline = t;
      viewing = v;
      renderTimeline();
    },
    push(e: Ev) {
      if (e.kind !== "wake" && e.kind !== "scene") {
        const c = ctx();
        const li = document.createElement("li");
        const big = ["axiom", "verb", "monument", "birth", "death", "era", "omen", "form", "cosmic"].includes(e.kind);
        li.className = [big ? "big" : "", e.kind === "whisper" ? "secret" : "", e.kind === "cosmic" ? "cosmic" : ""].join(" ");
        li.dataset.ref = e.target ? `${c.kindOf(e.target) ?? "thing"}:${e.target}` : e.who ? `${c.kindOf(e.who) ?? "being"}:${e.who}` : `epoch:${e.epoch}`;
        const who = e.who ? `<b style="color:${h.color(e.who)}">${esc(c.name(e.who) ?? e.who)}</b> ` : "";
        li.innerHTML = `<span class="k">${e.epoch} ${esc(e.kind)}</span>${who}${esc(e.text ?? (e.target ? c.name(e.target) ?? e.target : ""))}`;
        const list = $("now-list");
        list.prepend(li);
        while (list.children.length > 8) list.lastElementChild?.remove();
      }
      if (["found", "decree", "trade", "cosmic", "write", "unmake", "form", "monument", "axiom", "verb", "birth", "death", "era", "omen", "ruin", "make", "purpose", "naming", "handler", "aura"].includes(e.kind)) {
        history = [...history, e].slice(-600);
        renderAtlas();
      }
      if (!SHOWN.has(e.kind)) return;
      queue.push(line(e));
      if (queue.length > 30) queue.splice(0, queue.length - 30);
      if (!showing) pump();
    },
    title(text: string, kicker: string) {
      const el = $("title");
      el.innerHTML = `<div><small>${esc(kicker)}</small>${esc(text)}</div>`;
      el.classList.add("on");
      setTimeout(() => el.classList.remove("on"), 5200);
    },
    narration(n: Ev) {
      const box = $("narration");
      box.querySelector(".empty")?.remove();
      const p = document.createElement("p");
      p.dataset.ref = `epoch:${n.epoch}`;
      if (n.kind === "chapter") {
        const [title, ...rest] = String(n.text ?? "").replace(/^#+\s*/, "").split("\n");
        p.className = "chapter";
        p.innerHTML = `<small>chapter &middot; up to epoch ${n.epoch}</small><b>${esc(title)}</b>${esc(rest.join("\n").trim())}`;
      } else p.innerHTML = `<small>epoch ${n.epoch}</small>${esc(n.text)}`;
      box.prepend(p);
      while (box.children.length > 60) box.lastElementChild?.remove();
    },
    open,
    tooltip(name: string | undefined, x: number, y: number) {
      const el = $("tooltip");
      el.hidden = !name;
      if (!name) return;
      el.textContent = name;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
    },
    onSoundToggle(toggle: () => boolean) {
      $("sound").addEventListener("click", () => {
        $("sound").textContent = toggle() ? "sound on" : "sound off";
      });
    },
  };
}
