/** Engines that burn in a steady stream: air goes in at +z, fire leaves at -z. */
import * as THREE from 'three';
import { JetEngine } from '../core/jet';
import { mod } from '../core/spec';
import { Tuning } from '../core/tuning';
import { Plume, gasMaterial, particles } from './gas';
import { Materials, Role, STROKE_COLORS } from './materials';
import * as P from './parts';
import { GasMesh, RAD, Rig, V3, polar } from './rig';

/** Profile points: position along the shaft and radius. */
type Line = [z: number, r: number][];
/** The window in the casing, degrees clockwise from up. */
const OPEN: [number, number] = [-12, 152];
const inWindow = (a: number): boolean => { const x = mod(a - OPEN[0], 360); return x < OPEN[1] - OPEN[0]; };

const lathe = (line: Line, from = 0, sweep = 360, seg = 72): P.Geo =>
  // Lathe angles run from "down" towards +x; ours clockwise from up.
  new THREE.LatheGeometry(line.map(([z, r]) => new THREE.Vector2(Math.max(0, r), z)), Math.max(6, Math.round((seg * sweep) / 360)), (180 - from - sweep) * RAD, sweep * RAD).rotateX(Math.PI / 2);

/** Solid of revolution with the window cut out, both cut faces closed. */
function sector(line: Line): P.Geo {
  const parts = [lathe(line, OPEN[1], 360 - (OPEN[1] - OPEN[0]))];
  const shape = new THREE.Shape(line.map(([z, r]) => new THREE.Vector2(z, r)));
  for (const a of OPEN) {
    const d = polar(a, 1);
    const m = new THREE.Matrix4().makeBasis(V3(0, 0, 1), d, V3(0, 0, 1).cross(d));
    const face = new THREE.ShapeGeometry(shape).toNonIndexed();
    const back = face.clone();
    const p = back.attributes.position;
    for (let i = 0; i < p.count; i += 3) { const [x, y] = [p.getX(i), p.getY(i)]; p.setXY(i, p.getX(i + 1), p.getY(i + 1)); p.setXY(i + 1, x, y); }
    const n = back.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setZ(i, -1);
    parts.push(face.applyMatrix4(m), back.applyMatrix4(m));
  }
  return P.merge(parts);
}

interface Lane { line: [z: number, inner: number, outer: number, color: THREE.Color][]; count: number; pace: number }
const COLD = new THREE.Color(STROKE_COLORS.intake);
const TIGHT = new THREE.Color(STROKE_COLORS.compression);
const FIRE = new THREE.Color('#ff8a2c');
const SPENT = new THREE.Color(STROKE_COLORS.exhaust);
const WARM = new THREE.Color(STROKE_COLORS.power);

export class JetModel extends Rig {
  private readonly R: number;
  private readonly low = new THREE.Group();
  private readonly high = new THREE.Group();
  private readonly prop = new THREE.Group();
  private readonly fires: { mesh: GasMesh; reheat: boolean }[] = [];
  private readonly plumes: { plume: Plume; reheat: boolean; gain: number }[] = [];
  private readonly lanes: { lane: Lane; seeds: Float32Array; at: Float32Array; points: THREE.Points }[] = [];
  private readonly petals: THREE.Object3D[] = [];
  private readonly flaps: THREE.Object3D[] = [];
  private readonly planets: THREE.Object3D[] = [];
  private readonly shocks: THREE.LineSegments[] = [];
  private readonly lamp = new THREE.PointLight('#ff8a3a', 0, 1, 1.5);
  private last = 0; private lowAngle = 0; private highAngle = 0; private propAngle = 0;

  constructor(private readonly jet: JetEngine, _tuning: Tuning, mats: Materials) {
    super(jet, mats);
    this.R = jet.spec.bore / 200;
    this.facing = V3(1, 0.34, 0.72);
    this.root.add(this.low, this.high, this.prop, this.lamp);
    switch (jet.spec.layout) {
      case 'turbofan': this.turbofan(); break;
      case 'turbojet': this.turbojet(false); break;
      case 'turboprop': this.turbojet(true); break;
      case 'pulsejet': this.pulsejet(); break;
      case 'ramjet': this.ramjet(); break;
      default: this.rocket();
    }
    this.lamp.distance = this.R * 5;
    this.ready();
  }

  // --- Building blocks ------------------------------------------------------------------------------------

  /** Scale a profile given in intake radii. */
  private line(line: Line): Line { return line.map(([z, r]) => [z * this.R, r * this.R]); }
  /** Double-walled casing: outer and inner profile, both from back to front. */
  private shell(outer: Line, inner: Line, painted: Role = 'cover', cut: Role = 'linerCut', parent: THREE.Object3D = this.root): void {
    const closed = this.line([...outer, ...[...inner].reverse(), outer[0]]);
    this.add(parent, sector(closed), cut).userData.part = 'casing';
    this.add(parent, lathe(closed), painted);
  }
  /** Rows of blades that share one mesh. */
  private rows(parent: THREE.Object3D, role: Role, list: { z: number; hub: number; tip: number; n: number; chord: number; twist: number }[]): void {
    const { R } = this;
    this.add(parent, P.merge(list.map((b) => P.blades(b.hub * R, b.tip * R, b.n, b.chord * R, b.twist, b.z * R))), role).userData.part = role === 'blade' ? 'compressor' : 'turbine';
  }
  /** Fixed vanes, left out where the casing is open. */
  private vanes(role: Role, list: { z: number; hub: number; tip: number; n: number; chord: number; twist: number }[]): void {
    const { R } = this;
    const parts = list.flatMap((b) => Array.from({ length: b.n }, (_, i) => (i / b.n) * 360).filter((a) => !inWindow(a)).map((a) => P.blades(b.hub * R, b.tip * R, 1, b.chord * R, b.twist, b.z * R).rotateZ(-a * RAD)));
    this.add(this.root, P.merge(parts), role);
  }
  private drum(parent: THREE.Object3D, line: Line, role: Role): void { this.add(parent, lathe(this.line(line), 0, 360, 56), role); }
  private fire(line: Line, reheat = false): void {
    const s = Math.max(...line.map(([, r]) => r)) * this.R;
    const mid = (line[0][0] + line[line.length - 1][0]) / 2;
    const g = new THREE.LatheGeometry(line.map(([z, r]) => new THREE.Vector2((r * this.R) / s, ((z - mid) * this.R) / s)), 48);
    const m = new THREE.Mesh(g, gasMaterial()) as GasMesh;
    m.rotation.x = Math.PI / 2;
    m.scale.setScalar(s);
    m.position.z = mid * this.R;
    m.renderOrder = 1;
    this.root.add(m);
    this.gas.push(m);
    this.fires.push({ mesh: m, reheat });
  }
  private jetOut(z: number, radius: number, length: number, diamonds: number, gain: number, reheat = false, hot?: string, cold?: string): void {
    const plume = new Plume(radius * this.R, length * this.R, diamonds, hot, cold);
    plume.mesh.position.z = z * this.R;
    this.root.add(plume.mesh);
    this.plumes.push({ plume, reheat, gain });
  }
  private stream(line: Lane['line'], count: number, pace: number, size = 0.055): void {
    const points = particles(count, size * this.R);
    points.frustumCulled = false;
    this.root.add(points);
    this.gas.push(points);
    this.lanes.push({ lane: { line, count, pace }, seeds: Float32Array.from({ length: count * 2 }, () => Math.random()), at: Float32Array.from({ length: count }, () => Math.random()), points });
  }
  override setPointScale(s: number): void { for (const l of this.lanes) (l.points.material as THREE.ShaderMaterial).uniforms.scale.value = s; }

  // --- The engines ----------------------------------------------------------------------------------------

  private turbofan(): void {
    const { R } = this;
    const cowl = this.layer(V3(0, 0, R * 2.1));
    this.shell([[-1.2, 0.99], [-0.6, 1.17], [0.2, 1.25], [0.85, 1.21], [1.08, 1.12], [1.14, 1.07]], [[-1.2, 0.95], [-0.5, 1.02], [0.2, 1.03], [0.7, 1.0], [1.0, 1.01], [1.14, 1.05]], 'cover', 'linerCut', cowl);
    this.shell([[-1.95, 0.37], [-1.5, 0.53], [-0.7, 0.62], [0, 0.6], [0.14, 0.545]], [[-1.95, 0.35], [-1.5, 0.5], [-1.18, 0.45], [-0.8, 0.4], [-0.3, 0.46], [0, 0.51], [0.14, 0.53]], 'block');
    this.add(this.low, P.blades(0.28 * R, 0.985 * R, 20, 0.36 * R, 0.95, 0.4 * R, 0.05), 'blade').userData.part = 'fan';
    this.drum(this.low, [[0.2, 0.3], [0.45, 0.29], [0.6, 0.22], [0.74, 0.1], [0.78, 0]], 'crank');
    // A white comma on the spinner, as on real ones, to show that it turns.
    this.add(this.low, P.merge([0, 1, 2, 3, 4].map((i) => new THREE.SphereGeometry(R * (0.034 - i * 0.004), 12, 8).translate(...polar(i * 24, R * (0.25 - i * 0.03), R * (0.55 + i * 0.03)).toArray()))), 'ceramic');
    this.rows(this.low, 'blade', [0, 1, 2].map((i) => ({ z: 0.06 - i * 0.11, hub: 0.34, tip: 0.5 - i * 0.012, n: 34, chord: 0.055, twist: 0.8 })));
    this.drum(this.low, [[-0.22, 0.32], [0.12, 0.35], [0.22, 0.3]], 'crank');
    this.rows(this.high, 'blade', Array.from({ length: 8 }, (_, i) => ({ z: -0.33 - i * 0.062, hub: 0.21 + i * 0.012, tip: 0.44 - i * 0.012, n: 32, chord: 0.04, twist: 0.8 })));
    this.drum(this.high, [[-1.16, 0.2], [-0.84, 0.17], [-0.78, 0.3], [-0.3, 0.21], [-0.29, 0.1]], 'pin');
    this.combustor(-0.82, -1.08, 0.24, 0.4);
    this.rows(this.high, 'turboHot', [{ z: -1.14, hub: 0.27, tip: 0.43, n: 40, chord: 0.05, twist: -0.8 }]);
    this.rows(this.low, 'turboHot', [0, 1, 2, 3].map((i) => ({ z: -1.24 - i * 0.09, hub: 0.26, tip: 0.455 + i * 0.012, n: 40, chord: 0.05, twist: -0.75 })));
    this.drum(this.low, [[-1.56, 0.26], [-1.2, 0.26]], 'crank');
    this.add(this.low, P.bar(0.075 * R, 1.75 * R, 0, 0, -0.65 * R), 'gear').userData.part = 'shaft';
    this.drum(this.root, [[-2.3, 0], [-2.0, 0.12], [-1.6, 0.25]], 'exhaust');
    this.vanes('saddle', [{ z: -0.2, hub: 0.61, tip: 1.03, n: 14, chord: 0.16, twist: 0.12 }]);
    this.vanes('gear', [0, 1, 2, 3, 4, 5, 6].map((i) => ({ z: -0.36 - i * 0.062, hub: 0.22 + i * 0.012, tip: 0.44 - i * 0.012, n: 30, chord: 0.03, twist: -0.7 })));
    this.jetOut(-1.95, 0.34, 3, 0, 0.35);
    this.stream([[2.1, 0.4, 1.5, COLD], [1.2, 0.35, 1.04, COLD], [0.4, 0.5, 0.98, COLD], [0, 0.66, 1, COLD], [-1.2, 0.62, 0.93, COLD], [-3.4, 0.5, 0.95, COLD]], 520, 0.5);
    this.stream([[1.3, 0.1, 0.55, COLD], [0.4, 0.32, 0.55, COLD], [0, 0.36, 0.49, COLD], [-0.3, 0.24, 0.43, TIGHT], [-0.8, 0.3, 0.35, TIGHT], [-0.92, 0.25, 0.39, FIRE], [-1.1, 0.28, 0.42, FIRE], [-1.55, 0.28, 0.48, WARM], [-1.95, 0.16, 0.34, SPENT], [-3.6, 0.05, 0.36, SPENT]], 420, 0.42);
    this.lamp.position.set(0.5 * R, 0.3 * R, -0.95 * R);
  }

  private combustor(from: number, to: number, inner: number, outer: number): void {
    const { R } = this;
    const w = 0.012; const len = from - to;
    this.add(this.root, P.merge([
      sector(this.line([[to, outer], [from - len * 0.2, outer + 0.01], [from, (inner + outer) / 2 + 0.03], [from, (inner + outer) / 2 + 0.03 - w], [from - len * 0.2, outer - w], [to, outer - w], [to, outer]])),
      sector(this.line([[to, inner], [from - len * 0.2, inner], [from, (inner + outer) / 2 - 0.03], [from, (inner + outer) / 2 - 0.03 - w], [from - len * 0.2, inner - w], [to, inner - w], [to, inner]])),
    ]), 'turboHot').userData.part = 'burner';
    const nozzles: P.Geo[] = [];
    for (let a = 0; a < 360; a += 20) if (!inWindow(a)) nozzles.push(new THREE.ConeGeometry(R * 0.022, R * 0.07, 12).rotateX(-Math.PI / 2).translate(...polar(a, ((inner + outer) / 2) * R, (from - 0.02) * R).toArray()), P.bar(R * 0.008, R * (outer - inner), 0, 0, 0, 8).rotateX(Math.PI / 2).translate(0, ((inner + outer) / 2 + (outer - inner) / 2) * R, (from + 0.02) * R).rotateZ(-a * RAD));
    this.add(this.root, P.merge(nozzles), 'bronze').userData.part = 'injector';
    this.fire([[to, inner + 0.01], [from - len * 0.15, inner + 0.02], [from - len * 0.03, (inner + outer) / 2], [from - len * 0.15, outer - 0.02], [to, outer - 0.01]]);
  }

  /** A single-spool jet; with `prop` the same core drives a propeller through planetary gears. */
  private turbojet(prop: boolean): void {
    const { R } = this;
    const tail = prop ? -1.9 : -3.9;
    this.shell(
      prop ? [[tail, 0.78], [-1.2, 1.02], [0.6, 1.02], [2.2, 1.14], [2.5, 1.2]] : [[tail, 1.0], [-1.2, 1.08], [0.5, 1.05], [2.2, 1.14], [2.7, 1.08], [2.8, 1.03]],
      prop ? [[tail, 0.74], [-1.2, 0.97], [0.5, 0.96], [2.0, 1.0], [2.5, 1.13]] : [[tail, 0.95], [-1.2, 1.0], [0.5, 0.96], [2.0, 1.0], [2.7, 1.0], [2.8, 1.02]],
    );
    const n = prop ? 7 : 9;
    const stage = (i: number) => 2.0 - (i * 1.42) / (n - 1);
    this.rows(this.low, 'blade', Array.from({ length: n }, (_, i) => ({ z: stage(i), hub: 0.44 + (0.3 * i) / (n - 1), tip: 0.98 - (0.05 * i) / (n - 1), n: i ? 30 : 19, chord: i ? 0.12 : 0.2, twist: 0.8 })));
    this.vanes('gear', Array.from({ length: n - 1 }, (_, i) => ({ z: stage(i + 0.5), hub: 0.46 + (0.3 * i) / (n - 1), tip: 0.98 - (0.05 * i) / (n - 1), n: 26, chord: 0.08, twist: -0.7 })));
    this.drum(this.low, [[0.48, 0.3], [0.5, 0.73], [2.05, 0.43], [2.12, 0.42]], 'crank');
    if (!prop) this.drum(this.root, [[2.14, 0.42], [2.4, 0.34], [2.66, 0.16], [2.72, 0]], 'saddle');
    this.vanes('saddle', [{ z: prop ? 2.3 : 2.36, hub: 0.34, tip: 1.02, n: 9, chord: 0.2, twist: 0.05 }]);
    this.combustor(0.36, -0.52, 0.42, 0.92);
    this.vanes('turboHot', [{ z: -0.62, hub: 0.55, tip: 0.96, n: 30, chord: 0.12, twist: 0.6 }]);
    this.rows(this.low, 'turboHot', Array.from({ length: prop ? 3 : 2 }, (_, i) => ({ z: -0.76 - i * 0.2, hub: 0.56, tip: 0.955, n: 34, chord: 0.12, twist: -0.75 })));
    this.drum(this.low, [[prop ? -1.24 : -1.04, 0.2], [prop ? -1.23 : -1.03, 0.56], [-0.69, 0.56], [-0.68, 0.2]], 'pin');
    this.add(this.low, P.bar(0.13 * R, (prop ? 4.2 : 3.2) * R, 0, 0, (prop ? 0.9 : 0.5) * R), 'gear').userData.part = 'shaft';
    this.drum(this.root, prop ? [[-2.0, 0], [-1.6, 0.26], [-1.28, 0.5]] : [[-1.7, 0], [-1.4, 0.3], [-1.08, 0.52]], 'exhaust');
    const cold: Lane['line'] = [[3.7, 0.2, 1.5, COLD], [2.7, 0.36, 1, COLD], [2.05, 0.45, 0.98, COLD], [0.55, 0.76, 0.92, TIGHT], [0.36, 0.6, 0.8, TIGHT], [0, 0.45, 0.89, FIRE], [-0.55, 0.5, 0.9, FIRE], [-1.1, 0.58, 0.93, WARM]];
    if (prop) {
      this.stream([...cold, [tail, 0.25, 0.72, SPENT], [-3.6, 0.1, 0.8, SPENT]], 620, 0.3, 0.075);
      this.jetOut(tail, 0.7, 3.5, 0, 0.3);
      // Gearbox: sun on the turbine shaft, three planets, a ring on the propeller shaft.
      const gz = 3.05;
      this.add(this.low, P.gear(0.24 * R, 18, 0.28 * R, 0.05 * R, 0.1 * R).translate(0, 0, gz * R), 'bronze');
      for (let i = 0; i < 3; i++) {
        const g = new THREE.Group();
        g.position.copy(polar(i * 120 + 30, 0.52 * R, gz * R));
        this.add(g, P.gear(0.31 * R, 23, 0.26 * R, 0.05 * R, 0.1 * R, 5), 'gear').userData.part = 'planetGear';
        this.root.add(g);
        this.planets.push(g);
      }
      const inner = P.gearOutline(0.82 * R, 60, -0.05 * R).reverse();
      const rim = Array.from({ length: 64 }, (_, i) => { const p = polar(-i * 5.625, 0.98 * R); return new THREE.Vector2(p.x, p.y); });
      this.add(this.prop, P.extrude(rim, 0.26 * R, 0, [new THREE.Path(inner)]).translate(0, 0, gz * R), 'crank').userData.part = 'ringGear';
      this.drum(this.prop, [[gz + 0.14, 0.98], [gz + 0.2, 0.98], [gz + 0.3, 0.2], [gz + 0.95, 0.2]], 'pin');
      this.shell([[2.5, 1.2], [2.8, 1.24], [3.4, 1.1], [3.75, 0.5]], [[2.5, 1.16], [2.8, 1.19], [3.36, 1.05], [3.72, 0.46]], 'block');
      this.add(this.prop, P.propeller(4.4 * R, 4).rotateY(Math.PI).translate(0, 0, 4.1 * R), 'blade').userData = { role: 'blade', outside: true, part: 'propeller' };
      this.lamp.position.set(0.9 * R, 0.6 * R, 0);
      return;
    }
    // Afterburner: spray bars and gutters that hold the flame, then a nozzle that opens for it.
    const ab = new THREE.TorusGeometry(0.62 * R, 0.03 * R, 10, 60);
    this.add(this.root, P.merge([ab.translate(0, 0, -1.8 * R), new THREE.TorusGeometry(0.34 * R, 0.03 * R, 10, 48).translate(0, 0, -1.8 * R), ...[0, 60, 120, 180, 240, 300].map((a) => new THREE.CylinderGeometry(0.018 * R, 0.018 * R, 0.86 * R, 8).translate(0, 0.52 * R, -1.78 * R).rotateZ(-a * RAD))]), 'bronze');
    this.add(this.root, sector(this.line([[-3.85, 0.93], [-1.3, 0.97], [-1.3, 0.955], [-3.85, 0.915], [-3.85, 0.93]])), 'turboHot').userData.part = 'reheat';
    this.fire([[-3.8, 0.55], [-3.0, 0.88], [-1.95, 0.72], [-1.86, 0]], true);
    for (let i = 0; i < 16; i++) {
      const hinge = new THREE.Group();
      hinge.rotation.z = -(i / 16) * Math.PI * 2;
      const p = new THREE.Group();
      p.position.set(0, 0.97 * R, -3.88 * R);
      hinge.add(p);
      this.add(p, new THREE.BoxGeometry(0.4 * R, 0.035 * R, 0.85 * R).translate(0, 0, -0.42 * R), 'exhaust');
      this.root.add(hinge);
      this.petals.push(p);
    }
    this.jetOut(-4.6, 0.66, 5.5, 0, 0.28);
    this.jetOut(-4.6, 0.84, 9, 7, 1.05, true);
    this.stream([...cold, [-1.7, 0.1, 0.92, SPENT], [-3.8, 0.02, 0.88, SPENT], [-4.7, 0.02, 0.62, SPENT], [-8, 0.02, 0.8, SPENT]], 760, 0.3, 0.075);
    this.lamp.position.set(0.9 * R, 0.6 * R, 0);
  }

  private pulsejet(): void {
    const { R } = this;
    const outer: Line = [[-10, 0.52], [-9.2, 0.46], [-3, 0.46], [-1.4, 0.98], [1.0, 1.04], [1.6, 0.9]];
    const inner: Line = outer.map(([z, r]) => [z, r - 0.045]);
    this.add(this.root, sector(this.line([...outer, ...[...inner].reverse(), outer[0]])), 'exhaust');
    this.add(this.root, lathe(this.line([...outer, ...[...inner].reverse(), outer[0]])), 'cover');
    this.shell([[1.62, 1.0], [1.9, 1.06], [2.4, 0.92], [2.55, 0.8]], [[1.62, 0.9], [1.9, 0.94], [2.4, 0.82], [2.55, 0.78]], 'block');
    // Grid of spring-steel shutters: the pressure wave itself blows them open and shut.
    const bars: P.Geo[] = [];
    for (let i = -4; i <= 4; i++) {
      const y = i * 0.2; const w = 2 * Math.sqrt(Math.max(0.02, 0.86 - y * y));
      bars.push(new THREE.BoxGeometry(w * R, 0.05 * R, 0.16 * R).translate(0, y * R, 1.7 * R));
      if (i === 4) continue;
      const wide = 2 * Math.sqrt(Math.max(0.05, 0.78 - (y + 0.1) ** 2));
      for (const s of [-1, 1]) {
        const f = new THREE.Group();
        f.position.set(0, (y + 0.1 + s * 0.07) * R, 1.62 * R);
        this.add(f, new THREE.BoxGeometry(wide * R, 0.012 * R, 0.3 * R).translate(0, 0, -0.15 * R), 'valveIn').userData.part = 'flaps';
        f.userData.side = s;
        this.root.add(f);
        this.flaps.push(f);
      }
    }
    this.add(this.root, P.merge(bars), 'bronze');
    this.add(this.root, P.merge([0, 72, 144, 216, 288].map((a) => new THREE.CylinderGeometry(0.03 * R, 0.03 * R, 0.4 * R, 10).rotateX(Math.PI / 2).translate(...polar(a, 0.45 * R, 1.42 * R).toArray()))), 'pin');
    this.add(this.root, new THREE.CylinderGeometry(0.06 * R, 0.08 * R, 0.6 * R, 14).translate(0, 1.2 * R, -0.2 * R), 'ceramic');
    this.fire([[-3.6, 0.25], [-2.6, 0.5], [-1.3, 0.88], [0.6, 0.92], [1.2, 0]]);
    this.jetOut(-10, 0.46, 4, 0, 0.9);
    this.stream([[2.9, 0.05, 0.95, COLD], [1.75, 0.02, 0.85, COLD], [1.0, 0.02, 0.9, TIGHT], [0, 0.02, 0.92, FIRE], [-1.4, 0.02, 0.85, WARM], [-3, 0.01, 0.4, WARM], [-10, 0.01, 0.42, SPENT], [-12, 0.01, 0.7, SPENT]], 620, 0.16, 0.09);
    this.lamp.position.set(0.8 * R, 0.6 * R, -0.4 * R);
  }

  private ramjet(): void {
    const { R } = this;
    this.shell([[-4.4, 1.06], [-3.6, 0.84], [-3, 1.16], [0, 1.2], [1.6, 1.12], [2.4, 1.015]], [[-4.4, 1.0], [-3.6, 0.7], [-3, 1.02], [0, 1.08], [1.6, 1.02], [2.4, 1.0]]);
    const spike = this.layer(V3(0, 0, R * 2.4));
    this.drum(spike, [[-0.4, 0], [0.2, 0.34], [1.1, 0.6], [2.2, 0.58], [2.9, 0.34], [4.1, 0]], 'crank');
    this.vanes('saddle', [{ z: 0.9, hub: 0.55, tip: 1.05, n: 5, chord: 0.6, twist: 0 }]);
    // Fuel rings, then V-gutters in whose lee the flame can stand against a hurricane.
    this.add(this.root, P.merge([0.45, 0.78].map((r) => new THREE.TorusGeometry(r * R, 0.022 * R, 10, 60).translate(0, 0, 0.05 * R))), 'bronze');
    const gutter = (r: number) => lathe(this.line([[-0.62, r + 0.075], [-0.42, r], [-0.62, r - 0.075], [-0.6, r - 0.075], [-0.38, r], [-0.6, r + 0.075], [-0.62, r + 0.075]]));
    this.add(this.root, P.merge([gutter(0.36), gutter(0.76), ...[0, 60, 120, 180, 240, 300].map((a) => new THREE.BoxGeometry(0.03 * R, 0.66 * R, 0.1 * R).translate(0, 0.72 * R, -0.4 * R).rotateZ(-a * RAD))]), 'turboHot');
    this.fire([[-3.5, 0.6], [-2.8, 0.9], [-0.7, 0.98], [-0.64, 0]]);
    // Oblique shocks from the tip of the spike to the lip.
    for (const [tip, lip] of [[4.1, 2.4], [2.9, 1.9]]) {
      const pts: THREE.Vector3[] = [];
      for (let a = 0; a < 360; a += 9) pts.push(V3(0, 0, tip * R), polar(a, 0.99 * R, lip * R));
      const m = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#7fd4ff', transparent: true, opacity: 0, depthWrite: false }));
      this.root.add(m);
      this.gas.push(m);
      this.shocks.push(m);
    }
    this.jetOut(-4.4, 0.98, 9, 6, 1);
    this.stream([[5.4, 0.05, 0.95, COLD], [3.9, 0.08, 0.97, COLD], [2.4, 0.6, 0.98, TIGHT], [1.1, 0.64, 1, TIGHT], [0, 0.1, 1.02, TIGHT], [-0.7, 0.03, 1, FIRE], [-2.9, 0.03, 0.98, WARM], [-3.6, 0.02, 0.66, WARM], [-4.4, 0.02, 0.95, SPENT], [-8, 0.02, 1.1, SPENT]], 760, 0.42, 0.075);
    this.lamp.position.set(0.9 * R, 0.6 * R, -1.4 * R);
  }

  private rocket(): void {
    const { R } = this;
    this.facing = V3(1, 0.3, 0.42);
    // Inner contour: chamber, throat, bell.
    const bell: Line = [[-2.6, 1], [-2.1, 0.93], [-1.4, 0.76], [-0.8, 0.54], [-0.35, 0.32], [-0.1, 0.2], [0, 0.17], [0.12, 0.2], [0.42, 0.36], [0.6, 0.4], [1.5, 0.4]];
    const wall: Line = bell.map(([z, r]) => [z, r + 0.018]);
    this.add(this.root, sector(this.line([...wall, ...[...bell].reverse(), wall[0]])), 'exhaust');
    this.add(this.root, lathe(this.line([...wall, ...[...bell].reverse(), wall[0]])), 'cover');
    // The wall is a bundle of tubes: the fuel cools it on the way to the injector.
    const tubes: P.Geo[] = [];
    for (let a = 0; a < 360; a += 7.5) if (!inWindow(a)) tubes.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bell.map(([z, r]) => polar(a, (r + 0.036) * R, z * R))), 36, 0.02 * R, 6));
    this.add(this.root, P.merge(tubes), 'bronze').userData.part = 'cooling';
    this.add(this.root, P.merge([-2.58, -1.7, -0.9, 0.6].map((z) => { const r = z === 0.6 ? 0.45 : bell.reduce((b, p) => (Math.abs(p[0] - z) < Math.abs(b[0] - z) ? p : b))[1] + 0.07; return new THREE.TorusGeometry(r * R, 0.03 * R, 10, 72).translate(0, 0, z * R); })), 'gear');
    const top = this.layer(V3(0, 0, R * 1.2));
    this.add(top, P.merge([lathe(this.line([[1.5, 0], [1.5, 0.46], [1.62, 0.46], [1.66, 0.42], [1.95, 0.26], [2.05, 0]])), P.bar(0.12 * R, 0.5 * R, 0, 0, 2.2 * R)]), 'head').userData.part = 'injector';
    this.add(top, P.merge([0.1, 0.2, 0.3].flatMap((r, k) => Array.from({ length: 6 + k * 6 }, (_, i) => P.bar(0.017 * R, 0.1 * R, polar((i / (6 + k * 6)) * 360, r * R).x, polar((i / (6 + k * 6)) * 360, r * R).y, 1.47 * R, 10)))), 'ceramic');
    // Turbopump: fuel wheel, oxidiser wheel and the turbine that drives them, all on one shaft.
    const px = 0.98 * R; const py = 0.55 * R;
    this.low.position.set(px, py, 0);
    this.add(this.low, P.bar(0.05 * R, 1.75 * R, 0, 0, 0.5 * R), 'pin');
    this.rows(this.low, 'blade', [{ z: 1.22, hub: 0.06, tip: 0.25, n: 7, chord: 0.16, twist: 0.9 }, { z: 0.66, hub: 0.06, tip: 0.21, n: 7, chord: 0.14, twist: 0.9 }]);
    this.rows(this.low, 'turboHot', [{ z: -0.2, hub: 0.17, tip: 0.27, n: 36, chord: 0.06, twist: -0.8 }]);
    this.add(this.low, P.bar(0.17 * R, 0.06 * R, 0, 0, -0.2 * R), 'turboHot');
    const pump = new THREE.Group();
    pump.position.set(px, py, 0);
    this.root.add(pump);
    for (const [z, r, len] of [[1.22, 0.29, 0.26], [0.66, 0.25, 0.24], [-0.2, 0.31, 0.18]]) this.shell([[z - len / 2, r], [z - len / 2 + 0.03, r + 0.045], [z + len / 2 - 0.03, r + 0.045], [z + len / 2, r]], [[z - len / 2, r - 0.02], [z, r + 0.01], [z + len / 2, r - 0.02]], 'cover', z < 0 ? 'turboHot' : 'linerCut', pump);
    this.whole(this.add(this.root, P.merge([
      P.tube([V3(px, py, 2.1 * R), V3(px, py, 1.4 * R)], 0.11 * R, 6),
      P.tube([V3(px - 0.2 * R, py + 0.24 * R, 1.22 * R), V3(0.62 * R, 0.95 * R, 1.6 * R), V3(0.2 * R, 0.5 * R, 2.35 * R), V3(0, 0, 2.4 * R)], 0.075 * R, 30),
      P.tube([V3(px + 0.1 * R, py - 0.24 * R, 0.66 * R), V3(1.25 * R, -0.1 * R, 0), V3(1.25 * R, -0.35 * R, -1.6 * R), V3(0.99 * R, -0.3 * R, -2.52 * R)], 0.06 * R, 30),
    ]), 'intake'));
    this.whole(this.add(this.root, P.merge([P.tube([V3(px, py + 0.28 * R, -0.24 * R), V3(px + 0.15 * R, py + 0.5 * R, -0.8 * R), V3(px + 0.15 * R, py + 0.55 * R, -2.2 * R)], 0.11 * R, 24), new THREE.CapsuleGeometry(0.13 * R, 0.3 * R, 6, 20).translate(px + 0.34 * R, py + 0.3 * R, 0.1 * R)]), 'turboHot'));
    this.fire([[-0.02, 0.15], [0.14, 0.19], [0.43, 0.34], [0.62, 0.385], [1.4, 0.385], [1.42, 0]]);
    this.jetOut(-0.05, 0.2, 2.7, 0, 0.5, false, '#ffd9a0', '#ff9a4a');
    this.jetOut(-2.6, 0.97, 13, 5, 1.1, false, '#ffd08a', '#ff7a35');
    this.stream([[1.45, 0.02, 0.36, FIRE], [0.6, 0.02, 0.37, FIRE], [0, 0.01, 0.15, FIRE], [-0.8, 0.02, 0.5, WARM], [-2.6, 0.02, 0.95, WARM], [-6, 0.02, 1.05, SPENT]], 520, 0.8, 0.055);
    this.lamp.position.set(0.7 * R, 0.4 * R, 1 * R);
  }

  // --- Motion ---------------------------------------------------------------------------------------------

  protected move(dt: number, flowDt: number): void {
    const { jet, R } = this;
    const turn = mod(jet.angle - this.last, 720);
    this.last = jet.angle;
    this.lowAngle += turn;
    this.highAngle += turn * 1.9;
    this.propAngle += turn * 0.0655;
    this.low.rotation.z = -this.lowAngle * RAD;
    this.high.rotation.z = -this.highAngle * RAD;
    this.prop.rotation.z = -this.propAngle * RAD;
    for (const p of this.planets) p.rotation.z = this.lowAngle * 0.77 * RAD;

    const n = jet.rpm / jet.spec.redline;
    const pulse = jet.spec.layout === 'pulsejet';
    const beat = pulse ? jet.beat() : 0;
    const lit = jet.ignition && jet.core > 0.12 ? Math.min(1, 0.3 + 0.7 * jet.effort) * Math.min(1, jet.core * 1.8) : 0;
    for (const f of this.fires) {
      const u = f.mesh.material.uniforms;
      const on = f.reheat ? jet.reheat : pulse ? lit * Math.max(0.08, 0.5 + 0.6 * beat) : lit;
      (u.tint.value as THREE.Color).copy(f.reheat ? WARM : FIRE);
      u.density.value = 0.06 + 0.16 * on; u.burn.value = 2.4; u.heat.value = on * 0.85; u.time.value = this.time * 2.2;
      f.mesh.visible = this.visible && on > 0.02;
    }
    this.lamp.intensity = this.visible ? lit * R * R * 9 * (pulse ? 0.5 + 0.5 * beat : 0.93 + 0.07 * Math.sin(this.time * 53)) : 0;
    for (const p of this.plumes) p.plume.update((p.reheat ? jet.reheat : lit * (pulse ? Math.max(0, 0.35 + 0.75 * beat) : 0.35 + 0.65 * jet.effort)) * p.gain, this.time);
    for (const p of this.petals) p.rotation.x = -(0.36 - 0.24 * jet.reheat - 0.06 * (1 - jet.effort));
    // Suction bends the shutters inwards, the explosion slaps them flat against the grid's ribs.
    for (const f of this.flaps) f.rotation.x = (f.userData.side as number) * (0.02 + 0.2 * Math.max(0, -beat));
    for (const s of this.shocks) (s.material as THREE.LineBasicMaterial).opacity = lit ? Math.min(0.45, n * 0.45) : 0;
    if (!this.visible) return;
    void dt;
    for (const { lane, seeds, at, points } of this.lanes) {
      const g = points.geometry.attributes;
      const pos = g.position.array as Float32Array; const col = g.color.array as Float32Array; const alpha = g.alpha.array as Float32Array;
      const run = lane.line;
      // A pulse jet breathes: the gas surges out and is sucked part of the way back.
      const step = flowDt * lane.pace * (pulse ? n * (0.6 + 2.2 * beat) : n * (jet.ignition ? 1 : 0.6));
      const bright = this.mode === 'xray' ? 0.5 : 0.15;
      for (let i = 0; i < lane.count; i++) {
        at[i] = mod(at[i] + step * (0.8 + 0.4 * seeds[i * 2]), 1);
        const t = at[i] * (run.length - 1); const k = Math.min(run.length - 2, Math.floor(t)); const f = t - k;
        const a = run[k]; const b = run[k + 1];
        const inner = a[1] + (b[1] - a[1]) * f; const outer = a[2] + (b[2] - a[2]) * f;
        const r = Math.sqrt(inner * inner + (outer * outer - inner * inner) * seeds[i * 2]) * R;
        const ang = seeds[i * 2 + 1] * 6.283 + at[i] * 2;
        pos[i * 3] = Math.sin(ang) * r; pos[i * 3 + 1] = Math.cos(ang) * r; pos[i * 3 + 2] = (a[0] + (b[0] - a[0]) * f) * R;
        const m = lit ? 1 : 0;
        for (const [q, c] of [a[3].r + (b[3].r - a[3].r) * f, a[3].g + (b[3].g - a[3].g) * f, a[3].b + (b[3].b - a[3].b) * f].entries()) {
          const cold = q ? (q === 1 ? COLD.g : COLD.b) : COLD.r;
          const v = cold + (c - cold) * m;
          col[i * 3 + q] = v + (1 - v) * bright;
        }
        alpha[i] = Math.min(1, n * 2) * 0.85 * Math.min(1, at[i] * 8, (1 - at[i]) * 6);
      }
      g.position.needsUpdate = g.color.needsUpdate = g.alpha.needsUpdate = true;
    }
  }
}
