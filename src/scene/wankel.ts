/** Wankel: triangular rotors rolling inside a waisted housing. */
import * as THREE from 'three';
import { Engine } from '../core/engine';
import { CylinderGeometry, VALVES, cyclePhase, mod, valveLift } from '../core/spec';
import { Tuning, turboCount } from '../core/tuning';
import { FlowPaths, gasMaterial, updateGas } from './gas';
import { Materials } from './materials';
import * as P from './parts';
import { GasMesh, RAD, Rig, V3, polar } from './rig';

const PORT = { exhaust: 232, intake: 306 };
const N = 26;

export class WankelModel extends Rig {
  private readonly e: number; private readonly R: number; private readonly w: number;
  private readonly rotors: { g: THREE.Group; offset: number }[] = [];
  private readonly shaft = new THREE.Group();
  private readonly pockets: { c: CylinderGeometry; mesh: GasMesh; z: number; housing: THREE.Object3D; rim: THREE.Vector3[]; flank: THREE.Vector3[] }[] = [];
  private readonly arc: { d: number; rho: number; beta: number };
  private readonly smallest: number;

  constructor(engine: Engine, tuning: Tuning, mats: Materials) {
    super(engine, mats);
    this.facing = V3(turboCount(tuning) ? -0.62 : 0.42, 0.2, 1);
    const { spec, geometry } = engine;
    const e = (this.e = spec.stroke / 100);
    const R = (this.R = spec.rod / 100);
    const w = (this.w = spec.bore / 100);
    const count = geometry.rows;
    const plate = w * 0.28;
    const pitch = w + plate;
    const at = (row: number) => ((count - 1) / 2 - row) * pitch;
    const front = at(0) + w / 2; const back = -front;
    const T = R * 0.3;

    // Rotor flank: an arc through two corners that just clears the waist of the housing.
    const mid = R - 2 * e - R * 0.012;
    const chord = R * 0.985 * Math.sin(60 * RAD);
    const sag = mid - R * 0.985 * 0.5;
    const rho = (chord * chord + sag * sag) / (2 * sag);
    this.arc = { d: mid - rho, rho, beta: Math.asin(chord / rho) / RAD };
    this.smallest = engine.cycle.volume[0];

    const outline = (grow: number, waist: number) => Array.from({ length: 120 }, (_, i) => { const a = i * 3; const p = polar(a, R + grow).add(polar(3 * a, e * waist)); return new THREE.Vector2(p.x, p.y); });
    const bolts = () => Array.from({ length: 10 }, (_, i) => { const p = polar(18 + i * 36, R + T * 0.62); return new THREE.Path().absarc(p.x, p.y, R * 0.035, 0, Math.PI * 2, true); });
    const lobeR = Math.max(e * 2.75, R * 0.4);
    const ring = 3 * e; // pitch radius of the rotor's inner gear; the fixed one has 2e
    const shape = new THREE.Shape(Array.from({ length: 3 }, (_, k) => Array.from({ length: 24 }, (_, i) => this.flank(60 + k * 120, -1 + i / 12)).map((p) => new THREE.Vector2(p.x, p.y))).flat());
    const body = (hole: number, depth: number, z: number) => {
      const s = shape.clone();
      s.holes.push(new THREE.Path().absarc(0, 0, hole, 0, Math.PI * 2, true));
      for (let k = 0; k < 3; k++) for (const o of [-26, 26]) { const p = polar(k * 120 + o, R * 0.6); s.holes.push(new THREE.Path().absarc(p.x, p.y, R * 0.07, 0, Math.PI * 2, true)); }
      return new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, z - depth / 2);
    };

    for (let row = 0; row < count; row++) {
      const z = at(row);
      const offset = (240 / count) * row;
      const slide = (count - 1) / 2 - row;
      const housing = this.layer(V3(0, 0, slide * w * 2.4 - (count === 1 ? w * 1.4 : 0)), this.root, V3(0, 0, z));
      const s = new THREE.Shape(outline(T, 0.4));
      s.holes.push(new THREE.Path(outline(R * 0.012, 1).reverse()), ...bolts());
      this.add(housing, P.merge([new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments: 8 }).translate(0, 0, -w / 2)]), row % 2 ? 'linerCut' : 'saddle');
      // Two plugs per housing, either side of the waist.
      this.add(housing, P.merge([-9, 9].map((o) => new THREE.CylinderGeometry(R * 0.05, R * 0.05, T * 1.5, 14).translate(0, R + T * 0.75, 0).rotateZ(-(90 + o) * RAD))), 'ceramic');
      this.add(housing, P.merge([-9, 9].map((o) => new THREE.CylinderGeometry(R * 0.075, R * 0.075, T * 0.4, 6).translate(0, R + T * 0.95, 0).rotateZ(-(90 + o) * RAD))), 'pin');

      const g = new THREE.Group();
      this.add(g, P.merge([body(lobeR, w * 0.66, -w * 0.15), body(ring * 1.09, w * 0.28, w * 0.33)]), row % 2 ? 'rotorB' : 'rotorA');
      const inner = P.gearOutline(ring, 36, -e * 0.3).reverse();
      this.add(g, P.extrude(Array.from({ length: 48 }, (_, i) => { const p = polar(-i * 7.5, ring * 1.1); return new THREE.Vector2(p.x, p.y); }), w * 0.2, 0, [new THREE.Path(inner)]).translate(0, 0, w * 0.34), 'bronze');
      this.add(g, P.merge([0, 1, 2].map((k) => new THREE.BoxGeometry(R * 0.03, R * 0.09, w * 0.985).translate(0, R * 0.965, 0).rotateZ(-k * 120 * RAD))), 'ring');
      const holder = this.layer(V3(0, 0, slide * w * 2.4 + (count === 1 ? w * 1.4 : w * 1.1)), this.root, V3(0, 0, z));
      holder.add(g);
      this.rotors.push({ g, offset });
      this.add(this.shaft, P.merge([P.bar(lobeR * 0.975, w * 0.64, 0, 0, 0, 48).translate(polar(90 - offset * 1.5, e).x, polar(90 - offset * 1.5, e).y, z - w * 0.15)]), 'crank');
      const cog = this.layer(V3(0, 0, slide * w * 2.4 + w * 2), this.root, V3(0, 0, z));
      this.add(cog, P.gear(2 * e + e * 0.12, 24, w * 0.24, e * 0.3, e * 1.35).translate(0, 0, w * 0.36), 'gear');
      if (row + 1 < count) {
        const side = new THREE.Shape(outline(T, 0.4));
        side.holes.push(new THREE.Path().absarc(0, 0, 2 * e, 0, Math.PI * 2, true));
        const p = this.layer(V3(0, 0, (slide - 0.5) * w * 2.4), this.root, V3(0, 0, z - pitch / 2));
        this.add(p, new THREE.ExtrudeGeometry(side, { depth: plate * 0.9, bevelEnabled: false }).translate(0, 0, -plate * 0.45), 'head');
      }
      for (const c of geometry.cylinders.filter((x) => x.row === row)) this.pockets.push({ ...this.pocket(c, z), housing });
    }
    this.add(this.shaft, P.merge([P.bar(e * 1.25, front - back + w * 2.6, 0, 0, 0)]), 'pin');
    const fly = R * 0.95;
    this.add(this.shaft, P.gear(fly, 110, w * 0.2, 0.03, e, tuning.flywheel === 'light' ? 9 : 6).translate(0, 0, back - w * 0.95), 'gear');
    this.add(this.shaft, P.bar(R * 0.36, w * 0.3, 0, 0, front + w * 0.95), 'gear');
    this.root.add(this.shaft);
    for (const [z, way] of [[front + w * 0.18, 1], [back - w * 0.22, -1]]) {
      const side = new THREE.Shape(outline(T, 0.4));
      side.holes.push(new THREE.Path().absarc(0, 0, e * 1.4, 0, Math.PI * 2, true));
      const l = this.layer(V3(0, 0, way * (count + 1.4) * w * 1.5), this.root, V3(0, 0, z));
      this.add(l, new THREE.ExtrudeGeometry(side, { depth: w * 0.32, bevelEnabled: false }).translate(0, 0, -w * 0.16), way > 0 ? 'block' : 'cover');
    }

    // --- Pipes ---------------------------------------------------------------------------------------------
    const pipes: P.Geo[] = []; const runs: P.Geo[] = []; const far = R + T; const pr = R * 0.12;
    const line = polar(PORT.exhaust, far + R * 0.4);
    for (let row = 0; row < count; row++) {
      const z = at(row);
      pipes.push(P.tube([polar(PORT.exhaust, R + e * 0.4, z), polar(PORT.exhaust, far + R * 0.14, z), V3(line.x, line.y, z - w * 0.4)], pr));
      runs.push(P.tube([polar(PORT.intake, R + e * 0.3, z), polar(PORT.intake, far + R * 0.2, z), polar(PORT.intake + 6, far + R * (tuning.intake === 'trumpets' ? 0.75 : 0.45), z)], pr));
      const mouth = polar(PORT.intake + 6, far + R * 0.45, z);
      if (tuning.fuelling === 'carb') this.carb(mouth, polar(PORT.intake + 6, 1).add(V3(0, 0.3, 0)), w * 0.95, 1, tuning.intake);
      else this.injectors([[polar(PORT.intake + 24, far + R * 0.5, z), polar(PORT.intake + 6, far + R * 0.14, z)]], R * 0.045);
      if (tuning.intake === 'trumpets' && tuning.fuelling !== 'carb') runs.push(new THREE.CylinderGeometry(pr * 1.9, pr, pr * 1.6, 24, 1, true).rotateZ(-(PORT.intake + 10) * RAD).translate(...polar(PORT.intake + 7, far + R * 0.82, z).toArray()));
    }
    const end = V3(line.x, line.y, back - w * (tuning.exhaust === 'open' ? 1.6 : 3.6));
    pipes.push(P.tube([V3(line.x, line.y, at(0) - w * 0.35), end], pr * 1.25, 6), ...this.silencer(tuning, pr, end));
    this.outlet(end, pr * 1.25);
    for (let i = 0; i < turboCount(tuning); i++) this.turbo(R * 0.3, V3(line.x - R * 0.34, line.y - R * 0.05, back - w * 0.4 - i * R * 1.3));
    if (tuning.intake !== 'trumpets' && tuning.fuelling !== 'carb') { const a = polar(PORT.intake + 6, far + R * 0.5); runs.push(new THREE.CapsuleGeometry(pr * 1.7, Math.max(0.01, (count - 1) * pitch), 6, 20).rotateX(Math.PI / 2).translate(a.x, a.y, 0)); }
    this.whole(this.add(this.root, P.merge(pipes), 'exhaust'));
    this.whole(this.add(this.root, P.merge(runs), 'intake'));

    const paths: FlowPaths[] = [];
    for (const p of this.pockets) paths[p.c.index] = {
      intake: new THREE.LineCurve3(polar(PORT.intake, far + R * 0.4, p.z), polar(PORT.intake, R * 0.93, p.z)),
      exhaust: new THREE.LineCurve3(polar(PORT.exhaust, R * 0.93, p.z), polar(PORT.exhaust, far + R * 0.4, p.z)),
      frame: new THREE.Matrix4(), radius: R * 0.5,
      inside: (ang, r, h, out) => {
        const f = 0.06 + 0.88 * h; const k = Math.min(N - 1, Math.floor(f * N)); const m = f * N - k;
        const depth = 0.12 + (0.76 * r) / (R * 0.45);
        out.lerpVectors(p.rim[k], p.rim[k + 1], m).lerp(new THREE.Vector3().lerpVectors(p.flank[k], p.flank[k + 1], m), Math.min(0.9, depth));
        out.z = p.z + Math.sin(ang) * w * 0.42;
      },
    };
    this.addFlow(paths, R * 0.035);
    this.ready();
  }

  /** Point on a flank whose middle looks towards `mid`; t = -1..1 from corner to corner. */
  private flank(mid: number, t: number): THREE.Vector3 {
    const { d, rho, beta } = this.arc;
    return polar(mid, d).add(polar(mid + beta * t, rho));
  }

  private pocket(c: CylinderGeometry, z: number) {
    const g = new THREE.BufferGeometry();
    const attr = () => new THREE.BufferAttribute(new Float32Array((N + 1) * 4 * 3), 3);
    g.setAttribute('position', attr()); g.setAttribute('normal', attr()); g.setAttribute('local', attr());
    const idx: number[] = [];
    // Four points per slice: rim and flank, front and back.
    for (let i = 0; i < N; i++) for (const [a, b] of [[0, 1], [2, 3], [0, 2]]) { const p = i * 4; idx.push(p + a, p + b, p + 4 + a, p + b, p + 4 + b, p + 4 + a); }
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, gasMaterial(undefined, true)) as GasMesh;
    mesh.renderOrder = 1; mesh.frustumCulled = false;
    this.root.add(mesh);
    this.gas.push(mesh);
    const pts = () => Array.from({ length: N + 1 }, () => new THREE.Vector3());
    return { c, mesh, z, rim: pts(), flank: pts() };
  }

  protected move(): void {
    const { engine, e, R, w } = this;
    this.shaft.rotation.z = -engine.angle * 1.5 * RAD;
    const turn = (offset: number) => (engine.angle - offset) / 2 + 30;
    for (const r of this.rotors) {
      const a = turn(r.offset);
      r.g.rotation.z = -a * RAD;
      r.g.position.copy(polar(3 * a, e));
    }
    if (!this.burning) return;
    const load = engine.running ? Math.max(0.18, engine.effort) : 0;
    for (const p of this.pockets) {
      p.mesh.position.z = p.housing.position.z - p.z;
      const phase = cyclePhase(engine.angle, p.c);
      const a = turn(this.rotors[p.c.row].offset) + 120 * p.c.slot;
      const centre = polar(3 * a, e);
      const pos = p.mesh.geometry.attributes.position as THREE.BufferAttribute;
      const nor = p.mesh.geometry.attributes.normal as THREE.BufferAttribute;
      const loc = p.mesh.geometry.attributes.local as THREE.BufferAttribute;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const h = a + 120 * t;
        p.rim[i].copy(polar(h, R)).add(polar(3 * h, e)).setZ(p.z);
        p.flank[i].copy(this.flank(a + 60, 2 * t - 1)).add(centre).setZ(p.z);
        const reach = (mod(h - 90 + 180, 360) - 180) / 46;
        const n = polar(h, 1);
        for (let k = 0; k < 4; k++) {
          const q = k % 2 ? p.flank[i] : p.rim[i]; const s = k < 2 ? 1 : -1;
          pos.setXYZ(i * 4 + k, q.x, q.y, p.z + s * w * 0.485);
          nor.setXYZ(i * 4 + k, n.x, n.y, s);
          loc.setXYZ(i * 4 + k, reach, k % 2 ? 0.35 : 0, s * 0.3);
        }
      }
      pos.needsUpdate = nor.needsUpdate = loc.needsUpdate = true;
      const v = engine.cycle.volume[Math.floor(phase) % 720];
      updateGas(p.mesh.material, phase, this.smallest / v, load, this.flowTime, 1);
      if (this.visible) this.flow!.update(p.c.index, phase, 0, 1, valveLift(phase, 'intake', VALVES), valveLift(phase, 'exhaust', VALVES), engine.effort, this.flowTime, this.mode === 'xray');
    }
    if (this.visible) this.flow!.commit();
  }
}
