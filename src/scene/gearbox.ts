/** The gearbox on its own bench: every wheel turns at the speed its teeth give it. */
import * as THREE from 'three';
import { Drivetrain } from '../core/drivetrain';
import { Engine } from '../core/engine';
import { Materials, Role } from './materials';
import * as P from './parts';
import { RAD, Rig, V3, box, polar } from './rig';

/** Distance between the shafts. */
const C = 1.6;
const SUM = 54;
const TOOTH = 0.085;
/** Teeth of the ring gear and of the sun in each planetary set; the ring held still gives 1 + ring / sun. */
const RING = 72;
const SUNS = [22, 28, 34, 40];
/** In neutral the turbine follows the pump almost without slip. */
const SLIP = 0.97;

interface Pair { zIn: number; zOut: number; input: THREE.Group; output: THREE.Group; meshes: THREE.Mesh[]; z: number; shaft: 0 | 1 }

export class GearboxModel extends Rig {
  /** Degrees turned, clockwise from the front. */
  private engineAt = 0;
  private readonly inAt = [0, 0];
  private outAt = 0;
  private readonly turningWithEngine: THREE.Object3D[] = [];
  private readonly shafts: THREE.Object3D[] = [];
  private readonly out = new THREE.Group();
  private readonly pairs: Pair[] = [];
  private reverse: (Pair & { idler: THREE.Group; zIdler: number }) | null = null;
  private readonly collars: { spin: THREE.Object3D; fork: THREE.Object3D; home: number; low: number; high: number; at: number }[] = [];
  private readonly plates: { node: THREE.Object3D; home: number; shaft: 0 | 1 }[] = [];
  private readonly sets: { sun: THREE.Object3D; ring: THREE.Object3D; ringMesh: THREE.Mesh; carrier: THREE.Object3D; planets: THREE.Object3D[]; sunTeeth: number }[] = [];
  private pack: THREE.Mesh | null = null;
  private pulleys: { front: THREE.Object3D; back: THREE.Object3D }[] = [];
  private band: THREE.Mesh | null = null;
  private bandAt = -1;
  private lit = '';
  private readonly norm: number;

  constructor(private readonly drive: Drivetrain, engine: Engine, mats: Materials) {
    super(engine, mats);
    this.facing = V3(1, 0.42, 0.62);
    const { ratios } = drive.box;
    this.norm = Math.sqrt(ratios[0] * ratios[ratios.length - 1]);
    switch (drive.box.works) {
      case 'planetary': this.planetary(); break;
      case 'variator': this.belted(); break;
      case 'reducer': this.reducer(); break;
      default: this.layshaft();
    }
    this.ready();
  }

  private name(m: THREE.Mesh, key: string): THREE.Mesh { m.userData.part = key; return m; }

  // --- Two shafts and dog collars -------------------------------------------------------------------

  private layshaft(): void {
    const { drive } = this;
    const { ratios } = drive.box;
    const twin = drive.box.works === 'twin';
    const n = ratios.length;
    const w = n > 8 ? 0.2 : 0.26;
    const collarW = n > 8 ? 0.2 : 0.26;
    const top = this.layer(V3(0, C * 1.1, 0));
    const low = this.layer(V3(0, 0, 0));
    top.add(this.out);
    this.out.position.y = C;
    const inner = [new THREE.Group(), new THREE.Group()];
    low.add(...inner);
    this.shafts.push(...inner);

    // A twin-clutch box carries the odd gears on one input shaft and the even ones on the other.
    const order = twin ? [...Array(n).keys()].sort((a, b) => (a % 2) - (b % 2) || a - b) : [...Array(n).keys()];
    let z = -0.35;
    const reverseAt = z - w / 2;
    z -= w + 0.16;
    for (let k = 0; k < order.length; k += 2) {
      const group = order.slice(k, k + 2);
      const first = z - w / 2;
      const second = first - w - collarW - 0.14;
      group.forEach((g, j) => this.pair(g, ratios[g] / this.norm, j ? second : first, w, twin && g % 2 ? 1 : 0, top, inner));
      this.collar(first - w / 2 - 0.07 - collarW / 2, group[0] + 1, group[1] === undefined ? 0 : group[1] + 1, collarW, top);
      z = (group.length > 1 ? second : first - collarW - 0.14) - w / 2 - 0.1;
    }
    const end = z - 0.1;
    this.backwards(reverseAt, w * 0.9, top, inner[0]);

    const length = -end + 0.2;
    inner.forEach((s, i) => { if (!i || twin) this.name(this.add(s, P.bar(i ? 0.2 : 0.15, i ? length * 0.98 : length + 0.7, 0, 0, end / 2 + (i ? 0 : 0.35), 28), 'crank'), 'inputShaft'); });
    this.name(this.add(this.out, P.merge([P.bar(0.16, length + 0.5, 0, 0, end / 2 - 0.25, 28), P.gear(0.3, 26, 0.3, 0.04, 0.1).translate(0, 0, end - 0.42)]), 'crank'), 'outputShaft');
    this.name(this.add(this.root, P.merge([[0, 0], [0, C]].flatMap(([x, y]) => [0.02, end + 0.02].map((at) => P.liner(0.2, 0.34, at - 0.06, at + 0.06, 0.5, 0).rotateX(Math.PI / 2).translate(x, y, 0)))), 'bronze'), 'bearing');
    this.clutch(twin);
    this.casing(end, 0.12);
  }

  private pair(g: number, i: number, z: number, w: number, shaft: 0 | 1, top: THREE.Object3D, inner: THREE.Object3D[]): void {
    const zIn = Math.max(9, Math.min(SUM - 9, Math.round(SUM / (1 + i))));
    const zOut = SUM - zIn;
    const rIn = (C * zIn) / SUM; const rOut = C - rIn;
    const input = new THREE.Group(); const output = new THREE.Group();
    inner[shaft].add(input);
    top.add(output);
    output.position.y = C;
    const half = TOOTH / 2;
    const windows = (r: number) => (r > 0.75 ? 6 : 0);
    const a = this.add(input, P.gear(rIn + half, zIn, w, TOOTH, 0.12, windows(rIn)).translate(0, 0, z), 'gear');
    const b = this.add(output, P.gear(rOut + half, zOut, w, TOOTH, 0.17, windows(rOut)).translate(0, 0, z), 'gear');
    // Half a tooth of difference, so that a tooth meets a gap.
    b.rotation.z = -mesh(zOut);
    this.name(b, 'gearWheel');
    this.pairs[g] = { zIn, zOut, input, output, meshes: [a, b], z, shaft };
  }

  private collar(z: number, low: number, high: number, w: number, top: THREE.Object3D): void {
    const spin = new THREE.Group();
    this.out.add(spin);
    this.name(this.add(spin, P.merge([P.gear(0.36, 24, w * 0.55, 0.035, 0.15), P.bar(0.31, w * 0.95, 0, 0, 0, 32)]), 'bronze'), 'collar');
    const fork = new THREE.Group();
    fork.position.y = C;
    top.add(fork);
    const jaw = P.liner(0.37, 0.47, -w * 0.2, w * 0.2, 180, 0).rotateX(Math.PI / 2);
    jaw.rotateZ(Math.PI);
    this.name(this.add(fork, P.merge([jaw, new THREE.BoxGeometry(0.13, C * 0.62, w * 0.4).translate(0, 0.42 + C * 0.31, 0)]), 'rotorB'), 'fork');
    spin.position.z = fork.position.z = z;
    this.collars.push({ spin, fork, home: z, low, high, at: 0 });
  }

  private backwards(z: number, w: number, top: THREE.Object3D, shaft: THREE.Object3D): void {
    const zIn = 14; const zOut = 32; const zIdler = 16;
    const m = C / SUM; // One tooth takes the same arc on every wheel.
    const [rIn, rOut, rId] = [zIn * m, zOut * m, zIdler * m];
    const [a, b] = [rIn + rId, rOut + rId];
    const y = (a * a - b * b + C * C) / (2 * C);
    const x = Math.sqrt(Math.max(0, a * a - y * y));
    const input = new THREE.Group(); const output = new THREE.Group(); const idler = new THREE.Group();
    shaft.add(input); top.add(output); this.root.add(idler);
    output.position.y = C;
    idler.position.set(x, y, 0);
    const h = TOOTH / 2;
    const i = this.add(input, P.gear(rIn + h, zIn, w, TOOTH, 0.12).translate(0, 0, z), 'gear');
    const o = this.add(output, P.gear(rOut + h, zOut, w, TOOTH, 0.17, 5).translate(0, 0, z), 'gear');
    const d = this.name(this.add(idler, P.merge([P.gear(rId + h, zIdler, w, TOOTH, 0.08), P.bar(0.08, w * 3, 0, 0, 0)]).translate(0, 0, z), 'bronze'), 'idler');
    this.reverse = { zIn, zOut, zIdler, input, output, idler, meshes: [i, o, d], z, shaft: 0 };
  }

  private clutch(twin: boolean): void {
    const g = this.layer(V3(0, 0, C * 1.4));
    const wheel = new THREE.Group();
    g.add(wheel);
    this.turningWithEngine.push(wheel);
    this.name(this.add(wheel, P.merge([P.gear(1.18, 96, 0.14, 0.05, 0.16, 6).translate(0, 0, 1.16), P.bar(0.24, 0.4, 0, 0, 1.4)]), 'gear'), 'flywheel');
    for (let k = 0; k < (twin ? 2 : 1); k++) {
      const disc = new THREE.Group();
      this.shafts[k].add(disc);
      const z = 0.98 - k * 0.24;
      this.name(this.add(disc, P.merge([P.liner(0.6, 1.0, -0.035, 0.035, 0.5, 0).rotateX(Math.PI / 2), P.bar(0.26, 0.16, 0, 0, 0), ...[0, 60, 120, 180, 240, 300].map((d) => new THREE.BoxGeometry(0.12, 0.42, 0.05).translate(0, 0.42, 0).rotateZ(d * RAD))]).translate(0, 0, z), k ? 'rotorB' : 'bronze'), 'clutchDisc');
      const plate = new THREE.Group();
      wheel.add(plate);
      this.name(this.add(plate, P.merge([P.liner(0.52, 1.06, -0.04, 0.04, 0.5, 0).rotateX(Math.PI / 2), ...[...Array(12)].map((_, i) => new THREE.BoxGeometry(0.07, 0.4, 0.025).translate(0, 0.42, -0.05).rotateZ(i * 30 * RAD))]).translate(0, 0, z - 0.1), 'spring'), 'pressurePlate');
      this.plates.push({ node: plate, home: 0, shaft: k as 0 | 1 });
    }
  }

  /** Case around both shafts and a bell over the clutch. */
  private casing(end: number, wall: number): void {
    const outline = (r: number, y1: number) => {
      const pts: THREE.Vector2[] = [];
      for (let d = -90; d <= 90; d += 6) pts.push(new THREE.Vector2(Math.sin(d * RAD) * r, y1 + Math.cos(d * RAD) * r));
      for (let d = 90; d <= 270; d += 6) pts.push(new THREE.Vector2(Math.sin(d * RAD) * r, Math.cos(d * RAD) * r));
      return pts;
    };
    const r = C * 0.86;
    const long = -end + 0.35;
    const shell = P.extrude(outline(r + wall, C), long, 0.08).translate(0, 0, 0.12 - long / 2);
    const ribs = [...Array(Math.max(3, Math.round(long / 0.75)))].map((_, i, all) => P.extrude(outline(r + wall * 2, C), 0.07, 0.02).translate(0, 0, 0.12 - (long * (i + 0.5)) / all.length));
    this.name(this.add(this.root, P.merge([shell, new THREE.CylinderGeometry(1.42, r + wall, 1.35, 48).rotateX(Math.PI / 2).translate(0, 0, 0.78)]), 'block'), 'case');
    this.add(this.root, P.merge(ribs), 'cover');
  }

  // --- Torque converter and planetary sets ------------------------------------------------------------

  private planetary(): void {
    const count = this.drive.top > 4 ? 4 : 2;
    const conv = this.layer(V3(0, 0, C * 1.5));
    const pump = new THREE.Group();
    conv.add(pump);
    this.turningWithEngine.push(pump);
    const shell = (s: number) => {
      const pts = [...Array(17)].map((_, i) => { const a = (i / 16) * Math.PI; return new THREE.Vector2(0.86 - Math.cos(a) * 0.52, s * Math.sin(a) * 0.4); });
      return new THREE.LatheGeometry(pts, 56).rotateX(Math.PI / 2);
    };
    const vanes = (s: number, k: number, lean: number) => [...Array(k)].map((_, i) => new THREE.BoxGeometry(0.02, 0.8, 0.26).rotateY(lean).translate(0, 0.86, s * 0.17).rotateZ((i / k) * Math.PI * 2));
    this.name(this.add(pump, P.merge(vanes(-1, 26, 0.5).map((g) => g.translate(0, 0, 0.95))), 'intake'), 'pumpWheel');
    this.add(pump, shell(-1).translate(0, 0, 0.93), 'linerFull');
    this.add(pump, P.merge([P.gear(1.5, 110, 0.08, 0.05, 0.3, 6).translate(0, 0, 1.5), P.bar(0.22, 0.4, 0, 0, 1.6)]), 'gear');
    const turbine = new THREE.Group();
    this.shafts.push(turbine, new THREE.Group());
    conv.add(turbine);
    this.name(this.add(turbine, P.merge([...vanes(1, 24, -0.6).map((g) => g.translate(0, 0, 1.0)), P.bar(0.3, 0.2, 0, 0, 1.12)]), 'bronze'), 'turbineWheel');

    const R = 1.12; const m = (2 * R) / RING;
    const pitch = 0.95;
    const main = new THREE.Group();
    this.root.add(main, this.out);
    for (let k = 0; k < count; k++) {
      const z = -0.35 - k * pitch;
      const teeth = SUNS[k]; const pt = (RING - teeth) / 2;
      const rs = (teeth * m) / 2; const rp = (pt * m) / 2; const h = TOOTH * 0.42;
      const sun = new THREE.Group(); const ring = new THREE.Group(); const carrier = new THREE.Group();
      main.add(sun, ring, carrier);
      this.name(this.add(sun, P.gear(rs + h / 2, teeth, 0.42, h, 0.1).translate(0, 0, z), 'rotorB'), 'sunGear');
      const shape = new THREE.Shape(Array.from({ length: 96 }, (_, i) => { const p = polar(-i * 3.75, R + 0.13); return new THREE.Vector2(p.x, p.y); }));
      shape.holes.push(new THREE.Path(P.gearOutline(R + h / 2, RING, h)));
      const ringMesh = this.name(this.add(ring, P.merge([new THREE.ExtrudeGeometry(shape, { depth: 0.17, bevelEnabled: false }), ...[...Array(18)].map((_, i) => new THREE.BoxGeometry(0.1, 0.05, 0.17).translate(0, R + 0.14, 0.085).rotateZ(i * 20 * RAD))]).translate(0, 0, z - 0.2), 'gear'), 'ringGear');
      const planets: THREE.Object3D[] = [];
      const pins: P.Geo[] = [];
      for (let i = 0; i < 4; i++) {
        const at = polar(i * 90, rs + rp);
        const p = new THREE.Group();
        p.position.set(at.x, at.y, 0);
        carrier.add(p);
        this.name(this.add(p, P.gear(rp + h / 2, pt, 0.36, h, 0.07, rp > 0.3 ? 4 : 0).translate(0, 0, z), 'bronze'), 'planetGear');
        planets.push(p);
        pins.push(P.bar(0.07, 0.56, at.x, at.y, z - 0.04), new THREE.BoxGeometry(0.2, rs + rp, 0.06).translate(0, (rs + rp) / 2, z - 0.3).rotateZ(-i * 90 * RAD));
      }
      this.name(this.add(carrier, P.merge(pins), 'crank'), 'carrier');
      this.sets.push({ sun, ring, ringMesh, carrier, planets, sunTeeth: teeth });
    }
    const end = -0.35 - count * pitch;
    this.name(this.add(turbine, P.bar(0.12, 1.1 - end, 0, 0, (1.1 + end) / 2, 24), 'crank'), 'inputShaft');
    this.pack = this.name(this.add(this.out, P.merge([...Array(5)].map((_, i) => P.liner(0.3, 0.72, -0.03, 0.03, 0.5, 0).rotateX(Math.PI / 2).translate(0, 0, end - 0.02 - i * 0.1))), 'gear'), 'clutchPack');
    this.name(this.add(this.out, P.merge([P.bar(0.17, 0.9, 0, 0, end - 0.75), P.gear(0.3, 26, 0.3, 0.04, 0.1).translate(0, 0, end - 1.1)]), 'crank'), 'outputShaft');
    const long = -end + 0.75;
    this.name(this.add(this.root, P.merge([P.bar(R + 0.34, long, 0, 0, 0.2 - long / 2, 64), new THREE.CylinderGeometry(1.72, R + 0.34, 1.4, 64).rotateX(Math.PI / 2).translate(0, 0, 0.9)]), 'block'), 'case');
    this.add(this.root, P.merge([...Array(6)].map((_, i) => P.bar(R + 0.4, 0.07, 0, 0, 0.05 - (i * long) / 6, 64)).concat(box(1.5, 0.35, long * 0.8, 0.05).translate(0, -R - 0.42, -long * 0.42))), 'cover');
  }

  // --- Two cone pulleys and a steel belt --------------------------------------------------------------

  private belted(): void {
    const D = 2.9;
    const half = 0.16; const slope = 0.24; const R = 1.42;
    const inner = new THREE.Group();
    this.root.add(inner, this.out);
    this.shafts.push(inner, new THREE.Group());
    this.out.position.y = D;
    const cone = (s: number) => new THREE.LatheGeometry([[0.14, -0.1], [R, slope * (R - 0.14) * 0.72 - 0.1], [R, slope * (R - 0.14) + 0.02], [0.3, 0.5], [0.14, 0.5], [0.14, -0.1]].map(([r, z]) => new THREE.Vector2(r, z)), 72).rotateX(Math.PI / 2).applyMatrix4(new THREE.Matrix4().makeScale(1, 1, s));
    for (const parent of [inner, this.out]) {
      const [front, back] = [1, -1].map((s) => {
        const g = new THREE.Group();
        parent.add(g);
        const geo = cone(s);
        if (s < 0) flip(geo);
        this.name(this.add(g, geo, parent === inner ? 'rotorB' : 'intake'), parent === inner ? 'drivePulley' : 'drivenPulley');
        return g;
      });
      this.pulleys.push({ front, back });
    }
    this.name(this.add(inner, P.bar(0.13, 3.6, 0, 0, 0.35, 28), 'crank'), 'inputShaft');
    this.name(this.add(this.out, P.merge([P.bar(0.13, 3.4, 0, 0, -0.35, 28), P.gear(0.34, 24, 0.3, 0.05, 0.1).translate(0, 0, -1.6)]), 'crank'), 'outputShaft');
    this.band = this.name(this.add(this.root, P.belt([{ x: 0, y: 0, r: 0.6 }, { x: 0, y: D, r: 1.2 }], half * 2, 0), 'belt'), 'cvtBelt');
    const wheel = new THREE.Group();
    this.root.add(wheel);
    this.turningWithEngine.push(wheel);
    this.name(this.add(wheel, P.gear(1.18, 96, 0.14, 0.05, 0.16, 6).translate(0, 0, 1.75), 'gear'), 'flywheel');
    const pts: THREE.Vector2[] = [];
    for (let d = -90; d <= 90; d += 6) pts.push(new THREE.Vector2(Math.sin(d * RAD) * 1.62, D + Math.cos(d * RAD) * 1.62));
    for (let d = 90; d <= 270; d += 6) pts.push(new THREE.Vector2(Math.sin(d * RAD) * 1.62, Math.cos(d * RAD) * 1.62));
    this.name(this.add(this.root, P.extrude(pts, 2.2, 0.12), 'block'), 'case');
  }

  /** One fixed reduction in two steps: an electric motor needs nothing more. */
  private reducer(): void {
    const m = 0.045;
    const steps = [{ a: 18, b: 46, z: 0, dir: 40 }, { a: 17, b: 62, z: -0.5, dir: 150 }];
    let at = V3(0, 0, 0);
    let turn = 1;
    let shaft = new THREE.Group();
    this.root.add(shaft);
    this.shafts.push(shaft, new THREE.Group());
    this.name(this.add(shaft, P.bar(0.14, 1.9, 0, 0, 0.45, 28), 'crank'), 'inputShaft');
    this.stages = [];
    for (const s of steps) {
      const ra = s.a * m; const rb = s.b * m;
      this.name(this.add(shaft, P.gear(ra + TOOTH / 2, s.a, 0.34, TOOTH, 0.1).translate(0, 0, s.z), 'rotorB'), 'gearWheel');
      const next = new THREE.Group();
      at = at.clone().add(polar(s.dir, ra + rb));
      next.position.copy(at);
      this.root.add(next);
      this.name(this.add(next, P.merge([P.gear(rb + TOOTH / 2, s.b, 0.3, TOOTH, 0.12, 6).translate(0, 0, s.z), P.bar(0.13, 1.5, 0, 0, -0.25, 28)]), 'gear'), 'gearWheel');
      turn *= -s.a / s.b;
      this.stages.push({ node: next, k: turn });
      shaft = next;
    }
    this.name(this.add(shaft, P.merge([box(1.1, 1.5, 0.9, 0.08).translate(0, 0, -1.05), P.bar(0.18, 3.6, 0, 0, -0.9, 28)]), 'bronze'), 'differential');
    const r = 62 * m + 0.25;
    this.name(this.add(this.root, P.merge([P.bar(r, 1.5, at.x, at.y, -0.5, 64), P.bar(46 * m + 0.2, 1.1, this.stages[0].node.position.x, this.stages[0].node.position.y, -0.2, 64), P.bar(1.1, 0.9, 0, 0, 0, 48)]), 'block'), 'case');
  }
  private stages: { node: THREE.Object3D; k: number }[] = [];

  // --- Motion -------------------------------------------------------------------------------------------

  private pace = 0;
  /** Slow motion as set on the desk. */
  setPace(pace: number): void { this.pace = pace; }

  protected move(dt: number): void {
    const { drive, engine } = this;
    const { works, ratios } = drive.box;
    const step = dt * 6 * this.pace;
    this.engineAt += engine.rpm * step;
    for (const o of this.turningWithEngine) o.rotation.z = -this.engineAt * RAD;
    const wheels = ((drive.speed / drive.vehicle.wheel) * drive.final * 30) / Math.PI;
    const inGear = drive.gear !== 0 && !drive.shifting;
    const free = drive.shifting ? Math.abs(wheels * drive.ratio()) : engine.rpm;

    if (works === 'planetary') return this.movePlanets(step, wheels, inGear, free);
    if (works === 'variator') {
      const i = (drive.auto ? drive.variator : drive.gear ? Math.abs(drive.ratio()) : ratios[0]) / this.norm;
      const rIn = 1.86 / (1 + i); const rOut = 1.86 - rIn;
      this.inAt[0] += (inGear ? Math.abs(wheels * drive.ratio()) : 0) * step;
      this.outAt += (inGear ? (Math.abs(wheels * drive.ratio()) * rIn) / rOut : 0) * step;
      this.shafts[0].rotation.z = -this.inAt[0] * RAD;
      this.out.rotation.z = -this.outAt * RAD;
      this.pulleys.forEach((p, k) => { const r = k ? rOut : rIn; const z = 0.16 + 0.1 - 0.24 * 0.72 * (r - 0.14); p.front.position.z = z; p.back.position.z = -z; });
      if (Math.abs(rIn - this.bandAt) > 0.006 && this.band) {
        this.bandAt = rIn;
        this.band.geometry.dispose();
        this.band.geometry = P.belt([{ x: 0, y: 0, r: rIn }, { x: 0, y: 2.9, r: rOut }], 0.32, 0);
      }
      this.mats.beltMap.offset.x = -(((this.inAt[0] * RAD * rIn) / (0.32 * 0.45)) % 1);
      return;
    }
    if (works === 'reducer') {
      this.inAt[0] = this.engineAt * (drive.gear < 0 ? -1 : 1);
      this.shafts[0].rotation.z = -this.inAt[0] * RAD;
      for (const s of this.stages) s.node.rotation.z = -this.inAt[0] * s.k * RAD;
      return;
    }

    // Shafts and gear wheels.
    const now = drive.gear > 0 ? this.pairs[drive.gear - 1] : drive.gear < 0 ? this.reverse : null;
    const twin = works === 'twin';
    // The teeth are whole numbers, so the picture follows its own ratios.
    const speedIn = inGear ? Math.abs(wheels * drive.ratio()) : free;
    const speedOut = now && inGear ? (speedIn * now.zIn) / now.zOut : Math.abs(wheels) * this.norm;
    const lead = now ? now.shaft : 0;
    const inputs = [speedIn, speedIn];
    const waiting = twin && drive.gear > 0 ? this.pairs[drive.gear] ?? this.pairs[drive.gear - 2] : null;
    // The other half already spins with the gear that comes next.
    if (waiting) inputs[waiting.shaft] = (speedOut * waiting.zOut) / waiting.zIn;
    inputs[lead] = speedIn;
    inputs.forEach((v, i) => { this.inAt[i] = this.inAt[i] + v * step; this.shafts[i].rotation.z = -this.inAt[i] * RAD; });
    if (!twin) this.shafts[1].rotation.z = this.shafts[0].rotation.z;
    const way = drive.gear < 0 ? 1 : -1;
    this.outAt += speedOut * step * way;
    this.out.rotation.z = -this.outAt * RAD;
    for (const p of this.pairs) p.output.rotation.z = (this.inAt[twin ? p.shaft : 0] * p.zIn * RAD) / p.zOut;
    const r = this.reverse!;
    r.output.rotation.z = -(this.inAt[0] * r.zIn * RAD) / r.zOut;
    r.idler.rotation.z = (this.inAt[0] * r.zIn * RAD) / r.zIdler;
    for (const c of this.collars) {
      const to = (g: number) => (g && g === c.low ? 1 : g && g === c.high ? -1 : 0);
      const ready = waiting ? this.pairs.indexOf(waiting) + 1 : 0;
      const goal = drive.shifting ? 0 : to(drive.gear) || to(ready);
      c.at += (goal - c.at) * Math.min(1, dt / 0.05);
      c.spin.position.z = c.fork.position.z = c.home + c.at * 0.08;
    }
    for (const p of this.plates) {
      const closed = twin ? (p.shaft === lead ? drive.clutch : 0) : drive.gear ? drive.clutch : 1;
      p.node.position.z += (p.home - (1 - closed) * 0.09 - p.node.position.z) * Math.min(1, dt / 0.05);
    }
    this.light(String(drive.gear), new Set(now?.meshes ?? []), [...this.pairs.flatMap((p) => p.meshes), ...r.meshes.slice(0, 2)]);
  }

  private movePlanets(step: number, wheels: number, inGear: boolean, free: number): void {
    const { drive } = this;
    const g = Math.abs(drive.gear);
    // The set whose ring is held gives this ratio exactly; higher gears lock the plates behind the sets.
    const held = g > 0 && g <= this.sets.length ? this.sets[g - 1] : null;
    const i = held ? 1 + RING / held.sunTeeth : g ? 1.5 - (0.8 * (g - this.sets.length)) / Math.max(1, drive.top - this.sets.length) : 0;
    const vIn = inGear ? Math.abs(wheels * drive.ratio()) : drive.gear ? free : this.engine.rpm * SLIP;
    const vOut = i ? vIn / i : 0;
    this.inAt[0] += vIn * step;
    this.outAt += vOut * step;
    this.shafts[0].rotation.z = -this.inAt[0] * RAD;
    this.out.rotation.z = -this.outAt * RAD;
    for (const s of this.sets) {
      const rho = RING / s.sunTeeth; const pt = (RING - s.sunTeeth) / 2;
      const ring = ((1 + rho) * this.outAt - this.inAt[0]) / rho;
      s.sun.rotation.z = -this.inAt[0] * RAD;
      s.carrier.rotation.z = -this.outAt * RAD;
      s.ring.rotation.z = -ring * RAD;
      for (const p of s.planets) p.rotation.z = ((this.inAt[0] - this.outAt) * s.sunTeeth * RAD) / pt;
    }
    const lit = held ? held.ringMesh : g ? this.pack! : null;
    this.light(String(drive.gear), new Set(lit ? [lit] : []), [...this.sets.map((s) => s.ringMesh), this.pack!]);
  }

  /** The wheels that carry the load right now stand out. */
  private light(key: string, on: Set<THREE.Mesh>, all: THREE.Mesh[]): void {
    if (key === this.lit) return;
    this.lit = key;
    for (const m of all) m.userData.role = (on.has(m) ? 'rotorA' : 'gear') as Role;
    this.mats.apply(this.root, this.mode);
  }
}

const mesh = (teeth: number): number => (((teeth / 2 - 0.22) * 360) / teeth) * RAD;
/** Mirrored triangles face inwards: turn them round. */
function flip(g: P.Geo): void {
  const i = g.index;
  if (!i) return;
  for (let k = 0; k < i.count; k += 3) { const a = i.getX(k); i.setX(k, i.getX(k + 2)); i.setX(k + 2, a); }
  g.computeVertexNormals();
}
