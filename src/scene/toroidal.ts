/** Toroidal engine: a ring-shaped cylinder with two four-piston rotors that take turns. */
import * as THREE from 'three';
import { Engine } from '../core/engine';
import { TOROID, cyclePhase, mod, toroidGap, toroidRadius, toroidSwing, valveLift } from '../core/spec';
import { Tuning, turboCount } from '../core/tuning';
import { Flame, Flow, FlowPaths, gasMaterial, updateGas } from './gas';
import { Materials, Role, ViewMode } from './materials';
import { EngineView, disposeTree, turboStep } from './model';
import * as P from './parts';

const { RAD } = P;
const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const polar = (deg: number, r: number, z = 0) => V3(Math.sin(deg * RAD) * r, Math.cos(deg * RAD) * r, z);

export class ToroidalModel implements EngineView {
  readonly root = new THREE.Group();
  readonly bounds = new THREE.Box3();
  private readonly rotors: THREE.Group[] = [];
  private readonly links: { mesh: THREE.Mesh; rotor: number; planet: number; length: number }[] = [];
  private readonly planets: THREE.Group[] = [];
  private readonly carrier = new THREE.Group();
  private readonly layers: { group: THREE.Object3D; z: number }[] = [];
  private readonly gas: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
  private readonly lights: THREE.PointLight[] = [];
  private readonly flow: Flow;
  private readonly paths: FlowPaths[] = [];
  private readonly ports: { intake: THREE.Curve<THREE.Vector3>[]; exhaust: THREE.Curve<THREE.Vector3>[] } = { intake: [], exhaust: [] };
  private readonly wheels: THREE.Object3D[] = [];
  private readonly flames: Flame[] = [];
  private readonly R: number;
  private readonly free: number;
  private readonly amp: number;
  private mode: ViewMode = 'cut';
  private explode = 0;
  private heat = 0;
  private time = 0;
  private flowTime = 0;
  private turboAngle = 0;

  constructor(private readonly engine: Engine, tuning: Tuning, private readonly mats: Materials) {
    const { spec } = engine;
    const R = (this.R = spec.bore / 200);
    const Rm = Math.max(toroidRadius(spec) / 100, R * 1.7);
    // Each rotor swings by half of the change of the gap.
    this.amp = toroidSwing(spec.compression) / 2;
    const free = (this.free = Rm - R * 1.04);
    const disc = R * 0.15;

    // --- Ring cylinder ----------------------------------------------------------------------------
    const slot = 11;
    const shell = (inner: number, outer: number, from: number, to: number): P.Geo => {
      const pts: THREE.Vector2[] = [];
      const n = 30;
      for (let i = 0; i <= n; i++) { const a = (from + ((to - from) * i) / n) * RAD; pts.push(new THREE.Vector2(Rm + Math.cos(a) * inner, Math.sin(a) * inner)); }
      if (outer) {
        for (let i = n; i >= 0; i--) { const a = (from + ((to - from) * i) / n) * RAD; pts.push(new THREE.Vector2(Rm + Math.cos(a) * outer, Math.sin(a) * outer)); }
        pts.push(pts[0].clone());
      }
      // Lathe spins about y; stand the ring up so that its axis is z.
      return new THREE.LatheGeometry(pts, 96).rotateX(Math.PI / 2);
    };
    // The rear half stays in the cutaway view.
    const rear = this.layer(-1);
    this.add(rear, shell(R, R * 1.16, -180 + slot, -4), 'linerCut');
    this.add(rear, shell(R * 1.02, 0, -180 + slot, 180 - slot), 'linerFull');
    this.add(rear, shell(R * 1.16, 0, -180 + slot, 180 - slot), 'block');
    const ribs: P.Geo[] = [];
    for (let i = 0; i < 36; i++) if (i % 9 !== 4) ribs.push(new THREE.TorusGeometry(R * 1.2, R * 0.045, 6, 28, Math.PI * 1.5).rotateZ(-Math.PI * 0.75).translate(Rm, 0, 0).rotateX(0).applyMatrix4(new THREE.Matrix4().makeRotationZ(i * 10 * RAD).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))));
    this.add(rear, P.merge(ribs), 'cover');

    // --- Rotors -----------------------------------------------------------------------------------
    const half = TOROID.pistonArc / 2;
    const Rq = free * 0.8;
    const Rin = free * 0.68;
    for (const k of [0, 1]) {
      const g = new THREE.Group();
      const role: Role = k ? 'rotorB' : 'rotorA';
      const z = (k ? -1 : 1) * disc * 0.52;
      const pts: THREE.Vector2[] = [];
      for (let d = 0; d < 360; d += 1) {
        const off = Math.abs(mod(d + 45, 90) - 45);
        const r = off < half * 0.8 ? Rm - R * 0.3 : free;
        pts.push(new THREE.Vector2(Math.sin(d * RAD) * r, Math.cos(d * RAD) * r));
      }
      const shape = new THREE.Shape(pts);
      shape.holes.push(new THREE.Path().absarc(0, 0, Rin, 0, Math.PI * 2, true));
      for (let i = 0; i < 8; i++) {
        const h = polar(22.5 + i * 45, (free + Rq) / 2 + free * 0.03);
        shape.holes.push(new THREE.Path().absarc(h.x, h.y, free * 0.055, 0, Math.PI * 2, true));
      }
      const parts: P.Geo[] = [new THREE.ExtrudeGeometry(shape, { depth: disc, bevelEnabled: false, curveSegments: 48 }).translate(0, 0, z - disc / 2)];
      const rings: P.Geo[] = [];
      for (let i = 0; i < 4; i++) {
        const at = i * 90;
        const place = (geo: P.Geo, from: number) => geo.rotateZ((90 - (at + from)) * RAD);
        const arc = TOROID.pistonArc * RAD;
        const body = half - 1.6;
        // Torus arcs start at +x and run anticlockwise, hence the shift by a quarter turn.
        parts.push(place(new THREE.TorusGeometry(Rm, R * 0.975, 28, 14, 2 * body * RAD), body));
        for (const s of [-1, 1]) {
          const cap = new THREE.SphereGeometry(R * 0.975, 28, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.2, 1);
          cap.applyMatrix4(new THREE.Matrix4().makeRotationZ(-(s > 0 ? 90 : -90) * RAD));
          parts.push(cap.translate(0, Rm, 0).rotateZ(-(at + s * body) * RAD));
          for (const o of [0.5, 0.78]) rings.push(place(new THREE.TorusGeometry(Rm, R * 0.99, 28, 2, arc * 0.05), s * body * o + TOROID.pistonArc * 0.025));
        }
      }
      this.add(g, P.merge(parts), role);
      this.add(g, P.merge(rings), 'ring');
      this.root.add(g);
      this.rotors.push(g);
      this.layers.push({ group: g, z: k ? -0.35 : 0.35 });
    }

    // --- Planet cranks: the gear on each crank rolls round a fixed one four times its size ------------
    const Rp = free * 0.5;
    const throwR = this.amp * RAD * Rq;
    const zLink = disc * 1.05 + R * 0.12;
    const zGear = zLink + R * 0.34;
    const zArm = zGear + R * 0.3;
    const front = this.layer(1.5);
    this.add(front, P.merge([P.gear(Rp * 0.815, 64, R * 0.2, Rp * 0.03, Rp * 0.24, 6).translate(0, 0, zGear), P.bar(Rp * 0.24, R * 1.1, 0, 0, zGear + R * 0.42, 24)]), 'bronze');
    const pinR = free * 0.042;
    for (const i of [0, 1]) {
      const p = new THREE.Group();
      p.position.copy(polar(i * 180, Rp));
      const web = (z: number, a: number) => P.web(throwR, pinR * 1.9, pinR * 1.6, pinR * 1.9, R * 0.12).rotateZ(-a * RAD).translate(0, 0, z);
      this.add(p, P.merge([
        P.bar(pinR, 2 * zArm + R * 0.2, 0, 0, 0, 20), web(zLink + R * 0.15, i * 180), web(-zLink - R * 0.15, i * 180 + 180),
        P.bar(pinR * 0.85, R * 0.3, 0, (i ? -1 : 1) * throwR, zLink, 18), P.bar(pinR * 0.85, R * 0.3, 0, (i ? 1 : -1) * throwR, -zLink, 18),
      ]), 'crank');
      this.add(p, P.gear(Rp * 0.205, 16, R * 0.18, Rp * 0.03, pinR).translate(0, 0, zGear), 'gear');
      this.carrier.add(p);
      this.planets.push(p);
      for (const k of [0, 1]) {
        // The link reaches from the planet's crankpin to a pin on the rotor, ahead for one, behind for the other.
        const reach = polar(LEAD, Rq).sub(polar(0, Rp)).length();
        const link = P.rod(reach, pinR * 0.95, pinR * 0.8, R * 0.13).translate(0, 0, k ? -zLink : zLink);
        const mesh = this.add(this.root, link, k ? 'rotorB' : 'rotorA');
        this.links.push({ mesh, rotor: k, planet: i, length: reach });
        const pin = polar((k ? -LEAD : LEAD) + i * 180, Rq);
        this.add(this.rotors[k], P.bar(pinR * 0.8, zLink + R * 0.12, pin.x, pin.y, ((k ? -1 : 1) * (zLink + R * 0.1)) / 2, 18), 'pin');
      }
    }
    const arm = (z: number, hole: number) => {
      const s = new THREE.Shape();
      const w = pinR * 2.1;
      s.absarc(0, Rp, w, 0, Math.PI, false);
      s.lineTo(-Rp * 0.42, 0).lineTo(-w, -Rp);
      s.absarc(0, -Rp, w, Math.PI, Math.PI * 2, false);
      s.lineTo(Rp * 0.42, 0).lineTo(w, Rp);
      if (hole) s.holes.push(new THREE.Path().absarc(0, 0, hole, 0, Math.PI * 2, true));
      return new THREE.ExtrudeGeometry(s, { depth: R * 0.13, bevelSize: R * 0.02, bevelThickness: R * 0.02, bevelSegments: 2 }).translate(0, 0, z - R * 0.065);
    };
    this.add(this.carrier, P.merge([arm(zArm, Rp * 0.25), arm(-zArm, 0)]), 'crank');
    const tail = -zArm - R * 2.2;
    this.add(this.carrier, P.merge([P.bar(Rp * 0.24, R * 2.2, 0, 0, -zArm - R * 1.1), P.gear(free * 0.85, Math.round(free * 100), R * 0.28, 0.03, Rp * 0.2, 5).translate(0, 0, tail)]), 'gear');
    this.root.add(this.carrier);
    this.add(front, P.bar(free * 0.97, R * 0.12, 0, 0, zArm + R * 0.35, 48), 'cover');

    // --- Ports, plugs, pipes ---------------------------------------------------------------------------
    const pipes: P.Geo[] = [];
    const runners: P.Geo[] = [];
    const outer = Rm + R;
    for (const [i, a] of TOROID.exhaust.entries()) {
      const pts = [polar(a, outer - R * 0.25), polar(a, outer + R * 0.6), polar(a - 3, outer + R * 1.3, -R * 0.5), polar(a - 5, outer + R * 1.5, -R * 1.9)];
      this.ports.exhaust.push(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.4));
      const end = pts[3].clone().setZ(tail - R * (tuning.exhaust === 'open' ? 1 : 3));
      pipes.push(P.tube([polar(a, outer + R * 0.02), ...pts.slice(1), end], R * 0.3, 44));
      if (tuning.exhaust !== 'open') pipes.push(new THREE.CapsuleGeometry(R * (tuning.exhaust === 'stock' ? 0.66 : 0.5), R * 2, 6, 24).rotateX(Math.PI / 2).translate(end.x, end.y, end.z + R * 1.8));
      const f = new Flame(R * 0.3);
      f.mesh.position.copy(end);
      this.root.add(f.mesh);
      this.flames.push(f);
      if (turboCount(tuning) > i) for (let k = 0; k < (turboCount(tuning) === 4 ? 2 : 1); k++) {
        const size = R * (turboCount(tuning) === 1 ? 0.75 : 0.58);
        const t = P.turboHousing(size);
        const g = new THREE.Group();
        g.position.copy(polar(a - 5, outer + R * 1.5 + size * 1.5, -R * 1.9 - k * size * 3.6));
        this.add(g, t.cold, 'turboCold');
        this.add(g, t.hot, 'turboHot');
        const w = new THREE.Group();
        this.add(w, t.wheel, 'pin');
        g.add(w);
        this.root.add(g);
        this.wheels.push(w);
      }
    }
    for (const a of TOROID.intake) {
      const long = tuning.intake === 'trumpets' ? 1.5 : 0.8;
      this.ports.intake.push(new THREE.LineCurve3(polar(a, outer + R * (long + 0.3)), polar(a, outer - R * 0.25)));
      runners.push(P.tube([polar(a, outer + R * 0.02), polar(a, outer + R * long)], R * 0.28, 4));
      const bell = new THREE.LatheGeometry([[0.28, 0], [0.31, 0.2], [0.4, 0.36], [0.54, 0.42]].map(([x, y]) => new THREE.Vector2(x * R, y * R)), 28);
      runners.push(bell.translate(0, outer + R * long, 0).rotateZ(-a * RAD));
    }
    this.add(this.root, P.merge(pipes), 'exhaust').userData.whole = true;
    this.add(this.root, P.merge(runners), 'intake').userData.whole = true;
    const seats: P.Geo[] = [];
    const bodies: P.Geo[] = [];
    for (const a of TOROID.plugs) {
      seats.push(P.merge([
        new THREE.CylinderGeometry(R * 0.2, R * 0.2, R * 0.28, 6).translate(0, outer + R * 0.38, 0), new THREE.CylinderGeometry(R * 0.11, R * 0.11, R * 0.4, 14).translate(0, outer + R * 0.12, 0),
        new THREE.CylinderGeometry(R * 0.07, R * 0.07, R * 0.16, 12).translate(0, outer + R * 1.24, 0),
      ]).rotateZ(-a * RAD));
      bodies.push(new THREE.CylinderGeometry(R * 0.1, R * 0.15, R * 0.68, 16).translate(0, outer + R * 0.84, 0).rotateZ(-a * RAD));
      const light = new THREE.PointLight('#ff8a3a', 0, R * 10, 1.6);
      light.position.copy(polar(a, Rm));
      this.root.add(light);
      this.lights.push(light);
    }
    this.add(this.root, P.merge(seats), 'pin').userData.whole = true;
    this.add(this.root, P.merge(bodies), 'ceramic').userData.whole = true;

    // --- Charge in the eight pockets ---------------------------------------------------------------------
    const grid = new THREE.PlaneGeometry(1, Math.PI * 2, 18, 28);
    for (const c of engine.geometry.cylinders) {
      const m = new THREE.Mesh(grid, gasMaterial([Rm, R * 0.96]));
      m.renderOrder = 1;
      m.frustumCulled = false;
      this.root.add(m);
      this.gas.push(m);
      const pocket: FlowPaths & { centre: number; gap: number } = {
        intake: this.ports.intake[0], exhaust: this.ports.exhaust[0], frame: new THREE.Matrix4(), radius: R, centre: 0, gap: 1,
        inside: (ang, r, h, out) => {
          const a = (pocket.centre + (h - 0.5) * pocket.gap * 0.94) * RAD;
          const d = Rm + Math.cos(ang) * r;
          out.set(Math.sin(a) * d, Math.cos(a) * d, Math.sin(ang) * r);
        },
      };
      this.paths[c.index] = pocket;
    }
    this.flow = new Flow(this.paths, R * 0.11);
    this.root.add(this.flow.points);
    this.setMode('cut');
    this.pose(0, 0);
    this.bounds.setFromObject(this.root);
  }

  private add(parent: THREE.Object3D, geo: P.Geo, role: Role): THREE.Mesh {
    const m = new THREE.Mesh(geo);
    m.userData.role = role;
    parent.add(m);
    return m;
  }
  private layer(z: number): THREE.Group {
    const g = new THREE.Group();
    this.root.add(g);
    this.layers.push({ group: g, z });
    return g;
  }

  setMode(mode: ViewMode): void {
    this.mode = mode;
    this.mats.apply(this.root, mode);
    this.setExplode(this.explode);
  }

  /** Slide the layers apart along the shaft. */
  setExplode(e: number): void {
    this.explode = e;
    for (const l of this.layers) l.group.position.z = l.z * e * this.R * 4;
    const whole = e < 0.02;
    this.root.traverse((o) => { if (o.userData.whole) o.visible = whole; });
    for (const l of this.links) l.mesh.visible = whole;
    for (const g of this.gas) g.visible = this.mode !== 'closed';
    this.flow.points.visible = whole && this.mode !== 'closed';
  }
  setPointScale(s: number): void { (this.flow.points.material as THREE.ShaderMaterial).uniforms.scale.value = s; }
  crackle(bank: number, strength: number): void { this.flames[bank]?.fire(strength); }

  pose(dt: number, flowDt: number): void {
    const { engine, amp } = this;
    this.time += dt;
    this.flowTime += flowDt;
    const load = engine.effort;
    const target = engine.running ? load * Math.min(1, engine.rpm / (engine.spec.redline * 0.55)) : 0;
    this.heat += (target - this.heat) * (1 - Math.exp(-dt / (target > this.heat ? 3.5 : 6)));
    this.mats.setHeat(this.heat);
    this.turboAngle += turboStep(engine, dt);
    for (const w of this.wheels) w.rotation.z = -this.turboAngle;

    // A full cycle is half a shaft turn, and half a turn maps the engine onto itself.
    const shaft = engine.angle / 4;
    const swing = amp * Math.sin(engine.angle * RAD);
    const turn = [shaft + swing, shaft + 45 - swing];
    this.rotors.forEach((r, k) => { r.rotation.z = -turn[k] * RAD; });
    this.carrier.rotation.z = -shaft * RAD;
    for (const p of this.planets) p.rotation.z = -4 * shaft * RAD;
    const Rq = this.free * 0.8;
    const e = amp * RAD * Rq;
    for (const l of this.links) {
      const base = shaft + l.planet * 180;
      const side = l.rotor ? -1 : 1;
      // Crankpin in the turning frame of the carrier, then in the world.
      const pinA = polar(base, this.free * 0.5).add(polar(base + engine.angle, e * side));
      const pinB = polar(base + side * (LEAD + swing), Rq);
      const d = pinB.sub(pinA);
      l.mesh.position.copy(pinA);
      l.mesh.rotation.z = -Math.atan2(d.x, d.y);
      l.mesh.scale.y = d.length() / l.length;
    }

    const visible = this.mode !== 'closed'; const whole = this.explode < 0.02;
    for (const [i, light] of this.lights.entries()) if (!visible) this.lights[i] && (light.intensity = 0);
    if (!visible) { for (const f of this.flames) f.update(dt, this.time); return; }
    const { compression } = engine.spec;
    const smallest = toroidGap(compression, 0);
    const bright = [0, 0];
    for (const c of engine.geometry.cylinders) {
      const phase = cyclePhase(engine.angle, c);
      const centre = mod(shaft + 22.5 + 45 * c.index, 360);
      const gap = toroidGap(compression, phase);
      const pocket = this.paths[c.index] as FlowPaths & { centre: number; gap: number };
      pocket.centre = centre;
      pocket.gap = gap;
      const which = centre < 180 ? 0 : 1;
      // Intake runs past the second dead centre, so its port may already lie behind the pocket.
      pocket.intake = this.ports.intake[centre < 135 - 5 || centre >= 315 - 5 ? 1 : 0];
      pocket.exhaust = this.ports.exhaust[which];
      const m = this.gas[c.index];
      m.rotation.z = -centre * RAD;
      m.material.uniforms.span.value = gap * RAD;
      updateGas(m.material, phase, smallest / gap, engine.running ? Math.max(0.18, load) : 0, this.flowTime, 1);
      if (phase < 180 || phase > 700) bright[centre < 180 ? 0 : 1] = Math.max(bright[which], m.material.uniforms.heat.value as number);
      if (whole) this.flow.update(c.index, phase, 0, 1, valveLift(phase, 'intake'), valveLift(phase, 'exhaust'), load, this.flowTime, this.mode === 'xray');
    }
    this.lights.forEach((l, i) => { l.intensity = bright[i] * this.R * this.R * 18; });
    if (whole) this.flow.commit();
    for (const f of this.flames) f.update(dt, this.time);
  }

  dispose(): void { disposeTree(this.root); }
}

/** Angle by which the rotor pins lead or trail the planet cranks. */
const LEAD = 38;
