import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Engine } from '../core/engine';
import { Tuning } from '../core/tuning';
import { Materials, ViewMode } from './materials';
import { JetEngine } from '../core/jet';
import { ElectricEngine } from '../core/electric';
import { JetModel } from './jets';
import { EngineModel, EngineView } from './model';
import { MotorModel } from './motor';
import { MultiModel } from './multi';
import { AxialModel, SteamModel, StirlingModel } from './slow';
import { ToroidalModel } from './toroidal';
import { WankelModel } from './wankel';

function modelFor(engine: Engine, t: Tuning, m: Materials): EngineView {
  if (engine instanceof JetEngine) return new JetModel(engine, t, m);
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

/** Renderer, camera and light around one engine model. */
export class Stage {
  readonly materials = new Materials();
  model: EngineView | null = null;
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
  show(engine: Engine, tuning: Tuning, reframe: boolean): void {
    this.model?.dispose();
    this.model = modelFor(engine, tuning, this.materials);
    this.shake.add(this.model.root);
    this.model.setMode(this.mode);
    this.model.setExplode(this.explode);
    const sphere = this.model.bounds.getBoundingSphere(new THREE.Sphere());
    this.radius = sphere.radius;
    this.floor.position.y = this.model.bounds.min.y - sphere.radius * 0.06;
    const d = sphere.radius;
    this.key.position.set(d * 1.4, d * 2.6, d * 1.8).add(sphere.center);
    this.key.target.position.copy(sphere.center);
    const cam = this.key.shadow.camera;
    cam.left = cam.bottom = -d * 1.25; cam.right = cam.top = d * 1.25; cam.near = d * 0.4; cam.far = d * 6;
    cam.updateProjectionMatrix();
    this.resize();
    if (reframe) this.frame(engine.spec.layout);
  }

  frame(layout = 'inline'): void {
    if (!this.model) return;
    const box = this.model.bounds;
    const centre = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    // Look at the moving parts rather than at the end of the tailpipe.
    centre.z = box.max.z - Math.min(size.z, size.z * 0.62) / 2;
    const dir = layout === 'radial' || layout === 'toroidal' ? new THREE.Vector3(0.42, 0.2, 1) : layout === 'boxer' ? new THREE.Vector3(0.5, 0.75, 1) : new THREE.Vector3(0.95, 0.38, 0.95);
    const half = Math.tan((this.camera.fov * Math.PI) / 360);
    const narrow = Math.min(1, this.camera.aspect);
    const { facing } = this.model;
    if (this.model.mirror && !facing) dir.x *= this.model.mirror;
    if (facing) {
      // Fit the whole box into the view, whatever its proportions.
      box.getCenter(centre);
      dir.copy(facing).normalize();
      const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
      const up = dir.clone().cross(right);
      const extent = (a: THREE.Vector3) => (Math.abs(a.x) * size.x + Math.abs(a.y) * size.y + Math.abs(a.z) * size.z) / 2;
      this.place(centre, dir, Math.max(extent(up) * 1.2, (extent(right) * 1.3) / this.camera.aspect), half, extent(dir) * 0.6, narrow);
      return;
    }
    const reach = layout === 'radial' || layout === 'toroidal' ? Math.max(size.x, size.y) * 0.56 : Math.hypot(size.y, size.x * 0.6, size.z * 0.5) * 0.6;
    this.place(centre, dir.normalize(), reach / narrow, half, size.z * 0.1, narrow);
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
    this.floor.visible = mode !== 'xray';
    this.model?.setMode(mode);
  }
  setExplode(e: number): void {
    // Step back as the parts move apart.
    const away = (x: number) => 1 + 0.55 * x;
    this.camera.position.sub(this.controls.target).multiplyScalar(away(e) / away(this.explode)).add(this.controls.target);
    this.explode = e;
    this.model?.setExplode(e);
  }

  render(engine: Engine, dt: number, timeScale: number): void {
    this.model?.pose(dt, dt * Math.min(1, 0.25 + timeScale * 2) * (timeScale > 0 && engine.rpm > 5 ? 1 : 0.12));
    // The engine rocks on its mounts, hardest at idle.
    const rough = engine.running ? Math.min(1, engine.spec.idle / Math.max(1, engine.rpm)) * 0.0022 + engine.effort * 0.0008 : engine.starting ? 0.004 : 0;
    const t = performance.now() / 1000;
    this.shake.rotation.z = Math.sin(t * 47) * rough * Math.sin(t * 7.3);
    this.shake.position.y = Math.sin(t * 61) * rough * this.radius * 0.12;
    this.controls.update();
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
    if (this.model && step !== 1) {
      this.controls.minDistance *= step;
      this.controls.maxDistance *= step;
      this.camera.position.sub(this.controls.target).multiplyScalar(step).add(this.controls.target);
      this.controls.update();
    }
    this.model?.setPointScale((h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360)));
  }
}
