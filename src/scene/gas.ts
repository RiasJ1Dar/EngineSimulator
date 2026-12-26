/** What happens inside the cylinders: charge, flame front, burnt gas, and the flow through the ports. */
import * as THREE from 'three';
import { mod } from '../core/spec';
import { STROKE_COLORS } from './materials';

const C = Object.fromEntries(Object.entries(STROKE_COLORS).map(([k, v]) => [k, new THREE.Color(v)])) as Record<keyof typeof STROKE_COLORS, THREE.Color>;
const HOT = new THREE.Color('#ff9a3c');
const smooth = THREE.MathUtils.smoothstep;

/**
 * Fire that keeps its colour in front of a bright wall. The canvas is see-through, so plain additive
 * blending would punch dark holes into the page behind it.
 */
export const GLOW = {
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

/** Colour of the charge along the cycle, blended at the stroke boundaries. */
export function chargeColor(phase: number, out: THREE.Color): THREE.Color {
  if (phase < 180) return out.copy(HOT).lerp(C.power, smooth(phase, 20, 110)).lerp(C.exhaust, smooth(phase, 140, 200) * 0.8);
  if (phase < 360) return out.copy(C.exhaust);
  if (phase < 540) return out.copy(C.exhaust).lerp(C.intake, smooth(phase, 360, 400));
  return out.copy(C.intake).lerp(C.compression, smooth(phase, 540, 660));
}

/**
 * `ring` = [ring radius, tube radius] bends the charge along a toroidal cylinder. `free` takes the
 * distance from the spark plug from a vertex attribute, for chambers that change their shape.
 */
export function gasMaterial(ring?: [number, number], free = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    defines: ring ? { RING: '' } : free ? { FREE: '' } : {},
    uniforms: {
      ring: { value: new THREE.Vector2(...(ring ?? [1, 1])) }, span: { value: 1 },
      tint: { value: new THREE.Color() }, density: { value: 0 }, burn: { value: 0 }, heat: { value: 0 },
      time: { value: 0 }, height: { value: 1 }, seed: { value: Math.random() * 50 },
    },
    vertexShader: `varying vec3 vP; varying vec3 vN; varying vec3 vV; uniform float height, span; uniform vec2 ring;
      #ifdef FREE
        attribute vec3 local;
      #endif
      void main(){
        #ifdef RING
          float a = position.x * span, t = position.y; float d = ring.x + ring.y * cos(t);
          vec3 q = vec3(d * sin(a), d * cos(a), ring.y * sin(t));
          vP = vec3(a * ring.x / ring.y, 1.0 - cos(t), sin(t));
        #elif defined(FREE)
          vec3 q = position; vP = local;
        #else
          vec3 q = position; vP = vec3(position.x, (0.5 - position.y) * height, position.z);
        #endif
        vec4 p = modelViewMatrix * vec4(q,1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
    // Premultiplied output: the charge veils what is behind it, the flame adds light.
    fragmentShader: `uniform vec3 tint; uniform float density, burn, heat, time, seed; varying vec3 vP; varying vec3 vN; varying vec3 vV;
      float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
      float noise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                   mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
      void main(){
        float n = noise(vP * 5.0 + vec3(seed, -time * 2.0, time)) * 0.65 + noise(vP * 11.0 + vec3(time, seed, -time)) * 0.35;
        float reach = length(vP) / 1.45;                    // distance from the spark plug
        float front = smoothstep(reach - 0.14, reach + 0.1, burn * 1.35 + (n - 0.5) * 0.28);
        float edge = front * (1.0 - smoothstep(reach + 0.02, reach + 0.5, burn * 1.35));
        vec3 fire = mix(vec3(1.0,0.28,0.04), vec3(1.0,0.82,0.42), clamp(n * 0.8 + edge * 0.8, 0.0, 1.0));
        float veil = density * (0.62 + 0.55 * n);
        vec3 light = fire * front * heat * (0.75 + edge * 1.5);
        float a = clamp(veil + front * heat * 0.55, 0.0, 0.92);
        gl_FragColor = vec4(tint * veil + light, a);
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
}

/** Taken apart, the barrels leave the pistons behind: the charge fills what the barrel still holds, [bottom, top]. */
export function apart(crown: number, low: number, deck: number): [number, number] {
  return [Math.min(deck - (deck - low) * 0.06, Math.max(low, crown)), deck];
}

export function updateGas(m: THREE.ShaderMaterial, phase: number, compression: number, load: number, time: number, height: number): void {
  const u = m.uniforms;
  chargeColor(phase, u.tint.value as THREE.Color);
  u.density.value = 0.12 + 0.4 * compression;
  // Ignition slightly before TDC, burnt out about 60° after.
  const since = mod(phase + 16, 720);
  const lit = load > 0.01 && since < 190;
  u.burn.value = lit ? Math.min(1.3, since / 42) : 0;
  u.heat.value = lit ? (1 - smooth(since, 55, 185)) * (0.45 + 0.75 * load) : 0;
  u.time.value = time;
  u.height.value = height;
}

const INSIDE = 34;
const PORT = 12;
export const PER_CYLINDER = INSIDE + PORT * 2;

export interface FlowPaths { intake: THREE.Curve<THREE.Vector3>; exhaust: THREE.Curve<THREE.Vector3>; frame: THREE.Matrix4; radius: number;
  /** Position inside the chamber from an angle, a 0..1 radius and a 0..1 height; default is a straight cylinder. */
  inside?: (angle: number, r: number, h: number, out: THREE.Vector3) => void }

/** Particles: a fixed number per cylinder, so compression is visible as crowding. */
export class Flow {
  readonly points: THREE.Points;
  private readonly seeds: Float32Array;
  private readonly tmp = new THREE.Vector3();
  private readonly col = new THREE.Color();

  constructor(private readonly paths: FlowPaths[], size: number) {
    const n = paths.length * PER_CYLINDER;
    this.seeds = Float32Array.from({ length: n * 3 }, () => Math.random());
    this.points = particles(n, size);
  }

  update(i: number, phase: number, bottom: number, top: number, liftIn: number, liftEx: number, load: number, time: number, bright: boolean): void {
    const g = this.points.geometry;
    const pos = g.attributes.position.array as Float32Array;
    const col = g.attributes.color.array as Float32Array;
    const alpha = g.attributes.alpha.array as Float32Array;
    const { intake, exhaust, frame, radius, inside } = this.paths[i];
    chargeColor(phase, this.col);
    const c = this.col;
    const lift = bright ? 0.55 : 0.18;
    const base = i * PER_CYLINDER;
    for (let k = 0; k < PER_CYLINDER; k++) {
      const j = base + k;
      const a = this.seeds[j * 3]; const b = this.seeds[j * 3 + 1]; const h = this.seeds[j * 3 + 2];
      let r = c.r; let gr = c.g; let bl = c.b;
      if (k < INSIDE) {
        const ang = a * 6.283 + time * (0.6 + b);
        const R = Math.sqrt(b) * radius * 0.9;
        const level = mod(h + Math.sin(time * 1.3 + a * 9) * 0.06, 1);
        if (inside) inside(ang, R, level, this.tmp);
        else this.tmp.set(Math.cos(ang) * R, bottom + (top - bottom) * level, Math.sin(ang) * R);
        alpha[j] = 0.8;
      } else {
        const inlet = k < INSIDE + PORT;
        const open = inlet ? liftIn : liftEx;
        const u = inlet ? (phase - 345) / 245 : (phase - 130) / 245;
        const t = mod(a + Math.max(0, Math.min(1, u)) * 2.2, 1);
        (inlet ? intake : exhaust).getPoint(t, this.tmp);
        const s = radius * 0.13;
        this.tmp.x += (b - 0.5) * s; this.tmp.y += (h - 0.5) * s; this.tmp.z += (a * 7 % 1 - 0.5) * s;
        alpha[j] = Math.min(1, open * 2.5) * 0.9;
        const pc = inlet ? C.intake : C.exhaust;
        const hot = inlet ? 0 : load * (1 - t) * 0.8;
        r = pc.r + (HOT.r - pc.r) * hot; gr = pc.g + (HOT.g - pc.g) * hot; bl = pc.b + (HOT.b - pc.b) * hot;
      }
      this.tmp.applyMatrix4(frame);
      pos[j * 3] = this.tmp.x; pos[j * 3 + 1] = this.tmp.y; pos[j * 3 + 2] = this.tmp.z;
      col[j * 3] = r + (1 - r) * lift; col[j * 3 + 1] = gr + (1 - gr) * lift; col[j * 3 + 2] = bl + (1 - bl) * lift;
    }
  }
  commit(): void {
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.color.needsUpdate = a.alpha.needsUpdate = true;
  }
}

/** Flame shooting out of a tailpipe when fuel burns in the exhaust. Points along -z. */
export class Flame {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private power = 0;
  constructor(radius: number) {
    const g = new THREE.ConeGeometry(radius, radius * 9, 20, 12, true).translate(0, radius * 4.5, 0).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { power: { value: 0 }, time: { value: 0 }, len: { value: radius * 9 } },
      vertexShader: `uniform float len, power, time; varying float vT; varying vec3 vP;
        void main(){ vT = -position.z / len; vP = position; vec3 p = position; p.z *= 0.35 + power * 0.9;
          p.xy *= 1.0 + sin(vT * 3.1416) * 0.9 + 0.25 * sin(time * 60.0 + vT * 14.0) * vT; gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0); }`,
      fragmentShader: `uniform float power, time; varying float vT; varying vec3 vP;
        void main(){ float f = (1.0 - vT) * (0.7 + 0.3 * sin(vP.x * 60.0 + time * 90.0) * cos(vP.y * 50.0 - time * 70.0));
          vec3 c = mix(vec3(1.0,0.32,0.05), vec3(1.0,0.86,0.5), f * f); c = mix(c, vec3(0.35,0.55,1.0), smoothstep(0.16, 0.0, vT) * 0.6);
          gl_FragColor = vec4(c * f * power * 1.6, clamp(f * power, 0.0, 0.8));
        #include <colorspace_fragment>
        }`,
      ...GLOW,
    }));
    this.mesh.visible = false;
  }
  fire(strength: number): void { this.power = Math.max(this.power, 0.5 + strength * 0.7); }
  update(dt: number, time: number): void {
    this.power *= Math.exp(-dt * 11);
    this.mesh.visible = this.power > 0.03;
    this.mesh.material.uniforms.power.value = Math.min(1, this.power);
    this.mesh.material.uniforms.time.value = time;
  }
}

/** Soft round points with a colour and an opacity each. */
export function particles(n: number, size: number): THREE.Points {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('alpha', new THREE.BufferAttribute(new Float32Array(n), 1));
  const points = new THREE.Points(g, new THREE.ShaderMaterial({
    uniforms: { size: { value: size }, scale: { value: 500 } },
    vertexShader: `attribute vec3 color; attribute float alpha; varying vec3 vC; varying float vA; uniform float size, scale;
      void main(){ vC = color; vA = alpha; vec4 p = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -p.z; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec3 vC; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0;
      float a = (1.0 - smoothstep(0.45, 1.0, d)) * vA; if (a < 0.01) discard; gl_FragColor = vec4(vC, a);
      #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  }));
  points.frustumCulled = false;
  points.renderOrder = 4;
  return points;
}

/** Steady exhaust jet with shock diamonds. Points along -z from its origin. */
export class Plume {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  constructor(radius: number, length: number, diamonds: number, hot = '#ffb36b', cold = '#5b7dff') {
    const g = new THREE.CylinderGeometry(radius * 0.25, radius, length, 28, 40, true).translate(0, length / 2, 0).rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { power: { value: 0 }, time: { value: 0 }, len: { value: length }, diamonds: { value: diamonds }, hot: { value: new THREE.Color(hot) }, cold: { value: new THREE.Color(cold) } },
      vertexShader: `uniform float len, power, time, diamonds; varying float vT; varying vec3 vN; varying vec3 vV;
        void main(){ vT = -position.z / len; vec3 p = position; p.z *= 0.25 + 0.75 * power;
          p.xy *= 1.0 + 0.05 * cos(vT * diamonds * 6.2832) * (1.0 - vT) + 0.05 * sin(time * 47.0 + vT * 23.0) * vT;
          vec4 q = modelViewMatrix * vec4(p, 1.0); vN = normalMatrix * vec3(normal.xy, 0.0); vV = -q.xyz; gl_Position = projectionMatrix * q; }`,
      fragmentShader: `uniform float power, time, diamonds; uniform vec3 hot, cold; varying float vT; varying vec3 vN; varying vec3 vV;
        void main(){ float core = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
          float cell = pow(0.5 + 0.5 * cos((vT * diamonds - 0.18) * 6.2832), 5.0) * (1.0 - vT);
          float f = core * pow(1.0 - vT, 1.3) * (0.82 + 0.18 * sin(vT * 60.0 - time * 70.0));
          vec3 c = mix(cold, hot, clamp(core * 0.75 + cell, 0.0, 1.0));
          // Convert the pure colour first and dim it afterwards: encoding a dim light washes it out.
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
          float a = clamp(f * power * 1.15, 0.0, 0.9);
          gl_FragColor = vec4(gl_FragColor.rgb * a + vec3(1.0, 0.92, 0.75) * cell * core * 0.45 * power, a);
        }`,
      ...GLOW,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }
  update(power: number, time: number): void {
    this.mesh.visible = power > 0.01;
    this.mesh.material.uniforms.power.value = Math.min(1.1, power);
    this.mesh.material.uniforms.time.value = time;
  }
}
