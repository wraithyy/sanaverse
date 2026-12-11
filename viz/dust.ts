// Dust is the universe's matter. Free matter lies in clouds; built matter becomes blocks (see blocks.ts).
// Particle counts follow real amounts, so gathering visibly thins a cloud and building visibly grows a work.
import * as THREE from "three";

export const MAX_CLOUDS = 48;
const MAX_WAVES = 8;
const COUNT = 60000;
export const PARTICLES_PER_MATTER = 3;

const CLOUD_VERT = /* glsl */ `
uniform float t;
uniform vec4 clouds[${MAX_CLOUDS}];
uniform float cumul[${MAX_CLOUDS}];
uniform int cloudCount;
uniform vec4 waves[${MAX_WAVES}];
uniform vec3 palette;
attribute vec4 seed;
varying vec3 vColor;
varying float vAlpha;

void main() {
  int idx = 0;
  for (int i = 0; i < ${MAX_CLOUDS}; i++) {
    if (i >= cloudCount) break;
    idx = i;
    if (seed.x <= cumul[i]) break;
  }
  vec4 c = clouds[idx];
  // A soft 3D ball of dust, denser at its heart, slowly turning.
  vec3 dir = normalize(vec3(seed.y, seed.z, seed.w) * 2.0 - 1.0 + 0.0001);
  float r = pow(fract(seed.y * 7.31 + seed.w * 3.17), 0.5) * c.w;
  float spin = t * 0.04 / (0.3 + r / max(c.w, 0.001));
  mat2 rot = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
  vec3 p = dir * r;
  p.xz = rot * p.xz;
  p += c.xyz;

  float glow = 0.0;
  for (int i = 0; i < ${MAX_WAVES}; i++) {
    float age = t - waves[i].w;
    if (age < 0.0 || age > 6.0) continue;
    vec3 d = p - waves[i].xyz;
    float dist = length(d) + 0.001;
    float front = exp(-pow(dist - age * 26.0, 2.0) / 30.0) * (1.0 - age / 6.0);
    p += d / dist * front * 5.0;
    glow = max(glow, front);
  }
  vColor = mix(palette, vec3(1.0), glow * 0.4);
  vAlpha = (0.42 + glow * 0.4) * (1.0 - 0.5 * r / max(c.w, 0.001));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp((1.0 + glow * 1.2) * (120.0 / -mv.z), 1.2, 4.5);
  gl_Position = projectionMatrix * mv;
}`;

const DOT_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  if (r > 1.0) discard;
  gl_FragColor = vec4(vColor, vAlpha * smoothstep(1.0, 0.3, r));
}`;

export type CloudView = { pos: THREE.Vector3; amount: number };

export function createDust(scene: THREE.Scene, uTime: { value: number }, instant = false) {
  const seed = new Float32Array(COUNT * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3));
  g.setAttribute("seed", new THREE.BufferAttribute(seed, 4));
  const uniforms = {
    t: uTime,
    clouds: { value: Array.from({ length: MAX_CLOUDS }, () => new THREE.Vector4()) },
    cumul: { value: new Array<number>(MAX_CLOUDS).fill(1) },
    cloudCount: { value: 0 },
    waves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4(0, 0, 0, -100)) },
    palette: { value: new THREE.Color("#3a4058") },
  };
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: CLOUD_VERT, fragmentShader: DOT_FRAG, uniforms, transparent: true, depthWrite: false, blending: THREE.NormalBlending }));
  pts.renderOrder = -2;
  pts.frustumCulled = false;
  scene.add(pts);
  let waveIdx = 0;
  let target = 0;
  let shown = 0;

  return {
    setClouds(list: CloudView[], palette: THREE.Color) {
      const top = [...list].sort((a, b) => b.amount - a.amount).slice(0, MAX_CLOUDS);
      const total = top.reduce((s, c) => s + c.amount, 0) || 1;
      let acc = 0;
      top.forEach((c, i) => {
        acc += c.amount / total;
        uniforms.clouds.value[i]!.set(c.pos.x, c.pos.y, c.pos.z, 3 + Math.sqrt(c.amount) * 0.38);
        uniforms.cumul.value[i] = acc;
      });
      uniforms.cloudCount.value = top.length;
      uniforms.palette.value.lerp(palette, 0.05);
      target = Math.min(COUNT, total * PARTICLES_PER_MATTER * (top.length ? 1 : 0));
      if (instant) shown = target;
    },
    wave(at: THREE.Vector3) {
      uniforms.waves.value[waveIdx % MAX_WAVES]!.set(at.x, at.y, at.z, uTime.value);
      waveIdx++;
    },
    update(dt: number) {
      shown += (target - shown) * (1 - Math.exp(-dt * 1.5));
      g.setDrawRange(0, Math.floor(shown));
    },
  };
}


// Remnants: where beings faded, faint nebulae remain, so history accumulates in the sky.
const REM_VERT = /* glsl */ `
attribute float size;
attribute float seedR;
uniform float t;
varying vec3 vColor;
varying float vSeed;
void main() {
  vColor = color;
  vSeed = seedR;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(size * (1.0 + 0.06 * sin(t * 0.2 + seedR * 20.0)) * (300.0 / -mv.z), 160.0);
  gl_Position = projectionMatrix * mv;
}`;
const REM_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vSeed;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7)) + vSeed * 91.0) * 43758.5453); }
float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float cloud = n(p * 3.0 + vSeed * 10.0) * 0.6 + n(p * 7.0) * 0.4;
  gl_FragColor = vec4(vColor * smoothstep(1.0, 0.1, r) * cloud * 0.12, 1.0);
}`;

export function createRemnants(scene: THREE.Scene, uTime: { value: number }) {
  const MAXR = 2048;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAXR * 3), 3));
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAXR * 3), 3));
  g.setAttribute("size", new THREE.BufferAttribute(new Float32Array(MAXR), 1));
  g.setAttribute("seedR", new THREE.BufferAttribute(new Float32Array(MAXR), 1));
  g.setDrawRange(0, 0);
  const pts = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: REM_VERT, fragmentShader: REM_FRAG, uniforms: { t: uTime }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true }));
  pts.frustumCulled = false;
  scene.add(pts);
  const known = new Map<string, number>();
  return {
    set(list: { id: string; pos: THREE.Vector3; color: THREE.Color; size: number }[]) {
      for (const it of list) {
        const i = known.get(it.id) ?? known.size;
        if (i >= MAXR) continue;
        known.set(it.id, i);
        g.attributes.position!.setXYZ(i, it.pos.x, it.pos.y, it.pos.z);
        g.attributes.color!.setXYZ(i, it.color.r, it.color.g, it.color.b);
        g.attributes.size!.setX(i, it.size);
        g.attributes.seedR!.setX(i, (i * 0.618) % 1);
      }
      for (const k of ["position", "color", "size", "seedR"]) g.attributes[k]!.needsUpdate = true;
      g.setDrawRange(0, Math.min(known.size, MAXR));
    },
    clear() {
      known.clear();
      g.setDrawRange(0, 0);
    },
  };
}
