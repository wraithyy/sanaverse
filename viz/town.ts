// Settlements and roads: a founded place gets ground under its feet that grows with the works around it,
// and wherever beings keep walking between places (to give, use, trade, travel) a road of stones appears.
import * as THREE from "three";

export type TownPlace = { id: string; pos: THREE.Vector3; works: number; terrain?: [number, number, number, string?][] | null };
export type Road = { from: THREE.Vector3; to: THREE.Vector3; n: number };

const geo = new THREE.BoxGeometry(1, 1, 1);

// Plots: works in a settlement stand on a ring layout around its centre, so they never overlap.
export const PLOT = 7;
const ringOf = (k: number) => Math.ceil((-3 + Math.sqrt(9 + 12 * (k + 1))) / 6); // ring R holds 6R plots
export function plotAt(k: number) {
  const r = Math.max(1, ringOf(k));
  const first = 3 * (r - 1) * r;
  const a = ((k - first) / (6 * r)) * Math.PI * 2 + r * 0.4;
  return new THREE.Vector3(Math.cos(a) * r * PLOT, 0, Math.sin(a) * r * PLOT);
}
const groundRadius = (works: number) => Math.round((Math.max(1, ringOf(Math.max(0, works - 1))) * PLOT + 5) / 1.1);
const mat = () => new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
const GROUND = ["#5d5448", "#665c4e", "#544c42", "#6d6253"];

const rand = (i: number, k: number) => {
  const x = Math.sin(i * 91.3 + k * 47.9) * 24634.6345;
  return x - Math.floor(x);
};

export function createTown(scene: THREE.Scene) {
  const grounds = new Map<string, { mesh: THREE.InstancedMesh; land: THREE.InstancedMesh; key: string }>();
  let roadMesh: THREE.InstancedMesh | null = null;
  let roadKey = "";
  const m = new THREE.Matrix4();
  const c = new THREE.Color();

  // The land beings laid by hand, on the same grid as the ground: hills, terraces, water, gardens.
  function land(p: TownPlace) {
    const list = p.terrain ?? [];
    const mesh = new THREE.InstancedMesh(geo, mat(), Math.max(1, list.length));
    list.forEach((b, i) => {
      mesh.setMatrixAt(i, m.makeTranslation(b[0], b[1] + 1, b[2]));
      mesh.setColorAt(i, c.set(b[3] ?? "#6c8f47"));
    });
    mesh.count = list.length;
    mesh.scale.set(1.1, 0.5, 1.1);
    mesh.position.copy(p.pos).add(new THREE.Vector3(0, -0.6, 0));
    return mesh;
  }

  function ground(p: TownPlace) {
    // Radius grows with the settlement (a bare clearing at first, a broad plaza once many works stand) and the land laid on it.
    const reach = Math.max(0, ...(p.terrain ?? []).map((b) => Math.max(Math.abs(b[0]), Math.abs(b[2])) + 1));
    const r = Math.max(groundRadius(p.works), reach);
    const cells: [number, number, number][] = [];
    for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
      const d = Math.hypot(x, z);
      if (d > r + rand(x * 31 + z, 1) * 1.2 - 0.6) continue;
      cells.push([x, d > r - 1.5 ? -0.35 : 0, z]);
    }
    const mesh = new THREE.InstancedMesh(geo, mat(), cells.length);
    cells.forEach(([x, y, z], i) => {
      mesh.setMatrixAt(i, m.makeTranslation(x, y, z));
      mesh.setColorAt(i, c.set(GROUND[Math.floor(rand(i, 2) * GROUND.length)]!).multiplyScalar(0.85 + rand(i, 3) * 0.3));
    });
    mesh.scale.set(1.1, 0.5, 1.1);
    mesh.position.copy(p.pos).add(new THREE.Vector3(0, -0.6, 0));
    return mesh;
  }

  function roads(list: Road[]) {
    const stones: { at: THREE.Vector3; shade: number }[] = [];
    for (const rd of list) {
      const dir = rd.to.clone().sub(rd.from);
      const len = dir.length();
      if (len < 1) continue;
      const side = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      const width = 1 + Math.min(2, Math.floor(rd.n / 4));
      for (let s = 0; s < len; s += 1.6) {
        const at = rd.from.clone().addScaledVector(dir, s / len).add(new THREE.Vector3(0, -0.6, 0));
        for (let k = 0; k < width; k++) stones.push({ at: at.clone().addScaledVector(side, (k - (width - 1) / 2) * 1.1), shade: rand(stones.length, 4) });
      }
    }
    const mesh = new THREE.InstancedMesh(geo, mat(), Math.max(1, stones.length));
    stones.forEach((st, i) => {
      mesh.setMatrixAt(i, m.compose(st.at, new THREE.Quaternion(), new THREE.Vector3(1, 0.35, 1)));
      mesh.setColorAt(i, c.set("#7a7064").multiplyScalar(0.8 + st.shade * 0.35));
    });
    mesh.count = stones.length;
    return mesh;
  }

  return {
    sync(places: TownPlace[], list: Road[]) {
      const keep = new Set<string>();
      for (const p of places) {
        keep.add(p.id);
        const key = `${groundRadius(p.works)}:${p.pos.toArray().map((v) => v.toFixed(1)).join(",")}:${(p.terrain ?? []).length}:${JSON.stringify((p.terrain ?? []).slice(-3))}`;
        const g = grounds.get(p.id);
        if (g?.key === key) continue;
        if (g) (scene.remove(g.mesh), scene.remove(g.land));
        const mesh = ground(p);
        const lnd = land(p);
        scene.add(mesh, lnd);
        grounds.set(p.id, { mesh, land: lnd, key });
      }
      for (const [id, g] of grounds) if (!keep.has(id)) (scene.remove(g.mesh), scene.remove(g.land), grounds.delete(id));
      const rk = list.map((r) => `${r.from.toArray().map((v) => v.toFixed(0))}-${r.to.toArray().map((v) => v.toFixed(0))}-${Math.min(8, r.n)}`).join("|");
      if (rk === roadKey) return;
      roadKey = rk;
      if (roadMesh) scene.remove(roadMesh);
      roadMesh = list.length ? roads(list) : null;
      if (roadMesh) scene.add(roadMesh);
    },
  };
}
