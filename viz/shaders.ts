export const STAR_VERT = /* glsl */ `
attribute float size;
attribute float pulse;
attribute float phase;
attribute float flash;
uniform float t;
varying vec3 vColor;
varying float vFlash;
void main() {
  vColor = color;
  vFlash = flash;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float breath = 1.0 + 0.18 * sin(t * pulse + phase);
  // Clamped: up close a star must not swallow the screen.
  gl_PointSize = min(size * breath * (260.0 / -mv.z), 16.0); // close up a star is a small core, the body is the blocks
  gl_Position = projectionMatrix * mv;
}`;

export const STAR_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vFlash;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float halo = exp(-r * r * 5.0);
  float core = exp(-r * r * 60.0);
  float spikes = (exp(-abs(p.x) * 40.0) + exp(-abs(p.y) * 40.0)) * (1.0 - r) * 0.35;
  vec3 c = vColor * (halo + spikes) + vec3(1.0) * core * (0.8 + vFlash);
  gl_FragColor = vec4(c, halo + core);
}`;

export const THING_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vFlash;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = abs(p.x) + abs(p.y);
  if (d > 1.0) discard;
  float edge = smoothstep(1.0, 0.85, d) * (1.0 - smoothstep(0.75, 0.6, d));
  float fill = exp(-d * d * 8.0) * 0.5;
  gl_FragColor = vec4(vColor * (edge + fill) * (1.0 + vFlash), edge + fill);
}`;

export const BURST_VERT = /* glsl */ `
attribute vec3 vel;
uniform float age;
uniform vec3 origin;
varying float vLife;
void main() {
  vLife = clamp(1.0 - age / 4.0, 0.0, 1.0);
  vec3 p = origin + vel * (1.0 - exp(-age * 1.3)) * 1.6;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = (1.5 + 3.0 * vLife) * (200.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

export const BURST_FRAG = /* glsl */ `
uniform vec3 tint;
varying float vLife;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  if (r > 1.0) discard;
  gl_FragColor = vec4(tint * exp(-r * r * 4.0) * vLife * vLife, vLife);
}`;

// Being-written auras implement: vec4 aura(vec2 uv, float t), uv in [-1, 1].
const AURA_HEAD = `uniform float t;\nvarying vec2 vUv;\n`;

export function auraShader(src: string) {
  return {
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${AURA_HEAD}${src}
void main() {
  vec2 uv = vUv * 2.0 - 1.0;
  vec4 c = aura(uv, t);
  // Self-styled auras are a tint around the work, never a lamp: brightness is capped below the bloom threshold.
  float fade = smoothstep(1.0, 0.55, length(uv)) * 0.45;
  gl_FragColor = vec4(min(c.rgb * c.a * fade, vec3(0.35)), c.a * fade);
}`,
  };
}

// Axis auras paint the whole sky faintly, behind everything.
export function backdropShader(src: string) {
  return {
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.9999, 1.0); }`,
    fragmentShader: `${AURA_HEAD}${src}
void main() {
  vec2 uv = vUv * 2.0 - 1.0;
  vec4 c = aura(uv, t);
  gl_FragColor = vec4(c.rgb * c.a * 0.28, c.a * 0.28);
}`,
  };
}

// Being-written forms of things: vec4 shape(vec2 uv, float t). Hard-edged, no halo mask.
export function shapeShader(src: string) {
  return {
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `${AURA_HEAD}${src}
void main() {
  vec4 c = shape(vUv * 2.0 - 1.0, t);
  if (c.a < 0.01) discard;
  gl_FragColor = vec4(c.rgb * c.a, c.a);
}`,
  };
}
