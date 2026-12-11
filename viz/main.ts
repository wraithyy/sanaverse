import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { STAR_VERT, STAR_FRAG, THING_FRAG, BURST_VERT, BURST_FRAG, auraShader, backdropShader, shapeShader } from "./shaders";
import { createUI } from "./ui";
import { createDust, createRemnants } from "./dust";
import { createBlocks, addLights, blockViews } from "./blocks";
import { createTown, plotAt } from "./town";
import { createFlows, STYLE } from "./flows";
import type { Axis, Being, Entity, Epoch, Ev, Ref, State } from "./types";
import { SPECIES, R, SPATIAL, ERA, hash, norm, living, byChannel, avg, layoutAt, look } from "./world";

const MAX = 4096;
const LABELS_SHOWN = 14;

// ---------- scene ----------
const canvas = document.getElementById("sky");
if (!(canvas instanceof HTMLCanvasElement)) throw new Error("missing #sky canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.95;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 4000);
camera.position.set(0, 28, 120);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.autoRotate = !matchMedia("(prefers-reduced-motion: reduce)").matches;
controls.autoRotateSpeed = 0.12;
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// Only the brightest star cores bloom; built works stay matte and readable.
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.3, 0.85));
composer.addPass(new OutputPass());
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer.setSize(innerWidth, innerHeight);
});

const clock = new THREE.Clock();
const uTime = { value: 0 };

(function backgroundStars() {
  const n = 3500;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) pos.set(new THREE.Vector3().randomDirection().multiplyScalar(700 + Math.random() * 900).toArray(), i * 3);
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ size: 1.2, color: 0x6c7690, sizeAttenuation: false, transparent: true, opacity: 0.55 })));
})();

const dust = createDust(scene, uTime);
const remnants = createRemnants(scene, uTime);
const works = createBlocks(scene);
const town = createTown(scene);
addLights(scene);
const flows = createFlows(scene, uTime);
scene.background = new THREE.Color("#000000");

// The Point: the origin everything began from.
// Muted grey: below the bloom threshold, so the Point marks the origin without lighting the town around it.
const point = new THREE.Mesh(new THREE.SphereGeometry(0.6, 24, 24), new THREE.MeshBasicMaterial({ color: 0x8a90a0 }));
scene.add(point);
const ring = new THREE.Mesh(new THREE.RingGeometry(2.2, 2.35, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide }));
ring.visible = false;
scene.add(ring);

// ---------- point layers ----------
function pointLayer(frag: string) {
  const g = new THREE.BufferGeometry();
  for (const [k, n] of [["position", 3], ["color", 3], ["size", 1], ["pulse", 1], ["phase", 1], ["flash", 1]] as const) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(MAX * n), n));
  g.setDrawRange(0, 0);
  const m = new THREE.ShaderMaterial({ vertexShader: STAR_VERT, fragmentShader: frag, uniforms: { t: uTime }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  scene.add(p);
  return p;
}
const stars = pointLayer(STAR_FRAG);
// Beings are never lost in the dust: drawn last, on top of everything.
stars.renderOrder = 10;
(stars.material as THREE.ShaderMaterial).depthTest = false; // created as ShaderMaterial in pointLayer()
const things = pointLayer(THING_FRAG);

type Sim = { id: string; pos: THREE.Vector3; target: THREE.Vector3; color: THREE.Color; size: number; pulse: number; flash: number; alive: boolean; phase: number; trail: THREE.Vector3[]; b: Being };
type ThingSim = { id: string; pos: THREE.Vector3; target: THREE.Vector3; color: THREE.Color; size: number; pulse: number; flash: number; phase: number; e: Entity; home?: string };
const sims = new Map<string, Sim>();
const thingSims = new Map<string, ThingSim>();
let state: State | null = null;
let live = true;
let selected: string | null = null;

const layout = (b: { id: string; coords: Record<string, number> }, axes: Axis[], gen = 0) => layoutAt(b, axes, gen, uTime.value);

function syncBeings(s: State) {
  const axes = s.cosmos.axes;
  const seen = new Set<string>();
  for (const b of s.beings) {
    seen.add(b.id);
    const target = layout(b, axes, b.generation);
    const { color, size, pulse } = look(b, axes);
    let sim = sims.get(b.id);
    if (!sim) {
      const parent = b.parent ? sims.get(b.parent) : undefined;
      sim = { id: b.id, pos: parent ? parent.pos.clone() : new THREE.Vector3(), target, color, size, pulse, flash: 1.5, alive: b.alive, phase: hash(b.id) * 6.28, trail: [], b };
      sims.set(b.id, sim);
    }
    if (live && sim.alive && !b.alive) supernova(sim.pos, sim.color);
    Object.assign(sim, { target, color, size: s.auras?.blocks?.[b.id]?.length ? size * 0.45 : size, pulse, alive: b.alive, b });
  }
  for (const id of sims.keys()) if (!seen.has(id)) sims.delete(id); // rewound or not yet born at this epoch
}

function syncThings(s: State) {
  const seen = new Set<string>();
  for (const e of s.entities) {
    seen.add(e.id);
    const target = layout(e, s.cosmos.axes).add(new THREE.Vector3(hash(e.id) * 4 - 2, hash(e.id + "t") * 4 - 2, 0));
    const t = thingSims.get(e.id) ?? { id: e.id, pos: target.clone(), target, color: new THREE.Color(), size: 2.4, pulse: 0.6, flash: 1, phase: hash(e.id) * 6.28, e };
    const dead = e.ruined || e.disabled;
    t.target = target;
    t.home = undefined;
    t.e = e;
    t.size = dead ? 0.6 : s.auras?.blocks?.[e.id] || (e.matter ?? 0) > 0 ? 0.35 : 1.2;
    t.color.set(dead ? "#3a3530" : "#ffe7b0").multiplyScalar(dead ? 0.6 : 0.85);
    thingSims.set(e.id, t);
  }
  for (const id of thingSims.keys()) if (!seen.has(id)) thingSims.delete(id);
  // Works in a settlement stand on its square, each on its own plot, oldest nearest the centre.
  const spaceless = !living(s.cosmos.axes).some((a) => a.channel in SPATIAL);
  for (const p of s.places ?? []) {
    const centre = spaceless ? new THREE.Vector3() : layout({ id: p.id, coords: p.coords }, s.cosmos.axes);
    const here = [...thingSims.values()].filter((t) => !t.e.holder && !t.home && t.target.distanceTo(centre) < 18).sort((a, b) => (a.e.born ?? 0) - (b.e.born ?? 0) || a.id.localeCompare(b.id));
    here.forEach((t, k) => ((t.target = centre.clone().add(plotAt(k))), (t.home = p.id)));
  }
}

function writeLayer(layer: THREE.Points, items: { pos: THREE.Vector3; color: THREE.Color; size: number; pulse: number; flash: number; phase: number }[]) {
  const g = layer.geometry;
  const n = Math.min(items.length, MAX);
  for (let i = 0; i < n; i++) {
    const it = items[i]!;
    g.attributes.position!.setXYZ(i, it.pos.x, it.pos.y, it.pos.z);
    g.attributes.color!.setXYZ(i, it.color.r, it.color.g, it.color.b);
    g.attributes.size!.setX(i, it.size * (1 + it.flash));
    g.attributes.pulse!.setX(i, it.pulse);
    g.attributes.phase!.setX(i, it.phase);
    g.attributes.flash!.setX(i, it.flash);
  }
  for (const k of ["position", "color", "size", "pulse", "phase", "flash"]) g.attributes[k]!.needsUpdate = true;
  g.setDrawRange(0, n);
  g.computeBoundingSphere(); // raycasting caches it otherwise
}

// ---------- lineage, filaments, trails ----------
type Seg = [THREE.Vector3, THREE.Color, THREE.Vector3, THREE.Color];
function lineLayer(opacity: number) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX * 6), 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAX * 6), 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false }));
  l.frustumCulled = false;
  scene.add(l);
  return l;
}
const lineage = lineLayer(0.45);
const filaments = lineLayer(0.07);
const trails = lineLayer(0.35);
const makerLines = lineLayer(0.12);
const portalLinks = lineLayer(0.5);

function writeLines(l: THREE.LineSegments, segs: Seg[]) {
  const g = l.geometry;
  const n = Math.min(segs.length, MAX);
  segs.slice(0, n).forEach(([a, ca, b, cb], i) => {
    g.attributes.position!.setXYZ(i * 2, a.x, a.y, a.z);
    g.attributes.position!.setXYZ(i * 2 + 1, b.x, b.y, b.z);
    g.attributes.color!.setXYZ(i * 2, ca.r, ca.g, ca.b);
    g.attributes.color!.setXYZ(i * 2 + 1, cb.r, cb.g, cb.b);
  });
  g.attributes.position!.needsUpdate = true;
  g.attributes.color!.needsUpdate = true;
  g.setDrawRange(0, n * 2);
}

function updateLines(axes: Axis[]) {
  const all = [...sims.values()];
  // Lineage is shown only for the selected being: its ancestors and its children.
  const kin = new Set<string>();
  for (let id = selected; id && sims.has(id); id = sims.get(id)!.b.parent) kin.add(id);
  if (selected) for (const s of all) if (s.b.parent === selected) kin.add(s.id);
  writeLines(lineage, all.flatMap((s): Seg[] => {
    const p = s.b.parent ? sims.get(s.b.parent) : undefined;
    return p && kin.has(s.id) && kin.has(p.id) ? [[p.pos, p.color, s.pos, s.color]] : [];
  }));
  writeLines(makerLines, [...thingSims.values()].flatMap((t): Seg[] => {
    const m = t.e.maker ? sims.get(t.e.maker) : undefined;
    return m && (selected === m.id || selected === t.id) ? [[m.pos, m.color, t.pos, t.color]] : [];
  }));
  const violet = new THREE.Color("#b48cff");
  writeLines(portalLinks, [...thingSims.values()].flatMap((t): Seg[] => {
    const other = t.e.link ? thingSims.get(t.e.link) : undefined;
    return other && !t.e.ruined && (t.e.powers ?? []).includes("portal") ? [[t.pos, violet, other.pos, violet]] : [];
  }));
  const alive = all.filter((s) => s.alive);
  const segs: Seg[] = [];
  for (const a of byChannel(axes, "filament")) {
    for (let i = 0; i < alive.length && segs.length < 300; i++) {
      for (let j = i + 1; j < alive.length; j++) {
        if (Math.abs(norm(alive[i]!.b, a) - norm(alive[j]!.b, a)) < 0.06) segs.push([alive[i]!.pos, alive[i]!.color, alive[j]!.pos, alive[j]!.color]);
      }
    }
  }
  writeLines(filaments, segs);
  writeLines(trails, byChannel(axes, "trail").length
    ? alive.flatMap((s) => s.trail.slice(1).map((p, i): Seg => [s.trail[i]!, s.color.clone().multiplyScalar(i / s.trail.length), p, s.color.clone().multiplyScalar((i + 1) / s.trail.length)]))
    : []);
}

// ---------- labels (axes + names) ----------
const labelBox = document.getElementById("labels")!; // declared in index.html
const axisLines = new THREE.Group();
scene.add(axisLines);
let axisSig = "";
const axisLabels: { el: HTMLElement; at: THREE.Vector3 }[] = [];
function syncAxisLines(axes: Axis[]) {
  const sig = JSON.stringify(axes.map((a) => [a.name, a.channel, a.disabled]));
  if (sig === axisSig) return;
  axisSig = sig;
  axisLines.clear();
  for (const l of axisLabels.splice(0)) l.el.remove();
  const spatial = living(axes).filter((a) => a.channel in SPATIAL);
  for (const ch of ["x", "y", "z"]) {
    const ax = spatial.filter((a) => a.channel === ch);
    if (!ax.length) continue;
    const dir = new THREE.Vector3().setComponent(SPATIAL[ch]!, R * 1.15);
    axisLines.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([dir.clone().negate(), dir]), new THREE.LineBasicMaterial({ color: 0x8a8a9a, transparent: true, opacity: 0.18 })));
    const el = document.createElement("div");
    el.className = "axis-label";
    el.textContent = ax.map((a) => a.name).join(" / ");
    labelBox.append(el);
    axisLabels.push({ el, at: dir });
  }
}
const nameLabels = new Map<string, HTMLElement>();
function project(v: THREE.Vector3) {
  const p = v.clone().project(camera);
  return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, front: p.z < 1 };
}
// A work's label says what it does, how far its building has come, or that it lies in ruin.
function thingLabel(e: Entity) {
  const plan = state?.auras?.blocks?.[e.id]?.length ?? 0;
  const matter = e.matter ?? 0;
  const progress = !e.ruined && plan > matter ? `· building ${matter}/${plan}` : "";
  const fans = Object.keys(e.admired ?? {}).length;
  const bounty = (state?.commissions ?? []).filter((k) => k.thing === e.id).reduce((sum, k) => sum + k.reward, 0);
  return [e.monument ? `▲ ${e.name}` : e.name, e.ruined ? "· ruin" : "", progress, bounty ? `· commission ${bounty}e` : "", fans ? `· admired by ${fans}` : "", ...(e.ruined ? [] : (e.powers ?? []).map((p) => `· ${p}`))].filter(Boolean).join(" ");
}
function placeLabels() {
  for (const { el, at } of axisLabels) {
    const p = project(at);
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    el.style.opacity = p.front ? "1" : "0";
  }
  const top = [...sims.values()].filter((s) => s.alive).sort((a, b) => b.flash - a.flash || b.b.energy - a.b.energy).slice(0, LABELS_SHOWN).map((s) => s.id);
  const monuments = [...thingSims.values()].filter((t) => !t.e.holder && (!t.e.ruined || (t.e.matter ?? 0) > 0)).map((t) => t.id);
  const show = new Set([...(selected ? [selected] : []), ...top, ...monuments]);
  const taken: { x: number; y: number }[] = [];
  for (const [id, el] of nameLabels) if (!show.has(id)) (el.remove(), nameLabels.delete(id));
  for (const id of show) {
    const s = sims.get(id) ?? thingSims.get(id);
    if (!s) continue;
    let el = nameLabels.get(id);
    if (!el) {
      el = document.createElement("div");
      el.className = "star-label";
      labelBox.append(el);
      nameLabels.set(id, el);
    }
    el.textContent = "b" in s ? [s.b.sigil, s.b.name, s.b.epithet ? `· ${s.b.epithet}` : "", state?.minds?.[s.id] ? "· raised mind" : ""].filter(Boolean).join(" ") : thingLabel(s.e);
    el.classList.toggle("raised", "b" in s && !!state?.minds?.[s.id]);
    el.classList.toggle("sel", id === selected);
    const p = project(s.pos);
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
    // A crowded spot shows only its most important name; the rest appear on zoom or selection.
    const clash = taken.some((q) => Math.abs(q.y - p.y) < 13 && Math.abs(q.x - p.x) < 110);
    el.style.display = p.front && !clash ? "" : "none";
    if (p.front && !clash) taken.push(p);
  }
}

// ---------- supernovae ----------
const bursts: { pts: THREE.Points; mat: THREE.ShaderMaterial; born: number }[] = [];
function supernova(at: THREE.Vector3, color: THREE.Color, n = 260, speed = 18) {
  const g = new THREE.BufferGeometry();
  const vel = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) vel.set(new THREE.Vector3().randomDirection().multiplyScalar(speed * (0.3 + Math.random())).toArray(), i * 3);
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("vel", new THREE.BufferAttribute(vel, 3));
  const mat = new THREE.ShaderMaterial({ vertexShader: BURST_VERT, fragmentShader: BURST_FRAG, uniforms: { age: { value: 0 }, origin: { value: at.clone() }, tint: { value: color.clone().multiplyScalar(1.6) } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  bursts.push({ pts, mat, born: uTime.value });
}
function updateBursts() {
  for (const b of [...bursts]) {
    const age = uTime.value - b.born;
    b.mat.uniforms.age!.value = age;
    if (age > 4) {
      scene.remove(b.pts);
      b.pts.geometry.dispose();
      bursts.splice(bursts.indexOf(b), 1);
    }
  }
}

// ---------- auras, shapes, monuments (being-written GLSL) ----------
type AuraKind = "axis" | "entity" | "being" | "shape" | "monument";
const MAX_AURAS = 32;
// Size follows held energy (sqrt), capped so no single work swallows the sky.
const SIZE_CAP: Record<AuraKind, number> = { axis: 2, entity: 12, being: 7, shape: 8, monument: 26 };
function sizeFor(kind: AuraKind, energy: number) {
  if (kind === "axis" || kind === "being") return SIZE_CAP[kind];
  const base = kind === "monument" ? 4 + 2 * Math.sqrt(energy) : 2.5 + 0.8 * Math.sqrt(energy);
  return Math.min(SIZE_CAP[kind], base);
}
const auras = new Map<string, { mesh: THREE.Mesh; src: string; kind: AuraKind; follow?: string }>();
const brokenAuras = new Set<string>();
let compiling: string | null = null;
renderer.debug.checkShaderErrors = true;
renderer.debug.onShaderError = () => {
  if (compiling) brokenAuras.add(compiling);
};

function tryAura(key: string, src: string, kind: AuraKind, follow?: string) {
  const existing = auras.get(key);
  if ((existing?.src === src && existing.kind === kind) || brokenAuras.has(key + src)) return;
  const capped = kind !== "axis" && kind !== "monument";
  if (capped && !existing && [...auras.values()].filter((a) => a.kind !== "axis" && a.kind !== "monument").length >= MAX_AURAS) return;
  const { vertexShader, fragmentShader } = kind === "axis" ? backdropShader(src) : kind === "shape" ? shapeShader(src) : auraShader(src);
  const mat = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { t: uTime }, transparent: true, depthWrite: false, depthTest: kind !== "axis", blending: THREE.AdditiveBlending });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.scale.setScalar(sizeFor(kind, 0));
  mesh.frustumCulled = false;
  mesh.renderOrder = kind === "axis" ? -1 : kind === "monument" ? 0 : 1;
  const probe = new THREE.Scene().add(mesh);
  compiling = key + src;
  renderer.compile(probe, camera);
  compiling = null;
  probe.remove(mesh);
  const program = (renderer.properties.get(mat) as { currentProgram?: { diagnostics?: { runnable: boolean } } }).currentProgram; // three internals: diagnostics set when compile fails
  if (brokenAuras.has(key + src) || program?.diagnostics?.runnable === false) {
    brokenAuras.add(key + src);
    return; // keep the previous working look, or fall back to channels only
  }
  if (existing) scene.remove(existing.mesh);
  scene.add(mesh);
  auras.set(key, { mesh, src, kind, follow });
}

function syncAuras(s: State) {
  const keep = new Set<string>();
  const want = (key: string, src: string, kind: AuraKind, follow?: string) => {
    keep.add(key);
    tryAura(key, src, kind, follow);
  };
  for (const [axis, src] of Object.entries(s.auras?.axes ?? {})) want(`axis:${axis}`, src, "axis");
  for (const [id, src] of Object.entries(s.auras?.beings ?? {})) if (s.beings.find((b) => b.id === id)?.alive) want(`being:${id}`, src, "being", id);
  for (const [id, src] of Object.entries(s.auras?.shapes ?? {})) want(`shape:${id}`, src, "shape", id);
  for (const e of s.entities.filter((x) => !x.ruined)) {
    const src = s.auras?.entities[e.id];
    if (src) want(`entity:${e.id}`, src, e.monument ? "monument" : "entity", e.id);
  }
  for (const [k, a] of auras) if (!keep.has(k)) (scene.remove(a.mesh), auras.delete(k));
}

// ---------- state, history, travel ----------
const colorOf = (id: string) => {
  const b = sims.get(id)?.b ?? state?.beings.find((x) => x.id === id);
  if (b) return SPECIES[b.species] ?? "#fff";
  return thingSims.has(id) ? "#ffe7b0" : "#e9e4da";
};
const ui = createUI({
  color: colorOf,
  open: (ref: Ref) => focus(ref.kind === "being" || ref.kind === "thing" ? ref.id : null),
  travel: (epoch) => void travel(epoch),
});

function focus(id: string | null) {
  selected = id;
}

// ---------- places: founded regions, drawn as rings with their names ----------
const placeMarks = new Map<string, { ring: THREE.Mesh; label: HTMLElement; pos: THREE.Vector3 }>();
function syncPlaces(s: State) {
  const keep = new Set<string>();
  const spaceless = !living(s.cosmos.axes).some((a) => a.channel in SPATIAL);
  for (const p of s.places ?? []) {
    keep.add(p.id);
    const pos = spaceless ? new THREE.Vector3() : layout({ id: p.id, coords: p.coords }, s.cosmos.axes);
    let mk = placeMarks.get(p.id);
    if (!mk) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(15, 15.4, 96), new THREE.MeshBasicMaterial({ color: 0xffe2a8, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; // kept as the place's anchor; the settlement ground shows it now
      const label = document.createElement("div");
      label.className = "place-label";
      label.dataset.ref = `place:${p.id}`;
      labelBox.append(label);
      mk = { ring, label, pos };
      placeMarks.set(p.id, mk);
    }
    const feast = (p.festivals ?? []).find((f) => f.epoch === s.cosmos.epoch);
    mk.label.textContent = feast ? `${p.name} · ${feast.name}` : p.name;
    mk.label.classList.toggle("feast", !!feast);
    mk.pos.copy(pos);
    mk.ring.position.copy(pos);
  }
  for (const [id, mk] of placeMarks) if (!keep.has(id)) (scene.remove(mk.ring), mk.label.remove(), placeMarks.delete(id));
}
// Regions: named reaches of space, written faintly where they lie.
const regionLabels = new Map<string, { el: HTMLElement; pos: THREE.Vector3 }>();
function syncRegions(s: State) {
  const keep = new Set<string>();
  for (const r of s.regions ?? []) {
    keep.add(r.key);
    let rl = regionLabels.get(r.key);
    if (!rl) {
      const el = document.createElement("div");
      el.className = "region-label";
      labelBox.append(el);
      rl = { el, pos: new THREE.Vector3() };
      regionLabels.set(r.key, rl);
    }
    rl.el.textContent = r.name;
    rl.pos.copy(layout({ id: r.key, coords: r.coords }, s.cosmos.axes));
  }
  for (const [k, rl] of regionLabels) if (!keep.has(k)) (rl.el.remove(), regionLabels.delete(k));
}
function placeRegionLabels() {
  for (const rl of regionLabels.values()) {
    const p = project(rl.pos);
    rl.el.style.left = `${p.x}px`;
    rl.el.style.top = `${p.y}px`;
    rl.el.style.display = p.front ? "" : "none";
  }
}

function placePlaceLabels() {
  for (const mk of placeMarks.values()) {
    const p = project(mk.pos);
    mk.label.style.left = `${p.x}px`;
    mk.label.style.top = `${p.y}px`;
    mk.label.style.display = p.front ? "" : "none";
  }
}

let viewing: number | null = null;
async function load(at: number | null) {
  const r = await fetch(at === null ? "/state" : `/state?at=${at}`);
  if (!r.ok) return null;
  return (await r.json()) as State; // shape produced by core/stream.ts
}

async function apply(s: State) {
  if (live && state && s.cosmos.era !== state.cosmos.era) ui.title(`The Era of ${s.cosmos.era}`, "a new age");
  const travelled = !state || state.cosmos.epoch > s.cosmos.epoch;
  state = s;
  syncBeings(s);
  syncThings(s);
  if (travelled) remnants.clear();
  if (live) syncAuras(s);
  const spaceless = !living(s.cosmos.axes).some((a) => a.channel in SPATIAL);
  dust.setClouds((s.cosmos.dust ?? []).map((c) => ({ pos: spaceless ? new THREE.Vector3() : layout({ id: c.id, coords: c.coords }, s.cosmos.axes), amount: c.amount })), new THREE.Color(ERA[s.cosmos.era]?.dust ?? "#3a3d48"));
  works.sync(blockViews(s, (id) => sims.get(id)?.pos ?? thingSims.get(id)?.pos));
  syncAxisLines(s.cosmos.axes);
  syncPlaces(s);
  syncTown(s);
  syncRegions(s);
  ui.setState(s, live);
}

async function refresh(force = false) {
  if (!live || (!force && playing)) return;
  const s = await load(null);
  if (s) await apply(s);
}

async function refreshTimeline() {
  const t = (await (await fetch("/timeline")).json()) as Epoch[]; // core/stream.ts timeline()
  ui.setTimeline(t, viewing);
}

async function travel(epoch: number | null) {
  viewing = epoch;
  live = epoch === null;
  const s = await load(epoch);
  if (s) await apply(s);
  if (!live) for (const a of auras.values()) a.mesh.visible = false;
  else for (const a of auras.values()) a.mesh.visible = true;
  await refreshTimeline();
}

let pending: ReturnType<typeof setTimeout> | null = null;
const refreshSoon = () => {
  pending ??= setTimeout(() => {
    pending = null;
    void refresh();
    void refreshTimeline();
  }, 700);
};

const directorFocus = new THREE.Vector3();
let directorUntil = 0;
let director = true;
const WAVES = new Set(["axiom", "verb", "monument", "birth", "death", "era"]);

// ---------- who is thinking, and bubbles of what they say and do ----------
const thinking = new Map<string, { el: HTMLElement; since: number }>();
const bubbles = new Map<string, { el: HTMLElement; until: number }>();
const bubbleBox = document.getElementById("bubbles")!; // declared in index.html
const DEED: Record<string, string> = {
  speech: "says", make: "builds", monument: "raises a monument", gift: "gives", use: "uses", axiom: "invents a dimension", verb: "invents a verb",
  form: "sculpts", naming: "takes a sign", purpose: "finds a purpose", gather: "gathers dust", act: "acts", behold: "beholds", birth: "is born", shift: "moves", admire: "admires",
  guild: "guild", commission: "commission", landscape: "shapes the land", festival: "festival", discover: "discovers",
  power: "invents a power", trigger: "sets a work going", teach: "teaches", inherit: "inherits", courtship: "wishes for a child with",
};
const nameOf = (id: string) => sims.get(id)?.b.name ?? thingSims.get(id)?.e.name ?? id;

function stopThinking(id: string) {
  thinking.get(id)?.el.remove();
  thinking.delete(id);
}
function bubble(e: Ev) {
  if (!e.who || !DEED[e.kind] || !sims.has(e.who)) return;
  let b = bubbles.get(e.who);
  if (!b) {
    b = { el: document.createElement("div"), until: 0 };
    b.el.className = "bubble";
    bubbleBox.append(b.el);
    bubbles.set(e.who, b);
  }
  const what = e.kind === "speech" ? `&ldquo;${esc(e.text)}&rdquo;` : `${esc(DEED[e.kind])} ${e.target ? `<b>${esc(nameOf(e.target))}</b> ` : ""}${esc((e.text ?? "").slice(0, 140))}`;
  b.el.style.setProperty("--c", colorOf(e.who));
  b.el.innerHTML = `<small>${esc(nameOf(e.who))}</small>${what.slice(0, 400)}`;
  b.el.style.opacity = "1";
  b.until = uTime.value + (e.kind === "speech" ? 9 : 6);
}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function placeBubbles() {
  for (const [id, b] of bubbles) {
    const s = sims.get(id);
    if (!s || uTime.value > b.until + 1) {
      b.el.remove();
      bubbles.delete(id);
      continue;
    }
    if (uTime.value > b.until) b.el.style.opacity = "0";
    const p = project(s.pos);
    b.el.style.left = `${p.x}px`;
    b.el.style.top = `${p.y - 10}px`;
    b.el.style.display = p.front ? "" : "none";
  }
  for (const [id, t] of thinking) {
    const s = sims.get(id);
    if (!s || uTime.value - t.since > 240) {
      stopThinking(id);
      continue;
    }
    s.flash = Math.max(s.flash, 0.5 + 0.5 * Math.sin(uTime.value * 4)); // a slow pulse while it thinks
    const p = project(s.pos);
    t.el.style.left = `${p.x}px`;
    t.el.style.top = `${p.y}px`;
    t.el.style.display = p.front ? "" : "none";
  }
}

// ---------- playback: deeds arrive in bursts after a waking; replay them one by one, each taking time ----------
const DURATION: Record<string, number> = {
  burn: 2.6, found: 4, travel: 2.5, trade: 2.5, cosmic: 7, unmake: 3.2, whisper: 2.6, write: 3.2,
  gather: 2.8, make: 4, monument: 5.5, form: 3.5, gift: 2.6, use: 2.2, behold: 2.4, speech: 2.8, axiom: 4.5, verb: 3, birth: 3, death: 3.5, thought: 1.6, era: 4,
};
const playlist: Ev[] = [];
let gathering: { cast: string[]; until: number } | null = null;
let shakeUntil = 0;
let lastDeedAt = 0;
let nextTour = 0;
let playing = false;

// Ground grows under settlements with the works standing on it; roads join what beings keep walking between.
function syncTown(s: State) {
  const standing = [...thingSims.values()].filter((t) => !t.e.ruined && !t.e.holder);
  const places = [...placeMarks].map(([id, mk]) => ({ id, pos: mk.pos.clone(), works: standing.filter((t) => t.home === id).length, terrain: s.auras?.terrain?.[id] ?? null }));
  const where = (id: string) => placeMarks.get(id)?.pos ?? thingSims.get(id)?.target;
  const list = (s.roads ?? []).flatMap((r) => {
    const from = where(r.a);
    const to = where(r.b);
    return from && to ? [{ from: from.clone(), to: to.clone(), n: r.n }] : [];
  });
  town.sync(places, list);
}

// Errands: a being walks over to what it acts on, stays while the deed plays, then drifts home.
const errands = new Map<string, { to: () => THREE.Vector3 | undefined; until: number }>();
function errand(who: string | undefined, to: () => THREE.Vector3 | undefined, seconds: number) {
  if (who && sims.has(who)) errands.set(who, { to, until: uTime.value + seconds + 2 });
}

function cloudNear(at: THREE.Vector3): THREE.Vector3 | undefined {
  const axes = state?.cosmos.axes ?? [];
  const spaceless = !living(axes).some((a) => a.channel in SPATIAL);
  const clouds = (state?.cosmos.dust ?? []).map((c) => (spaceless ? new THREE.Vector3() : layout({ id: c.id, coords: c.coords }, axes)));
  return clouds.sort((a, b) => a.distanceTo(at) - b.distanceTo(at))[0];
}

function animate(e: Ev, seconds: number) {
  const who = e.who ? () => sims.get(e.who!)?.pos : () => undefined;
  const target = e.target ?? e.to;
  const there = target ? () => thingSims.get(target)?.pos ?? sims.get(target)?.pos : () => undefined;
  const touches = new Set(["make", "monument", "form", "gift", "use", "unmake", "behold", "trade", "accept", "admire"]);
  if (touches.has(e.kind) && target && target !== "sky" && target !== e.who) errand(e.who, there, seconds);
  if (e.kind === "gather") {
    const src = who() && cloudNear(who()!);
    if (src) errand(e.who, () => src, seconds);
    if (src) flows.add(() => src, who, STYLE.dust, seconds);
  } else if (e.kind === "make" || e.kind === "monument") {
    void refresh(true); // the new work appears now and condenses while the dust arrives
    flows.add(who, () => thingSims.get(target ?? "")?.pos ?? who(), STYLE.dust, seconds);
  } else if (e.kind === "gift") {
    flows.add(who, there, String(e.text).includes("matter") ? STYLE.dust : STYLE.energy, seconds);
  } else if (e.kind === "use") {
    flows.add(who, there, STYLE.pulse, seconds * 0.5);
    setTimeout(() => flows.add(there, who, STYLE.pulse, seconds * 0.5), seconds * 500);
  } else if (e.kind === "admire") {
    flows.add(who, there, STYLE.energy, seconds);
    const t = target ? thingSims.get(target) : undefined;
    if (t) t.flash = 1.5;
  } else if (e.kind === "behold" && target && target !== "sky") {
    flows.add(who, there, STYLE.gaze, seconds);
  } else if (e.kind === "form" || e.kind === "landscape" || e.kind === "guild" || e.kind === "commission") {
    void refresh(true);
  } else if (e.kind === "festival" && String(e.text ?? "").includes(" begins in ")) {
    // The festival gathers everyone standing in the place.
    void refresh(true);
    const at = placeMarks.get(String(e.target ?? ""))?.pos;
    const cast = at ? [...sims.values()].filter((x) => x.alive && x.target.distanceTo(at) < 25).map((x) => x.id) : [];
    if (cast.length > 1) gathering = { cast, until: uTime.value + 40 };
  } else if (e.kind === "courtship") {
    flows.add(who, () => sims.get(target ?? "")?.pos, STYLE.birth, seconds);
  } else if (e.kind === "teach") {
    flows.add(who, () => sims.get(target ?? "")?.pos, STYLE.glyph, seconds);
  } else if (e.kind === "trigger") {
    flows.add(() => thingSims.get(e.who ?? "")?.pos, there, STYLE.pulse, seconds);
    const t = target ? thingSims.get(target) : undefined;
    if (t) t.flash = 1.5;
  } else if (e.kind === "inherit") {
    flows.add(() => sims.get(target ?? "")?.pos, who, STYLE.birth, seconds);
  } else if (e.kind === "power") {
    flows.add(who, () => who()?.clone().add(new THREE.Vector3(0, 18, 0)), STYLE.glyph, seconds);
  } else if (e.kind === "discover") {
    flows.add(who, () => who()?.clone().add(new THREE.Vector3(0, 18, 0)), STYLE.glyph, seconds);
  } else if (e.kind === "birth") {
    void refresh(true);
    const parent = (e as { parent?: string }).parent;
    if (parent) setTimeout(() => flows.add(() => sims.get(parent)?.pos, who, STYLE.birth, seconds), 300);
  } else if (e.kind === "unmake") {
    flows.add(there, who, STYLE.ruin, seconds);
    const t = target ? thingSims.get(target) : undefined;
    if (t) t.flash = 2.5;
  } else if (e.kind === "whisper") {
    flows.add(who, () => sims.get(e.to ?? "")?.pos, STYLE.secret, seconds);
  } else if (e.kind === "write") {
    flows.add(who, () => who()?.clone().add(new THREE.Vector3(0, 14, 0)), STYLE.glyph, seconds);
  } else if (e.kind === "death") {
    flows.add(who, () => who()?.clone().add(new THREE.Vector3(0, 30, 0)), STYLE.ash, seconds);
  } else if (e.kind === "burn") {
    const src = thingSims.get(e.who ?? "");
    if (src) {
      src.flash = 2.5;
      for (const s of [...sims.values()].filter((x) => x.alive && x.pos.distanceTo(src.pos) < 20)) flows.add(() => src.pos, () => s.pos, STYLE.fire, seconds);
    }
  } else if (e.kind === "cosmic") {
    cosmicSpectacle(e, seconds);
  } else if (e.kind === "scene") {
    const cast = e.cast ?? [];
    if (cast.length > 1) gathering = { cast, until: uTime.value + 30 };
  }
}

// ---------- cosmic events: the heavens act, so the whole sky shows it ----------
function cosmicSpectacle(e: Ev, seconds: number) {
  ui.title(String(e.text ?? ""), String(e.event ?? "the heavens"));
  const alive = [...sims.values()].filter((s) => s.alive);
  const biggest = (state?.cosmos.dust ?? []).slice().sort((a, b) => b.amount - a.amount)[0];
  const cloudPos = biggest ? cloudNear(new THREE.Vector3()) ?? new THREE.Vector3() : new THREE.Vector3();
  if (e.event === "comet") {
    const far = new THREE.Vector3().randomDirection().multiplyScalar(260);
    flows.add(() => far, () => cloudPos, STYLE.comet, seconds * 0.7);
    setTimeout(() => { dust.wave(cloudPos); supernova(cloudPos, new THREE.Color("#cfe8ff"), 500, 30); void refresh(true); }, seconds * 700);
  } else if (e.event === "storm") {
    shakeUntil = uTime.value + seconds;
    for (const s of alive.slice(0, 6)) setTimeout(() => dust.wave(s.pos), Math.random() * seconds * 800);
    setTimeout(() => void refresh(true), seconds * 600);
  } else if (e.event === "void") {
    flows.add(() => cloudPos.clone().add(new THREE.Vector3().randomDirection().multiplyScalar(30)), () => cloudPos, STYLE.dark, seconds);
    setTimeout(() => void refresh(true), seconds * 900);
  } else if (e.event === "abundance") {
    for (const s of alive) flows.add(() => s.pos.clone().add(new THREE.Vector3(0, 45, 0)), () => s.pos, STYLE.rain, seconds * (0.6 + Math.random() * 0.4));
  } else if (e.event === "drought") {
    for (const s of alive) flows.add(() => s.pos, () => s.pos.clone().add(new THREE.Vector3(0, 35, 0)), STYLE.ash, seconds * 0.8);
  } else {
    dust.wave(new THREE.Vector3());
  }
}

function pump() {
  const e = playlist.shift();
  if (!e) {
    playing = false;
    refreshSoon();
    return;
  }
  playing = true;
  // A long backlog plays faster, so the screen never lags far behind the universe.
  const speed = playlist.length > 24 ? 0.25 : playlist.length > 10 ? 0.55 : 1;
  const seconds = (DURATION[e.kind] ?? 0.7) * speed;
  playEvent(e);
  animate(e, seconds);
  lastDeedAt = uTime.value;
  setTimeout(pump, seconds * 1000);
}

function onEvent(e: Ev) {
  if (!live) return;
  if (e.kind === "wake") return playEvent(e); // thinking shows at once
  playlist.push(e);
  if (!playing) pump();
}

function playEvent(e: Ev) {
  if (e.kind === "wake" && e.who) {
    stopThinking(e.who);
    const el = document.createElement("div");
    el.className = "thinking";
    el.textContent = "thinking...";
    bubbleBox.append(el);
    thinking.set(e.who, { el, since: uTime.value });
    directorFocus.copy(sims.get(e.who)?.pos ?? new THREE.Vector3());
    directorUntil = uTime.value + 4;
    return;
  }
  if (e.who && (e.kind === "thought" || e.kind === "falter" || e.kind === "death")) stopThinking(e.who);
  bubble(e);
  const at = (e.who && (sims.get(e.who) ?? thingSims.get(e.who))?.pos) || (e.target && thingSims.get(e.target)?.pos) || null;
  if (at) {
    directorFocus.copy(at);
    directorUntil = uTime.value + 6;
  }
  if (WAVES.has(e.kind)) dust.wave(at ?? new THREE.Vector3());
  const sim = e.who ? sims.get(e.who) : undefined;
  if (sim) sim.flash = Math.min(2.5, sim.flash + (e.kind === "axiom" ? 2.5 : 0.9));
  const target = e.target ? thingSims.get(e.target) : undefined;
  if (target) target.flash = Math.min(2.5, target.flash + 1.2);
  if (e.kind === "axiom") supernova(new THREE.Vector3(), new THREE.Color("#ffffff"), 600, 40);
  if (e.kind === "birth" && sim) supernova(sim.pos, sim.color, 80, 6);
  ui.push(e);
}

async function boot() {
  await refresh();
  for (const n of state?.narration ?? []) ui.narration(n);
  ui.setHistory((await (await fetch("/history")).json()) as Ev[]); // core/stream.ts /history
  await refreshTimeline();
  const es = new EventSource("/events");
  es.addEventListener("chronicle", (m) => onEvent(JSON.parse(m.data) as Ev)); // chronicle lines are Ev
  es.addEventListener("narration", (m) => ui.narration(JSON.parse(m.data) as Ev));
  setInterval(() => void refresh(), 5000);
}

// ---------- picking ----------
const ray = new THREE.Raycaster();
const mouse = new THREE.Vector2();
function pick(ev: MouseEvent): { kind: "being" | "thing"; id: string; name: string } | undefined {
  mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  ray.params.Points = { threshold: Math.max(1.2, camera.position.length() / 60) };
  const sHit = ray.intersectObject(stars)[0];
  const tHit = ray.intersectObject(things)[0];
  const pickStar = sHit && (!tHit || sHit.distanceToRay! <= tHit.distanceToRay!);
  if (pickStar && sHit.index !== undefined) {
    const s = [...sims.values()][sHit.index];
    return s && { kind: "being", id: s.id, name: s.b.name };
  }
  if (tHit?.index !== undefined) {
    const t = [...thingSims.values()][tHit.index];
    return t && { kind: "thing", id: t.id, name: `${t.e.name} (thing)` };
  }
  return undefined;
}
canvas.addEventListener("pointermove", (ev) => ui.tooltip(pick(ev)?.name, ev.clientX, ev.clientY));
canvas.addEventListener("click", (ev) => {
  const p = pick(ev);
  if (p) ui.open({ kind: p.kind, id: p.id });
});
// Way home: double-click empty space or close the drawer to drop the selection and reset the view.
function resetView() {
  selected = null;
  camera.position.set(0, 28, 120);
}
canvas.addEventListener("dblclick", (ev) => {
  if (!pick(ev)) resetView();
});
document.getElementById("drawer-close")?.addEventListener("click", resetView);
// Timelapse: the whole history of the world, epoch by epoch, from the git record.
let lapsing = false;
document.getElementById("timelapse")?.addEventListener("click", async (ev) => {
  const btn = ev.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
  if (lapsing) {
    lapsing = false;
    return;
  }
  lapsing = true;
  btn?.setAttribute("aria-pressed", "true");
  const epochs = ((await (await fetch("/timeline")).json()) as Epoch[]).map((t) => t.epoch).filter((n) => n > 0); // core/stream.ts timeline()
  for (const n of epochs) {
    if (!lapsing) break;
    await travel(n);
    await new Promise((r) => setTimeout(r, 900));
  }
  lapsing = false;
  btn?.setAttribute("aria-pressed", "false");
  await travel(null);
});
document.getElementById("director")?.addEventListener("click", (ev) => {
  director = !director;
  if (ev.currentTarget instanceof HTMLElement) ev.currentTarget.textContent = director ? "director on" : "director off";
});

// ---------- sound (opt-in; browsers block autoplay) ----------
let audio: AudioContext | null = null;
const voices = new Map<string, { osc: OscillatorNode; gain: GainNode }>();
ui.onSoundToggle(() => {
  if (audio) {
    void audio.close();
    audio = null;
    voices.clear();
    return false;
  }
  audio = new AudioContext();
  return true;
});
function updateSound(axes: Axis[]) {
  if (!audio) return;
  const snd = byChannel(axes, "sound");
  const singers = snd.length ? [...sims.values()].filter((s) => s.alive).sort((a, b) => b.b.energy - a.b.energy).slice(0, 12) : [];
  const keep = new Set(singers.map((s) => s.id));
  for (const [id, v] of voices) {
    if (keep.has(id)) continue;
    v.gain.gain.setTargetAtTime(0, audio.currentTime, 0.5);
    v.osc.stop(audio.currentTime + 2);
    voices.delete(id);
  }
  for (const s of singers) {
    let v = voices.get(s.id);
    if (!v) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      gain.gain.value = 0;
      osc.connect(gain).connect(audio.destination);
      osc.start();
      v = { osc, gain };
      voices.set(s.id, v);
    }
    v.osc.frequency.setTargetAtTime(110 * 2 ** (avg(s.b, snd, 0.5) * 3), audio.currentTime, 0.4);
    v.gain.gain.setTargetAtTime(0.018 * (1 + s.flash), audio.currentTime, 0.3);
  }
}

// ---------- frame ----------
let trailTick = 0;
const lookAt = new THREE.Vector3();
function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  uTime.value += dt;
  const axes = state?.cosmos.axes ?? [];
  const spaceless = !living(axes).some((a) => a.channel in SPATIAL);
  trailTick += dt;
  // Beings drift around their place, and gather close while they meet.
  const meeting = gathering && uTime.value < gathering.until ? gathering.cast.map((id) => sims.get(id)?.target).filter((v): v is THREE.Vector3 => !!v) : [];
  const centre = meeting.length ? meeting.reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(1 / meeting.length) : null;
  // Things wielding shelter draw idle beings nearby to sit by them.
  const shelters = [...thingSims.values()].filter((t) => !t.e.ruined && (t.e.powers ?? []).includes("shelter")).map((t) => t.pos);
  for (const s of sims.values()) {
    if (spaceless) s.target = layout(s.b, axes, s.b.generation);
    const goal = s.target.clone();
    const job = errands.get(s.id);
    const jobAt = job && uTime.value < job.until ? job.to() : undefined;
    if (job && !jobAt) errands.delete(s.id);
    const roof = shelters.find((p) => p.distanceTo(s.target) < 16);
    if (jobAt) goal.copy(jobAt).add(new THREE.Vector3(Math.cos(s.phase) * 2.2, 0.5, Math.sin(s.phase) * 2.2));
    else if (roof && s.alive) goal.lerp(roof, 0.7).add(new THREE.Vector3(Math.cos(s.phase) * 2.5, 0, Math.sin(s.phase) * 2.5));
    if (centre && gathering?.cast.includes(s.id)) goal.lerp(centre, 0.75).add(new THREE.Vector3(Math.cos(s.phase) * 3, Math.sin(s.phase * 2) * 1.5, Math.sin(s.phase) * 3));
    if (s.alive) goal.add(new THREE.Vector3(Math.sin(uTime.value * 0.31 + s.phase) * 1.6, Math.sin(uTime.value * 0.23 + s.phase * 2) * 1.1, Math.cos(uTime.value * 0.27 + s.phase) * 1.6));
    s.pos.lerp(goal, 1 - Math.exp(-dt * 1.4));
    s.flash *= Math.exp(-dt * 1.2);
    if (trailTick > 0.25) s.trail = [...s.trail.slice(-24), s.pos.clone()];
  }
  for (const t of thingSims.values()) {
    const holder = t.e.holder ? sims.get(t.e.holder) : undefined;
    if (holder) t.target = holder.pos.clone().add(new THREE.Vector3(Math.cos(uTime.value * 0.8 + t.phase) * 2.6, 1.2, Math.sin(uTime.value * 0.8 + t.phase) * 2.6));
    else if (spaceless && !t.home) t.target = layout({ id: t.id, coords: {} }, axes).multiplyScalar(1.6);
    t.pos.lerp(t.target, 1 - Math.exp(-dt));
    t.flash *= Math.exp(-dt);
  }
  if (trailTick > 0.25) trailTick = 0;
  dust.update(dt);
  works.update((id) => sims.get(id)?.pos ?? thingSims.get(id)?.pos, dt);
  if (trailTick === 0) remnants.set([...sims.values()].filter((s) => !s.alive).map((s) => ({ id: s.id, pos: s.pos, color: new THREE.Color(SPECIES[s.b.species] ?? "#888").multiplyScalar(0.5), size: 14 + s.b.generation * 2 })));
  (scene.background as THREE.Color).lerp(new THREE.Color(ERA[state?.cosmos.era ?? "Silence"]?.bg ?? "#000"), 1 - Math.exp(-dt * 0.5));
  writeLayer(stars, [...sims.values()]);
  writeLayer(things, [...thingSims.values()]);
  updateLines(axes);
  updateBursts();
  flows.update();
  for (const a of auras.values()) {
    const t = a.follow ? (a.kind === "being" ? sims.get(a.follow) : thingSims.get(a.follow)) : undefined;
    if (t) (a.mesh.position.copy(t.pos), a.mesh.quaternion.copy(camera.quaternion));
    if (t && "e" in t) a.mesh.scale.setScalar(THREE.MathUtils.lerp(a.mesh.scale.x, sizeFor(a.kind, t.e.energy ?? 1), 1 - Math.exp(-dt)));
  }
  // Selection: a ring around the chosen one, and the camera drifts toward it.
  const sel = selected ? sims.get(selected) ?? thingSims.get(selected) : undefined;
  ring.visible = !!sel;
  if (sel) {
    ring.position.copy(sel.pos);
    ring.quaternion.copy(camera.quaternion);
    ring.scale.setScalar((0.6 + sel.size * 0.15) * (1 + Math.sin(uTime.value * 3) * 0.08));
    lookAt.lerp(sel.pos, 1 - Math.exp(-dt * 2));
    controls.target.copy(lookAt);
  } else {
    // Director: drift toward where something just happened; when the world is quiet, visit someone.
    if (director && uTime.value - lastDeedAt > 12 && uTime.value > nextTour) {
      const alive = [...sims.values()].filter((s) => s.alive);
      const who = alive[Math.floor(Math.random() * alive.length)];
      if (who) (directorFocus.copy(who.pos), (directorUntil = uTime.value + 8));
      nextTour = uTime.value + 11;
    }
    const goal = director && uTime.value < directorUntil ? directorFocus : new THREE.Vector3();
    lookAt.lerp(goal, 1 - Math.exp(-dt * 0.6));
    controls.target.copy(lookAt);
  }
  point.scale.setScalar(1 + Math.sin(uTime.value * 1.3) * 0.15);
  point.visible = spaceless; // once space exists the Point is only history, not a lamp in the middle of town
  updateSound(axes);
  placeLabels();
  placeBubbles();
  placePlaceLabels();
  placeRegionLabels();
  controls.update();
  if (uTime.value < shakeUntil) camera.position.add(new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, 0));
  composer.render();
  requestAnimationFrame(frame);
}

void boot().then(() => requestAnimationFrame(frame));
