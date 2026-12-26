/** Common ground of the engines that are not a row of cylinders on one crankshaft. */
import * as THREE from 'three';
import { Engine } from '../core/engine';
import { visualPhase } from '../core/spec';
import { Tuning } from '../core/tuning';
import { Flame, Flow, FlowPaths, gasMaterial, updateGas } from './gas';
import { Materials, Role, ViewMode } from './materials';
import { EngineView, disposeTree, turboShake, turboStep } from './model';
import { carburettor, centrifugal, injector } from './breathing';
import * as P from './parts';

export const { RAD } = P;
export const V3 = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
/** Direction in degrees clockwise from up. */
export const polar = (deg: number, r: number, z = 0): THREE.Vector3 => V3(Math.sin(deg * RAD) * r, Math.cos(deg * RAD) * r, z);
export type GasMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

export abstract class Rig implements EngineView {
  readonly root = new THREE.Group();
  readonly bounds = new THREE.Box3();
  facing = V3(0.95, 0.38, 0.95);
  protected mode: ViewMode = 'cut';
  protected explode = 0;
  protected heat = 0;
  protected time = 0;
  protected flowTime = 0;
  protected flow: Flow | null = null;
  protected readonly flames: Flame[] = [];
  protected readonly gas: THREE.Object3D[] = [];
  protected readonly wheels: THREE.Object3D[] = [];
  private readonly driven: { mesh: THREE.Object3D; ratio: number }[] = [];
  private readonly butterflies: THREE.Object3D[] = [];
  private readonly layers: { group: THREE.Object3D; home: THREE.Vector3; way: THREE.Vector3 }[] = [];
  private spin = 0;

  constructor(protected readonly engine: Engine, protected readonly mats: Materials) {}

  /** Call at the end of the constructor. */
  protected ready(): void {
    this.setMode('cut');
    this.pose(0, 0);
    this.root.updateMatrixWorld(true);
    this.root.traverse((o) => { if (o instanceof THREE.Mesh && o.userData.role && !o.userData.outside) this.bounds.expandByObject(o); });
  }

  protected add(parent: THREE.Object3D, geo: P.Geo, role: Role): THREE.Mesh {
    const m = new THREE.Mesh(geo);
    m.userData.role = role;
    parent.add(m);
    return m;
  }
  /** Only makes sense on the assembled engine: pipes, belts, wires. */
  protected whole(m: THREE.Object3D): void { m.userData.whole = true; }
  /** A group that slides along `way` when the engine is taken apart. */
  protected layer(way: THREE.Vector3, parent: THREE.Object3D = this.root, home = V3(0, 0, 0)): THREE.Group {
    const group = new THREE.Group();
    group.position.copy(home);
    parent.add(group);
    this.layers.push({ group, home, way });
    return group;
  }
  protected chamber(parent: THREE.Object3D, R: number): GasMesh {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.975, R * 0.975, 1, 36, 1), gasMaterial()) as GasMesh;
    m.renderOrder = 1;
    parent.add(m);
    this.gas.push(m);
    return m;
  }
  /** Stretch a chamber between two heights and colour it for the phase; returns the glow. */
  protected fill(m: GasMesh, bottom: number, top: number, R: number, phase: number, squeeze: number): number {
    const h = Math.max(0.001, top - bottom);
    m.scale.y = h;
    m.position.y = (top + bottom) / 2;
    updateGas(m.material, visualPhase(this.engine.spec, phase), squeeze, this.engine.running ? Math.max(0.18, this.engine.effort) : 0, this.flowTime, this.visible ? h / R : Math.min(1.6, h / R));
    return m.material.uniforms.heat.value as number;
  }
  protected addFlow(paths: FlowPaths[], size: number): Flow {
    this.flow = new Flow(paths, size);
    this.root.add(this.flow.points);
    this.gas.push(this.flow.points);
    return this.flow;
  }
  protected outlet(at: THREE.Vector3, radius: number): void {
    const f = new Flame(radius);
    f.mesh.position.copy(at);
    this.root.add(f.mesh);
    this.flames.push(f);
  }
  protected silencer(t: Tuning, R: number, end: THREE.Vector3): P.Geo[] {
    if (t.exhaust === 'open') return [];
    const fat = t.exhaust === 'stock' ? 2.2 : 1.7;
    return [new THREE.CapsuleGeometry(R * fat, R * 9, 6, 24).rotateX(Math.PI / 2).translate(end.x, end.y, end.z + R * 8)];
  }
  protected turbo(size: number, at: THREE.Vector3): void {
    const t = P.turboHousing(size);
    const g = new THREE.Group();
    g.position.copy(at);
    this.add(g, t.cold, 'turboCold');
    this.add(g, t.hot, 'turboHot');
    const w = new THREE.Group();
    this.add(w, t.wheel, 'pin');
    g.add(w);
    this.root.add(g);
    this.whole(g);
    this.wheels.push(w);
  }
  /** Compressor geared to the crank behind the engine, its inlet looking backwards. */
  protected compressor(R: number, at: THREE.Vector3, ratio: number): void {
    const c = centrifugal(R);
    const g = new THREE.Group();
    g.position.copy(at);
    g.rotation.y = Math.PI;
    this.add(g, c.scroll, 'turboCold');
    const w = new THREE.Group();
    this.add(w, c.wheel, 'pin');
    g.add(w);
    this.whole(g);
    this.root.add(g);
    this.driven.push({ mesh: w, ratio });
  }
  /** Carburettor on a flange looking along `up`. */
  protected carb(at: THREE.Vector3, up: THREE.Vector3, B: number, barrels: number, horn: Tuning['intake']): void {
    const c = carburettor(B, barrels, horn);
    const g = new THREE.Group();
    g.position.copy(at);
    g.quaternion.setFromUnitVectors(V3(0, 1, 0), up.clone().normalize());
    this.add(g, c.body, 'turboCold');
    this.add(g, c.brass, 'bronze');
    for (const b of c.barrels) { const p = this.add(g, c.plate.clone(), 'pin'); p.position.copy(b); this.butterflies.push(p); }
    c.plate.dispose();
    this.whole(g);
    this.root.add(g);
  }
  protected injectors(list: [from: THREE.Vector3, to: THREE.Vector3][], r: number): void {
    if (list.length) this.whole(this.add(this.root, P.merge(list.map(([a, b]) => injector(a, b, r))), 'ceramic'));
  }
  protected get visible(): boolean { return this.mode !== 'closed' && this.explode < 0.02; }
  /** The charge and its fire stay in the cylinders even when the engine is taken apart. */
  protected get burning(): boolean { return this.mode !== 'closed'; }

  setMode(mode: ViewMode): void {
    this.mode = mode;
    this.mats.apply(this.root, mode);
    this.setExplode(this.explode);
  }
  setExplode(e: number): void {
    this.explode = e;
    for (const l of this.layers) l.group.position.copy(l.home).addScaledVector(l.way, e);
    this.root.traverse((o) => { if (o.userData.whole) o.visible = e < 0.02; });
    for (const g of this.gas) g.visible = g instanceof THREE.Mesh ? this.burning : this.visible;
  }
  setPointScale(s: number): void { if (this.flow) (this.flow.points.material as THREE.ShaderMaterial).uniforms.scale.value = s; }
  crackle(bank: number, strength: number): void { (this.flames[bank] ?? this.flames[0])?.fire(strength); }

  pose(dt: number, flowDt: number): void {
    const { engine } = this;
    this.time += dt;
    this.flowTime += flowDt;
    const target = engine.running ? engine.effort * Math.min(1, engine.rpm / (engine.spec.redline * 0.55)) : 0;
    this.heat += (target - this.heat) * (1 - Math.exp(-dt / (target > this.heat ? 3.5 : 6)));
    this.mats.setHeat(this.heat);
    this.spin += turboStep(engine, dt);
    for (const w of this.wheels) { w.rotation.z = -this.spin; w.position.z = turboShake(engine) * 0.03; }
    for (const d of this.driven) d.mesh.rotation.z = engine.angle * d.ratio * RAD;
    for (const b of this.butterflies) b.rotation.z = (8 + 80 * Math.min(1, engine.pulling ? 1 : engine.throttle)) * RAD;
    this.move(dt, flowDt);
    for (const f of this.flames) f.update(dt, this.time);
  }
  /** Place the moving parts for the engine's current angle. */
  protected abstract move(dt: number, flowDt: number): void;
  dispose(): void { disposeTree(this.root); }
}

/** Lay a rod of unit length (along +y) between two points. */
export function span(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3): void {
  const d = b.clone().sub(a);
  m.position.copy(a);
  m.scale.y = d.length();
  m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize());
}

/** Box with soft edges, centred. */
export function box(w: number, h: number, d: number, bevel: number): P.Geo {
  const x = w / 2 - bevel; const y = Math.max(0.01, h) / 2 - bevel;
  return P.extrude([[-x, -y], [x, -y], [x, y], [-x, y]].map(([a, b]) => new THREE.Vector2(a, b)), d, bevel);
}
