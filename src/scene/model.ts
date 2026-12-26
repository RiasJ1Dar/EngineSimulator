/** The whole engine as a scene graph, built from its dimensions and posed from the crank angle. */
import * as THREE from 'three';
import { Engine } from '../core/engine';
import { CylinderGeometry, Events, cyclePhase, eventsOf, isTwoStroke, pinDistance, valveLift, visualPhase } from '../core/spec';
import { Tuning, turboCount } from '../core/tuning';
import { carburettor, centrifugal, injector, mist } from './breathing';
import { Flame, Flow, FlowPaths, apart, gasMaterial, updateGas } from './gas';
import { Materials, Role, ViewMode } from './materials';
import * as P from './parts';

const { RAD } = P;
const TILT = 13;

/** What the stage needs from a model, whatever the engine looks like inside. */
export interface EngineView {
  readonly root: THREE.Group;
  readonly bounds: THREE.Box3;
  /** Where the camera should stand to begin with. */
  readonly facing?: THREE.Vector3;
  /** -1 when the interesting side is the other one. */
  readonly mirror?: number;
  setMode(mode: ViewMode): void;
  setExplode(e: number): void;
  setPointScale(s: number): void;
  crackle(bank: number, strength: number): void;
  pose(dt: number, flowDt: number): void;
  dispose(): void;
}

interface Unit {
  c: CylinderGeometry;
  piston: THREE.Object3D;
  rod: THREE.Mesh;
  gas: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  valves: { kind: 'intake' | 'exhaust'; stem: THREE.Object3D; spring: THREE.Mesh; top: number; rocker?: THREE.Object3D; pushrod?: THREE.Object3D }[];
  spark: THREE.PointLight | null;
}

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export class EngineModel implements EngineView {
  readonly root = new THREE.Group();
  readonly bounds = new THREE.Box3();
  readonly mirror?: number;
  private readonly crank = new THREE.Group();
  private readonly cams: THREE.Object3D[] = [];
  private readonly wheels: THREE.Object3D[] = [];
  private readonly units: Unit[] = [];
  private readonly heads: { group: THREE.Object3D; along: THREE.Vector3 }[] = [];
  private readonly barrels: { group: THREE.Object3D; along: THREE.Vector3 }[] = [];
  private readonly flames: Flame[] = [];
  private readonly flow: Flow;
  private readonly B: number;
  private readonly events: Events;
  /** Crank turns per cam turn. */
  private readonly camRatio: number;
  private readonly tilt: number;
  /** Length of the piston rod in crosshead engines. */
  private readonly X: number;
  private readonly blower: THREE.Object3D[] = [];
  /** Wheels geared or belted to the crank, with their ratio. */
  private readonly driven: { mesh: THREE.Object3D; ratio: number }[] = [];
  private readonly butterflies: THREE.Object3D[] = [];
  private readonly mists: { mesh: ReturnType<typeof mist>; c: CylinderGeometry | null; from: number; to: number }[] = [];
  /** Where the charge air enters the intake. */
  private inlet: THREE.Vector3 | null = null;
  private readonly r: number;
  private readonly L: number;
  private readonly crown: number;
  private readonly deck: number;
  private readonly roof: number;
  private mode: ViewMode = 'cut';
  private explode = 0;
  /** Lower edge of the barrels. */
  private low = 0;
  private heat = 0;
  private time = 0;
  private turboAngle = 0;

  constructor(private readonly engine: Engine, tuning: Tuning, private readonly mats: Materials) {
    const { spec, geometry } = engine;
    const B = (this.B = spec.bore / 100);
    const r = (this.r = spec.stroke / 200);
    const L = (this.L = spec.rod / 100);
    const R = B / 2;
    const X = (this.X = (spec.crosshead ?? 0) / 100);
    // In-line engines keep the turbo on the exhaust side: look at them from there.
    if (spec.layout === 'inline' && turboCount(tuning) && !spec.blower) this.mirror = -1;
    const two = isTwoStroke(spec);
    const uniflow = spec.twoStroke === 'uniflow';
    const loop = spec.twoStroke === 'loop';
    this.events = eventsOf(spec);
    this.camRatio = two ? 1 : 2;
    this.tilt = uniflow ? 0 : TILT;
    const crown = (this.crown = B * 0.34);
    const skirt = B * (loop ? 0.42 : 0.24);
    const deck = (this.deck = r + L + X + crown + 0.004);
    const roof = (this.roof = deck + Math.max(0.03, (2 * r) / (spec.compression - 1)) * 0.8);
    const radial = spec.layout === 'radial';
    const boxer = spec.layout === 'boxer';
    const ohv = !two && (radial || (spec.layout === 'v' && spec.cylinders === 2));
    const airCooled = ohv || !!spec.airCooled;
    const cams = !ohv && !loop && !X;

    const mainR = B * 0.27;
    const pinR = B * 0.235;
    const wristR = B * 0.115;
    const rodW = B * 0.23;
    const webT = B * 0.15;
    const first = geometry.cylinders.filter((c) => c.row === 0);
    const split = first.length > 1 && !radial && Math.abs(first[0].throwAngle - first[1].throwAngle) > 0.5;
    const midWeb = split ? (boxer ? webT : webT * 0.45) : 0;
    const slots = radial ? 1 : first.length;
    const slotZ = (s: number) => (slots === 1 ? 0 : (0.5 - s) * (rodW + midWeb + 0.012));
    const rowHalf = (slots * rodW + (slots - 1) * midWeb) / 2 + 0.012;
    const pitch = Math.max(B * (radial && geometry.rows > 1 ? 1.9 : airCooled ? 1.5 : 1.17), 2 * rowHalf + 2 * webT + B * 0.24);
    const rows = geometry.rows;
    const rowZ = (row: number) => ((rows - 1) / 2 - row) * pitch;
    const weightR = X ? r * 0.85 : Math.min(r + pinR * 1.3, L - r - skirt - 0.02);
    const caseR = Math.max(r + pinR * 1.5, weightR) + B * 0.12;
    const front = rowZ(0) + rowHalf + webT;
    const back = rowZ(rows - 1) - rowHalf - webT;

    // --- Crankshaft -----------------------------------------------------------------------------
    const steel: P.Geo[] = [];
    const journals: P.Geo[] = [];
    const saddles: P.Geo[] = [];
    for (let row = 0; row < rows; row++) {
      const list = geometry.cylinders.filter((c) => c.row === row).sort((a, b) => a.slot - b.slot);
      const [a, z] = [list[0], list[list.length - 1]];
      const zc = rowZ(row);
      const put = (angle: number, at: number, t: number) =>
        steel.push(P.web(r, mainR * 1.18, pinR * 1.3, weightR, t).rotateZ(-angle * RAD).translate(0, 0, at));
      put(a.throwAngle, zc + rowHalf + webT / 2, webT);
      put(z.throwAngle, zc - rowHalf - webT / 2, webT);
      if (split) for (const c of list)
        steel.push(P.web(r, pinR * 1.05, pinR * 1.25, pinR, midWeb * 0.98).rotateZ(-c.throwAngle * RAD).translate(0, 0, zc));
      for (const c of radial ? [a] : list)
        journals.push(P.bar(pinR, rodW + 0.03, Math.sin(c.throwAngle * RAD) * r, Math.cos(c.throwAngle * RAD) * r, zc + slotZ(c.slot)));
      if (row + 1 < rows) journals.push(P.bar(mainR, pitch - 2 * rowHalf - 2 * webT + 0.02, 0, 0, (zc + rowZ(row + 1)) / 2));
    }
    const nose = B * 0.9;
    const tail = B * 0.45;
    journals.push(P.bar(mainR, nose, 0, 0, front + nose / 2), P.bar(mainR, tail, 0, 0, back - tail / 2));
    this.add(this.crank, P.merge(steel), 'crank');
    this.add(this.crank, P.merge(journals), 'pin');
    const flyR = Math.max(caseR * 0.98, B * 0.8);
    if (spec.propeller) {
      // Behind the engine, so that it does not hide the cylinders.
      const prop = P.propeller(deck * 1.55, spec.spinning ? 2 : 3).translate(0, 0, back - tail - B * 0.5);
      this.add(spec.spinning ? this.root : this.crank, prop, spec.spinning ? 'wood' : 'blade').userData.outside = true;
    } else this.add(this.crank, P.gear(flyR, Math.round(flyR * 90), B * 0.16, 0.035, B * 0.1, tuning.flywheel === 'light' ? 9 : 5).translate(0, 0, back - tail), 'gear');
    if (tuning.flywheel === 'stock' && !spec.propeller) this.add(this.crank, P.bar(flyR * 0.9, B * 0.12, 0, 0, back - tail - B * 0.13, 48), 'gear');
    const pulleyZ = front + nose * 0.86;
    if (!radial && !X) this.add(this.crank, P.merge([0, 1, 2, 3].map((i) => P.bar(B * (i % 2 ? 0.5 : 0.56), B * 0.05, 0, 0, pulleyZ + (i - 1.5) * B * 0.05))), 'gear');
    this.root.add(this.crank);

    // Main bearings: cap and shell at every journal.
    const mains = [front + webT * 0.7, back - webT * 0.7];
    for (let row = 0; row + 1 < rows; row++) mains.push((rowZ(row) + rowZ(row + 1)) / 2);
    const mainW = Math.max(0.05, Math.min(B * 0.2, pitch - 2 * rowHalf - 2 * webT));
    for (const z of mains) {
      const cap = new THREE.Shape();
      const o = mainR * 1.75;
      cap.moveTo(-o, 0).lineTo(-o, -mainR * 0.8).lineTo(-o * 0.6, -mainR * 1.7).lineTo(o * 0.6, -mainR * 1.7).lineTo(o, -mainR * 0.8).lineTo(o, 0)
        .lineTo(mainR * 1.09, 0).absarc(0, 0, mainR * 1.09, 0, Math.PI, true).lineTo(-o, 0);
      saddles.push(new THREE.ExtrudeGeometry(cap, { depth: mainW * 0.85, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, z - mainW * 0.425));
    }
    if (!radial) this.add(this.root, P.merge(saddles), 'saddle');
    this.add(this.root, P.merge(mains.map((z) => new THREE.CylinderGeometry(mainR * 1.085, mainR * 1.085, mainW * 0.8, 32, 1, true).rotateX(Math.PI / 2).translate(0, 0, z))), 'bronze');

    // --- Cylinders ------------------------------------------------------------------------------
    const pistonGeo = P.piston(R * 0.985, crown, skirt);
    const ringGeo = P.pistonRings(R * 0.985, crown);
    const wristGeo = P.bar(wristR, B * (X ? 0.5 : 0.8), 0, 0, 0, 20);
    const hubR = pinR * 1.9;
    const rodGeo = P.rod(L, pinR, wristR, rodW * 0.96, radial ? hubR : 0);
    const bushGeo = P.merge([
      new THREE.CylinderGeometry(pinR * 1.06, pinR * 1.06, rodW * 1.0, 28, 1, true).rotateX(Math.PI / 2),
      new THREE.CylinderGeometry(wristR * 1.1, wristR * 1.1, rodW * 0.99, 20, 1, true).rotateX(Math.PI / 2).translate(0, L, 0),
    ]);
    const y0 = Math.max(weightR * 0.55, L + X - r - skirt - 0.02);
    this.low = y0;
    const gasGeo = new THREE.CylinderGeometry(R * 0.975, R * 0.975, 1, 40, 1);
    // Ports of a two-stroke lie between the crown at bottom dead centre and where they start to open.
    const crownAt = (deg: number) => pinDistance(deg * RAD, r, L) + X + crown;
    const portY = (kind: 'intake' | 'exhaust') => (crownAt(180) + crownAt(this.events[kind].open)) / 2;
    const vIn = B * (ohv ? 0.215 : 0.165);
    const vEx = B * (X ? 0.26 : ohv ? 0.185 : 0.14);
    const vz = ohv || X ? [0] : [-B * 0.205, B * 0.205];
    const vx = X ? 0 : B * (ohv ? 0.235 : 0.2);
    const stem = B * 0.78;
    const lift = B * 0.105;
    const base = B * 0.13;
    const inGeo = P.valve(vIn, stem, vz);
    const exGeo = P.valve(vEx, stem, vz);
    const springGeo = P.spring(B * 0.085, B * 0.013, vz);
    const springLow = B * 0.4;
    const cutCache = new Map<number, P.Geo>();
    const paths: FlowPaths[] = [];
    const ports: { bank: number; at: THREE.Vector3; dir: THREE.Vector3; z: number }[] = [];
    const runners: P.Geo[] = [];
    const lobes: P.Geo[][] = [];
    const camAxis = (bank: number, kind: 'intake' | 'exhaust') => this.camCentre(bank, this.side(bank, kind), vx, roof + stem + base);

    for (const c of geometry.cylinders) {
      const g = new THREE.Group();
      g.rotation.z = -c.bank * RAD;
      g.position.z = rowZ(c.row) + slotZ(c.slot);
      this.root.add(g);
      const along = V3(Math.sin(c.bank * RAD), Math.cos(c.bank * RAD), 0);

      const pistonG = new THREE.Group();
      this.add(pistonG, pistonGeo, 'piston');
      this.add(pistonG, ringGeo, 'ring');
      if (X) {
        // Piston rod, crosshead and its guide rails.
        this.add(pistonG, P.merge([
          new THREE.CylinderGeometry(B * 0.115, B * 0.115, X, 24).translate(0, -X / 2, 0), new THREE.CylinderGeometry(B * 0.2, B * 0.16, B * 0.2, 24).translate(0, -X + B * 0.24, 0),
        ]), 'pin');
        this.add(pistonG, P.merge([
          new THREE.BoxGeometry(B * 0.62, B * 0.36, B * 0.34).translate(0, -X, 0), ...[-1, 1].map((k) => new THREE.BoxGeometry(B * 0.1, B * 0.62, B * 0.5).translate(k * B * 0.36, -X, 0)),
        ]), 'bronze');
        const rail = 2 * r + B * 0.9;
        this.add(g, P.merge([-1, 1].map((k) => new THREE.BoxGeometry(B * 0.07, rail, B * 0.6).translate(k * B * 0.45, L, 0))), 'saddle');
        // Stuffing box: the floor under the cylinder.
        this.add(g, P.merge([new THREE.CylinderGeometry(B * 0.3, B * 0.3, B * 0.16, 28).translate(0, L + r + B * 0.42, 0)]), 'gear');
      } else this.add(pistonG, wristGeo, 'pin');
      g.add(pistonG);
      const rodM = this.add(g, rodGeo, 'rod');
      this.add(rodM, bushGeo, 'bronze');
      if (radial && c.index % (spec.cylinders / rows) === 0) this.add(rodM, P.merge([P.gear(hubR, 60, rodW * 0.5, 0, pinR).translate(0, 0, rodW * 0.42), P.gear(hubR, 60, rodW * 0.5, 0, pinR).translate(0, 0, -rodW * 0.42)]), 'rod');

      const barrel = new THREE.Group();
      g.add(barrel);
      this.barrels.push({ group: barrel, along });
      const open = this.openSide(c.bank) + (this.mirror ? 180 - 2 * this.openSide(c.bank) : 0);
      if (!cutCache.has(open)) cutCache.set(open, P.liner(R, R * (airCooled ? 1.12 : 1.15), y0, deck, 176, open, airCooled ? 9 : 0));
      this.add(barrel, cutCache.get(open)!, 'linerCut');
      this.add(barrel, P.liner(R, R * 1.1, y0, deck, 0, 0), 'linerFull');
      if (two) {
        // Port windows in the part of the wall that is left standing.
        const slots: P.Geo[] = [];
        const kinds = uniflow ? (['intake'] as const) : (['intake', 'exhaust'] as const);
        for (const kind of kinds) {
          const h = (crownAt(this.events[kind].open) - crownAt(180)) * 0.92;
          const span = uniflow ? [100, 260] : kind === 'exhaust' ? [158, 202] : [104, 140, 220, 256];
          for (let k = 0; k < span.length; k += 2) for (let a = span[k]; a <= span[k + 1]; a += uniflow ? 16 : 12)
            slots.push(new THREE.BoxGeometry(R * 0.17, h, R * (uniflow ? 0.17 : 0.15)).translate(R * 1.075, portY(kind), 0).rotateY((open + a) * RAD));
        }
        this.add(barrel, P.merge(slots), 'ring');
      }

      const gas = new THREE.Mesh(gasGeo, gasMaterial());
      gas.renderOrder = 1;
      g.add(gas);

      // --- Valve gear
      const head = new THREE.Group();
      g.add(head);
      this.heads.push({ group: head, along });
      const valves: Unit['valves'] = [];
      const loopPath = (kind: 'intake' | 'exhaust', s: number) => {
        const y = portY(kind);
        const run = [V3(s * R * 0.5, y, 0), V3(s * R * 1.05, y, 0), V3(s * B * 0.95, y - (kind === 'exhaust' ? B * 0.16 : 0), 0)];
        return kind === 'exhaust' ? run : run.reverse();
      };
      const heads: { kind: 'intake' | 'exhaust'; s: number; valve: boolean; port: boolean }[] = uniflow
        ? [{ kind: 'exhaust', s: this.side(c.bank, 'exhaust'), valve: true, port: true }, ...(X ? [] : [{ kind: 'exhaust' as const, s: -this.side(c.bank, 'exhaust'), valve: true, port: false }]),
          { kind: 'intake', s: this.side(c.bank, 'intake'), valve: false, port: true }]
        : (['intake', 'exhaust'] as const).map((kind) => ({ kind, s: this.side(c.bank, kind), valve: !loop, port: true }));
      for (const { kind, s, valve: hasValve, port } of heads) {
        if (hasValve) {
        const frame = new THREE.Group();
        frame.position.set(s * vx, roof, 0);
        frame.rotation.z = -s * this.tilt * RAD;
        head.add(frame);
        const stemG = new THREE.Group();
        this.add(stemG, kind === 'intake' ? inGeo : exGeo, kind === 'intake' ? 'valveIn' : 'valveEx');
        this.add(stemG, P.merge(vz.map((z) => new THREE.CylinderGeometry(B * 0.1, B * 0.085, B * 0.035, 20).translate(0, stem - B * 0.03, z))), 'pin');
        frame.add(stemG);
        const coil = this.add(frame, springGeo, 'spring');
        coil.position.y = springLow;
        const unit: Unit['valves'][number] = { kind, stem: stemG, spring: coil, top: stem - B * 0.045 - springLow };
        if (ohv) this.pushrodGear(frame, unit, stem, B, y0, roof);
        else if (cams) {
          const k = c.bankIndex * 2 + (s === this.side(c.bank, 'intake') ? 0 : 1);
          const peak = (this.events[kind].open + this.events[kind].close) / 2;
          // Pointing from the cam to its valve; the cam turns at half crank speed.
          const down = c.bank + s * this.tilt + 180;
          const noseAngle = down - (c.fireAngle + peak) / this.camRatio;
          for (const z of vz) (lobes[k] ??= []).push(P.lobe(base, lift, kind, peak, B * 0.15, noseAngle, g.position.z + z, this.events, this.camRatio));
        } else {
          // Hydraulic actuator on top of a ship engine's exhaust valve.
          this.add(frame, new THREE.CylinderGeometry(B * 0.17, B * 0.17, B * 0.42, 24).translate(0, stem + B * 0.24, 0), 'gear');
        }
        valves.push(unit);
        }
        if (!port) continue;

        // --- Ports: a runner from the open air to the valve
        const out = s * B * 0.56;
        const top = roof + B * 0.3;
        const local = loop || (uniflow && kind === 'intake') ? loopPath(kind, s) : kind === 'intake'
          ? [V3(out + s * B * 0.62, top + B * 0.62, 0), V3(out + s * B * 0.34, top + B * 0.22, 0), V3(out, top, 0), V3(s * vx * 1.15, roof + B * 0.12, 0), V3(s * vx * 0.9, roof - B * 0.05, 0)]
          : [V3(s * vx * 0.9, roof - B * 0.05, 0), V3(s * vx * 1.2, roof + B * 0.12, 0), V3(out, top - B * 0.04, 0), V3(out + s * B * 0.4, top - B * 0.06, 0)];
        const curve = new THREE.CatmullRomCurve3(local, false, 'catmullrom', 0.4);
        if (two && kind === 'intake') {
          const m = new THREE.Matrix4().makeRotationZ(-c.bank * RAD).setPosition(0, 0, g.position.z);
          runners.push(P.tube([V3(s * R * 1.1, portY(kind), 0), V3(s * B * 0.95, portY(kind), 0)], B * 0.13, 6).applyMatrix4(m));
          (paths[c.index] ??= {} as FlowPaths).intake = curve;
        } else if (kind === 'intake') {
          const m = new THREE.Matrix4().makeRotationZ(-c.bank * RAD).setPosition(0, 0, g.position.z);
          const long = tuning.intake === 'trumpets';
          const tip = long ? local[0] : V3(out + s * B * 0.3, top + B * 0.2, 0);
          runners.push(P.tube(long ? [local[2], local[1], tip] : [local[2], tip], B * 0.125, 18).applyMatrix4(m));
          if (long) {
            const d = local[0].clone().sub(local[1]).normalize();
            const bell = new THREE.LatheGeometry([[0.125, 0], [0.135, 0.12], [0.17, 0.2], [0.24, 0.25]].map(([x, y]) => new THREE.Vector2(x * B, y * B)), 28);
            bell.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d)).translate(tip.x, tip.y, tip.z);
            runners.push(bell.applyMatrix4(m));
          }
          (paths[c.index] ??= {} as FlowPaths).intake = curve;
        } else {
          (paths[c.index] ??= {} as FlowPaths).exhaust = curve;
          const rot = new THREE.Matrix4().makeRotationZ(-c.bank * RAD);
          ports.push({
            bank: spec.layout === 'w' ? (spec.cylinders > 8 ? c.bankIndex >> 1 : 0) : c.bankIndex, z: g.position.z,
            at: local[loop ? 1 : 2].clone().applyMatrix4(rot).setZ(g.position.z), dir: V3(s, -0.05, 0).applyMatrix4(rot).normalize(),
          });
        }
      }
      paths[c.index].frame = new THREE.Matrix4().makeRotationZ(-c.bank * RAD).setPosition(0, 0, g.position.z);
      paths[c.index].radius = R;
      if (airCooled) {
        this.add(head, new THREE.CylinderGeometry(R * 1.15, R * 1.15, B * 0.42, 32).translate(0, roof + B * 0.2, 0), 'head');
        if (loop) this.add(head, P.merge([...[0, 1, 2, 3].map((k) => new THREE.CylinderGeometry(R * (1.3 - k * 0.08), R * (1.3 - k * 0.08), B * 0.02, 32).translate(0, roof + B * (0.12 + k * 0.09), 0)), new THREE.CylinderGeometry(B * 0.07, B * 0.07, B * 0.62, 12).translate(0, roof + B * 0.3, 0)]), 'cam');
        this.add(barrel, P.liner(R, R * 1.13, y0, deck, 1, 0, 14), 'block');
      }
      const spark = geometry.cylinders.length <= 6 || c.index % Math.ceil(geometry.cylinders.length / 6) === 0 ? new THREE.PointLight('#ff8a3a', 0, B * 5, 1.6) : null;
      if (spark) { spark.position.set(0, deck, 0); g.add(spark); }
      this.units.push({ c, piston: pistonG, rod: rodM, gas, valves, spark });
    }
    this.flow = new Flow(paths, B * 0.055);
    this.root.add(this.flow.points);
    if (spec.blower && spec.blower !== 'centrifugal' && !radial) this.supercharger(B, front, back, deck, pulleyZ);
    if (!loop && !X) this.fuelling(tuning, B, front, back, rowZ, slotZ);
    else if (loop) this.carburettorsAt(tuning, B, paths);
    if (spec.blower === 'centrifugal') this.impeller(B, radial, back, pulleyZ, deck, caseR);

    // --- Camshafts, timing drive, cases -----------------------------------------------------------
    const beltZ = front + nose * 0.42;
    const wheels = [{ x: 0, y: 0, r: B * 0.2 }];
    lobes.forEach((list, k) => {
      const kind = k % 2 ? 'exhaust' : 'intake';
      const angle = geometry.bankAngles[k >> 1];
      const { x, y } = camAxis(angle, kind);
      const cam = new THREE.Group();
      cam.position.set(x, y, 0);
      this.add(cam, P.merge([...list, P.bar(base * 0.62, beltZ - back + B * 0.2, 0, 0, (beltZ + back) / 2)]), 'cam');
      this.add(cam, P.gear(B * 0.24, 36, B * 0.13, 0.012, B * 0.05, 5).translate(0, 0, beltZ), 'gear');
      const holder = new THREE.Group();
      holder.add(cam);
      this.root.add(holder);
      const along = V3(Math.sin(angle * RAD), Math.cos(angle * RAD), 0);
      this.heads.push({ group: holder, along });
      this.cams.push(cam);
      wheels.push({ x, y, r: B * 0.24 });
    });
    if (lobes.length) {
      this.add(this.crank, P.gear(B * 0.2, 18, B * 0.13, 0.012, B * 0.08).translate(0, 0, beltZ), 'gear');
      this.add(this.root, P.belt(wheels, B * 0.12, beltZ), 'belt').userData.whole = true;
    }
    if (!spec.spinning) this.add(this.root, P.merge(runners), 'intake').userData.whole = true;
    if (!airCooled) for (const [i, angle] of geometry.bankAngles.entries()) {
      const zs = geometry.cylinders.filter((c) => c.bankIndex === i).map((c) => rowZ(c.row) + slotZ(c.slot));
      const len = Math.max(...zs) - Math.min(...zs) + B * 1.24;
      const mid = (Math.max(...zs) + Math.min(...zs)) / 2;
      const bank = new THREE.Group();
      bank.rotation.z = -angle * RAD;
      bank.position.z = mid;
      const along = V3(Math.sin(angle * RAD), Math.cos(angle * RAD), 0);
      this.root.add(bank);
      const h = new THREE.Group();
      const b = new THREE.Group();
      bank.add(h, b);
      this.heads.push({ group: h, along });
      this.barrels.push({ group: b, along });
      this.add(b, box(B * 1.26, deck - caseR * 0.55, len, B * 0.06).translate(0, (deck + caseR * 0.55) / 2, 0), 'block');
      this.add(h, box(B * 1.22, B * 0.62, len, B * 0.05).translate(0, deck + B * 0.32, 0), 'head');
      const top = roof + stem + base;
      this.add(h, box(B * 1.16, top + B * 0.18 - (deck + B * 0.64), len, B * 0.1).translate(0, (top + B * 0.18 + deck + B * 0.64) / 2, 0), 'cover');
    }
    this.add(this.root, P.bar(caseR, front - back + B * 0.1, 0, 0, (front + back) / 2, 48), 'block');

    if (!spec.spinning) this.exhaustSystem(ports, tuning, B, back - tail, radial);
    // Vectors along a bank are world directions; groups inside a bank explode along their own +y.
    for (const x of [...this.heads, ...this.barrels]) if (x.group.parent !== this.root) x.along = V3(0, 1, 0);
    this.setMode('cut');
    this.pose(0, 0);
    for (const o of this.root.children.concat(this.crank.children)) if (!o.userData.outside && o !== this.crank) this.bounds.expandByObject(o);
  }

  private add(parent: THREE.Object3D, geo: P.Geo, role: Role): THREE.Mesh {
    const m = new THREE.Mesh(geo);
    m.userData.role = role;
    parent.add(m);
    return m;
  }

  /** Which side of the cylinder a port is on: exhaust leaves outwards or downwards. */
  private side(bank: number, kind: 'intake' | 'exhaust'): number {
    const { layout } = this.engine.spec;
    const ex = layout === 'inline' || (layout === 'w' && this.engine.spec.cylinders <= 8) ? -1 : layout === 'radial' ? 1 : Math.sign(bank) || 1;
    return kind === 'exhaust' ? ex : -ex;
  }
  /** Direction of the cut-away in the cylinder's own (x, -z) plane, degrees. */
  private openSide(bank: number): number {
    const { layout } = this.engine.spec;
    if (layout === 'radial') return -90;
    if (layout === 'boxer') return bank > 0 ? 180 : 0;
    // Towards the front right, where the camera usually is.
    return -25;
  }
  private camCentre(bank: number, side: number, vx: number, height: number): { x: number; y: number } {
    const h = height - this.roof;
    const lx = side * (vx + Math.sin(this.tilt * RAD) * h);
    const ly = this.roof + Math.cos(this.tilt * RAD) * h;
    const a = bank * RAD;
    return { x: lx * Math.cos(a) + ly * Math.sin(a), y: -lx * Math.sin(a) + ly * Math.cos(a) };
  }

  private pushrodGear(frame: THREE.Object3D, unit: Unit['valves'][number], stem: number, B: number, y0: number, roof: number): void {
    const reach = B * 0.72;
    const rocker = new THREE.Group();
    rocker.position.set(0, stem + B * 0.05, reach / 2);
    this.add(rocker, P.merge([
      new THREE.BoxGeometry(B * 0.1, B * 0.08, reach * 1.08), P.bar(B * 0.07, B * 0.16, 0, 0, 0, 16).rotateY(Math.PI / 2),
    ]), 'cam');
    frame.add(rocker);
    const low = -(roof - y0) - B * 0.1;
    const rodG = new THREE.Group();
    this.add(rodG, new THREE.CylinderGeometry(B * 0.028, B * 0.028, stem - low, 10).translate(0, (stem + low) / 2, reach), 'pin');
    frame.add(rodG);
    unit.rocker = rocker;
    unit.pushrod = rodG;
  }

  /** Roots supercharger: two lobed rotors in a casing, driven by a belt. */
  private supercharger(B: number, front: number, back: number, deck: number, beltZ: number): void {
    const { spec } = this.engine;
    const inline = spec.layout === 'inline';
    const x = inline ? B * 1.25 : 0;
    const y = inline ? deck * 0.62 : deck * Math.cos((spec.bankAngle / 2) * RAD) + B * 0.62;
    const len = Math.max(B, (front - back) * 0.72);
    const mid = (front + back) / 2;
    const R = B * 0.3;
    const outline = Array.from({ length: 90 }, (_, i) => {
      const a = (i / 90) * Math.PI * 2;
      const q = R * (0.7 + 0.28 * Math.cos(a * 3));
      return new THREE.Vector2(Math.sin(a) * q, Math.cos(a) * q);
    });
    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(x + s * R * 0.7, y, mid);
      this.add(g, P.extrude(outline, len * 0.94, 0).rotateZ(s > 0 ? Math.PI / 3 : 0), 'blade').userData.whole = true;
      this.root.add(g);
      this.blower.push(g);
    }
    const shell = new THREE.CapsuleGeometry(R * 1.06, R * 1.4, 6, 24).rotateZ(Math.PI / 2);
    // Stretch the capsule's round section along the shaft into a casing.
    const casing = shell.scale(1, 1, len / (R * 2.12)).translate(x, y, mid);
    this.add(this.root, casing, 'head').userData.whole = true;
    this.add(this.root, P.merge([
      new THREE.BoxGeometry(R * 2, R * 0.9, len * 0.42).translate(x, y + R * 1.35, mid),
      new THREE.CylinderGeometry(R * 0.55, R * 0.55, R * 0.5, 24).translate(x - R * 0.55, y + R * 2, mid), new THREE.CylinderGeometry(R * 0.55, R * 0.55, R * 0.5, 24).translate(x + R * 0.55, y + R * 2, mid),
    ]), 'turboCold').userData.whole = true;
    const wheel = { x: x - R * 0.7, y, r: R * 0.62 };
    this.add(this.root, P.merge([P.bar(wheel.r, B * 0.2, wheel.x, y, beltZ), P.bar(R * 0.2, beltZ - (mid + len / 2), wheel.x, y, (beltZ + mid + len / 2) / 2)]), 'gear').userData.whole = true;
    this.add(this.root, P.belt([{ x: 0, y: 0, r: B * 0.5 }, wheel], B * 0.18, beltZ), 'belt').userData.whole = true;
  }

  /** Turning plates and a wisp of petrol in every barrel. */
  private carbs(parent: THREE.Object3D, at: THREE.Vector3, up: THREE.Vector3, B: number, barrels: number, horn: Tuning['intake'], size = 1): void {
    const c = carburettor(B * size, barrels, horn);
    const g = new THREE.Group();
    g.position.copy(at);
    g.quaternion.setFromUnitVectors(V3(0, 1, 0), up.clone().normalize());
    this.add(g, c.body, 'turboCold');
    this.add(g, c.brass, 'bronze');
    for (const b of c.barrels) {
      const p = this.add(g, c.plate.clone(), 'pin');
      p.position.copy(b);
      this.butterflies.push(p);
      const m = mist(B * size * 0.1, B * size * 0.42);
      m.position.set(0, B * size * 0.3, b.z);
      g.add(m);
      this.mists.push({ mesh: m, c: null, from: 0, to: 0 });
    }
    c.plate.dispose();
    g.userData.whole = true;
    parent.add(g);
  }

  /** Two-strokes with crankcase scavenging have one carburettor at every inlet. */
  private carburettorsAt(t: Tuning, B: number, paths: FlowPaths[]): void {
    for (const p of paths) {
      const [a, b] = [p.intake.getPoint(0), p.intake.getPoint(0.3)].map((v) => v.applyMatrix4(p.frame));
      if (t.fuelling === 'carb') this.carbs(this.root, a, a.clone().sub(b).normalize().add(V3(0, 0.25, 0)), B, 1, t.intake, 1.15);
    }
  }

  /** Plenum over the runners with its carburettors, or injectors on a common rail. */
  private fuelling(t: Tuning, B: number, front: number, back: number, rowZ: (row: number) => number, slotZ: (slot: number) => number): void {
    const { geometry, spec } = this.engine;
    const { roof, deck } = this;
    const radial = spec.layout === 'radial';
    const diesel = spec.fuel === 'diesel';
    const twoStroke = isTwoStroke(spec);
    const v = geometry.bankAngles.length > 1 && !radial;
    const zOf = (c: CylinderGeometry) => rowZ(c.row) + slotZ(c.slot);
    const tips: THREE.Vector3[][] = [];
    for (const [i, bank] of geometry.bankAngles.entries()) {
      const list = geometry.cylinders.filter((c) => c.bankIndex === i);
      if (!list.length) continue;
      const s = this.side(bank, 'intake');
      const rot = new THREE.Matrix4().makeRotationZ(-bank * RAD);
      const zs = list.map(zOf);
      const [z0, z1] = [Math.min(...zs), Math.max(...zs)];
      const along = (x: number, y: number, r: number, extra: number) => P.tube([V3(x, y, z0 - extra), V3(x, y, z1 + extra)], r, 4).applyMatrix4(rot);
      const out = s * B * 0.56; const top = roof + B * 0.3;
      const tip = V3(out + s * B * 0.34, top + B * 0.24, 0);
      if (t.fuelling !== 'carb' || diesel) {
        // Port injectors aim at the back of the valve, direct ones reach into the chamber.
        const direct = t.fuelling === 'direct' || diesel;
        const central = diesel;
        const from = central ? V3(0, roof + B * 0.75, 0) : direct ? V3(out + s * B * 0.28, roof + B * 0.0, 0) : V3(out + s * B * 0.02, top + B * 0.52, 0);
        const to = central ? V3(0, roof - B * 0.01, 0) : direct ? V3(s * B * 0.43, roof - B * 0.03, 0) : V3(out - s * B * 0.06, top + B * 0.08, 0);
        const parts: P.Geo[] = [];
        for (const c of list) {
          const m = new THREE.Matrix4().makeRotationZ(-c.bank * RAD).setPosition(0, 0, zOf(c));
          parts.push(injector(from, to, B * 0.045).applyMatrix4(m));
          const cone = mist(B * (direct ? 0.2 : 0.09), B * (direct ? 0.42 : 0.3));
          const aim = central ? V3(0, -1, 0) : direct ? V3(-s, -0.75, 0) : V3(-s * 0.85, -0.6, 0);
          cone.quaternion.setFromUnitVectors(V3(0, -1, 0), aim.normalize());
          const g = new THREE.Group();
          g.position.copy(to);
          g.add(cone);
          const holder = new THREE.Group();
          holder.applyMatrix4(m);
          holder.add(g);
          this.root.add(holder);
          this.mists.push(diesel ? { mesh: cone, c, from: twoStroke ? 344 : 700, to: twoStroke ? 360 : 720 } : direct ? { mesh: cone, c, from: 410, to: 480 } : { mesh: cone, c, from: 330, to: 400 });
          if (radial) parts.push(new THREE.CylinderGeometry(B * 0.02, B * 0.02, from.y - deck * 0.55, 8).translate(from.x, (from.y + deck * 0.55) / 2, 0).applyMatrix4(m));
        }
        this.add(this.root, P.merge(parts), 'ceramic').userData.whole = true;
        if (!radial) this.add(this.root, along(from.x, from.y + (direct ? 0 : B * 0.02), B * (direct ? 0.075 : 0.06), B * 0.25), 'bronze').userData.whole = true;
      }
      if (radial || twoStroke) continue;
      if (t.intake !== 'trumpets') {
        this.add(this.root, P.merge([along(tip.x, tip.y, B * 0.2, B * 0.3), ...[z0 - B * 0.3, z1 + B * 0.3].map((z) => new THREE.SphereGeometry(B * 0.2, 18, 12).translate(tip.x, tip.y, z).applyMatrix4(rot))]), 'intake').userData.whole = true;
        const p = tip.clone().applyMatrix4(rot);
        tips.push([p.clone().setZ(z0 - B * 0.3), p.clone().setZ(z1 + B * 0.3)]);
      }
      if (t.fuelling !== 'carb' || diesel) continue;
      if (t.intake === 'trumpets') {
        // One carburettor per inlet, in place of its bell mouth.
        for (const c of list) {
          const m = new THREE.Matrix4().makeRotationZ(-c.bank * RAD).setPosition(0, 0, zOf(c));
          const [a, b] = [V3(out + s * B * 0.55, top + B * 0.5, 0), V3(out + s * B * 0.3, top + B * 0.15, 0)].map((q) => q.applyMatrix4(m));
          this.carbs(this.root, a, a.clone().sub(b), B, 1, 'trumpets', 0.95);
        }
      } else if (!v) {
        const n = Math.max(1, Math.round(list.length / 3));
        for (let k = 0; k < n; k++) this.carbs(this.root, V3(tip.x, tip.y + B * 0.19, 0).applyMatrix4(rot).setZ((z0 + z1) / 2 + (k - (n - 1) / 2) * ((z1 - z0) / n)), V3(0, 1, 0), B, list.length > 1 ? 2 : 1, t.intake, 1.05);
      }
    }
    if (radial) {
      // An updraught carburettor hangs under the crankcase behind the cylinders.
      if (t.fuelling === 'carb') this.carbs(this.root, V3(0, -deck * 0.5, back - B * 0.4), V3(0, -1, 0), B, 2, 'trumpets', 0.9);
      return;
    }
    if (!tips.length) return;
    const middle = tips.reduce((q, [a]) => q.add(a), V3(0, 0, 0)).divideScalar(tips.length);
    this.inlet = tips[0][0].clone();
    if (v && t.fuelling === 'carb' && !diesel && !this.blower.length) {
      // Vee engines: the carburettor sits in the valley on a common riser.
      const y = middle.y + B * 0.3;
      const z = (front + back) / 2; const n = geometry.cylinders.length > 8 ? 2 : 1;
      this.add(this.root, P.merge([
        P.tube([V3(middle.x, y - B * 0.02, z - B * 0.45 * n), V3(middle.x, y - B * 0.02, z + B * 0.45 * n)], B * 0.16, 4),
        ...tips.map(([a]) => P.tube([V3(a.x, a.y, z), V3(middle.x, y - B * 0.03, z)], B * 0.13, 8)),
      ]), 'intake').userData.whole = true;
      for (let k = 0; k < n; k++) this.carbs(this.root, V3(middle.x, y + B * 0.1, z + (k - (n - 1) / 2) * B * 1.5), V3(0, 1, 0), B, 2, t.intake, 1.15);
    }
  }

  /** Centrifugal compressor: geared to the back of an aero engine, on a belt in front of a car engine. */
  private impeller(B: number, radial: boolean, back: number, beltZ: number, deck: number, caseR: number): void {
    const R = radial ? Math.min(caseR * 0.72, B * 0.95) : B * 0.48;
    const c = centrifugal(R);
    const at = radial ? V3(0, 0, back - B * 0.3) : V3(this.side(this.engine.geometry.bankAngles[0], 'intake') * B * 0.95, deck * 0.42, beltZ + B * 0.42);
    const g = new THREE.Group();
    g.position.copy(at);
    // The aero engine's inlet looks backwards, towards the carburettor.
    if (radial) g.rotation.y = Math.PI;
    this.add(g, c.scroll, 'turboCold');
    const w = new THREE.Group();
    this.add(w, c.wheel, 'pin');
    g.add(w);
    g.userData.whole = true;
    this.root.add(g);
    this.driven.push({ mesh: w, ratio: radial ? -8 : 9 });
    if (radial) return;
    const pulley = { x: at.x, y: at.y, r: B * 0.16 };
    this.add(this.root, P.merge([P.bar(pulley.r, B * 0.2, at.x, at.y, beltZ), P.bar(B * 0.07, B * 0.4, at.x, at.y, beltZ + B * 0.2), P.bar(B * 0.3, B * 0.1, at.x, at.y, beltZ + B * 0.2)]), 'gear').userData.whole = true;
    this.add(this.root, P.belt([{ x: 0, y: 0, r: B * 0.54 }, pulley], B * 0.18, beltZ), 'belt').userData.whole = true;
    if (this.inlet) {
      const o = c.outlet.clone().add(at); const to = this.inlet.clone().setZ(Math.max(this.inlet.z, -this.inlet.z));
      this.add(this.root, P.tube([o, V3(o.x + B * 0.3, o.y - B * 0.15, o.z), V3(o.x + B * 0.55, (o.y + to.y) / 2, o.z), V3(to.x, to.y, o.z - B * 0.05), to], R * 0.26, 50), 'intake').userData.whole = true;
    }
  }

  private exhaustSystem(ports: { bank: number; at: THREE.Vector3; dir: THREE.Vector3; z: number }[], t: Tuning, B: number, backZ: number, radial: boolean): void {
    const pipes: P.Geo[] = [];
    const R = B * 0.13;
    if (radial) {
      // Collector ring behind the cylinders.
      const far = Math.max(...ports.map((p) => p.at.length())) * 0.8;
      const ringZ = Math.min(...ports.map((p) => p.z)) - B * 1.05;
      for (const p of ports) {
        const a = Math.atan2(p.at.y, p.at.x);
        pipes.push(P.tube([p.at, p.at.clone().addScaledVector(p.dir, B * 0.35).setZ(p.z - B * 0.3), V3(Math.cos(a) * far, Math.sin(a) * far, ringZ)], R));
      }
      pipes.push(new THREE.TorusGeometry(far, R * 1.35, 14, 90).translate(0, 0, ringZ));
      for (const [i, s] of [1, -1].entries()) {
        const end = V3(s * far * 0.72, -far * 0.78, ringZ - B * 1.1);
        pipes.push(P.tube([V3(s * far * 0.64, -far * 0.768, ringZ), V3(s * far * 0.7, -far * 0.78, ringZ - B * 0.5), end], R * 1.3));
        this.outlet(end, R * 1.3, i);
        if (turboCount(t) > i) this.turbo(B * 0.34, V3(s * far * 0.68 + s * B * 0.35, -far * 0.78 - B * 0.35, ringZ - B * 0.45));
      }
    } else for (const bank of [...new Set(ports.map((p) => p.bank))]) {
      const list = ports.filter((p) => p.bank === bank);
      const line = list[0].at.clone().addScaledVector(list[0].dir, B * 0.62).add(V3(0, -B * 0.42, 0));
      const last = Math.min(...list.map((p) => p.z));
      const lead = Math.max(...list.map((p) => p.z));
      for (const p of list) {
        const join = V3(line.x, line.y, Math.max(last - B * 0.55, p.z - B * 0.5));
        pipes.push(P.tube([p.at, p.at.clone().addScaledVector(p.dir, B * 0.36), V3(line.x, line.y + B * 0.08, p.z - B * 0.16), join], R));
      }
      if (lead > last) pipes.push(P.tube([V3(line.x, line.y, lead - B * 0.35), V3(line.x, line.y, last - B * 0.55)], R * 1.2, 4));
      const start = V3(line.x, line.y, last - B * 0.5);
      const quiet = t.exhaust === 'stock' ? 2.3 : t.exhaust === 'sport' ? 1.75 : 0;
      const end = V3(line.x, line.y - B * 0.1, backZ - B * (quiet ? 2.5 : 1.1));
      pipes.push(P.tube([start, V3(line.x, line.y - B * 0.06, (start.z + end.z) / 2), end], R * 1.35, 30));
      if (quiet) {
        const len = B * (t.exhaust === 'stock' ? 1.5 : 1.05);
        pipes.push(new THREE.CapsuleGeometry(R * quiet, len * 0.8, 6, 24).rotateX(Math.PI / 2).scale(1, 0.82, 1).translate(end.x, end.y, end.z + len * 0.95));
      }
      this.outlet(end, R * 1.35, bank);

      // Turbochargers sit on the collector; several per bank stand in line.
      const banks = new Set(ports.map((p) => p.bank)).size;
      const count = turboCount(t);
      const here = Math.ceil(count / banks) - (banks === 2 && count === 1 && bank === 1 ? 1 : 0);
      for (let i = 0; i < here; i++) {
        const size = B * (count >= 4 ? 0.26 : count === 2 ? 0.32 : 0.4) * (0.9 + 0.08 * Math.min(3, t.boost));
        const at = V3(line.x + Math.sign(list[0].dir.x || 1) * size * 0.9, line.y - size * 1.05, start.z - size * 0.6 + i * size * 4.6);
        this.turbo(size, at);
        if (this.inlet && !i) {
          // Charge pipe: from the cold snail round the back of the engine to the plenum.
          const out = V3(at.x + size * 0.92, at.y - size * 1.05, at.z + size * 0.95);
          const zb = backZ - B * 0.55; const to = this.inlet;
          this.add(this.root, P.tube([out, V3(out.x, out.y - size * 0.5, out.z - size), V3(at.x, at.y - size * 0.4, zb), V3((at.x + to.x) / 2 + B * 0.1, (at.y + to.y) / 2, zb - B * 0.25), V3(to.x, to.y, zb), to], size * 0.3, 60), 'intake').userData.whole = true;
        }
      }
    }
    this.add(this.root, P.merge(pipes), 'exhaust').userData.whole = true;
  }

  private turbo(size: number, at: THREE.Vector3): void {
    const parts = P.turboHousing(size);
    const g = new THREE.Group();
    g.position.copy(at);
    this.add(g, parts.cold, 'turboCold');
    this.add(g, parts.hot, 'turboHot');
    const wheel = new THREE.Group();
    this.add(wheel, parts.wheel, 'pin');
    g.add(wheel);
    g.userData.whole = true;
    this.root.add(g);
    this.wheels.push(wheel);
  }

  private outlet(at: THREE.Vector3, radius: number, bank: number): void {
    const f = new Flame(radius);
    f.mesh.position.copy(at);
    this.root.add(f.mesh);
    this.flames[bank] = f;
  }

  setMode(mode: ViewMode): void {
    this.mode = mode;
    this.mats.apply(this.root, mode);
    this.setExplode(this.explode);
  }

  /** 0..1: lift the heads and barrels off the crankcase. */
  setExplode(e: number): void {
    this.explode = e;
    for (const h of this.heads) h.group.position.copy(h.along).multiplyScalar(e * this.B * 2.6);
    for (const b of this.barrels) b.group.position.copy(b.along).multiplyScalar(e * this.B * 1.35);
    this.root.traverse((o) => { if (o.userData.whole) o.visible = e < 0.02; });
    const inside = this.mode !== 'closed' && e < 0.02;
    for (const u of this.units) u.gas.visible = this.mode !== 'closed';
    this.flow.points.visible = inside;
  }

  crackle(bank: number, strength: number): void { (this.flames[bank] ?? this.flames[0])?.fire(strength); }
  setPointScale(s: number): void { (this.flow.points.material as THREE.ShaderMaterial).uniforms.scale.value = s; }

  /** Place every moving part for the engine's current crank angle. */
  pose(dt: number, flowDt: number): void {
    const { engine, B, r, L, crown, roof, deck } = this;
    this.time += dt;
    const load = engine.effort;
    const target = engine.running ? load * Math.min(1, engine.rpm / (engine.spec.redline * 0.55)) : 0;
    this.heat += (target - this.heat) * (1 - Math.exp(-dt / (target > this.heat ? 3.5 : 6)));
    this.mats.setHeat(this.heat);
    this.flowTime += flowDt;

    this.crank.rotation.z = -engine.angle * RAD;
    for (const cam of this.cams) cam.rotation.z = -(engine.angle / this.camRatio) * RAD;
    this.blower.forEach((b, i) => { b.rotation.z = (i ? 2 : -2) * engine.angle * RAD; });
    // In a rotary the crank is bolted to the aeroplane and the cylinders go round it.
    if (engine.spec.spinning) this.root.rotation.z = engine.angle * RAD;
    this.mats.beltMap.offset.x = -(engine.angle / 360) * ((2 * Math.PI * 0.2) / (0.12 * 0.45)) % 1;
    this.turboAngle += turboStep(engine, dt);
    // Without a dump valve the shaft is knocked to and fro along its axis.
    for (const w of this.wheels) { w.rotation.z = -this.turboAngle; w.position.z = turboShake(engine) * B * 0.03; }
    for (const d of this.driven) d.mesh.rotation.z = -engine.angle * d.ratio * RAD;
    for (const b of this.butterflies) b.rotation.z = (8 + 80 * Math.min(1, engine.pulling ? 1 : engine.throttle)) * RAD;

    const inside = this.mode !== 'closed' && this.explode < 0.02;
    const spraying = engine.running && !engine.fuelCut && inside;
    for (const m of this.mists) {
      const phase = m.c ? cyclePhase(engine.angle, m.c) % (360 * this.camRatio) : 0;
      const on = spraying && (!m.c || (phase > m.from && phase < m.to)) ? (m.c ? 0.35 + 0.65 * load : 0.15 + 0.5 * load) : 0;
      m.mesh.visible = on > 0;
      m.mesh.material.uniforms.power.value = on;
      m.mesh.material.uniforms.time.value = this.flowTime;
    }
    const away = this.explode * B * 1.35;
    for (const u of this.units) {
      const phase = cyclePhase(engine.angle, u.c);
      const a = (engine.angle + u.c.throwAngle - u.c.bank) * RAD;
      const px = Math.sin(a) * r;
      const py = Math.cos(a) * r;
      const pin = pinDistance(a, r, L);
      const y = pin + this.X;
      u.piston.position.y = y;
      u.rod.position.set(px, py, 0);
      u.rod.rotation.z = -Math.atan2(-px, pin - py);
      const liftIn = valveLift(phase, 'intake', this.events);
      const liftEx = valveLift(phase, 'exhaust', this.events);
      const look = visualPhase(engine.spec, phase);
      for (const v of u.valves) {
        const k = v.kind === 'intake' ? liftIn : liftEx;
        const d = k * B * 0.105;
        v.stem.position.y = -d;
        v.spring.scale.y = v.top - d;
        if (v.rocker) v.rocker.rotation.x = d / (B * 0.36);
        if (v.pushrod) v.pushrod.position.y = d;
      }
      if (this.mode === 'closed') { if (u.spark) u.spark.intensity = 0; continue; }
      const [bottom, top] = inside ? [y + crown, roof] : apart(y + crown, this.low + away, deck + away);
      const height = top - bottom;
      u.gas.scale.y = height;
      u.gas.position.y = (top + bottom) / 2;
      const squeeze = Math.min(1, (roof - deck + 0.12 * r) / Math.max(0.001, roof - y - crown));
      updateGas(u.gas.material, look, squeeze, engine.running ? Math.max(0.18, load) : 0, this.flowTime, inside ? height / (B / 2) : Math.min(1.6, height / (B / 2)));
      if (u.spark) { u.spark.intensity = (u.gas.material.uniforms.heat.value as number) * B * B * 5; u.spark.position.y = inside ? deck : top; }
      if (inside) this.flow.update(u.c.index, look, bottom + 0.01, roof - 0.01, liftIn, liftEx, load, this.flowTime, this.mode === 'xray');
    }
    if (inside) this.flow.commit();
    for (const f of this.flames) f?.update(dt, this.time);
  }
  private flowTime = 0;

  dispose(): void { disposeTree(this.root); }
}

/** How far a turbo wheel turns in a frame: it stutters while the boost kicks back through it. */
export function turboStep(e: Engine, dt: number): number {
  if (e.rpm <= 5) return 0;
  const speed = 4 + 55 * (e.boost / Math.max(0.1, e.spec.boost || 1));
  return dt * speed * (1 - 1.15 * e.surge * Math.max(0, Math.sin(e.surgePhase * Math.PI * 2)));
}
export const turboShake = (e: Engine): number => e.surge * Math.sin(e.surgePhase * Math.PI * 2);

export function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
      o.geometry.dispose();
      // Shared materials carry a role and outlive the model.
      if (!o.userData.role) (o.material as THREE.Material).dispose();
    }
  });
  root.removeFromParent();
}

function box(w: number, h: number, d: number, bevel: number): P.Geo {
  const x = w / 2 - bevel; const y = Math.max(0.01, h) / 2 - bevel;
  const s = new THREE.Shape([new THREE.Vector2(-x, -y), new THREE.Vector2(x, -y), new THREE.Vector2(x, y), new THREE.Vector2(-x, y)]);
  return new THREE.ExtrudeGeometry(s, { depth: d - 2 * bevel, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 }).translate(0, 0, -d / 2 + bevel);
}
