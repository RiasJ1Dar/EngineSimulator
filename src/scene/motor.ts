/** Permanent-magnet motor: a rotating field drags the rotor's magnets along. */
import * as THREE from 'three';
import { CAGE_POLE_PAIRS, CAGE_SLOTS, ElectricEngine, InductionEngine, POLE_PAIRS, SLOTS } from '../core/electric';
import { Tuning } from '../core/tuning';
import { particles } from './gas';
import { Materials, STROKE_COLORS } from './materials';
import * as P from './parts';
import { RAD, Rig, V3, box, polar } from './rig';

const FROM = 152; const TO = 348; // Degrees clockwise from up where the stator is left standing.
const FIELD = 640;
const PLUS = new THREE.Color(STROKE_COLORS.power);
const MINUS = new THREE.Color(STROKE_COLORS.compression);

/** Tint the copper by the current in it. */
function windings(copper: THREE.MeshStandardMaterial[], now: number[]): void {
  copper.forEach((m, i) => {
    const x = now[i % 3] * (i < 3 ? 1 : -1);
    m.emissive.copy(x > 0 ? PLUS : MINUS);
    m.emissiveIntensity = Math.min(1, Math.abs(x)) * 1.5;
  });
}
/** The turning field in the air gap: north and south poles as coloured sparks. */
function airGap(points: THREE.Points, seeds: Float32Array, gap: number, len: number, at: number, pairs: number, amp: number): void {
  const g = points.geometry.attributes;
  const pos = g.position.array as Float32Array; const col = g.color.array as Float32Array; const alpha = g.alpha.array as Float32Array;
  for (let i = 0; i < FIELD; i++) {
    const deg = seeds[i * 2] * 360;
    const b = Math.cos((deg - at) * pairs * RAD);
    const r = gap * (1 + 0.05 * Math.abs(b));
    pos[i * 3] = Math.sin(deg * RAD) * r; pos[i * 3 + 1] = Math.cos(deg * RAD) * r; pos[i * 3 + 2] = (seeds[i * 2 + 1] - 0.5) * len * 1.02;
    const c = b > 0 ? PLUS : MINUS;
    col[i * 3] = c.r + (1 - c.r) * 0.2; col[i * 3 + 1] = c.g + (1 - c.g) * 0.2; col[i * 3 + 2] = c.b + (1 - c.b) * 0.2;
    alpha[i] = Math.abs(b) ** 1.5 * amp;
  }
  g.position.needsUpdate = g.color.needsUpdate = g.alpha.needsUpdate = true;
}

export class MotorModel extends Rig {
  private readonly rotor = new THREE.Group();
  /** One material per phase and direction of winding, tinted by its current. */
  private readonly copper: THREE.MeshStandardMaterial[];
  private readonly coils: THREE.Mesh[] = [];
  private readonly field: THREE.Points;
  private readonly seeds: Float32Array;
  private readonly gap: number; private readonly len: number;

  constructor(private readonly motor: ElectricEngine, tuning: Tuning, mats: Materials) {
    super(motor, mats);
    this.facing = V3(0.85, 0.4, 0.95);
    const { spec } = motor;
    const R = spec.bore / 200; const L = (this.len = spec.stroke / 100);
    const inner = R * 1.035; const slotR = R * 1.34; const outer = R * 1.62; const shellR = outer * 1.12;
    this.gap = R * 1.018;
    this.copper = Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial({ color: '#c5763c', metalness: 0.85, roughness: 0.35 }));

    // --- Stator: a stack of thin sheets with slots ---------------------------------------------------------
    const pitch = 360 / SLOTS;
    const tooth = (i: number): P.Geo => {
      const a = i * pitch; const h = pitch / 2;
      const p = (deg: number, r: number) => { const v = polar(a + deg, r); return new THREE.Vector2(v.x, v.y); };
      return P.extrude([p(-h * 0.8, inner), p(-h * 0.8, inner * 1.03), p(-h * 0.42, inner * 1.06), p(-h * 0.5, slotR), p(-h, slotR), p(-h, outer), p(0, outer), p(h, outer), p(h, slotR), p(h * 0.5, slotR), p(h * 0.42, inner * 1.06), p(h * 0.8, inner * 1.03), p(h * 0.8, inner)].reverse(), L, 0);
    };
    const all = Array.from({ length: SLOTS }, (_, i) => i);
    const standing = (i: number) => i * pitch > FROM && i * pitch < TO;
    const stator = this.layer(V3(0, 0, -L * 1.5));
    this.add(stator, P.merge(all.filter(standing).map(tooth)), 'linerCut');
    this.add(stator, P.merge(all.map(tooth)), 'linerFull');
    // Winding: two slots per pole and phase, +A −C +B −A +C −B.
    const groups: P.Geo[][] = Array.from({ length: 6 }, () => []);
    const order = [0, 5, 1, 3, 2, 4]; // index = phase + 3 for the returning side
    const mid = (inner * 1.06 + slotR) / 2;
    for (const i of all) {
      const a = (i + 0.5) * pitch; const g = order[Math.floor(i / 2) % 6];
      if (standing(i)) for (const r of [mid - R * 0.066, mid + R * 0.066]) groups[g].push(new THREE.BoxGeometry(R * 0.075, R * 0.115, L * 1.06).translate(0, r, 0).rotateZ(-a * RAD));
      // Hairpin ends arch over to the slot one pole further.
      const b = a + 6 * pitch;
      if (a > FROM && b < TO) for (const s of [1, -1]) {
        const at = (deg: number, r: number, z: number) => polar(deg, r, s * z);
        groups[g].push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([at(a, mid - R * 0.05, L * 0.52), at(a + pitch, mid, L * 0.62), at((a + b) / 2, mid + R * 0.05, L * 0.76), at(b - pitch, mid + R * 0.06, L * 0.62), at(b, mid + R * 0.05, L * 0.52)]), 14, R * 0.028, 6));
      }
    }
    groups.forEach((g, i) => { const m = new THREE.Mesh(P.merge(g), this.copper[i]); m.castShadow = true; stator.add(m); this.coils.push(m); });

    // --- Rotor: V-shaped pairs of magnets buried in steel ----------------------------------------------------
    const body = new THREE.Shape(Array.from({ length: 120 }, (_, i) => { const p = polar(-i * 3, R); return new THREE.Vector2(p.x, p.y); }));
    body.holes.push(new THREE.Path().absarc(0, 0, R * 0.3, 0, Math.PI * 2, true));
    for (let i = 0; i < 8; i++) { const p = polar(i * 45 + 22.5, R * 0.5); body.holes.push(new THREE.Path().absarc(p.x, p.y, R * 0.085, 0, Math.PI * 2, true)); }
    this.add(this.rotor, new THREE.ExtrudeGeometry(body, { depth: L, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -L / 2), 'crank');
    const magnets: P.Geo[][] = [[], []];
    for (let i = 0; i < 2 * POLE_PAIRS; i++) for (const s of [-1, 1])
      magnets[i % 2].push(new THREE.BoxGeometry(R * 0.3, R * 0.07, L * 1.012).rotateZ(s * 0.42).translate(s * R * 0.165, R * 0.83, 0).rotateZ(-i * 45 * RAD));
    this.add(this.rotor, P.merge(magnets[0]), 'rotorA');
    this.add(this.rotor, P.merge(magnets[1]), 'rotorB');
    this.add(this.rotor, P.merge([P.bar(R * 0.3, L * 1.5, 0, 0, 0), P.bar(R * 0.2, L * 2.5, 0, 0, L * 0.25), P.gear(R * 0.27, 22, L * 0.34, R * 0.035, R * 0.1).translate(0, 0, L * 1.33)]), 'pin');
    if (tuning.flywheel === 'stock') this.add(this.rotor, P.merge([-1, 1].map((s) => P.bar(R * 0.9, L * 0.03, 0, 0, s * L * 0.52, 48))), 'gear');
    const slide = this.layer(V3(0, 0, L * 1.8));
    slide.add(this.rotor);

    // --- Housing, bearings, inverter -------------------------------------------------------------------------
    const arc = (r0: number, r1: number, len: number) => P.liner(r0, r1, -len / 2, len / 2, 360 - (TO - FROM), 0).rotateX(Math.PI / 2).rotateZ(-(((FROM + TO) / 2 - 270) * RAD));
    this.add(stator, arc(outer * 1.005, shellR, L * 1.75), 'gear');
    this.add(stator, P.bar(shellR, L * 1.75, 0, 0, 0, 64), 'block');
    this.add(stator, P.merge([...Array(9)].map((_, i) => P.bar(shellR * 1.05, L * 0.05, 0, 0, (i - 4) * L * 0.18, 64))), 'cover');
    for (const s of [1, -1]) {
      const cap = this.layer(V3(0, 0, s > 0 ? L * 3.3 : -L * 2.6));
      this.add(cap, P.merge([P.liner(R * 0.36, shellR, s * L * 0.92, s * L * 0.99, 0.5, 0).rotateX(Math.PI / 2)]), 'head');
      this.add(cap, P.merge([P.liner(R * 0.32, R * 0.36, L * 0.84, L * 0.98, 0.5, 0), P.liner(R * 0.205, R * 0.24, L * 0.84, L * 0.98, 0.5, 0)].map((g) => g.scale(1, s, 1).rotateX(Math.PI / 2))), 'pin');
      this.add(cap, P.merge([...Array(10)].map((_, i) => new THREE.SphereGeometry(R * 0.042, 14, 10).translate(...polar(i * 36, R * 0.28, s * L * 0.91).toArray()))), 'bronze');
    }
    const top = this.layer(V3(-R * 0.4, R * 1.4, 0));
    this.add(top, box(R * 1.7, R * 0.5, L * 1.5, R * 0.05).rotateZ(-20 * RAD).translate(-R * 0.75, shellR + R * 0.28, 0), 'cover');
    this.add(top, P.merge([-1, 0, 1].map((k) => new THREE.BoxGeometry(R * 0.36, R * 0.09, L * 0.3).rotateZ(-20 * RAD).translate(-R * 0.75, shellR + R * 0.3, k * L * 0.42))), 'ring');
    this.add(top, P.merge([-1, 0, 1].map((k) => P.tube([V3(-R * 0.72, shellR + R * 0.2, k * L * 0.42), V3(-R * 0.66, shellR, k * L * 0.3 + L * 0.2), V3(-R * 0.6, slotR * 1.02, k * L * 0.12 + L * 0.72)], R * 0.035, 16))), 'bronze');

    // --- The field in the air gap ------------------------------------------------------------------------------
    this.seeds = Float32Array.from({ length: FIELD * 2 }, () => Math.random());
    this.field = particles(FIELD, R * 0.075);
    this.field.frustumCulled = false;
    this.root.add(this.field);
    this.gas.push(this.field);
    this.ready();
  }
  override setPointScale(s: number): void { (this.field.material as THREE.ShaderMaterial).uniforms.scale.value = s; }
  override setMode(mode: Parameters<Rig['setMode']>[0]): void {
    super.setMode(mode);
    for (const c of this.coils) c.visible = mode !== 'closed';
    for (const m of this.copper) { m.transparent = mode === 'xray'; m.opacity = mode === 'xray' ? 0.75 : 1; m.needsUpdate = true; }
  }

  protected move(): void {
    const { motor, len, gap } = this;
    this.rotor.rotation.z = -motor.angle * RAD;
    windings(this.copper, motor.phases());
    // Under load the field runs ahead of the magnets and pulls them after it.
    const lead = 22 * motor.effort * Math.sign(motor.torque || 1);
    if (this.visible) airGap(this.field, this.seeds, gap, len, motor.angle + lead, POLE_PAIRS, motor.ignition ? 0.25 + 0.75 * motor.effort : 0);
  }
}

const PAINT = new THREE.MeshStandardMaterial({ color: '#1f5fa8', metalness: 0.25, roughness: 0.42, side: THREE.DoubleSide });
/** Squirrel-cage induction motor: laminated core, copper heads, a cage of bars and a fan on the tail. */
export class CageModel extends Rig {
  private readonly rotor = new THREE.Group();
  private readonly copper: THREE.MeshStandardMaterial[];
  private readonly coils: THREE.Mesh[] = [];
  private readonly field: THREE.Points;
  private readonly seeds: Float32Array;
  private readonly gap: number; private readonly len: number;

  constructor(private readonly motor: InductionEngine, tuning: Tuning, mats: Materials) {
    super(motor, mats);
    this.facing = V3(1, 0.42, 0.72);
    const { spec } = motor;
    const R = spec.bore / 200; const L = (this.len = spec.stroke / 100);
    const inner = R * 1.03; const slotR = R * 1.33; const outer = R * 1.72; const shellR = outer * 1.09;
    this.gap = R * 1.015;
    this.copper = Array.from({ length: 6 }, () => new THREE.MeshStandardMaterial({ color: '#c96f35', metalness: 0.85, roughness: 0.34 }));
    const named = (m: THREE.Mesh, key: string) => { m.userData.part = key; return m; };

    // --- Stator ------------------------------------------------------------------------------------------
    const pitch = 360 / CAGE_SLOTS;
    const tooth = (i: number): P.Geo => {
      const a = i * pitch; const h = pitch / 2;
      const p = (deg: number, r: number) => { const v = polar(a + deg, r); return new THREE.Vector2(v.x, v.y); };
      return P.extrude([p(-h * 0.82, inner), p(-h * 0.82, inner * 1.03), p(-h * 0.45, inner * 1.07), p(-h * 0.45, slotR), p(-h, slotR), p(-h, outer), p(0, outer), p(h, outer), p(h, slotR), p(h * 0.45, slotR), p(h * 0.45, inner * 1.07), p(h * 0.82, inner * 1.03), p(h * 0.82, inner)].reverse(), L, 0);
    };
    const all = Array.from({ length: CAGE_SLOTS }, (_, i) => i);
    const standing = (i: number) => i * pitch > FROM && i * pitch < TO;
    const stator = this.layer(V3(0, 0, -L * 1.4));
    named(this.add(stator, P.merge(all.filter(standing).map(tooth)), 'linerCut'), 'stator');
    this.add(stator, P.merge(all.map(tooth)), 'linerFull');
    const groups: P.Geo[][] = Array.from({ length: 6 }, () => []);
    const order = [0, 5, 1, 3, 2, 4];
    const mid = (inner * 1.07 + slotR) / 2;
    for (const i of all) {
      const a = (i + 0.5) * pitch; const g = order[Math.floor(i / 3) % 6];
      if (standing(i)) for (const [dr, da] of [[-0.07, -1], [-0.07, 1], [0, -1], [0, 1], [0.07, -1], [0.07, 1]]) groups[g].push(P.bar(R * 0.033, L * 1.04, ...(polar(a + da * pitch * 0.13, mid + R * dr).toArray().slice(0, 2) as [number, number]), 0, 8));
      // Round-wire heads: fat bundles arching to a slot most of a pole away.
      const b = a + 8 * pitch;
      if (a > FROM && b < TO) for (const s of [1, -1]) {
        const at = (deg: number, r: number, z: number) => polar(deg, r, s * z);
        const lift = (i % 3) * R * 0.09;
        for (const o of [-1, 1]) groups[g].push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([at(a, mid + o * R * 0.05, L * 0.5), at(a + pitch * 1.2, mid + R * 0.05 + lift, L * 0.64), at((a + b) / 2, mid + R * 0.12 + lift + o * R * 0.05, L * 0.74 + o * R * 0.04), at(b - pitch * 1.2, mid + R * 0.05 + lift, L * 0.64), at(b, mid + o * R * 0.05, L * 0.5)]), 16, R * 0.052, 7));
      }
    }
    groups.forEach((g, i) => { const m = named(new THREE.Mesh(P.merge(g), this.copper[i]), 'winding'); m.castShadow = true; stator.add(m); this.coils.push(m); });

    // --- Rotor: skewed bars between two rings --------------------------------------------------------------
    const bars = 28;
    named(this.add(this.rotor, P.bar(R * 0.965, L, 0, 0, 0, 72), 'crank'), 'rotorCore');
    named(this.add(this.rotor, P.merge([
      ...[...Array(bars)].map((_, i) => new THREE.BoxGeometry(R * 0.075, R * 0.07, L * 1.03).rotateY(0.09).translate(0, R * 0.955, 0).rotateZ((i / bars) * Math.PI * 2)),
      ...[-1, 1].flatMap((s) => [P.liner(R * 0.6, R * 0.985, s * L * 0.55 - R * 0.07, s * L * 0.55 + R * 0.07, 0.5, 0).rotateX(Math.PI / 2), ...[...Array(8)].map((_, i) => new THREE.BoxGeometry(R * 0.04, R * 0.26, R * 0.16).translate(0, R * 0.8, s * (L * 0.55 + R * 0.14)).rotateZ(i * 45 * RAD))]),
    ]), 'intake'), 'cage');
    named(this.add(this.rotor, P.merge([P.bar(R * 0.26, L * 2, 0, 0, 0), P.bar(R * 0.2, L * 3, 0, 0, L * 0.12), new THREE.BoxGeometry(R * 0.09, R * 0.09, L * 0.3).translate(0, R * 0.2, L * 1.42)]), 'pin'), 'shaft');
    named(this.add(this.rotor, P.merge([P.bar(R * 0.34, L * 0.22, 0, 0, -L * 1.26), ...[...Array(8)].map((_, i) => new THREE.BoxGeometry(R * 0.05, R * 1.1, L * 0.2).rotateY(0.12).translate(0, R * 0.85, -L * 1.26).rotateZ(i * 45 * RAD))]), 'ring'), 'fan');
    if (tuning.flywheel === 'stock') this.add(this.rotor, P.bar(R * 0.5, L * 0.04, 0, 0, L * 0.7, 40), 'gear');
    const slide = this.layer(V3(0, 0, L * 1.9));
    slide.add(this.rotor);

    // --- Ribbed housing, shields, cowl ------------------------------------------------------------------------
    const arc = (r0: number, r1: number, len: number, z = 0) => P.liner(r0, r1, z - len / 2, z + len / 2, 360 - (TO - FROM), 0).rotateX(Math.PI / 2).rotateZ(-(((FROM + TO) / 2 - 270) * RAD));
    const long = L * 1.86;
    const rib = (deg: number) => new THREE.BoxGeometry(R * 0.04, R * 0.2, long).translate(0, shellR + R * 0.09, 0).rotateZ(-deg * RAD);
    named(this.add(stator, P.merge([arc(outer * 1.002, shellR, long), ...[...Array(40)].map((_, i) => i * 9).filter((d) => d > FROM + 4 && d < TO - 4 && Math.abs(d - 180) > 20).map(rib)]), 'saddle'), 'housing');
    this.add(stator, P.bar(shellR, long, 0, 0, 0, 72), 'block');
    this.add(stator, P.merge([...Array(40)].map((_, i) => i * 9).filter((d) => Math.abs(d - 180) > 20 && d > 24 && d < 336).map(rib)), 'cover');
    this.add(stator, P.merge([-1, 1].flatMap((x) => [box(R * 0.5, R * 0.2, L * 1.5, R * 0.03).translate(x * R * 1.15, -shellR - R * 0.32, 0), box(R * 0.14, R * 0.75, L * 1.3, R * 0.02).rotateZ(x * 0.35).translate(x * R * 1.0, -shellR * 0.98, 0)])), 'saddle');
    for (const s of [1, -1]) {
      const cap = this.layer(V3(0, 0, s > 0 ? L * 3.4 : -L * 2.4));
      this.add(cap, P.merge([P.liner(R * 0.42, shellR * 1.03, s * L * 0.99 - L * 0.04, s * L * 0.99 + L * 0.04, 0.5, 0).rotateX(Math.PI / 2)]), 'head');
      named(this.add(cap, P.merge([P.liner(R * 0.38, R * 0.44, L * 0.86, L * 1.0, 0.5, 0), P.liner(R * 0.262, R * 0.3, L * 0.86, L * 1.0, 0.5, 0)].map((g) => g.scale(1, s, 1).rotateX(Math.PI / 2))), 'pin'), 'bearing');
      this.add(cap, P.merge([...Array(9)].map((_, i) => new THREE.SphereGeometry(R * 0.05, 14, 10).translate(...polar(i * 40, R * 0.34, s * L * 0.93).toArray()))), 'bronze');
    }
    const cowl = this.layer(V3(0, 0, -L * 3.6));
    this.add(cowl, P.merge([P.bar(shellR * 1.09, L * 0.52, 0, 0, -L * 1.3, 64)]), 'cover');
    const top = this.layer(V3(-R * 0.4, R * 1.4, 0));
    named(this.add(top, box(R * 0.95, R * 0.5, R * 1.0, R * 0.05).rotateZ(-18 * RAD).translate(-R * 0.62, shellR + R * 0.2, L * 0.2), 'saddle'), 'terminal');

    this.seeds = Float32Array.from({ length: FIELD * 2 }, () => Math.random());
    this.field = particles(FIELD, R * 0.075);
    this.field.frustumCulled = false;
    this.root.add(this.field);
    this.gas.push(this.field);
    this.ready();
  }
  override setPointScale(s: number): void { (this.field.material as THREE.ShaderMaterial).uniforms.scale.value = s; }
  override setMode(mode: Parameters<Rig['setMode']>[0]): void {
    super.setMode(mode);
    for (const c of this.coils) c.visible = mode !== 'closed';
    for (const m of this.copper) { m.transparent = mode === 'xray'; m.opacity = mode === 'xray' ? 0.75 : 1; m.needsUpdate = true; }
    // Factory blue, the colour such motors wear almost everywhere.
    if (mode !== 'xray') this.root.traverse((o) => { if (o instanceof THREE.Mesh && (o.userData.role === 'saddle' || (mode === 'closed' && ['block', 'cover'].includes(o.userData.role)))) o.material = PAINT; });
  }
  protected move(): void {
    const { motor } = this;
    this.rotor.rotation.z = -motor.angle * RAD;
    windings(this.copper, motor.phases());
    if (this.visible) airGap(this.field, this.seeds, this.gap, this.len, motor.fieldAngle, CAGE_POLE_PAIRS, motor.ignition && motor.field > 1 ? 0.3 + 0.7 * motor.effort : 0);
  }
}
