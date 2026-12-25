import * as THREE from 'three';

export type ViewMode = 'cut' | 'xray' | 'glass' | 'closed';
export const VIEW_MODES: ViewMode[] = ['cut', 'xray', 'glass', 'closed'];
export type Role =
  | 'crank' | 'rod' | 'piston' | 'ring' | 'pin' | 'bronze' | 'linerCut' | 'linerFull' | 'head' | 'block' | 'cover'
  | 'valveIn' | 'valveEx' | 'spring' | 'cam' | 'gear' | 'belt' | 'exhaust' | 'intake' | 'turboCold' | 'turboHot' | 'saddle' | 'rotorA' | 'rotorB' | 'ceramic' | 'wood' | 'blade';

export const STROKE_COLORS = { power: '#d9480f', exhaust: '#7d3f8c', intake: '#1393a6', compression: '#2a57c4' } as const;
export const PAINTS = ['#2f6b57', '#a32a22', '#2b4f86', '#d6a11d', '#3a3f42', '#d8d5cb'];

const HIDDEN: Record<ViewMode, Role[]> = {
  cut: ['block', 'cover', 'linerFull'],
  xray: ['linerCut'],
  glass: ['linerCut'],
  closed: ['linerCut', 'linerFull', 'saddle'],
};

/** Edge-lit material: like film, thick edges are bright and faces see-through. */
function film(color: string, power: number, gain: number, base = 0.03): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: new THREE.Color(color) }, power: { value: power }, gain: { value: gain }, base: { value: base } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main(){ vec4 p = modelViewMatrix * vec4(position,1.0); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform vec3 color; uniform float power, gain, base; varying vec3 vN; varying vec3 vV;
      void main(){ float f = 1.0 - abs(dot(normalize(vN), normalize(vV))); float a = base + gain * pow(f, power);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb *= min(a, 1.0) * 0.8;
      }`,
    // Screen blending: overlapping parts add up without burning out to white, and the canvas stays see-through.
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

export class Materials {
  private readonly solid: Record<Role, THREE.Material>;
  private readonly rays: Partial<Record<Role, THREE.Material>>;
  private readonly glass = new THREE.MeshStandardMaterial({
    color: '#bcd6d2', metalness: 0, roughness: 0.08, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide,
  });
  private readonly paint = new THREE.MeshPhysicalMaterial({ color: PAINTS[0], metalness: 0.1, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25 });
  private readonly pipes: THREE.MeshStandardMaterial;
  private readonly hotSnail: THREE.MeshStandardMaterial;
  readonly beltMap: THREE.CanvasTexture;

  constructor() {
    const metal = (color: string, roughness: number, metalness = 1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    this.beltMap = teethTexture();
    this.pipes = metal('#a39a8d', 0.34);
    this.hotSnail = metal('#7a6656', 0.6);
    const cast = metal('#8d9693', 0.55, 0.85);
    this.solid = {
      crank: metal('#a7adaf', 0.3), rod: metal('#7b8386', 0.42), piston: metal('#d4d8d6', 0.32), ring: metal('#4c5254', 0.35),
      pin: metal('#e6e9e8', 0.15), bronze: metal('#c08a45', 0.35), linerCut: metal('#98a19f', 0.4), linerFull: this.glass,
      head: cast, block: this.paint, cover: this.paint,
      valveIn: metal('#6fc3cf', 0.3), valveEx: metal('#c98b5a', 0.35), spring: metal('#2b3032', 0.4), cam: metal('#c5b48a', 0.3),
      gear: metal('#6a7274', 0.4), belt: new THREE.MeshStandardMaterial({ color: '#ffffff', map: this.beltMap, roughness: 0.85, side: THREE.DoubleSide }),
      exhaust: this.pipes, intake: metal('#cfd6d4', 0.28), turboCold: metal('#d3d8d6', 0.36), turboHot: this.hotSnail, saddle: cast,
      rotorA: metal('#c9643c', 0.36), rotorB: metal('#93a9b8', 0.3), ceramic: new THREE.MeshStandardMaterial({ color: '#f2efe6', roughness: 0.3 }),
      wood: new THREE.MeshStandardMaterial({ color: '#8a5a2f', roughness: 0.45 }), blade: metal('#aab6bd', 0.28),
    };
    const bone = film('#9fe6ff', 1.7, 0.75, 0.05);
    const dim = film('#3f9fc0', 2.4, 0.3, 0.008);
    this.rays = {
      crank: bone, rod: film('#d6f5ff', 1.5, 0.85, 0.07), piston: film('#c4efff', 1.8, 0.7, 0.045), ring: bone, pin: bone, bronze: bone,
      linerFull: dim, head: dim, block: dim, cover: dim, saddle: dim, intake: dim, belt: dim, gear: film('#6cc5e2', 2, 0.4, 0.015),
      valveIn: bone, valveEx: bone, spring: bone, cam: bone, turboCold: dim, turboHot: film('#e08a4a', 2, 0.4, 0.01),
      exhaust: film('#c77d4c', 2.2, 0.35, 0.01), linerCut: dim,
      rotorA: film('#ffc7a6', 1.6, 0.75, 0.05), rotorB: film('#c4efff', 1.6, 0.75, 0.05), ceramic: bone, wood: dim, blade: film('#a9dcf0', 1.6, 0.5, 0.02),
    };
  }

  setPaint(color: string): void { this.paint.color.set(color); }
  /** 0..1: how red-hot the exhaust side is. */
  setHeat(h: number): void {
    const glow = Math.max(0, h - 0.25) / 0.75;
    for (const m of [this.pipes, this.hotSnail]) { m.emissive.setRGB(1, 0.16 + glow * 0.14, 0.02); m.emissiveIntensity = glow * glow * 1.6; }
    const ray = this.rays.exhaust as THREE.ShaderMaterial;
    ray.uniforms.gain.value = 0.35 + glow * 0.7;
  }

  apply(root: THREE.Object3D, mode: ViewMode): void {
    root.traverse((o) => {
      const role = o.userData.role as Role | undefined;
      if (!role || !(o instanceof THREE.Mesh)) return;
      o.visible = !HIDDEN[mode].includes(role);
      const casing = role === 'block' || role === 'cover' || role === 'head' || role === 'linerFull';
      o.material = mode === 'xray' ? this.rays[role]! : casing && mode !== 'closed' ? this.glass : this.solid[role];
      o.castShadow = mode !== 'xray' && (mode === 'closed' || !casing);
      o.receiveShadow = o.castShadow;
      o.renderOrder = casing && mode !== 'closed' ? 3 : 0;
    });
  }
}

function teethTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 32;
  const g = c.getContext('2d')!;
  g.fillStyle = '#23282a'; g.fillRect(0, 0, 32, 32);
  g.fillStyle = '#596266'; g.fillRect(4, 0, 12, 32);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
