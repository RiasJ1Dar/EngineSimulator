/** Engines with several crankshafts: H, square, opposed pistons and the Deltic triangle. */
import * as THREE from 'three';
import { Engine } from '../core/engine';
import { End, cranksOf, endsOf, halfSpan, pinAngle } from '../core/multicrank';
import { CylinderGeometry, cyclePhase, eventsOf, pinDistance, valveLift, visualPhase } from '../core/spec';
import { Tuning, turboCount } from '../core/tuning';
import { FlowPaths, apart } from './gas';
import { Materials } from './materials';
import * as P from './parts';
import { GasMesh, RAD, Rig, V3, box, polar } from './rig';

interface Limb { end: End; c: CylinderGeometry; piston: THREE.Object3D; rod: THREE.Object3D }
interface Pot { c: CylinderGeometry; limbs: Limb[]; gas: GasMesh; barrel: THREE.Object3D; from: number; to: number; valves: { kind: 'intake' | 'exhaust'; stem: THREE.Object3D; spring: THREE.Object3D; top: number }[] }

export class MultiModel extends Rig {
  private readonly cranks: THREE.Group[] = [];
  private readonly gears: { mesh: THREE.Object3D; ratio: number }[] = [];
  private readonly cams: THREE.Object3D[] = [];
  private readonly pots: Pot[] = [];
  private readonly B: number; private readonly r: number; private readonly L: number;
  private readonly crown: number; private readonly roof: number; private readonly deck: number; private readonly H: number;

  constructor(engine: Engine, tuning: Tuning, mats: Materials) {
    super(engine, mats);
    const { spec, geometry } = engine;
    const B = (this.B = spec.bore / 100);
    const R = B / 2;
    const r = (this.r = spec.stroke / 200);
    const L = (this.L = spec.rod / 100);
    const crown = (this.crown = B * 0.34);
    const skirt = B * 0.24;
    const twin = spec.layout === 'opposed' || spec.layout === 'deltic';
    const sleeves = spec.layout === 'h';
    const H = (this.H = halfSpan(spec) / 100);
    const deck = (this.deck = r + L + crown + 0.004);
    const roof = (this.roof = deck + ((2 * r) / (spec.compression - 1)) * 0.8);
    const shafts = cranksOf(spec).map((s) => ({ ...s, x: s.x / 100, y: s.y / 100 }));
    const events = eventsOf(spec);
    this.facing = spec.layout === 'deltic' ? V3(0.5, 0.22, 1) : spec.layout === 'h' ? V3(0.6, 0.5, 1) : V3(0.9, 0.3, 0.95);

    const pinR = B * 0.21; const mainR = B * 0.25; const wristR = B * 0.115; const rodW = B * 0.2; const webT = B * 0.14;
    const slots = spec.layout === 'deltic' ? 3 : spec.layout === 'h' ? 2 : 1;
    const slotZ = (c: CylinderGeometry) => (spec.layout === 'deltic' ? 1 - c.bankIndex : spec.layout === 'h' ? 0.5 - (c.bankIndex & 1) : 0) * rodW * 1.04;
    const half = (slots * rodW * 1.04) / 2 + 0.01;
    const pitch = Math.max(B * 1.2, 2 * half + 2 * webT + B * 0.2);
    const { rows } = geometry;
    const rowZ = (row: number) => ((rows - 1) / 2 - row) * pitch;
    const front = rowZ(0) + half + webT;
    const back = -front;
    const weightR = Math.min(r + pinR * 1.2, L - r - skirt - 0.02);
    const caseR = Math.max(r + pinR * 1.5, weightR) + B * 0.1;
    const centre = shafts.reduce((v, s) => v.add(V3(s.x, s.y, 0)), V3(0, 0, 0)).divideScalar(shafts.length);

    // --- Crankshafts, each with its own pistons ---------------------------------------------------------
    const holders = shafts.map((s) => this.layer(V3(s.x, s.y, 0).sub(centre).multiplyScalar(twin ? 0.62 : 0.5), this.root, V3(s.x, s.y, 0)));
    const ends = geometry.cylinders.map((c) => endsOf(spec, c));
    shafts.forEach((shaft, k) => {
      const webs: P.Geo[] = []; const pins: P.Geo[] = []; const caps: P.Geo[] = [];
      for (let row = 0; row < rows; row++) {
        const c = geometry.cylinders.find((x) => x.row === row && ends[x.index].some((e) => e.crank === k))!;
        const a = pinAngle(ends[c.index].find((e) => e.crank === k)!, shaft, c, 0);
        const z = rowZ(row);
        for (const s of [1, -1]) webs.push(P.web(r, mainR * 1.15, pinR * 1.3, weightR, webT).rotateZ(-a * RAD).translate(0, 0, z + s * (half + webT / 2)));
        const p = polar(a, r);
        pins.push(P.bar(pinR, 2 * half + 0.02, p.x, p.y, z));
        if (row + 1 < rows) { const mid = (z + rowZ(row + 1)) / 2; pins.push(P.bar(mainR, pitch - 2 * half - 2 * webT + 0.02, 0, 0, mid)); caps.push(P.bar(mainR * 1.45, (pitch - 2 * half - 2 * webT) * 0.8, 0, 0, mid)); }
      }
      pins.push(P.bar(mainR, B * 1.1, 0, 0, front + B * 0.55), P.bar(mainR, B * 0.5, 0, 0, back - B * 0.25));
      const g = new THREE.Group();
      this.add(g, P.merge(webs), 'crank');
      this.add(g, P.merge(pins), 'pin');
      holders[k].add(g);
      if (caps.length) this.add(holders[k], P.merge(caps), 'bronze');
      this.add(holders[k], P.bar(caseR, front - back + B * 0.1, 0, 0, 0, 48), 'block');
      this.cranks.push(g);
    });

    // --- Gears tying the cranks together ------------------------------------------------------------------
    const gearZ = front + B * 0.72;
    const cog = (radius: number, x: number, y: number, ratio: number, windows = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, gearZ);
      this.add(g, P.gear(radius, Math.max(14, Math.round((radius / dist) * 150)), B * 0.24, dist * 0.02, radius * 0.18, windows), windows ? 'gear' : 'bronze');
      this.root.add(g);
      this.whole(g);
      this.gears.push({ mesh: g, ratio });
    };
    const dist = V3(shafts[0].x, shafts[0].y, 0).distanceTo(centre);
    const main = shafts[0].turn;
    cog(dist * 0.5, centre.x, centre.y, main * 0.4, 7);
    for (const s of shafts) {
      const way = centre.clone().sub(V3(s.x, s.y, 0)).normalize();
      const at = (d: number) => V3(s.x, s.y, 0).addScaledVector(way, d * dist);
      cog(dist * 0.2, s.x, s.y, s.turn, 0);
      if (s.turn === main) cog(dist * 0.15, at(0.35).x, at(0.35).y, -s.turn * (0.2 / 0.15));
      else { cog(dist * 0.075, at(0.275).x, at(0.275).y, -s.turn * (0.2 / 0.075)); cog(dist * 0.075, at(0.425).x, at(0.425).y, s.turn * (0.2 / 0.075)); }
    }
    this.whole(this.add(this.root, P.bar(B * 0.16, B * 1.4, centre.x, centre.y, gearZ + B * 0.3, 24), 'pin'));
    if (spec.propeller) {
      const g = new THREE.Group();
      g.position.set(centre.x, centre.y, back - B * 1.1);
      this.add(g, P.propeller((twin ? H : deck) * 1.7, 3), 'blade').userData.outside = true;
      this.root.add(g);
      this.gears.push({ mesh: g, ratio: main * 0.4 });
    }

    // --- Cylinders ---------------------------------------------------------------------------------------
    const pistonGeo = P.piston(R * 0.985, crown, skirt);
    const ringGeo = P.pistonRings(R * 0.985, crown);
    const wrist = P.bar(wristR, B * 0.78, 0, 0, 0, 18);
    const rodGeo = P.rod(L, pinR, wristR, rodW * 0.96);
    const paths: FlowPaths[] = [];
    const outs: { at: THREE.Vector3; way: THREE.Vector3 }[] = [];
    const ins: P.Geo[] = [];
    const lobes: P.Geo[][] = [];
    const crownBdc = L - r + crown;
    const portH = (pinDistance(events.exhaust.open * RAD, r, L) - (L - r)) * 0.9;
    const low = L - r - skirt - 0.03;
    for (const c of geometry.cylinders) {
      const z = rowZ(c.row) + slotZ(c);
      const [one] = ends[c.index];
      const shaft = shafts[one.crank];
      const along = polar(one.axis, 1);
      const limbs = ends[c.index].map((end): Limb => {
        const g = new THREE.Group();
        g.rotation.z = -end.axis * RAD;
        g.position.z = z;
        holders[end.crank].add(g);
        const piston = new THREE.Group();
        this.add(piston, pistonGeo, 'piston');
        this.add(piston, ringGeo, 'ring');
        this.add(piston, wrist, 'pin');
        const rod = this.add(g, rodGeo, 'rod');
        g.add(piston);
        return { end, c, piston, rod };
      });
      // Local frame of the barrel: y runs along the cylinder from the first crank.
      const barrel = this.layer(twin ? V3(0, 0, 0) : along.clone().multiplyScalar(B * 1.5), this.root, V3(shaft.x, shaft.y, z));
      barrel.rotation.z = -one.axis * RAD;
      const top = twin ? 2 * H - low : deck;
      const open = spec.layout === 'h' ? (one.axis > 0 ? 180 : 0) : -30;
      this.add(barrel, P.liner(R, R * 1.15, low, top, 172, open), 'linerCut');
      this.add(barrel, P.liner(R, R * 1.1, low, top, 0, 0), 'linerFull');
      this.add(barrel, box(B * 1.24, top - low, Math.min(pitch, B * 1.22), B * 0.06).translate(0, (top + low) / 2, 0), 'block');
      const pot: Pot = { c, limbs, gas: this.chamber(barrel, R), barrel, from: low, to: top, valves: [] };
      this.pots.push(pot);
      const side = spec.layout === 'deltic' ? 1 : spec.layout === 'h' ? (one.crank ? -1 : 1) * Math.sign(one.axis) * -1 : 1;
      const frame = new THREE.Matrix4().makeRotationZ(-one.axis * RAD).setPosition(shaft.x, shaft.y, z);
      let inPath: THREE.Vector3[]; let outPath: THREE.Vector3[];
      if (twin) {
        // Ports that the pistons themselves uncover, one set at each end.
        const exFirst = limbs[0].end.kind === 'exhaust';
        const yEx = exFirst ? crownBdc + portH / 2 : 2 * H - crownBdc - portH / 2;
        const yIn = 2 * H - yEx;
        const ports: P.Geo[] = [];
        for (const y of [yEx, yIn]) for (let a = 95; a <= 265; a += 17) ports.push(new THREE.BoxGeometry(R * 0.17, portH, R * 0.17).translate(R * 1.08, y, 0).rotateY((open + a) * RAD));
        this.add(barrel, P.merge(ports), 'ring');
        inPath = [V3(-B * 0.95, yIn, 0), V3(-R, yIn, 0), V3(-R * 0.4, yIn, 0)];
        outPath = [V3(-R * 0.4, yEx, 0), V3(-R, yEx, 0), V3(-B * 0.95, yEx, 0)];
        this.add(barrel, P.merge([0, 1].map((k) => new THREE.CylinderGeometry(B * 0.06, B * 0.075, B * 0.5, 12).rotateZ(Math.PI / 2).translate(-B * 0.72, H, (k - 0.5) * B * 0.3))), 'cam');
      } else {
        const head = this.layer(V3(0, B * 1.2, 0), barrel);
        this.add(head, box(B * 1.2, B * 0.5, Math.min(pitch, B * 1.18), B * 0.05).translate(0, roof + B * 0.26, 0), 'head');
        this.add(head, new THREE.CylinderGeometry(B * 0.055, B * 0.055, B * 0.5, 12).translate(0, roof + B * 0.25, B * 0.2), 'ceramic');
        const y = roof + B * 0.2;
        if (sleeves) {
          // A moving sleeve between piston and barrel opens the ports: no poppet valves at all.
          const yp = deck - B * 0.12;
          inPath = [V3(-side * B * 1.05, yp, 0), V3(-side * R, yp, 0), V3(-side * R * 0.4, yp, 0)];
          outPath = [V3(side * R * 0.4, yp, 0), V3(side * R, yp, 0), V3(side * B * 1.05, yp, 0)];
          this.add(barrel, P.merge([...Array(9)].map((_, k) => new THREE.BoxGeometry(R * 0.16, B * 0.2, R * 0.2).translate(R * 1.08, yp, 0).rotateY((open + 100 + k * 20) * RAD))), 'ring');
        } else {
          inPath = [V3(-B * 1.1, y + B * 0.2, 0), V3(-B * 0.6, y + B * 0.05, 0), V3(-B * 0.24, roof + B * 0.12, 0), V3(-B * 0.2, roof - B * 0.05, 0)];
          outPath = [V3(B * 0.2, roof - B * 0.05, 0), V3(B * 0.24, roof + B * 0.12, 0), V3(B * 0.6, y, 0), V3(B * 1.1, y - B * 0.05, 0)];
          const stem = B * 0.8; const base = B * 0.13; const lift = B * 0.13;
          for (const kind of ['intake', 'exhaust'] as const) {
            const s = kind === 'intake' ? -1 : 1;
            const v = new THREE.Group();
            v.position.set(s * B * 0.23, roof, 0);
            head.add(v);
            const stemG = new THREE.Group();
            this.add(stemG, P.valve(B * (s < 0 ? 0.2 : 0.17), stem, [0]), s < 0 ? 'valveIn' : 'valveEx');
            v.add(stemG);
            const spring = this.add(v, P.spring(B * 0.1, B * 0.016, [0]), 'spring');
            spring.position.y = B * 0.42;
            pot.valves.push({ kind, stem: stemG, spring, top: stem - B * 0.46 });
            const peak = (events[kind].open + events[kind].close) / 2;
            (lobes[c.bankIndex * 2 + (s < 0 ? 0 : 1)] ??= []).push(P.lobe(base, lift, kind, peak, B * 0.2, 180 - (c.fireAngle + peak) / 2, z, events, 2));
          }
        }
      }
      paths[c.index] = { intake: new THREE.CatmullRomCurve3(inPath), exhaust: new THREE.CatmullRomCurve3(outPath), frame, radius: R };
      ins.push(P.tube(inPath.slice(0, 2), B * 0.15, 6).applyMatrix4(frame));
      const o = outPath[outPath.length - 1].clone().applyMatrix4(frame);
      const q = outPath[outPath.length - 2].clone().applyMatrix4(frame);
      outs.push({ at: o, way: o.clone().sub(q).normalize() });
      ins.push(P.tube([outPath[outPath.length - 2], outPath[outPath.length - 1]], B * 0.001, 1).applyMatrix4(frame));
    }
    lobes.forEach((list, k) => {
      const s = shafts[k >> 1];
      const cam = this.layer(V3(0, B * 2.7, 0), this.root, V3(s.x + (k % 2 ? 1 : -1) * B * 0.23, s.y + roof + B * 0.93, 0));
      const g = new THREE.Group();
      this.add(g, P.merge([...list, P.bar(B * 0.08, front - back + B * 0.4, 0, 0, 0)]), 'cam');
      cam.add(g);
      this.cams.push(g);
    });
    this.whole(this.add(this.root, P.merge(ins), 'intake'));

    // --- Collectors: one pipe for every row of outlets --------------------------------------------------------
    const pipes: P.Geo[] = [];
    const pr = B * 0.17;
    const lines = new Map<string, typeof outs>();
    outs.forEach((o) => { const key = `${o.at.x.toFixed(2)}/${o.at.y.toFixed(2)}`; lines.set(key, [...(lines.get(key) ?? []), o]); });
    let left = turboCount(tuning);
    for (const list of lines.values()) {
      const { at, way } = list[0];
      const line = at.clone().addScaledVector(way, pr * 0.6);
      for (const o of list) pipes.push(P.tube([o.at.clone().addScaledVector(way, -B * 0.55), o.at], pr * 0.95, 4));
      const end = V3(line.x, line.y, back - B * (tuning.exhaust === 'open' ? 1 : 2.6));
      pipes.push(P.tube([V3(line.x, line.y, Math.max(...list.map((o) => o.at.z)) + pr), end], pr * 1.25, 4), ...this.silencer(tuning, pr, end));
      this.outlet(end, pr * 1.25);
      if (left-- > 0) this.turbo(B * 0.36, line.clone().addScaledVector(way, B * 0.6).setZ(back - B * 0.5));
    }
    this.whole(this.add(this.root, P.merge(pipes), 'exhaust'));
    if (spec.blower) this.compressor(Math.min(B * 1.1, dist * 0.5), V3(centre.x, centre.y, back - B * 0.35), 8);
    if (spec.fuel === 'petrol') {
      // Fuel enters where each line of inlets meets the open air.
      const mouths = new Map<string, { at: THREE.Vector3; way: THREE.Vector3; z: number[] }>();
      const sprays: [THREE.Vector3, THREE.Vector3][] = [];
      for (const p of paths) {
        const [a, b] = [p.intake.getPoint(0), p.intake.getPoint(0.35)].map((v) => v.applyMatrix4(p.frame));
        const way = a.clone().sub(b).normalize();
        const key = `${a.x.toFixed(2)}/${a.y.toFixed(2)}`;
        const m = mouths.get(key) ?? { at: a, way, z: [] };
        m.z.push(a.z);
        mouths.set(key, m);
        const side = V3(-way.y, way.x, 0).multiplyScalar(way.x < 0 ? -1 : 1);
        sprays.push([a.clone().addScaledVector(side, B * 0.42), a.clone().lerp(b, 0.5).addScaledVector(side, B * 0.1)]);
      }
      if (tuning.fuelling !== 'carb') this.injectors(sprays, B * 0.045);
      for (const m of mouths.values()) {
        const [z0, z1] = [Math.min(...m.z), Math.max(...m.z)];
        this.whole(this.add(this.root, P.merge([P.tube([V3(m.at.x, m.at.y, z0 - B * 0.25), V3(m.at.x, m.at.y, z1 + B * 0.25)], B * 0.2, 4)]), 'intake'));
        const n = tuning.fuelling === 'carb' ? Math.max(1, Math.round(m.z.length / 3)) : 0;
        for (let k = 0; k < n; k++) this.carb(m.at.clone().addScaledVector(m.way, B * 0.18).setZ((z0 + z1) / 2 + (k - (n - 1) / 2) * ((z1 - z0) / n)), m.way.clone().add(V3(0, 0.15, 0)), B, m.z.length > 1 ? 2 : 1, tuning.intake);
      }
    }
    this.addFlow(paths, B * 0.06);
    this.ready();
  }

  protected move(): void {
    const { engine, r, L, crown, B, H, roof, deck } = this;
    const shafts = cranksOf(engine.spec);
    this.cranks.forEach((g, k) => { g.rotation.z = -shafts[k].turn * engine.angle * RAD; });
    for (const g of this.gears) g.mesh.rotation.z = -g.ratio * engine.angle * RAD;
    for (const c of this.cams) c.rotation.z = -(engine.angle / 2) * RAD;
    const events = eventsOf(engine.spec);
    for (const p of this.pots) {
      const phase = cyclePhase(engine.angle, p.c);
      const heights = p.limbs.map(({ end, c, piston, rod }) => {
        const a = (pinAngle(end, shafts[end.crank], c, engine.angle) - end.axis) * RAD;
        const y = pinDistance(a, r, L);
        piston.position.y = y;
        rod.position.set(Math.sin(a) * r, Math.cos(a) * r, 0);
        rod.rotation.z = -Math.atan2(-Math.sin(a) * r, y - Math.cos(a) * r);
        return y + crown;
      });
      const liftIn = valveLift(phase, 'intake', events);
      const liftEx = valveLift(phase, 'exhaust', events);
      for (const v of p.valves) {
        const d = (v.kind === 'intake' ? liftIn : liftEx) * B * 0.13;
        v.stem.position.y = -d;
        v.spring.scale.y = v.top - d;
      }
      if (!this.burning) continue;
      if (!this.visible) {
        // Cranks and barrels slid apart: find the crowns again, measured along the barrel.
        const crowns = p.limbs.map(({ piston }) => { piston.updateWorldMatrix(true, false); p.barrel.updateWorldMatrix(true, false); return p.barrel.worldToLocal(piston.localToWorld(new THREE.Vector3(0, crown, 0))).y; });
        const [from, to] = apart(crowns[0], p.from, crowns.length > 1 ? Math.min(p.to, crowns[1]) : p.to);
        this.fill(p.gas, from, to, B / 2, phase, 0.4);
        continue;
      }
      const top = p.limbs.length > 1 ? 2 * H - heights[1] : roof;
      const tight = p.limbs.length > 1 ? (4 * r) / (engine.spec.compression - 1) : roof - deck + 0.12 * r;
      this.fill(p.gas, heights[0], top, B / 2, phase, Math.min(1, tight / Math.max(0.001, top - heights[0])));
      this.flow!.update(p.c.index, visualPhase(engine.spec, phase), heights[0], top, liftIn, liftEx, engine.effort, this.flowTime, this.mode === 'xray');
    }
    if (this.visible) this.flow!.commit();
  }
}
