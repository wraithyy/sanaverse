// The beings' eye: renders one view of the universe (a thing, a being, or the whole sky) for a screenshot.
// Same layout and materials as the observatory, so beings see what the watchers see.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { STAR_VERT, STAR_FRAG, auraShader, backdropShader } from "./shaders";
import { createDust } from "./dust";
import { createBlocks, addLights, blockViews } from "./blocks";
import { createTown, plotAt } from "./town";
import { SPECIES, SPATIAL, ERA, living, layoutAt, look } from "./world";
import type { State } from "./types";

declare global {
  interface Window { __ready?: boolean; __error?: string }
}

const params = new URLSearchParams(location.search);
const target = params.get("target") ?? "sky";
const SIZE = 384;
const canvas = document.getElementById("eye");
if (!(canvas instanceof HTMLCanvasElement)) throw new Error("missing canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(SIZE, SIZE, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 4000);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(SIZE, SIZE), 0.35, 0.3, 0.85));
composer.addPass(new OutputPass());
const uTime = { value: 30 };

async function main() {
  const s = (await (await fetch("/state")).json()) as State; // shape produced by core/stream.ts
  const axes = s.cosmos.axes;
  const spaceless = !living(axes).some((a) => a.channel in SPATIAL);
  const at = (b: { id: string; coords: Record<string, number> }, gen = 0) => layoutAt(b, axes, gen, uTime.value);
  scene.background = new THREE.Color(ERA[s.cosmos.era]?.bg ?? "#000");

  const dust = createDust(scene, uTime, true);
  dust.setClouds((s.cosmos.dust ?? []).map((c) => ({ pos: spaceless ? new THREE.Vector3() : at(c), amount: c.amount })), new THREE.Color(ERA[s.cosmos.era]?.dust ?? "#3a3d48"));
  dust.update(1);

  // Beings as stars.
  const alive = s.beings.filter((b) => b.alive);
  const g = new THREE.BufferGeometry();
  const pos: number[] = [], col: number[] = [], size: number[] = [], zero: number[] = [];
  const where = new Map<string, THREE.Vector3>();
  for (const b of alive) {
    const p = at(b, b.generation);
    where.set(b.id, p);
    const l = look(b, axes);
    pos.push(p.x, p.y, p.z);
    col.push(l.color.r, l.color.g, l.color.b);
    size.push(s.auras?.blocks?.[b.id]?.length ? l.size * 0.45 : l.size); // a being with a body is a small core inside it
    zero.push(0);
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("size", new THREE.Float32BufferAttribute(size, 1));
  for (const k of ["pulse", "phase", "flash"]) g.setAttribute(k, new THREE.Float32BufferAttribute(zero, 1));
  const stars = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, uniforms: { t: uTime }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, vertexColors: true }));
  stars.renderOrder = 10;
  scene.add(stars);

  // Things and bodies as the blocks their makers placed.
  for (const e of s.entities) where.set(e.id, at(e));

  // Settlements as the observatory shows them: ground and land under each place, works on their plots, roads between.
  const places = (s.places ?? []).map((p) => {
    const centre = spaceless ? new THREE.Vector3() : at(p);
    const here = s.entities.filter((e) => !e.holder && where.get(e.id)!.distanceTo(centre) < 18).sort((a, b) => (a.born ?? 0) - (b.born ?? 0) || a.id.localeCompare(b.id));
    here.forEach((e, k) => where.set(e.id, centre.clone().add(plotAt(k))));
    where.set(p.id, centre);
    return { id: p.id, pos: centre, works: here.filter((e) => !e.ruined).length, terrain: s.auras?.terrain?.[p.id] ?? null };
  });
  createTown(scene).sync(places, (s.roads ?? []).flatMap((r) => {
    const a = where.get(r.a);
    const b = where.get(r.b);
    return a && b ? [{ from: a.clone(), to: b.clone(), n: r.n }] : [];
  }));
  const works = createBlocks(scene, true);
  addLights(scene);
  works.sync(blockViews(s, (id) => where.get(id)));

  // Auras: the sky, and the glow of the target.
  // Broken being-written shaders are left out, exactly as in the observatory.
  const compiles = (m: THREE.Mesh) => {
    renderer.compile(new THREE.Scene().add(m), camera);
    const program = (renderer.properties.get(m.material as THREE.Material) as { currentProgram?: { diagnostics?: { runnable: boolean } } }).currentProgram; // three internals
    return program?.diagnostics?.runnable !== false;
  };
  for (const src of Object.values(s.auras?.axes ?? {})) {
    const sh = backdropShader(src);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ ...sh, uniforms: { t: uTime }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
    m.frustumCulled = false;
    m.renderOrder = -1;
    if (compiles(m)) scene.add(m);
  }
  const ownAura = s.auras?.entities[target] ?? s.auras?.beings?.[target];
  const focus = where.get(target);
  if (ownAura && focus) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(9, 9), new THREE.ShaderMaterial({ ...auraShader(ownAura), uniforms: { t: uTime }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.position.copy(focus);
    if (compiles(m)) scene.add(m);
  }

  // Frame the view: close on the target, or the whole sky.
  if (focus) {
    const e = s.entities.find((x) => x.id === target);
    const isPlace = (s.places ?? []).some((p) => p.id === target);
    const radius = isPlace ? 13 : e ? Math.min(e.monument ? 30 : 16, 1.6 + Math.sqrt(e.matter ?? 1) * (e.monument ? 0.9 : 0.5)) : 6;
    camera.position.copy(focus).add(new THREE.Vector3(0.6, 0.35, 1).normalize().multiplyScalar(radius * 3.2));
    camera.lookAt(focus);
  } else {
    camera.position.set(0, 70, 170);
    camera.lookAt(0, 0, 0);
  }
  for (const m of scene.children) if (m instanceof THREE.Mesh && m.geometry instanceof THREE.PlaneGeometry) m.quaternion.copy(camera.quaternion);

  works.update((id) => where.get(id), 0);
  for (let i = 0; i < 3; i++) composer.render();
  window.__ready = true;
}

main().catch((e: unknown) => {
  window.__error = String(e);
  window.__ready = true;
});
