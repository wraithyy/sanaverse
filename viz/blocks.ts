// Works and bodies made of blocks: solid, lit cubes placed by the beings themselves.
// One block is one unit of matter. Blocks a plan wants but matter does not yet cover stand as pale scaffolding;
// a crumbled work lies as a heap of rubble until the dust takes it back; old works weather toward grey.
import * as THREE from "three";
import { SPECIES } from "./world";
import type { State } from "./types";

export type Block = [number, number, number, string?];
export type BlockView = { id: string; pos: THREE.Vector3; blocks: Block[] | null; matter: number; cell: number; tint: THREE.Color; ruined?: boolean; age?: number };

const MAX_PER_WORK = 2000;
const geo = new THREE.BoxGeometry(1, 1, 1);
const WEATHERED = new THREE.Color("#8a8478");
const SOOT = new THREE.Color("#3c3a36");

// A work with no designed form is a plain heap of its matter.
function heap(n: number): Block[] {
  const out: Block[] = [];
  const side = Math.max(1, Math.ceil(Math.cbrt(n)));
  for (let i = 0; i < n && i < MAX_PER_WORK; i++) out.push([(i % side) - Math.floor(side / 2), Math.floor(i / (side * side)), (Math.floor(i / side) % side) - Math.floor(side / 2)]);
  return out;
}

const rand = (i: number, k: number) => {
  const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

type Work = { solid: THREE.InstancedMesh; ghost: THREE.InstancedMesh | null; key: string; shown: number; target: number; follow: string; cell: number };

export function createBlocks(scene: THREE.Scene, instant = false) {
  const works = new Map<string, Work>();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  const ghostMat = new THREE.MeshStandardMaterial({ color: 0xcfd8e8, transparent: true, opacity: 0.13, depthWrite: false, roughness: 1 });

  function build(v: BlockView, plan: Block[], standing: number): Work {
    const solidList = plan.slice(0, standing);
    const solid = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.04 }), Math.max(1, solidList.length));
    const foot = Math.max(4, Math.ceil(Math.sqrt(solidList.length)) * 2);
    solidList.forEach((b, i) => {
      c.set(b[3] ?? `#${v.tint.getHexString()}`).lerp(WEATHERED, Math.min(0.45, v.age ?? 0));
      if (v.ruined) {
        // Rubble: the same blocks, fallen into a low tumbled heap around where the work stood.
        const r = Math.sqrt(rand(i, 1)) * foot * 0.5;
        const a = rand(i, 2) * Math.PI * 2;
        const y = Math.floor(rand(i, 3) * rand(i, 4) * 3);
        e.set(rand(i, 5) * 0.8, rand(i, 6) * 3, rand(i, 7) * 0.8);
        m.compose(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), q.setFromEuler(e), new THREE.Vector3(0.9, 0.9, 0.9));
        c.lerp(SOOT, 0.45);
      } else m.makeTranslation(b[0], b[1], b[2]);
      solid.setMatrixAt(i, m);
      solid.setColorAt(i, c);
    });
    solid.count = instant || v.ruined ? solidList.length : 0;
    solid.frustumCulled = false;
    scene.add(solid);
    const planned = v.ruined ? [] : plan.slice(standing);
    let ghost: THREE.InstancedMesh | null = null;
    if (planned.length) {
      const g = new THREE.InstancedMesh(geo, ghostMat, planned.length);
      planned.forEach((b, i) => g.setMatrixAt(i, m.compose(new THREE.Vector3(b[0], b[1], b[2]), q.identity(), new THREE.Vector3(0.86, 0.86, 0.86))));
      g.frustumCulled = false;
      g.renderOrder = 2;
      scene.add(g);
      ghost = g;
    }
    return { solid, ghost, key: "", shown: solid.count, target: solidList.length, follow: v.id, cell: v.cell };
  }

  const drop = (wk: Work) => {
    scene.remove(wk.solid);
    if (wk.ghost) scene.remove(wk.ghost);
  };

  return {
    sync(views: BlockView[]) {
      const keep = new Set<string>();
      for (const v of views) {
        keep.add(v.id);
        const plan = (v.blocks?.length ? v.blocks : heap(v.matter)).slice(0, MAX_PER_WORK);
        const standing = Math.min(plan.length, Math.max(0, v.matter));
        const key = `${plan.length}:${standing}:${v.ruined ? 1 : 0}:${Math.round((v.age ?? 0) * 20)}:${JSON.stringify(plan.slice(0, 4))}`;
        let wk = works.get(v.id);
        if (!wk || wk.key !== key) {
          const shown = wk?.shown ?? 0;
          if (wk) drop(wk);
          wk = build(v, plan, standing);
          wk.key = key;
          if (!instant && !v.ruined) wk.shown = Math.min(shown, standing);
          works.set(v.id, wk);
        }
        wk.cell = v.cell;
        wk.solid.position.copy(v.pos);
      }
      for (const [id, wk] of works) if (!keep.has(id)) (drop(wk), works.delete(id));
    },
    // Blocks appear one after another, as if laid by hand.
    update(get: (id: string) => THREE.Vector3 | undefined, dt: number) {
      for (const wk of works.values()) {
        const p = get(wk.follow);
        if (p) wk.solid.position.copy(p);
        wk.solid.scale.setScalar(wk.cell);
        if (wk.ghost) (wk.ghost.position.copy(wk.solid.position), wk.ghost.scale.setScalar(wk.cell));
        if (wk.shown < wk.target) wk.shown = Math.min(wk.target, wk.shown + Math.max(1, wk.target * dt * 0.4));
        else if (wk.shown > wk.target) wk.shown = wk.target;
        wk.solid.count = Math.floor(wk.shown);
      }
    },
  };
}

// Cell size: monuments are built of big blocks, carried things and bodies of small ones.
// Rubble stays visible until its last matter has returned to the dust.
export function blockViews(s: State, at: (id: string) => THREE.Vector3 | undefined): BlockView[] {
  const epoch = s.cosmos.epoch;
  return [
    ...s.entities.filter((e) => (e.matter ?? 0) > 0 && !e.disabled).map((e) => ({
      id: e.id, pos: at(e.id) ?? new THREE.Vector3(), blocks: s.auras?.blocks?.[e.id] ?? null, matter: e.matter ?? 0,
      cell: e.monument ? 0.5 : e.holder ? 0.15 : 0.3, tint: new THREE.Color(e.monument ? "#d8c49a" : "#a89880"),
      ruined: !!e.ruined, age: e.born !== undefined ? (epoch - e.born) / 80 : 0,
    })),
    ...s.beings.filter((b) => b.alive && s.auras?.blocks?.[b.id]?.length).map((b) => ({ id: b.id, pos: at(b.id) ?? new THREE.Vector3(), blocks: s.auras?.blocks?.[b.id] ?? null, matter: 300, cell: 0.22, tint: new THREE.Color(SPECIES[b.species] ?? "#ccc") })),
  ];
}

export function addLights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2018, 1.1));
  const sun = new THREE.DirectionalLight(0xfff2dc, 1.6);
  sun.position.set(60, 120, 80);
  scene.add(sun);
}
