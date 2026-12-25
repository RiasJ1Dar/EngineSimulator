/** Procedural engine parts. Units: 1 = 100 mm. Angles are clockwise from "up", seen from the front (+z). */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Events, valveLift } from '../core/spec';

export type Geo = THREE.BufferGeometry;
export const RAD = Math.PI / 180;

/** Merge parts that share a material; indexed and non-indexed sources may be mixed. */
export function merge(parts: Geo[]): Geo {
  const flat = parts.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
    return n;
  });
  const out = mergeGeometries(flat);
  parts.forEach((g) => g.dispose());
  return out;
}

/** Cylinder along z centred on (x, y, z). */
export function bar(radius: number, length: number, x: number, y: number, z: number, seg = 32): Geo {
  return new THREE.CylinderGeometry(radius, radius, length, seg).rotateX(Math.PI / 2).translate(x, y, z);
}

export function extrude(points: THREE.Vector2[], depth: number, bevel: number, holes: THREE.Path[] = []): Geo {
  const shape = new THREE.Shape(points);
  shape.holes.push(...holes);
  return new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - 2 * bevel), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 2, curveSegments: 24,
  }).translate(0, 0, -depth / 2 + bevel);
}

/** Crank web: main journal boss, pin boss on +y and a counterweight on -y. */
export function web(throwR: number, mainR: number, pinR: number, weightR: number, thickness: number): Geo {
  const pts: THREE.Vector2[] = [];
  for (let d = 0; d < 360; d += 4) {
    const a = d * RAD;
    const c = Math.cos(a);
    const s = Math.sin(a);
    let r = mainR;
    for (let t = 0; t <= 1; t += 0.1) {
      const R = mainR + (pinR - mainR) * t;
      const o = t * throwR;
      const q = R * R - o * o * s * s;
      if (q >= 0 && (c >= 0 || o < R)) r = Math.max(r, o * c + Math.sqrt(q));
    }
    const off = Math.abs(d > 180 ? 360 - d : d);
    r = Math.max(r, mainR + (weightR - mainR) * THREE.MathUtils.smoothstep(off, 98, 118));
    pts.push(new THREE.Vector2(s * r, c * r));
  }
  return extrude(pts, thickness, thickness * 0.14);
}

/** Toothed disc: flywheel ring gear or timing sprocket. */
export function gearOutline(radius: number, teeth: number, tooth: number): THREE.Vector2[] {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < teeth; i++)
    for (const [f, r] of [[0, radius - tooth], [0.22, radius], [0.5, radius], [0.72, radius - tooth]] as const) {
      const a = ((i + f) / teeth) * Math.PI * 2;
      pts.push(new THREE.Vector2(Math.sin(a) * r, Math.cos(a) * r));
    }
  return pts;
}
export function gear(radius: number, teeth: number, depth: number, tooth: number, hole: number, windows = 0): Geo {
  const pts = gearOutline(radius, teeth, tooth);
  const holes = [new THREE.Path().absarc(0, 0, hole, 0, Math.PI * 2, true)];
  for (let i = 0; i < windows; i++) {
    const a = (i / windows) * Math.PI * 2;
    holes.push(new THREE.Path().absarc(Math.sin(a) * radius * 0.6, Math.cos(a) * radius * 0.6, radius * 0.13, 0, Math.PI * 2, true));
  }
  return extrude(pts, depth, 0, holes);
}

function annulus(outer: number, inner: number, depth: number, y: number): Geo {
  const pts = Array.from({ length: 48 }, (_, i) => new THREE.Vector2(Math.sin((i / 48) * 6.28319) * outer, Math.cos((i / 48) * 6.28319) * outer));
  return extrude(pts, depth, depth * 0.08, [new THREE.Path().absarc(0, 0, inner, 0, Math.PI * 2, true)]).translate(0, y, 0);
}

/** Connecting rod from the crankpin (origin) to the wrist pin (0, length). */
export function rod(length: number, pinR: number, wristR: number, width: number, hub = 0): Geo {
  const big = hub || pinR * 1.42;
  const small = wristR * 1.6;
  const beam = (w0: number, w1: number, inset: number): THREE.Vector2[] => [
    new THREE.Vector2(-w0 + inset, big * 0.86), new THREE.Vector2(w0 - inset, big * 0.86),
    new THREE.Vector2(w1 - inset, length - small * 0.8), new THREE.Vector2(-w1 + inset, length - small * 0.8),
  ];
  const w0 = hub ? wristR * 1.25 : pinR * 0.95;
  const w1 = wristR * 1.05;
  const flange = Math.min(w0, w1) * 0.42;
  const side = (s: number) => extrude([
    new THREE.Vector2(s * w0, big * 0.86), new THREE.Vector2(s * w1, length - small * 0.8),
    new THREE.Vector2(s * (w1 - flange), length - small * 0.8), new THREE.Vector2(s * (w0 - flange), big * 0.86),
  ], width * 0.78, width * 0.06);
  const parts = [extrude(beam(w0, w1, 0.01), width * 0.34, 0), side(1), side(-1), annulus(small, wristR, width * 0.95, length)];
  if (hub) parts.push(annulus(wristR * 1.5, wristR * 0.8, width, hub * 0.8));
  else {
    parts.push(annulus(big, pinR, width, 0));
    for (const s of [-1, 1]) {
      parts.push(new THREE.BoxGeometry(pinR * 0.42, pinR * 1.3, width * 0.8).translate(s * big * 0.98, 0, 0));
      parts.push(new THREE.CylinderGeometry(pinR * 0.16, pinR * 0.16, pinR * 1.75, 6).translate(s * big * 1.0, 0, 0));
    }
  }
  return merge(parts);
}

/** Piston with ring grooves; origin at the wrist pin, crown at `crown`. */
export function piston(R: number, crown: number, skirt: number): Geo {
  const g = R * 0.05;
  const profile: [number, number][] = [[0, crown - R * 0.07], [R * 0.55, crown - R * 0.07], [R * 0.72, crown], [R - 0.012, crown], [R, crown - 0.012]];
  for (let i = 0; i < 3; i++) {
    const y = crown - R * (0.17 + i * 0.13);
    profile.push([R, y], [R - g, y], [R - g, y - R * 0.055], [R, y - R * 0.055]);
  }
  profile.push([R, -skirt], [R * 0.9, -skirt], [R * 0.86, crown - R * 0.6], [0, crown - R * 0.45]);
  return new THREE.LatheGeometry(profile.reverse().map(([x, y]) => new THREE.Vector2(x, y)), 48);
}

export function pistonRings(R: number, crown: number): Geo {
  return merge([0, 1, 2].map((i) =>
    new THREE.CylinderGeometry(R * 1.008, R * 1.008, R * 0.05, 48, 1, true).translate(0, crown - R * (0.1975 + i * 0.13), 0)));
}

/** Cylinder wall as a ring sector standing on y0..y1. `open` is the direction of the missing part. */
export function liner(inner: number, outer: number, y0: number, y1: number, gap: number, open: number, fins = 0): Geo {
  const sector = (o: number, h: number, y: number): Geo => {
    const from = open + gap / 2;
    const to = open + 360 - gap / 2;
    const n = Math.max(12, Math.round((to - from) / 6));
    const pts: THREE.Vector2[] = [];
    for (let i = 0; i <= n; i++) { const a = (from + ((to - from) * i) / n) * RAD; pts.push(new THREE.Vector2(Math.cos(a) * o, Math.sin(a) * o)); }
    for (let i = n; i >= 0; i--) { const a = (from + ((to - from) * i) / n) * RAD; pts.push(new THREE.Vector2(Math.cos(a) * inner, Math.sin(a) * inner)); }
    // The shape lies in (x, -z); rotating about x stands it up along the cylinder.
    return extrude(pts, h, 0).rotateX(-Math.PI / 2).translate(0, y + h / 2, 0);
  };
  if (gap === 0) return new THREE.CylinderGeometry(outer, outer, y1 - y0, 48, 1, true).translate(0, (y0 + y1) / 2, 0);
  const parts = [sector(outer, y1 - y0, y0)];
  for (let i = 0; i < fins; i++) {
    const y = y0 + (y1 - y0) * (0.34 + (0.62 * i) / fins);
    parts.push(sector(outer + inner * 0.22, (y1 - y0) * 0.022, y));
  }
  return merge(parts);
}

/** Poppet valve hanging down from its stem tip: head face at y = 0, stem towards +y. */
export function valve(headR: number, stem: number, z: number[]): Geo {
  const p = [[0, 0], [headR, 0], [headR, headR * 0.12], [headR * 0.55, headR * 0.45], [headR * 0.17, headR], [headR * 0.17, stem], [0, stem]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  return merge(z.map((o) => new THREE.LatheGeometry(p, 24).translate(0, 0, o)));
}

/** Coil spring of unit height, scaled along y to follow the valve. */
export function spring(radius: number, wire: number, z: number[]): Geo {
  class Helix extends THREE.Curve<THREE.Vector3> {
    override getPoint(t: number, v = new THREE.Vector3()): THREE.Vector3 {
      const a = t * Math.PI * 2 * 5;
      return v.set(Math.cos(a) * radius, t, Math.sin(a) * radius);
    }
  }
  return merge(z.map((o) => new THREE.TubeGeometry(new Helix(), 70, wire, 5).translate(0, 0, o)));
}

/** Cam lobe whose contact point follows the real lift curve. The nose points along `nose` degrees. */
export function lobe(base: number, lift: number, kind: 'intake' | 'exhaust', peak: number, width: number, nose: number, z: number, events?: Events, ratio = 2): Geo {
  const pts: THREE.Vector2[] = [];
  for (let d = -180; d < 180; d += 4) {
    const r = base + lift * valveLift(peak + ratio * d, kind, events);
    const a = (d + nose) * RAD;
    pts.push(new THREE.Vector2(Math.sin(a) * r, Math.cos(a) * r));
  }
  return extrude(pts, width, width * 0.06).translate(0, 0, z);
}

/** Flat band wrapped around a set of pulleys (their convex hull). */
export function belt(wheels: { x: number; y: number; r: number }[], width: number, z: number): Geo {
  const cloud: [number, number][] = [];
  for (const w of wheels) for (let d = 0; d < 360; d += 5) cloud.push([w.x + Math.cos(d * RAD) * w.r, w.y + Math.sin(d * RAD) * w.r]);
  cloud.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const h: [number, number][] = [];
    for (const p of list) {
      while (h.length > 1) {
        const [a, b] = [h[h.length - 2], h[h.length - 1]];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        h.pop();
      }
      h.push(p);
    }
    h.pop();
    return h;
  };
  const hull = [...half(cloud), ...half([...cloud].reverse())];
  const pos: number[] = []; const uv: number[] = []; const idx: number[] = [];
  let run = 0;
  const T = width * 0.16;
  hull.push(hull[0]);
  hull.forEach(([x, y], i) => {
    const [px, py] = hull[i ? i - 1 : hull.length - 2];
    const [nx, ny] = hull[i + 1 < hull.length ? i + 1 : 1];
    if (i) run += Math.hypot(x - px, y - py);
    const len = Math.hypot(nx - px, ny - py) || 1;
    const ox = ((ny - py) / len) * T; const oy = (-(nx - px) / len) * T;
    pos.push(x, y, z - width / 2, x, y, z + width / 2, x + ox, y + oy, z + width / 2, x + ox, y + oy, z - width / 2);
    for (let k = 0; k < 4; k++) uv.push(run / (width * 0.45), k === 0 || k === 3 ? 0 : 1);
    if (i + 1 < hull.length) for (let k = 0; k < 4; k++) {
      const a = i * 4 + k; const b = i * 4 + ((k + 1) % 4);
      idx.push(a, a + 4, b, b, a + 4, b + 4);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

export function tube(points: THREE.Vector3[], radius: number, seg = 28): Geo {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, false, 'catmullrom', 0.35), seg, radius, 14);
}

/** Turbocharger housing: two snails on one shaft along z, origin at the centre. */
export function turboHousing(R: number): { cold: Geo; hot: Geo; wheel: Geo } {
  const snail = (z: number, dir: number): Geo => {
    const parts: Geo[] = [];
    const N = 40;
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) { const a = (i / N) * Math.PI * 1.9; ring.push(new THREE.Vector3(Math.cos(a) * R * 0.92 * dir, Math.sin(a) * R * 0.92, z)); }
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ring), N, R * 0.42, 12);
    const p = g.attributes.position;
    // Taper the scroll from its inlet to its tongue.
    for (let i = 0; i <= N; i++) for (let j = 0; j <= 12; j++) {
      const k = i * 13 + j; const c = ring[i]; const s = 1 - 0.55 * (i / N);
      p.setXYZ(k, c.x + (p.getX(k) - c.x) * s, c.y + (p.getY(k) - c.y) * s, c.z + (p.getZ(k) - c.z) * s);
    }
    g.computeVertexNormals();
    parts.push(g);
    parts.push(new THREE.CylinderGeometry(R * 0.36, R * 0.36, R * 1.1, 16).translate(R * 0.92 * dir, -R * 0.5, z));
    return merge(parts);
  };
  const cold = merge([snail(R * 0.95, 1), new THREE.CylinderGeometry(R * 0.6, R * 0.52, R * 0.7, 24, 1, true).rotateX(Math.PI / 2).translate(0, 0, R * 1.5)]);
  const hot = merge([snail(-R * 0.95, -1), bar(R * 0.42, R * 1.5, 0, 0, 0, 20)]);
  const blades: Geo[] = [bar(R * 0.13, R * 0.5, 0, 0, R * 1.35, 12)];
  for (let i = 0; i < 9; i++)
    blades.push(new THREE.BoxGeometry(R * 0.42, R * 0.04, R * 0.32).rotateX(0.6).translate(R * 0.3, 0, R * 1.35).rotateZ((i / 9) * Math.PI * 2));
  return { cold, hot, wheel: merge(blades) };
}

/** Row of blades round z: a stage of a compressor or turbine, or a whole fan. */
export function blades(hub: number, tip: number, count: number, chord: number, twist: number, z: number, thickness = 0.06): Geo {
  const one = new THREE.BoxGeometry(chord, tip - hub, chord * thickness, 4, 6, 1);
  const p = one.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const h = (p.getY(i) + (tip - hub) / 2) / (tip - hub);
    // Steep at the root, flat at the tip, with a little camber.
    const a = twist * (0.55 + 0.6 * h);
    const x = p.getX(i) * (1 - 0.12 * h);
    const n = p.getZ(i) * (1 - 0.5 * h) + ((x * x) / chord) * 0.5;
    p.setXYZ(i, x * Math.cos(a) - n * Math.sin(a), hub + (tip - hub) * h, x * Math.sin(a) + n * Math.cos(a));
  }
  one.computeVertexNormals();
  const all: Geo[] = [];
  for (let i = 0; i < count; i++) all.push(one.clone().rotateZ((i / count) * Math.PI * 2).translate(0, 0, z));
  one.dispose();
  return merge(all);
}

/** Aircraft propeller round z, with a spinner towards -z. */
export function propeller(radius: number, count: number): Geo {
  const parts: Geo[] = [new THREE.SphereGeometry(radius * 0.1, 24, 14).scale(1, 1, 1.5)];
  for (let i = 0; i < count; i++) {
    const b = new THREE.BoxGeometry(radius * 0.13, radius * 0.95, radius * 0.022, 6, 16, 1);
    const p = b.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const h = p.getY(k) / (radius * 0.95) + 0.5;
      const w = 0.45 + 1.5 * Math.sqrt(Math.max(0, h * (1.04 - h)));
      const a = 1.15 - 0.85 * h;
      const x = p.getX(k) * w; const n = p.getZ(k) * (1.5 - h);
      p.setXYZ(k, x * Math.cos(a) - n * Math.sin(a), radius * (0.05 + 0.95 * h), x * Math.sin(a) + n * Math.cos(a));
    }
    b.computeVertexNormals();
    parts.push(b.rotateZ((i / count) * Math.PI * 2));
  }
  return merge(parts);
}
