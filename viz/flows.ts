// Flows: particles travelling between two points over a few seconds, so deeds take time on screen.
// Dust drifts from a cloud into a gatherer, energy streaks like a comet from giver to receiver.
import * as THREE from "three";

const VERT = /* glsl */ `
attribute vec4 seed;
uniform float progress;
uniform vec3 from;
uniform vec3 ctrl;
uniform vec3 to;
uniform float spread;
uniform float size;
varying float vAlpha;
void main() {
  // Each grain sets off a little later than the one before; together they form a stream.
  float t = clamp(progress * 1.7 - seed.x * 0.7, 0.0, 1.0);
  vec3 a = mix(from, ctrl, t);
  vec3 b = mix(ctrl, to, t);
  vec3 p = mix(a, b, t) + (seed.yzw - 0.5) * spread * sin(t * 3.14159);
  vAlpha = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t)) * (1.0 - smoothstep(0.85, 1.0, progress));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(size * (120.0 / -mv.z), 1.0, 6.0);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
uniform vec3 tint;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  if (r > 1.0) discard;
  gl_FragColor = vec4(tint * exp(-r * r * 3.0) * vAlpha, 1.0);
}`;

type Flow = { pts: THREE.Points; mat: THREE.ShaderMaterial; born: number; duration: number; from: () => THREE.Vector3 | undefined; to: () => THREE.Vector3 | undefined };
export type FlowStyle = { color: THREE.Color; count: number; spread: number; size: number };

export const STYLE = {
  dust: { color: new THREE.Color("#d8c9a8"), count: 260, spread: 4, size: 1.6 },
  energy: { color: new THREE.Color("#ffe9a0").multiplyScalar(1.6), count: 90, spread: 1.2, size: 2.6 },
  gaze: { color: new THREE.Color("#a8d8ff"), count: 60, spread: 0.3, size: 1.4 },
  pulse: { color: new THREE.Color("#ffffff"), count: 40, spread: 0.6, size: 2 },
  secret: { color: new THREE.Color("#b48cff"), count: 30, spread: 0.4, size: 1.3 },
  ruin: { color: new THREE.Color("#ff7a5c"), count: 160, spread: 3, size: 1.8 },
  glyph: { color: new THREE.Color("#ffd98a").multiplyScalar(1.4), count: 120, spread: 2.5, size: 2.2 },
  birth: { color: new THREE.Color("#ffffff").multiplyScalar(1.5), count: 140, spread: 1.5, size: 2.4 },
  ash: { color: new THREE.Color("#8a8090"), count: 120, spread: 5, size: 1.6 },
  rain: { color: new THREE.Color("#ffe6a0").multiplyScalar(1.3), count: 70, spread: 6, size: 2 },
  comet: { color: new THREE.Color("#cfe8ff").multiplyScalar(2), count: 400, spread: 3, size: 3 },
  dark: { color: new THREE.Color("#5a3a8a"), count: 300, spread: 10, size: 2.2 },
  fire: { color: new THREE.Color("#ff9a4a").multiplyScalar(1.5), count: 90, spread: 2, size: 2.4 },
} satisfies Record<string, FlowStyle>;

export function createFlows(scene: THREE.Scene, uTime: { value: number }) {
  const flows: Flow[] = [];
  return {
    // from/to are getters: beings keep moving while the flow is in flight.
    add(from: () => THREE.Vector3 | undefined, to: () => THREE.Vector3 | undefined, style: FlowStyle, duration: number) {
      const a = from();
      const b = to();
      if (!a || !b) return;
      const seed = new Float32Array(style.count * 4);
      for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(style.count * 3), 3));
      g.setAttribute("seed", new THREE.BufferAttribute(seed, 4));
      const mat = new THREE.ShaderMaterial({
        vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { progress: { value: 0 }, from: { value: a.clone() }, to: { value: b.clone() }, ctrl: { value: new THREE.Vector3() }, spread: { value: style.spread }, size: { value: style.size }, tint: { value: style.color } },
      });
      const pts = new THREE.Points(g, mat);
      pts.frustumCulled = false;
      pts.renderOrder = 5;
      scene.add(pts);
      flows.push({ pts, mat, born: uTime.value, duration, from, to });
    },
    update() {
      for (const f of [...flows]) {
        const p = (uTime.value - f.born) / f.duration;
        const a = f.from();
        const b = f.to();
        if (a) f.mat.uniforms.from!.value.copy(a);
        if (b) f.mat.uniforms.to!.value.copy(b);
        // An arc rather than a straight line: lifted halfway, like something carried.
        const from = f.mat.uniforms.from!.value as THREE.Vector3;
        const to = f.mat.uniforms.to!.value as THREE.Vector3;
        (f.mat.uniforms.ctrl!.value as THREE.Vector3).copy(from).lerp(to, 0.5).add(new THREE.Vector3(0, from.distanceTo(to) * 0.35 + 2, 0));
        f.mat.uniforms.progress!.value = Math.min(1, p);
        if (p >= 1) {
          scene.remove(f.pts);
          f.pts.geometry.dispose();
          f.mat.dispose();
          flows.splice(flows.indexOf(f), 1);
        }
      }
    },
  };
}
