// Where and how things appear: shared by the observatory and the eye, so beings see what the watcher sees.
import * as THREE from "three";
import type { Axis, Being } from "./types";

export const SPECIES: Record<string, string> = { claude: "#ffb185", codex: "#8fe6ff", gemini: "#c8a0ff", mock: "#d6d6d6" };
export const R = 60;
export const SPATIAL: Record<string, number> = { x: 0, y: 1, z: 2 };
export const ERA: Record<string, { bg: string; dust: string }> = {
  Silence: { bg: "#000000", dust: "#6a6e80" },
  Weaving: { bg: "#01030b", dust: "#5a7ac0" },
  Solidification: { bg: "#080502", dust: "#c09650" },
  Life: { bg: "#010806", dust: "#4fc09a" },
};

export const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261) / 4294967296;
export const norm = (b: { coords: Record<string, number> }, a: Axis) => Math.min(1, Math.max(0, ((b.coords[a.name] ?? (a.min + a.max) / 2) - a.min) / (a.max - a.min || 1)));
export const living = (axes: Axis[]) => axes.filter((a) => !a.disabled);
export const byChannel = (axes: Axis[], ch: string) => living(axes).filter((a) => a.channel === ch);
export const avg = (b: { coords: Record<string, number> }, axes: Axis[], fallback: number) => (axes.length ? axes.reduce((s, a) => s + norm(b, a), 0) / axes.length : fallback);

export function layoutAt(b: { id: string; coords: Record<string, number> }, axes: Axis[], gen: number, time: number): THREE.Vector3 {
  const spatial = living(axes).filter((a) => a.channel in SPATIAL);
  const h = hash(b.id);
  if (!spatial.length) {
    // Before space is invented, beings circle the Point on private, tilted 3D orbits.
    const r = 5 + gen * 2.2 + h * 7;
    const ang = h * Math.PI * 2 + time * (0.05 + h * 0.08);
    const tilt = (hash(b.id + "tilt") - 0.5) * Math.PI;
    const node = hash(b.id + "node") * Math.PI * 2;
    return new THREE.Vector3(Math.cos(ang) * r, 0, Math.sin(ang) * r).applyAxisAngle(new THREE.Vector3(1, 0, 0), tilt).applyAxisAngle(new THREE.Vector3(0, 1, 0), node);
  }
  const v = new THREE.Vector3((h - 0.5) * 3, (hash(b.id + "y") - 0.5) * 3, (hash(b.id + "z") - 0.5) * 3);
  for (const ch of ["x", "y", "z"]) {
    const ax = spatial.filter((a) => a.channel === ch);
    if (ax.length) v.setComponent(SPATIAL[ch]!, (avg(b, ax, 0.5) * 2 - 1) * R + v.getComponent(SPATIAL[ch]!) * 0.3);
  }
  return v;
}

export function look(b: Being, axes: Axis[]) {
  const color = new THREE.Color(b.alive ? SPECIES[b.species] ?? "#fff" : "#4a4440");
  const hue = byChannel(axes, "hue");
  if (hue.length) color.offsetHSL((avg(b, hue, 0.5) - 0.5) * 0.6, 0, 0);
  color.multiplyScalar(b.alive ? 0.9 + avg(b, byChannel(axes, "glow"), 0.6) * 1.3 : 0.45);
  const size = b.alive ? (3 + Math.log2(1 + b.energy) * 1.2) * (0.7 + avg(b, byChannel(axes, "size"), 0.4) * 1.5) : 1.1;
  return { color, size, pulse: 0.3 + avg(b, byChannel(axes, "pulse"), 0.15) * 4 };
}

