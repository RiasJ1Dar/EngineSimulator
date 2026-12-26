import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Engine } from '../core/engine';
import { Tuning } from '../core/tuning';
import { isExternal, isJet } from '../core/spec';
import { Materials, Role, ViewMode } from './materials';
import { JetEngine } from '../core/jet';
import { ElectricEngine, InductionEngine } from '../core/electric';
import { GearboxModel } from './gearbox';
import { JetModel } from './jets';
import { EngineModel, EngineView } from './model';
import { CageModel, MotorModel } from './motor';
import { MultiModel } from './multi';
import { AxialModel, SteamModel, StirlingModel } from './slow';
import { ToroidalModel } from './toroidal';
import { WankelModel } from './wankel';

function modelFor(engine: Engine, t: Tuning, m: Materials): EngineView {
  if (engine instanceof JetEngine) return new JetModel(engine, t, m);
  if (engine instanceof InductionEngine) return new CageModel(engine, t, m);
  if (engine instanceof ElectricEngine) return new MotorModel(engine, t, m);
  switch (engine.spec.layout) {
    case 'toroidal': return new ToroidalModel(engine, t, m);
    case 'wankel': return new WankelModel(engine, t, m);
    case 'steam': return new SteamModel(engine, t, m);
    case 'stirling': return new StirlingModel(engine, t, m);
    case 'axial': return new AxialModel(engine, t, m);
    case 'h': case 'u': case 'opposed': case 'deltic': return new MultiModel(engine, t, m);
    default: return new EngineModel(engine, t, m);
  }
}

/** A named part and where it is on the picture, CSS pixels. */
export interface Pointer { key: string; x: number; y: number }
/** What a material role is called in engines whose parts carry no names of their own. */
const PARTS: Record<string, Partial<Record<Role, string>>> = {
  piston: { crank: 'crank', rod: 'rod', piston: 'piston', ring: 'ring', linerCut: 'cylinder', valveIn: 'valveIn', valveEx: 'valveEx', spring: 'spring', cam: 'cam', belt: 'belt', exhaust: 'exhaust', turboHot: 'turbo' },
  wankel: { rotorA: 'rotor', rotorB: 'rotor', linerCut: 'cylinder', exhaust: 'exhaust', turboHot: 'turbo' },
  electric: { linerCut: 'stator', rotorA: 'magnets', rotorB: 'magnets', pin: 'shaft', crank: 'rotorCore' },
  jet: { exhaust: 'nozzle' },
  slow: { crank: 'crank', rod: 'rod', piston: 'piston', linerCut: 'cylinder' },
  toroidal: { linerCut: 'cylinder', exhaust: 'exhaust', intake: 'intake', rotorA: 'rotor', rotorB: 'rotor' },
  axial: { crank: 'swash', piston: 'piston', ring: 'ring', linerCut: 'cylinder', valveIn: 'valveIn', valveEx: 'valveEx', spring: 'spring', exhaust: 'exhaust', intake: 'intake', gear: 'flywheel' },
};

/** Renderer, camera and light around one engine model. */
export class Stage {
  readonly materials = new Materials();
  model: EngineView | null = null;
  private box: GearboxModel | null = null;
  private showBox = false;
  private layout = 'inline';
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 1, 0.1, 400);
  private readonly controls: OrbitControls;
  private readonly key = new THREE.DirectionalLight('#fff4e2', 2.6);
  private readonly floor: THREE.Mesh;
  private mode: ViewMode = 'cut';
  private explode = 0;
  private radius = 5;
  private readonly shake = new THREE.Group();

  constructor(private readonly host: HTMLElement) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    host.append(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextrestored', () => { this.drawn = 0; });
    const pm = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.85;
    pm.dispose();
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.radius = 5;
    this.key.shadow.bias = -0.0008;
    this.key.shadow.normalBias = 0.02;
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.26 }));
    this.floor.receiveShadow = true;
    this.scene.add(this.key, this.key.target, this.floor, this.shake);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.86;
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  /** Swap the model; the view is kept while tuning and reframed for a new engine. */
  show(engine: Engine, tuning: Tuning, reframe: boolean, box = this.showBox): void {
    this.model?.dispose();
    this.model = modelFor(engine, tuning, this.materials);
    this.shake.add(this.model.root);
    this.layout = engine.spec.layout;
    this.setBox(engine, box, reframe);
  }

  /** Put the gearbox on the bench instead of the engine, or back. */
  setBox(engine: Engine, on: boolean, reframe = true): void {
    this.box?.dispose();
    this.box?.root.removeFromParent();
    this.box = null;
    this.showBox = on;
    if (on && engine.drive) {
      this.box = new GearboxModel(engine.drive, engine, this.materials);
      this.shake.add(this.box.root);
    }
    if (this.model) this.model.root.visible = !this.box;
    this.stale = true;
    this.settle(reframe);
  }
  private get subject(): EngineView | null { return this.box ?? this.model; }

  private settle(reframe: boolean): void {
    const it = this.subject;
    if (!it) return;
    it.setMode(this.mode);
    it.setExplode(this.explode);
    const sphere = it.bounds.getBoundingSphere(new THREE.Sphere());
    this.radius = sphere.radius;
    this.floor.position.y = it.bounds.min.y - sphere.radius * 0.06;
    const d = sphere.radius;
    this.key.position.set(d * 1.4, d * 2.6, d * 1.8).add(sphere.center);
    this.key.target.position.copy(sphere.center);
    const cam = this.key.shadow.camera;
    cam.left = cam.bottom = -d * 1.25; cam.right = cam.top = d * 1.25; cam.near = d * 0.4; cam.far = d * 6;
    cam.updateProjectionMatrix();
    this.resize();
    if (reframe) this.frame();
  }

  frame(): void {
    const it = this.subject;
    if (!it) return;
    const { layout } = this;
    const box = it.bounds;
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    // Look at the moving parts rather than at the end of the tailpipe.
    centre.z = box.max.z - Math.min(size.z, size.z * 0.62) / 2;
    const dir = layout === 'radial' || layout === 'toroidal' ? new THREE.Vector3(0.42, 0.2, 1) : layout === 'boxer' ? new THREE.Vector3(0.5, 0.75, 1) : new THREE.Vector3(0.95, 0.38, 0.95);
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const narrow = Math.min(1, this.camera.aspect);
    const { facing } = it;
    if (it.mirror && !facing) dir.x *= it.mirror;
    if (facing) {
      // Fit the whole box into the view, whatever its proportions.
      box.getCenter(centre);
      dir.copy(facing).normalize();
      const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
      const up = dir.clone().cross(right);
      const extent = (a: THREE.Vector3) => (Math.abs(a.x) * size.x + Math.abs(a.y) * size.y + Math.abs(a.z) * size.z) / 2;
      this.place(centre, dir, Math.max(extent(up) * 1.12, (extent(right) * 1.16 * this.margin) / this.camera.aspect), half, extent(dir) * 0.6, narrow);
      return;
    }
    const reach = layout === 'radial' || layout === 'toroidal' ? Math.max(size.x, size.y) * 0.56 : Math.hypot(size.y, size.x * 0.6, size.z * 0.5) * 0.6;
    this.place(centre, dir.normalize(), (reach * this.margin) / narrow, half, size.z * 0.1, narrow);
  }

  private place(centre: THREE.Vector3, dir: THREE.Vector3, reach: number, half: number, near: number, narrow: number): void {
    this.camera.position.copy(centre).addScaledVector(dir, (reach / half + near) * (1 + 0.55 * this.explode));
    // Leave room for the gauges above and the view buttons below.
    this.camera.lookAt(centre);
    const shift = new THREE.Vector3(narrow < 1 ? 0.05 : 0.14, narrow < 1 ? 0.12 : 0.03, 0).multiplyScalar(reach * narrow).applyQuaternion(this.camera.quaternion);
    this.camera.position.add(shift);
    centre.add(shift);
    this.controls.target.copy(centre);
    this.controls.minDistance = reach * 0.5;
    this.controls.maxDistance = reach * 9;
    this.camera.near = reach * 0.05;
    this.camera.far = reach * 80;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  private anchors: { key: string; mesh: THREE.Mesh; at: THREE.Vector3 }[] = [];
  private lastEye = new THREE.Matrix4();
  private stale = true;
  /** Rises whenever the labels need a new arrangement. */
  arrangement = 0;
  /** Parts to name and their places; a moving part takes the end of its line along. */
  pointers(engine: Engine): Pointer[] {
    const it = this.subject;
    if (!it) return [];
    const { clientWidth: w, clientHeight: h } = this.host;
    // While the view is turning the lines just follow; the names are dealt out again once it rests.
    const moved = Math.max(...this.camera.matrixWorld.elements.map((x, i) => Math.abs(x - this.lastEye.elements[i]))) > 0.002 * this.radius;
    this.lastEye.copy(this.camera.matrixWorld);
    if (moved) this.stale = true;
    else if (this.stale) { this.anchor(engine, it, w, h); this.stale = false; this.arrangement++; }
    const p = new THREE.Vector3();
    return this.anchors.map((a) => {
      a.mesh.localToWorld(p.copy(a.at)).project(this.camera);
      return { key: a.key, x: ((p.x + 1) * w) / 2, y: ((1 - p.y) * h) / 2 };
    });
  }

  /** Draws every named part in a flat colour of its own on a small hidden picture, and picks a well visible spot of each. */
  private anchor(engine: Engine, it: EngineView, w: number, h: number): void {
    const { layout } = engine.spec;
    const kind = PARTS[isJet(engine.spec) ? 'jet' : isExternal(engine.spec) ? 'slow' : layout] ?? PARTS.piston;
    const keys: string[] = []; const meshes = new Map<string, THREE.Mesh[]>();
    const restore: (() => void)[] = [];
    const flat = new Map<string, THREE.MeshBasicMaterial>();
    const paint = (key: string) => {
      if (!flat.has(key)) { if (key) keys.push(key); flat.set(key, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(key ? keys.length / 255 : 0, 0, 0), side: THREE.DoubleSide, toneMapped: false, fog: false })); }
      return flat.get(key)!;
    };
    const hide = (o: THREE.Object3D) => { if (o.visible) { o.visible = false; restore.push(() => { o.visible = true; }); } };
    this.scene.traverse((o) => { if (o instanceof THREE.Points || o instanceof THREE.Line || o instanceof THREE.Sprite || o === this.floor) hide(o); });
    it.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.visible) return;
      const key = (o.userData.part as string | undefined) ?? (this.box ? undefined : kind[o.userData.role as Role]) ?? '';
      const m = o.material as THREE.Material;
      // See-through parts hide nothing; in X-ray only what has a name is drawn.
      if (this.mode === 'xray' ? !key : m.transparent && m.opacity < 0.7) { hide(o); return; }
      if (key) meshes.set(key, [...(meshes.get(key) ?? []), o]);
      restore.push(() => { o.material = m; });
      o.material = paint(key);
    });
    const W = Math.max(16, Math.round(w / 2)); const H = Math.max(16, Math.round(h / 2));
    const target = new THREE.WebGLRenderTarget(W, H);
    const pixels = new Uint8Array(W * H * 4);
    const { background } = this.scene;
    const clear = this.renderer.getClearColor(new THREE.Color()); const alpha = this.renderer.getClearAlpha();
    const shadows = this.renderer.shadowMap.autoUpdate;
    this.scene.background = null;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setRenderTarget(target);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.readRenderTargetPixels(target, 0, 0, W, H, pixels);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(clear, alpha);
    this.renderer.shadowMap.autoUpdate = shadows;
    this.scene.background = background;
    restore.forEach((f) => f());
    target.dispose();
    flat.forEach((m) => m.dispose());

    const spots = new Map<string, [number, number][]>();
    for (let y = 2; y < H - 2; y += 2) for (let x = 2; x < W - 2; x += 2) {
      const key = keys[pixels[(y * W + x) * 4] - 1];
      if (key) { const l = spots.get(key); if (l) l.push([x, y]); else spots.set(key, [[x, y]]); }
    }
    const same = (x: number, y: number, id: number) => pixels[(y * W + x) * 4] === id;
    const taken: [number, number][] = [];
    const ray = new THREE.Raycaster();
    this.anchors = [];
    // The parts that show least choose first; everyone keeps away from the spots already taken.
    for (const [key, list] of [...spots].sort((a, b) => a[1].length - b[1].length)) {
      if (list.length < 3) continue;
      const id = keys.indexOf(key) + 1;
      let best: [number, number] = list[0]; let score = -1;
      for (const [x, y] of list) {
        let inside = 0;
        for (let k = -2; k <= 2; k += 2) for (let l = -2; l <= 2; l += 2) if (same(x + k, y + l, id)) inside++;
        const apart = Math.min(W * 0.22, ...taken.map(([u, v]) => Math.hypot(u - x, v - y)));
        const v = inside / 9 + (1.6 * apart) / (W * 0.22) + 0.5 * Math.abs(x / W - 0.5);
        if (v > score) { score = v; best = [x, y]; }
      }
      ray.setFromCamera(new THREE.Vector2(((best[0] + 0.5) / W) * 2 - 1, ((best[1] + 0.5) / H) * 2 - 1), this.camera);
      const hit = ray.intersectObjects(meshes.get(key)!, false)[0];
      if (!hit) continue;
      taken.push(best);
      this.anchors.push({ key, mesh: hit.object as THREE.Mesh, at: hit.object.worldToLocal(hit.point.clone()) });
    }
  }

  /** Extra room at the sides for the names of the parts. */
  margin = 1;

  /** Turns the view by degrees and zooms: the keyboard's answer to dragging. */
  orbit(turn: number, lift: number, zoom = 1): void {
    const { target, minDistance, maxDistance } = this.controls;
    const at = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
    at.theta += (turn * Math.PI) / 180;
    at.phi = Math.min(Math.PI - 0.1, Math.max(0.1, at.phi + (lift * Math.PI) / 180));
    at.radius = Math.min(maxDistance, Math.max(minDistance, at.radius * zoom));
    this.camera.position.setFromSpherical(at).add(target);
    this.controls.update();
  }

  setMode(mode: ViewMode): void {
    this.mode = mode;
    this.stale = true;
    this.floor.visible = mode !== 'xray';
    this.subject?.setMode(mode);
  }
  setExplode(e: number): void {
    // Step back as the parts move apart.
    const away = (x: number) => 1 + 0.55 * x;
    this.camera.position.sub(this.controls.target).multiplyScalar(away(e) / away(this.explode)).add(this.controls.target);
    this.explode = e;
    this.stale = true;
    this.subject?.setExplode(e);
  }

  render(engine: Engine, dt: number, timeScale: number): void {
    this.box?.setPace(timeScale);
    this.subject?.pose(dt, dt * Math.min(1, 0.25 + timeScale * 2) * (timeScale > 0 && engine.rpm > 5 ? 1 : 0.12));
    // The engine rocks on its mounts, hardest at idle.
    const rough = engine.running ? Math.min(1, engine.spec.idle / Math.max(1, engine.rpm)) * 0.0022 + engine.effort * 0.0008 : engine.starting ? 0.004 : 0;
    const t = performance.now() / 1000;
    this.shake.rotation.z = Math.sin(t * 47) * rough * Math.sin(t * 7.3);
    this.shake.position.y = Math.sin(t * 61) * rough * this.radius * 0.12;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
    if (this.subject && [2, 5, 12, 30, 90].includes(++this.drawn) && this.revived < 5 && this.blank()) this.revive();
  }

  private drawn = 0;
  private revived = 0;
  /** Right after drawing: is the middle row of the picture empty, although the engine stands there? */
  private blank(): boolean {
    const gl = this.renderer.getContext();
    if (gl.isContextLost()) return false;
    const w = gl.drawingBufferWidth;
    const row = new Uint8Array(w * 4);
    gl.readPixels(0, gl.drawingBufferHeight >> 1, w, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
    return row.every((x) => x === 0);
  }
  /** An Android WebView can lose the drawing buffer during the long first frame and then shows nothing until it gets a new one. */
  private revive(): void {
    this.revived++;
    const { clientWidth: w, clientHeight: h } = this.host;
    this.renderer.setSize(w, Math.max(1, h - 8));
    this.renderer.setSize(w, h);
    this.renderer.render(this.scene, this.camera);
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    const before = Math.min(1, this.camera.aspect);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // A window that got narrower would cut the engine's sides: step back by as much, keeping the angle the person chose.
    const step = before / Math.min(1, this.camera.aspect);
    if (this.subject && step !== 1) {
      this.controls.minDistance *= step;
      this.controls.maxDistance *= step;
      this.camera.position.sub(this.controls.target).multiplyScalar(step).add(this.controls.target);
      this.controls.update();
    }
    this.subject?.setPointScale((h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360)));
  }
}
