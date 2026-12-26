/** Steam locomotive engine, Stirling engine and the axial engine with its swashplate. */
import * as THREE from 'three';
import { Engine } from '../core/engine';
import { CylinderGeometry, cyclePhase, eventsOf, mod, pinDistance, valveLift, visualPhase } from '../core/spec';
import { Tuning, turboCount } from '../core/tuning';
import { FlowPaths, apart } from './gas';
import { Materials, STROKE_COLORS } from './materials';
import * as P from './parts';
import { GasMesh, RAD, Rig, V3, box, polar, span } from './rig';

const flat = (w: number, d: number): P.Geo => new THREE.BoxGeometry(w, 1, d).translate(0, 0.5, 0);
/** Colour a chamber without fire. */
function tint(m: GasMesh, color: THREE.Color | string, density: number, time: number): void {
  const u = m.material.uniforms;
  (u.tint.value as THREE.Color).set(color);
  u.density.value = density; u.heat.value = 0; u.burn.value = 0; u.time.value = time;
}

// ---------------------------------------------------------------------------------------------------------

/** One side of the locomotive: cylinder in front, main rod to the middle wheel, coupling rods to the others. */
export class SteamModel extends Rig {
  private readonly axles: THREE.Group[] = [];
  private readonly sides: { z: number; s: number; throwAt: number; piston: THREE.Group; valve: THREE.Group; main: THREE.Object3D; couple: THREE.Object3D; eccentric: THREE.Object3D; link: THREE.Group; radius: THREE.Object3D; ends: GasMesh[]; row: number }[] = [];
  private readonly B: number; private readonly r: number; private readonly L: number;
  private readonly X: number; private readonly half: number; private readonly mid: number; private readonly valveY: number; private readonly linkAt: THREE.Vector3;
  private readonly warm = new THREE.Color('#dfeef2');
  private readonly spent = new THREE.Color(STROKE_COLORS.exhaust);

  constructor(engine: Engine, _tuning: Tuning, mats: Materials) {
    super(engine, mats);
    const { spec, geometry } = engine;
    this.facing = V3(0.55, 0.28, 1);
    const B = (this.B = spec.bore / 100); const R = B / 2;
    const r = (this.r = spec.stroke / 200);
    const L = (this.L = spec.rod / 100);
    const X = (this.X = 2 * r + B * 1.3);
    const half = (this.half = r + B * 0.16);
    this.mid = L + X;
    const wheelR = r * 2.35; const gap = wheelR * 2.12; const Z = B * 1.25;
    this.valveY = B * 0.98;
    this.linkAt = V3(gap * 0.86, B * 1.15, 0);
    const wheel = (() => {
      const parts: P.Geo[] = [P.liner(wheelR * 0.86, wheelR, -B * 0.13, B * 0.13, 0.5, 0).rotateX(Math.PI / 2), P.liner(wheelR * 0.86, wheelR * 1.05, -B * 0.17, -B * 0.13, 0.5, 0).rotateX(Math.PI / 2), P.bar(wheelR * 0.2, B * 0.34, 0, 0, 0)];
      for (let i = 0; i < 14; i++) parts.push(new THREE.BoxGeometry(wheelR * 0.075, wheelR * 0.72, B * 0.13).translate(0, wheelR * 0.52, 0).rotateZ((i / 14) * Math.PI * 2));
      return P.merge(parts);
    });
    const weight = () => {
      const s = new THREE.Shape(); s.absarc(0, 0, wheelR * 0.87, Math.PI * 1.22, Math.PI * 1.78, false); s.closePath();
      return P.extrude(s.getPoints(20), B * 0.2, 0);
    };
    for (const k of [-1, 0, 1]) {
      const g = new THREE.Group();
      g.position.x = k * gap;
      for (const c of geometry.cylinders.filter((x) => x.slot === 0)) {
        const s = c.row ? -1 : 1;
        const at = 90 - c.fireAngle;
        const p = polar(at, r);
        this.add(g, wheel().scale(1, 1, s).translate(0, 0, s * Z * 0.72), 'crank');
        this.add(g, weight().rotateZ(-at * RAD).translate(0, 0, s * Z * 0.74), 'turboHot');
        this.add(g, P.bar(B * 0.12, B * (k ? 0.42 : 0.85), p.x, p.y, s * (Z * 0.72 + B * (k ? 0.3 : 0.5))), 'pin');
        if (!k) { const q = polar(at - 90, r * 0.42); this.add(g, P.merge([P.bar(B * 0.08, B * 0.2, q.x, q.y, s * (Z * 0.72 + B * 1.02)), new THREE.BoxGeometry(B * 0.16, q.distanceTo(p), B * 0.09).translate(0, q.distanceTo(p) / 2, 0).rotateZ(Math.atan2(-(p.x - q.x), p.y - q.y)).translate(q.x, q.y, s * (Z * 0.72 + B * 0.93))]), 'rod'); }
      }
      this.add(g, P.bar(B * 0.2, Z * 1.5, 0, 0, 0), 'pin');
      this.root.add(g);
      this.axles.push(g);
    }
    // Rails and frame.
    this.add(this.root, P.merge([-1, 1].flatMap((s) => [new THREE.BoxGeometry(gap * 4.6, B * 0.16, B * 0.16).translate(gap * 0.55, -wheelR - B * 0.08, s * Z * 0.72), new THREE.BoxGeometry(gap * 4.6, B * 0.05, B * 0.34).translate(gap * 0.55, -wheelR - B * 0.3, s * Z * 0.72)])), 'gear');
    this.add(this.root, P.merge([-1, 1].map((s) => box(gap * 3.9, B * 0.5, B * 0.12, 0.02).translate(gap * 0.55, B * 0.12, s * Z * 0.42))), 'saddle');
    const boiler = P.merge([P.bar(B * 1.25, gap * 3.6, 0, 0, 0, 48).rotateY(Math.PI / 2).translate(gap * 0.35, wheelR + B * 1.25, 0), new THREE.CylinderGeometry(B * 0.42, B * 0.36, B * 1.2, 32).translate(this.mid * 0.94, wheelR + B * 2.9, 0), new THREE.SphereGeometry(B * 0.5, 28, 14).translate(gap * 0.3, wheelR + B * 2.4, 0)]);
    this.add(this.root, boiler, 'block').userData.outside = true;

    const paths: FlowPaths[] = [];
    const pistonGeo = P.merge([P.bar(R * 0.985, B * 0.22, 0, 0, 0, 44).rotateY(Math.PI / 2), new THREE.CylinderGeometry(B * 0.07, B * 0.07, X, 18).rotateZ(Math.PI / 2).translate(-X / 2, 0, 0)]);
    for (const c of geometry.cylinders.filter((x) => x.slot === 0)) {
      const s = c.row ? -1 : 1;
      const z = s * (Z * 0.72 + B * 0.5);
      const cyl = this.layer(V3(B * 2.6, 0, 0), this.root, V3(this.mid, 0, z));
      const open = s > 0 ? -90 : 90;
      const lie = (g: P.Geo) => g.rotateZ(-Math.PI / 2);
      this.add(cyl, lie(P.liner(R, R * 1.16, -half - B * 0.12, half + B * 0.12, 170, open)), 'linerCut');
      this.add(cyl, lie(P.liner(R, R * 1.12, -half, half, 0, 0)), 'linerFull');
      this.add(cyl, P.merge([-1, 1].map((k) => P.bar(R * 1.24, B * 0.12, 0, 0, 0, 40).rotateY(Math.PI / 2).translate(k * (half + B * 0.17), 0, 0))), 'bronze');
      this.add(cyl, P.merge([box(half * 2 + B * 0.4, B * 1.24, B * 1.24, 0.08), box(half * 1.8, B * 0.62, B * 0.7, 0.06).translate(0, this.valveY, 0)]), 'cover');
      this.add(cyl, lie(P.liner(B * 0.2, B * 0.25, -half * 0.95, half * 0.95, 180, open)).translate(0, this.valveY, 0), 'linerCut');
      // Steam ways from the valve down to both ends of the cylinder.
      this.add(cyl, P.merge([-1, 1].map((k) => P.tube([V3(k * half * 0.62, this.valveY - B * 0.2, 0), V3(k * half * 0.8, B * 0.62, 0), V3(k * half * 0.93, B * 0.49, 0)], B * 0.09, 12))), 'intake');
      const piston = new THREE.Group(); cyl.add(piston);
      this.add(piston, pistonGeo, 'piston');
      this.add(piston, P.merge([-1, 1].map((k) => new THREE.CylinderGeometry(R * 0.995, R * 0.995, B * 0.035, 44, 1, true).rotateZ(Math.PI / 2).translate(k * B * 0.05, 0, 0))), 'ring');
      this.add(piston, P.merge([new THREE.BoxGeometry(B * 0.56, B * 0.44, B * 0.3), ...[-1, 1].map((k) => new THREE.BoxGeometry(B * 0.7, B * 0.1, B * 0.36).translate(0, k * B * 0.27, 0))]).translate(-X, 0, 0), 'bronze');
      const valve = new THREE.Group(); valve.position.y = this.valveY; cyl.add(valve);
      this.add(valve, P.merge([-1, 1].map((k) => P.bar(B * 0.195, B * 0.24, 0, 0, 0, 28).rotateY(Math.PI / 2).translate(k * half * 0.62, 0, 0))), 'valveIn');
      this.add(valve, new THREE.CylinderGeometry(B * 0.045, B * 0.045, half * 2.6, 12).rotateZ(Math.PI / 2).translate(-half * 0.6, 0, 0), 'pin');
      // Slide bars for the crosshead.
      this.add(this.root, P.merge([-1, 1].map((k) => new THREE.BoxGeometry(2 * r + B * 1.3, B * 0.13, B * 0.26).translate(L, k * B * 0.38, z))), 'saddle');
      const part = (g: P.Geo, role: 'rod' | 'cam') => { const m = this.add(this.root, g, role); this.whole(m); return m; };
      const link = new THREE.Group();
      link.position.copy(this.linkAt).setZ(z + s * B * 0.38);
      this.add(link, new THREE.TorusGeometry(B * 1.3, B * 0.07, 8, 24, 0.95).rotateZ(-0.475).translate(-B * 1.3, 0, 0), 'cam');
      this.add(link, P.bar(B * 0.1, B * 0.24, 0, 0, 0, 16), 'pin');
      this.root.add(link);
      this.whole(link);
      this.sides.push({
        z, s, row: c.row, throwAt: 90 - c.fireAngle, piston, valve, link,
        main: part(flat(B * 0.26, B * 0.14), 'rod'), couple: part(new THREE.BoxGeometry(gap * 2 + B * 0.4, B * 0.24, B * 0.12), 'rod'), eccentric: part(flat(B * 0.12, B * 0.08), 'cam'), radius: part(flat(B * 0.1, B * 0.08), 'cam'),
        ends: [this.chamber(cyl, R), this.chamber(cyl, R)],
      });
      for (const e of this.sides[this.sides.length - 1].ends) e.rotation.z = -Math.PI / 2;
      for (const slot of [0, 1]) {
        const k = slot ? -1 : 1;
        const i = geometry.cylinders.find((x) => x.row === c.row && x.slot === slot)!.index;
        paths[i] = {
          intake: new THREE.CatmullRomCurve3([V3(0, this.valveY + B * 0.9, 0), V3(0, this.valveY, 0), V3(k * half * 0.7, B * 0.7, 0), V3(k * half * 0.92, B * 0.3, 0)]),
          exhaust: new THREE.CatmullRomCurve3([V3(k * half * 0.92, B * 0.3, 0), V3(k * half * 0.75, B * 0.75, 0), V3(k * half, this.valveY + B * 0.2, 0), V3(0, wheelR + B * 1.5, -z), V3(-this.mid * 0.06, wheelR + B * 4.6, -z)]),
          frame: new THREE.Matrix4().setPosition(this.mid, 0, z), radius: R,
          inside: (ang, q, h, out) => { const [a, b] = (paths[i] as FlowPaths & { ends: [number, number] }).ends ?? [0, 0]; out.set(a + (b - a) * h, Math.cos(ang) * q, Math.sin(ang) * q); },
        };
      }
    }
    this.addFlow(paths, B * 0.07);
    this.ready();
  }

  protected move(): void {
    const { engine, B, r, L, X, half } = this;
    const a = engine.angle;
    for (const g of this.axles) g.rotation.z = -a * RAD;
    const events = eventsOf(engine.spec);
    for (const s of this.sides) {
      const at = s.throwAt + a;
      const pin = polar(at, r);
      const head = pinDistance((at - 90) * RAD, r, L);
      const x = head + X - this.mid;
      s.piston.position.x = x;
      span(s.main, pin.clone().setZ(s.z + s.s * B * 0.12), V3(head, 0, s.z));
      s.couple.position.set(pin.x, pin.y, s.z - s.s * B * 0.2);
      // Return crank, expansion link and the rod that drags the valve a quarter turn ahead of the piston.
      const q = polar(at - 90, r * 0.42);
      const swing = Math.sin((at - 90 + 90) * RAD) * 0.26;
      s.link.rotation.z = swing;
      const low = V3(Math.sin(swing) * B * 0.6, -Math.cos(swing) * B * 0.6, 0).add(s.link.position);
      span(s.eccentric, q.setZ(s.z + s.s * B * 0.56), low);
      const v = -Math.sin((at - 90) * RAD - 0.42) * half * 0.3;
      s.valve.position.x = v;
      span(s.radius, V3(-Math.sin(swing) * B * 0.45, Math.cos(swing) * B * 0.45, 0).add(s.link.position), V3(this.mid - half * 1.9 + v, this.valveY, s.z));
      if (!this.burning) continue;
      for (const slot of [0, 1]) {
        const c = engine.geometry.cylinders.find((y) => y.row === s.row && y.slot === slot)!;
        const k = slot ? -1 : 1;
        const inner = x + k * B * 0.11; const outer = k * half * 1.03;
        const m = s.ends[slot];
        m.scale.y = Math.max(0.01, Math.abs(outer - inner));
        m.position.x = (inner + outer) / 2;
        const phase = mod(cyclePhase(a, c), 360);
        const pressure = engine.cycle.pressure[Math.floor(phase)] / 1e5;
        tint(m, phase < 165 ? this.warm : this.spent, engine.rpm > 1 ? 0.12 + 0.5 * Math.min(1, pressure / (engine.spec.boost + 1)) : 0.1, this.flowTime);
        (this.flow as unknown as { paths: (FlowPaths & { ends: [number, number] })[] }).paths[c.index].ends = [Math.min(inner, outer), Math.max(inner, outer)];
        const go = engine.running ? 1 : 0;
        // Steam keeps the colours of its strokes: cyan on the way in, violet on the way out.
        if (this.visible) this.flow!.update(c.index, phase < 180 ? 400 + phase : 200 + phase * 0.4, 0, 1, go * valveLift(phase, 'intake', events), go * valveLift(phase, 'exhaust', events), 0, this.flowTime, this.mode === 'xray');
      }
    }
    if (this.visible) this.flow!.commit();
  }
}

// ---------------------------------------------------------------------------------------------------------

/** Gamma Stirling: a displacer cylinder on top, the power cylinder at right angles, one shared crankpin. */
export class StirlingModel extends Rig {
  private readonly crank = new THREE.Group();
  private readonly power = new THREE.Group(); private readonly displacer = new THREE.Group();
  private readonly rods: THREE.Object3D[] = [];
  private readonly hot: GasMesh; private readonly cold: GasMesh; private readonly work: GasMesh;
  private readonly fire: THREE.PointLight;
  private readonly R: number; private readonly r: number; private readonly L: number; private readonly cap: number; private readonly floor: number; private readonly body: number; private readonly deck: number;
  private readonly shades = { cold: new THREE.Color('#2a57c4'), hot: new THREE.Color('#d9480f'), mix: new THREE.Color() };

  constructor(engine: Engine, tuning: Tuning, mats: Materials) {
    super(engine, mats);
    const { spec } = engine;
    this.facing = V3(0.45, 0.25, 1);
    const B = spec.bore / 100; const R = (this.R = B / 2); const r = (this.r = spec.stroke / 200); const L = (this.L = spec.rod / 100);
    const Rd = R * 1.25;
    const body = (this.body = B * 1.5);
    const floor = (this.floor = L + r + B * 0.55);
    const cap = (this.cap = floor + body + 2 * r + B * 0.06);
    const deck = (this.deck = r + L + B * 0.38);
    const w = B * 0.16;
    this.add(this.crank, P.merge([P.web(r, B * 0.2, B * 0.17, r + B * 0.22, w).translate(0, 0, w * 1.6), P.web(r, B * 0.2, B * 0.17, r + B * 0.22, w).translate(0, 0, -w * 1.6)].map((g) => g.rotateZ(-90 * RAD))), 'crank');
    this.add(this.crank, P.merge([P.bar(B * 0.11, w * 3, r, 0, 0), P.bar(B * 0.13, B * 1.1, 0, 0, w * 2 + B * 0.55), P.bar(B * 0.13, B * 1.6, 0, 0, -w * 2 - B * 0.8)]), 'pin');
    const fly = L * 1.05;
    this.add(this.crank, P.merge([P.liner(fly * 0.84, fly, -B * 0.12, B * 0.12, 0.5, 0).rotateX(Math.PI / 2), ...[0, 1, 2, 3, 4].map((i) => new THREE.BoxGeometry(fly * 0.09, fly * 0.8, B * 0.1).translate(0, fly * 0.48, 0).rotateZ(i * 72 * RAD)), P.bar(fly * 0.14, B * 0.3, 0, 0, 0)]).translate(0, 0, -B * 1.35), tuning.flywheel === 'light' ? 'gear' : 'turboHot');
    this.root.add(this.crank);
    this.add(this.root, P.merge([box(B * 2.2, B * 0.2, B * 3.4, 0.03).translate(0, -fly * 1.06, -B * 0.3), box(B * 0.3, fly * 1.0, B * 0.2, 0.02).translate(0, -fly * 0.52, B * 0.62), box(B * 0.3, fly * 1.0, B * 0.2, 0.02).translate(0, -fly * 0.52, -B * 0.75), P.bar(B * 0.24, B * 0.22, 0, 0, B * 0.62), P.bar(B * 0.24, B * 0.22, 0, 0, -B * 0.75)]), 'saddle');

    // Power cylinder, lying to the right.
    const pg = this.layer(V3(B * 1.6, 0, 0)); pg.rotation.z = -Math.PI / 2;
    this.add(pg, P.liner(R, R * 1.18, L - r - B * 0.28, deck + B * 0.12, 170, -20, 6), 'linerCut');
    this.add(pg, P.liner(R, R * 1.14, L - r - B * 0.28, deck + B * 0.12, 0, 0), 'linerFull');
    this.add(pg, P.liner(0.001, R * 1.3, deck + B * 0.12, deck + B * 0.24, 0.5, 0), 'bronze');
    pg.add(this.power);
    this.add(this.power, P.piston(R * 0.985, B * 0.34, B * 0.22), 'piston');
    this.add(this.power, P.bar(B * 0.09, B * 0.7, 0, 0, 0, 16), 'pin');
    // Displacer cylinder, upright: ribs keep its foot cold, a flame heats its cap.
    const dg = this.layer(V3(0, B * 1.8, 0));
    this.add(dg, P.liner(Rd * 1.05, Rd * 1.2, floor, cap, 170, -25), 'linerCut');
    this.add(dg, P.liner(Rd * 1.05, Rd * 1.16, floor, cap, 0, 0), 'linerFull');
    this.add(dg, P.merge([...Array(7)].map((_, i) => P.liner(Rd * 1.16, Rd * 1.75, floor + B * (0.1 + i * 0.16), floor + B * (0.14 + i * 0.16), 170, -25))), 'cam');
    this.add(dg, new THREE.SphereGeometry(Rd * 1.18, 36, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.32, 1).translate(0, cap, 0), 'exhaust');
    this.add(dg, P.liner(B * 0.09, Rd * 1.2, floor - B * 0.12, floor, 0.5, 0), 'bronze');
    dg.add(this.displacer);
    this.add(this.displacer, P.merge([new THREE.CylinderGeometry(Rd * 0.96, Rd * 0.96, body - B * 0.1, 40), new THREE.CylinderGeometry(B * 0.06, B * 0.06, floor + 2 * r - L + B * 0.2, 14).translate(0, -body / 2 - (floor + 2 * r - L) / 2, 0)]), 'rotorB');
    // Pipe between the cold end and the power cylinder.
    this.whole(this.add(this.root, P.tube([V3(Rd * 1.15, floor + B * 0.12, 0), V3(deck * 0.75, floor + B * 0.02, 0), V3(deck + B * 0.05, B * 0.95, 0), V3(deck + B * 0.05, R * 1.02, 0)], B * 0.1, 30), 'intake'));
    // Burner beside the cap.
    const by = cap + Rd * 0.1;
    this.add(this.root, P.merge([new THREE.CylinderGeometry(B * 0.16, B * 0.22, B * 0.9, 20).rotateZ(Math.PI / 2).translate(-Rd * 1.2 - B * 1.1, by, 0), new THREE.CylinderGeometry(B * 0.05, B * 0.05, by + fly, 12).translate(-Rd * 1.2 - B * 1.4, (by - fly) / 2, 0)]), 'gear');
    this.outlet(V3(-Rd * 1.2 - B * 0.62, by, 0), B * 0.13);
    this.flames[0].mesh.rotation.y = -Math.PI / 2;
    this.fire = new THREE.PointLight('#ff8a3a', 0, B * 8, 1.6);
    this.fire.position.set(-Rd * 1.3, by + B * 0.2, B * 0.5);
    this.root.add(this.fire);
    for (const len of [L, L * 0.55]) { const m = this.add(this.root, P.rod(L, B * 0.12, B * 0.09, w * 0.95).scale(1, len / L, 1), 'rod'); this.rods.push(m); }
    this.hot = this.chamber(dg, Rd * 1.05); this.cold = this.chamber(dg, Rd * 1.05); this.work = this.chamber(pg, R);
    this.ready();
  }

  protected move(): void {
    const { engine, r, L, R, cap, floor, body, deck } = this;
    const a = engine.angle;
    this.crank.rotation.z = -a * RAD;
    const pin = polar(90 + a, r);
    const x = pinDistance(a * RAD, r, L);
    this.power.position.y = x;
    const low = pinDistance((90 + a) * RAD, r, L * 0.55);
    const y = floor + body / 2 + r + (low - L * 0.55);
    this.displacer.position.y = y;
    const lay = (m: THREE.Object3D, to: THREE.Vector3) => { m.position.copy(pin); m.rotation.z = -Math.atan2(to.x - pin.x, to.y - pin.y); };
    lay(this.rods[0], V3(x, 0, 0)); this.rods[0].position.z = R * 0.17;
    lay(this.rods[1], V3(0, low, 0)); this.rods[1].position.z = -R * 0.17;
    for (const m of this.rods) m.visible = this.explode < 0.02;
    const fire = engine.running ? 0.35 + 0.65 * engine.effort : 0;
    if (fire) this.flames[0].fire(fire * 0.4);
    this.fire.intensity = fire * R * R * 40 * (0.9 + 0.1 * Math.sin(this.time * 31));
    if (!this.burning) return;
    const p = engine.cycle.pressure[Math.floor(a) % 720] / engine.manifold;
    const dense = Math.min(0.75, Math.max(0.15, 0.4 * p * p));
    const put = (m: GasMesh, from: number, to: number, c: THREE.Color, d: number) => { m.scale.y = Math.max(0.01, to - from); m.position.y = (from + to) / 2; tint(m, c, d, this.flowTime); };
    const { shades } = this;
    put(this.hot, y + body / 2 - R * 0.1, cap, shades.mix.copy(shades.cold).lerp(shades.hot, fire ? 0.35 + 0.65 * fire : 0), dense);
    put(this.cold, floor, y - body / 2 + R * 0.1, shades.cold, dense);
    put(this.work, x + R * 0.68, deck + R * 0.24, shades.mix.copy(shades.cold).lerp(shades.hot, fire * 0.3), dense);
  }
}

// ---------------------------------------------------------------------------------------------------------

/** Cylinders stand round the shaft like in a revolver; a slanted disc turns their strokes into rotation. */
export class AxialModel extends Rig {
  private readonly shaft = new THREE.Group();
  private readonly pots: { c: CylinderGeometry; piston: THREE.Group; ball: THREE.Object3D; gas: GasMesh; valves: { kind: 'intake' | 'exhaust'; stem: THREE.Object3D; spring: THREE.Object3D; top: number }[] }[] = [];
  private readonly B: number; private readonly Rc: number; private readonly tilt: number; private readonly reach: number; private readonly roof: number;

  constructor(engine: Engine, tuning: Tuning, mats: Materials) {
    super(engine, mats);
    const { spec, geometry } = engine;
    this.facing = V3(1, 0.42, 0.72);
    const n = spec.cylinders;
    const B = (this.B = spec.bore / 100); const R = B / 2; const S = spec.stroke / 100;
    const Rc = (this.Rc = Math.max((B * 1.28) / (2 * Math.sin(Math.PI / n)), S * 1.05));
    this.tilt = Math.atan(S / 2 / Rc);
    const reach = (this.reach = S / 2 + B * 1.05);
    const crown = reach + B * 0.34;
    const deck = crown + S / 2 + 0.01;
    const roof = (this.roof = deck + (S / (spec.compression - 1)) * 0.85);
    const low = reach - S / 2 - B * 0.26;

    const disc = P.merge([P.liner(B * 0.34, Rc + B * 0.4, -B * 0.09, B * 0.09, 0.5, 0), P.liner(B * 0.3, B * 0.62, -B * 0.4, B * 0.4, 0.5, 0)]).rotateX(Math.PI / 2);
    // The highest point of the disc looks up at shaft angle zero.
    this.add(this.shaft, disc.rotateX(this.tilt), 'crank');
    this.add(this.shaft, P.merge([P.bar(B * 0.3, roof + B * 1.5 + reach + B * 1.3, 0, 0, (roof + B * 1.5 - reach - B * 1.3) / 2), P.bar(B * 0.42, B * 0.3, 0, 0, -reach * 0.8), P.bar(B * 0.42, B * 0.3, 0, 0, low * 0.98)]), 'pin');
    const fly = Rc + B * 0.45;
    this.add(this.shaft, P.gear(fly, 120, B * 0.2, 0.03, B * 0.2, tuning.flywheel === 'light' ? 9 : 6).translate(0, 0, -reach - B * 0.95), 'gear');
    this.root.add(this.shaft);
    this.add(this.root, P.merge([P.liner(0.001, Rc + B * 0.75, -B * 0.06, B * 0.06, 0.5, 0), P.liner(0.001, Rc + B * 0.75, low + reach + B * 0.4, low + reach + B * 0.5, 0.5, 0)]).rotateX(Math.PI / 2).translate(0, 0, -reach - B * 0.5), 'head');
    this.add(this.root, P.bar(Rc + B * 0.78, low + reach + B * 0.5, 0, 0, (low - reach - B * 0.4) / 2, 64), 'block');

    const paths: FlowPaths[] = [];
    const pipes: P.Geo[] = []; const runs: P.Geo[] = [];
    const block = this.layer(V3(0, 0, B * 1.6)); const heads = this.layer(V3(0, 0, B * 3.6));
    const far = Rc + B * 1.15; const ringZ = roof - B * 0.25;
    for (const c of geometry.cylinders) {
      // Local frame: y along the cylinder (world +z), x along the circle, z towards the shaft.
      const frame = new THREE.Matrix4().makeRotationZ(-c.bank * RAD).multiply(new THREE.Matrix4().makeTranslation(0, Rc, 0)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      const stand = (parent: THREE.Object3D) => { const g = new THREE.Group(); frame.decompose(g.position, g.quaternion, g.scale); parent.add(g); return g; };
      const b = stand(block); const h = stand(heads); const m = stand(this.root);
      this.add(b, P.liner(R, R * 1.13, low, deck, 172, 90), 'linerCut');
      this.add(b, P.liner(R, R * 1.1, low, deck, 0, 0), 'linerFull');
      this.add(b, new THREE.CylinderGeometry(R * 1.2, R * 1.2, deck - low, 32).translate(0, (deck + low) / 2, 0), 'cover');
      const piston = new THREE.Group(); m.add(piston);
      this.add(piston, P.piston(R * 0.985, B * 0.34, B * 0.24), 'piston');
      this.add(piston, P.pistonRings(R * 0.985, B * 0.34), 'ring');
      this.add(piston, P.merge([new THREE.CylinderGeometry(B * 0.12, B * 0.12, reach - B * 0.2, 16).translate(0, -reach / 2, 0), new THREE.SphereGeometry(B * 0.19, 20, 14).translate(0, -reach + B * 0.24, 0)]), 'rod');
      const ball = this.add(piston, new THREE.CylinderGeometry(B * 0.27, B * 0.27, B * 0.1, 24), 'bronze');
      ball.position.y = -reach + B * 0.1;
      this.add(h, new THREE.CylinderGeometry(R * 1.2, R * 1.2, B * 0.55, 32).translate(0, roof + B * 0.28, 0), 'head');
      const valves: (typeof this.pots)[number]['valves'] = [];
      for (const kind of ['intake', 'exhaust'] as const) {
        const s = kind === 'intake' ? -1 : 1;
        const v = new THREE.Group(); v.position.set(s * B * 0.23, roof, 0); h.add(v);
        const stem = new THREE.Group(); v.add(stem);
        this.add(stem, P.valve(B * (s < 0 ? 0.2 : 0.17), B * 0.85, [0]), s < 0 ? 'valveIn' : 'valveEx');
        const spring = this.add(v, P.spring(B * 0.1, B * 0.016, [0]), 'spring'); spring.position.y = B * 0.45;
        valves.push({ kind, stem, spring, top: B * 0.36 });
      }
      this.add(h, new THREE.CylinderGeometry(B * 0.05, B * 0.05, B * 0.7, 12).translate(0, roof + B * 0.35, -B * 0.22), 'ceramic');
      const inn = [V3(-B * 0.5, roof + B * 0.3, -B * 1.05), V3(-B * 0.36, roof + B * 0.28, -B * 0.5), V3(-B * 0.22, roof + B * 0.05, 0)];
      const out = [V3(B * 0.22, roof + B * 0.05, 0), V3(B * 0.32, roof + B * 0.26, -B * 0.5), V3(B * 0.42, roof + B * 0.05, -B * 1.1)];
      runs.push(P.tube([inn[1], inn[0]], B * 0.13, 8).applyMatrix4(frame));
      const q = polar(c.bank + 6, far, ringZ);
      pipes.push(P.tube([out[1].clone().applyMatrix4(frame), out[2].clone().applyMatrix4(frame), q], B * 0.12, 14));
      paths[c.index] = { intake: new THREE.CatmullRomCurve3(inn), exhaust: new THREE.CatmullRomCurve3(out), frame, radius: R };
      this.pots.push({ c, piston, ball, gas: this.chamber(m, R), valves });
    }
    runs.push(new THREE.TorusGeometry(Rc + B * 1.05, B * 0.16, 12, 80).translate(0, 0, roof + B * 0.32));
    pipes.push(new THREE.TorusGeometry(far, B * 0.17, 12, 80).translate(0, 0, ringZ));
    const from = polar(155, far, ringZ);
    const end = V3(from.x, from.y - B * 0.2, -reach - B * (tuning.exhaust === 'open' ? 1.6 : 3));
    pipes.push(P.tube([from, V3(from.x, from.y - B * 0.2, ringZ - B), end], B * 0.18, 20), ...this.silencer(tuning, B * 0.17, end));
    this.outlet(end, B * 0.18);
    for (let i = 0; i < turboCount(tuning); i++) this.turbo(B * 0.36, V3(from.x + B * 0.6, from.y - B * 0.3, -reach - i * B * 1.5));
    this.whole(this.add(this.root, P.merge(pipes), 'exhaust'));
    if (tuning.fuelling === 'carb') this.carb(V3(0, -(Rc + B * 1.2), roof + B * 0.32), V3(0, -1, 0), B, 2, tuning.intake);
    else this.injectors(geometry.cylinders.map((c) => [polar(c.bank - 12, Rc + B * 1.3, roof + B * 0.75), polar(c.bank - 14, Rc + B * 0.75, roof + B * 0.36)]), B * 0.04);
    this.whole(this.add(this.root, P.merge(runs), 'intake'));
    this.addFlow(paths, B * 0.055);
    this.ready();
  }

  protected move(): void {
    const { engine, B, Rc, tilt, reach, roof } = this;
    this.shaft.rotation.z = -engine.angle * RAD;
    const events = eventsOf(engine.spec);
    const S = Rc * Math.tan(tilt);
    for (const p of this.pots) {
      const a = (engine.angle - p.c.bank) * RAD;
      const y = reach + S * Math.cos(a);
      p.piston.position.y = y;
      // The slipper under the piston follows the slant of the disc.
      p.ball.rotation.set(tilt * Math.cos(a), 0, tilt * Math.sin(a));
      const phase = cyclePhase(engine.angle, p.c);
      const liftIn = valveLift(phase, 'intake', events); const liftEx = valveLift(phase, 'exhaust', events);
      for (const v of p.valves) { const d = (v.kind === 'intake' ? liftIn : liftEx) * B * 0.12; v.stem.position.y = -d; v.spring.scale.y = v.top - d; }
      if (!this.burning) continue;
      const away = this.explode * B * 1.6;
      const [bottom, top] = this.visible ? [y + B * 0.34, roof] : apart(y + B * 0.34, reach - S - B * 0.26 + away, reach + B * 0.34 + S + away);
      this.fill(p.gas, bottom, top, B / 2, phase, Math.min(1, (roof - reach - S - B * 0.34) / (roof - y - B * 0.34)));
      if (this.visible) this.flow!.update(p.c.index, visualPhase(engine.spec, phase), bottom, roof, liftIn, liftEx, engine.effort, this.flowTime, this.mode === 'xray');
    }
    if (this.visible) this.flow!.commit();
  }
}
