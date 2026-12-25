/** What feeds an engine: carburettors, injectors with their rail, a plenum, a centrifugal compressor. */
import * as THREE from 'three';
import { GLOW } from './gas';
import * as P from './parts';

const V3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

export interface Carb { body: P.Geo; brass: P.Geo; plate: P.Geo; barrels: THREE.Vector3[] }

/** Carburettor standing on its flange at y = 0, throats upright, float bowl beside them. */
export function carburettor(B: number, barrels: number, horn: 'filter' | 'stock' | 'trumpets'): Carb {
  const r = B * 0.13; const gap = r * 2.5; const h = B * 0.5;
  const at = Array.from({ length: barrels }, (_, i) => V3(0, h * 0.3, (i - (barrels - 1) / 2) * gap));
  const wide = gap * barrels;
  const wall = (y0: number, y1: number, r0: number, r1: number, z: number) => new THREE.CylinderGeometry(r1, r0, y1 - y0, 24, 1, true).translate(0, (y0 + y1) / 2, z);
  const body: P.Geo[] = [
    new THREE.BoxGeometry(r * 3, h * 0.12, wide * 1.06).translate(0, h * 0.06, 0),
    // Float bowl.
    new THREE.CylinderGeometry(r * 1.05, r * 0.95, h * 0.62, 24).translate(r * 2.4, h * 0.42, 0), new THREE.SphereGeometry(r * 0.95, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).scale(1, 0.5, 1).translate(r * 2.4, h * 0.11, 0),
    new THREE.BoxGeometry(r * 1.6, h * 0.2, r * 1.1).translate(r * 1.5, h * 0.52, 0),
  ];
  for (const { z } of at) {
    body.push(
      wall(h * 0.1, h * 0.42, r * 1.16, r * 1.16, z), wall(h * 0.42, h * 0.6, r * 1.16, r * 0.92, z), wall(h * 0.6, h * 0.86, r * 0.92, r * 1.2, z),
      new THREE.LatheGeometry([[1.02, h * 0.1], [1.02, h * 0.42], [0.72, h * 0.6], [1.08, h * 0.88]].reverse().map(([x, y], i, l) => new THREE.Vector2((i ? x : l[0][0]) * r, y)), 24).translate(0, 0, z),
    );
    if (horn === 'trumpets') body.push(new THREE.LatheGeometry([[1.12, 0.86], [1.12, 1.25], [1.4, 1.5], [1.9, 1.58]].map(([x, y]) => new THREE.Vector2(x * r, y * h)), 28).translate(0, 0, z));
  }
  if (horn !== 'trumpets') {
    // Round air cleaner on top.
    const R = Math.max(r * 2.9, wide * 0.62);
    body.push(new THREE.CylinderGeometry(R, R, h * 0.06, 36).translate(0, h * 0.92, 0), new THREE.CylinderGeometry(R, R, h * 0.08, 36).translate(0, h * 1.36, 0));
    for (let i = 0; i < 36; i++) body.push(new THREE.BoxGeometry(r * 0.12, h * 0.4, r * 0.3).translate(0, h * 1.14, R * 0.92).rotateY((i / 36) * Math.PI * 2));
  }
  const brass = P.merge([
    ...at.map(({ z }) => new THREE.CylinderGeometry(r * 0.1, r * 0.1, r * 1.9, 10).rotateZ(Math.PI / 2 - 0.25).translate(r * 0.85, h * 0.6, z)),
    P.bar(r * 0.09, wide * 1.35, 0, h * 0.3, 0, 10), new THREE.BoxGeometry(r * 0.2, r * 1.7, r * 0.2).translate(0, h * 0.3 + r * 0.6, wide * 0.66),
  ]);
  return { body: P.merge(body), brass, plate: new THREE.CylinderGeometry(r * 0.99, r * 0.99, r * 0.09, 24), barrels: at };
}

/** Injector lying between two points, nozzle at `to`. */
export function injector(from: THREE.Vector3, to: THREE.Vector3, r: number): P.Geo {
  const len = from.distanceTo(to);
  const g = P.merge([
    new THREE.CylinderGeometry(r, r, len * 0.5, 14).translate(0, len * 0.55, 0), new THREE.CylinderGeometry(r * 0.55, r * 0.4, len * 0.34, 12).translate(0, len * 0.17, 0),
    new THREE.CylinderGeometry(r * 0.6, r * 0.6, len * 0.22, 12).translate(0, len * 0.9, 0), new THREE.BoxGeometry(r * 1.4, r * 1.2, r * 2.6).translate(0, len * 0.62, r * 1.1),
  ]);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), from.clone().sub(to).normalize())).translate(to.x, to.y, to.z);
}

/** Cone of fuel mist; its strength is set every frame. */
export function mist(radius: number, length: number): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(new THREE.ConeGeometry(radius, length, 18, 6, true).translate(0, -length / 2, 0), new THREE.ShaderMaterial({
    uniforms: { power: { value: 0 }, time: { value: 0 }, len: { value: length } },
    vertexShader: 'uniform float len; varying float vT; varying vec3 vP; void main(){ vT = -position.y / len; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform float power, time; varying float vT; varying vec3 vP;
      void main(){ float a = atan(vP.x, vP.z); float s = 0.6 + 0.4 * sin(a * 9.0 + time * 13.0) * sin(vT * 31.0 - time * 60.0);
        float f = s * (1.0 - vT) * power;
        gl_FragColor = vec4(vec3(1.0, 0.78, 0.36) * f, f * 0.8);
        #include <colorspace_fragment>
      }`,
    ...GLOW,
  }));
  m.renderOrder = 4;
  return m;
}

/** Centrifugal compressor: its scroll, and the wheel that throws the air outwards. Inlet at +z. */
export function centrifugal(R: number): { scroll: P.Geo; wheel: P.Geo; outlet: THREE.Vector3 } {
  const N = 44; const turn = Math.PI * 1.95;
  const line = Array.from({ length: N + 1 }, (_, i) => { const a = (i / N) * turn; return V3(Math.cos(a) * R * 1.05, Math.sin(a) * R * 1.05, 0); });
  const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(line), N, R * 0.34, 14);
  const p = g.attributes.position;
  for (let i = 0; i <= N; i++) for (let j = 0; j <= 14; j++) {
    const k = i * 15 + j; const c = line[i]; const s = 1 - 0.6 * (i / N);
    p.setXYZ(k, c.x + (p.getX(k) - c.x) * s, c.y + (p.getY(k) - c.y) * s, (p.getZ(k) - c.z) * s);
  }
  g.computeVertexNormals();
  const wheel: P.Geo[] = [new THREE.LatheGeometry([[0, -0.2], [0.82, -0.2], [0.8, -0.14], [0.4, -0.04], [0.2, 0.2], [0.14, 0.46], [0, 0.48]].map(([x, y]) => new THREE.Vector2(x * R, y * R)), 36).rotateX(Math.PI / 2)];
  for (let i = 0; i < 12; i++) {
    // Each blade scoops in at the eye and straightens out towards the rim.
    const b = new THREE.BoxGeometry(R * 0.03, 1, 1, 1, 6, 4); const q = b.attributes.position;
    for (let k = 0; k < q.count; k++) {
      const u = q.getY(k) + 0.5; const w = q.getZ(k) + 0.5;
      const r = R * (0.17 + 0.63 * u); const top = R * (0.42 - 0.5 * u ** 0.7); const low = R * (0.16 - 0.32 * Math.sqrt(u));
      const z = low + (top - low) * w; const a = -0.6 * (1 - u) * w;
      q.setXYZ(k, Math.sin(a) * r + q.getX(k), Math.cos(a) * r, z);
    }
    b.computeVertexNormals();
    wheel.push(b.rotateZ((i / 12) * Math.PI * 2));
  }
  return {
    scroll: P.merge([g, new THREE.CylinderGeometry(R * 0.34, R * 0.34, R * 0.8, 18).translate(R * 1.05, -R * 0.36, 0), new THREE.CylinderGeometry(R * 0.62, R * 0.5, R * 0.55, 30, 1, true).rotateX(Math.PI / 2).translate(0, 0, R * 0.55), P.liner(R * 0.2, R * 1.05, -R * 0.36, -R * 0.26, 0.5, 0).rotateX(Math.PI / 2)]),
    wheel: P.merge(wheel), outlet: V3(R * 1.05, -R * 0.76, 0),
  };
}
