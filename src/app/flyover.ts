// Main page backdrop: a drone flying along a freeway facing downtown Los Angeles.
//
// Everything is generated in code (no downloaded models or textures):
//  - Noise displacement: rolling terrain from fractal value noise, flattened along the roads;
//    tree canopies are noise-displaced spheres.
//  - Procedural modelling: cars are extruded side profiles of today's common body styles
//    (crossover SUV, sedan, EV fastback, pickup) with glass, roofs and five-spoke wheels;
//    ramps are ribbons swept along curves; buildings get generated window textures.
//  - PBR: physically based materials (clear-coated metallic paint, glass, rubber, alloy,
//    asphalt with a generated roughness map) lit by an environment map of the real sky.
//  - Shadow mapping: soft shadows from the sun (or moon) that follow the camera.
//  - Volumetric light: sun shafts (screen-space god rays, occluded by the scene) by day;
//    light cones under streetlamps and in front of headlights at dusk and night.
//  - Emissive lighting: LED light bars, lamp heads, sign faces and lit windows, with bloom.
// The sky and sun position match the real sun where you last were (sun.ts).
// Loaded on demand, paused while hidden, a still frame under Reduce Motion, and it lowers its
// own resolution if the phone can't keep up.
import {
  ACESFilmicToneMapping, AdditiveBlending, BackSide, BoxGeometry, BufferGeometry, CanvasTexture,
  CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DirectionalLight, DoubleSide, ExtrudeGeometry,
  Float32BufferAttribute, Fog, HemisphereLight, IcosahedronGeometry, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, PCFSoftShadowMap,
  PerspectiveCamera, PlaneGeometry, PMREMGenerator, Quaternion, RepeatWrapping, Scene, ShaderMaterial,
  Shape, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderTarget, WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { skyColors, sunPosition } from './sun';

const HALF = 420;
const NORTH = -780, LENGTH = HALF - NORTH, MID = (HALF + NORTH) / 2;
const DECK = 7; // overpass deck height
const LOOP_SECONDS = 60; // one full drone loop

// ---- noise --------------------------------------------------------------------------------
function hash2(x: number, y: number) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** Fractal noise, 0–1. */
function fbm(x: number, y: number, octaves = 5) {
  let sum = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < octaves; i++) { sum += valueNoise(x * f, y * f) * amp; norm += amp; amp *= 0.5; f *= 2.03; }
  return sum / norm;
}
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }

// ---- procedural geometry ------------------------------------------------------------------
/** A thick strip swept along a 3D curve: ramps. */
function ribbon(curve: CatmullRomCurve3, width: number, depth: number, segs: number): BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const up = new Vector3(0, 1, 0), len = curve.getLength();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, p = curve.getPointAt(t), tan = curve.getTangentAt(t);
    const side = new Vector3().crossVectors(tan, up).normalize().multiplyScalar(width / 2);
    const l = p.clone().add(side), r = p.clone().sub(side);
    pos.push(l.x, l.y, l.z, r.x, r.y, r.z, l.x, l.y - depth, l.z, r.x, r.y - depth, r.z);
    const v = (t * len) / 8;
    uv.push(0, v, 1, v, 0, v, 1, v);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = a + 4;
    idx.push(a, b, a + 1, a + 1, b, b + 1, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2, a, a + 2, b, a + 2, b + 2, b, a + 1, b + 1, a + 3, a + 3, b + 1, b + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

type P = [number, number];
interface CarStyle {
  name: string; L: number; W: number; r: number; wheels: [number, number];
  top: P[]; // outline over the top, rear bottom → front bottom (x from the rear bumper, y up)
  glass: P[]; // greenhouse, rear → front, along the belt line
  headY: number; tailY: number; weight: number;
}
// Proportions of common body styles on the road today. Generic shapes: no makes or badges.
export const STYLES: CarStyle[] = [
  { name: 'crossover SUV', L: 4.6, W: 1.88, r: 0.37, wheels: [0.95, 3.62], weight: 4,
    top: [[0.04, 0.37], [0.0, 0.9], [0.08, 1.06], [1.6, 1.08], [3.2, 1.09], [3.5, 1.05], [4.3, 0.98], [4.56, 0.84], [4.6, 0.55], [4.52, 0.37]],
    glass: [[0.14, 1.06], [0.22, 1.48], [0.46, 1.64], [1.6, 1.68], [2.55, 1.67], [2.8, 1.6], [3.32, 1.08]], headY: 0.88, tailY: 1.0 },
  { name: 'sedan', L: 4.85, W: 1.84, r: 0.34, wheels: [0.98, 3.83], weight: 3,
    top: [[0.03, 0.34], [0.0, 0.74], [0.08, 0.96], [0.9, 1.0], [2.2, 1.0], [3.25, 0.99], [3.5, 0.95], [4.45, 0.85], [4.81, 0.7], [4.85, 0.47], [4.76, 0.34]],
    glass: [[0.86, 1.0], [1.4, 1.34], [1.95, 1.44], [2.7, 1.43], [3.0, 1.36], [3.5, 0.99]], headY: 0.78, tailY: 0.9 },
  { name: 'EV fastback', L: 4.72, W: 1.86, r: 0.35, wheels: [0.92, 3.8], weight: 3,
    top: [[0.03, 0.35], [0.0, 0.8], [0.06, 1.0], [0.4, 1.03], [2.0, 1.02], [3.3, 0.98], [4.35, 0.82], [4.68, 0.64], [4.72, 0.46], [4.62, 0.35]],
    glass: [[0.36, 1.03], [1.2, 1.34], [2.0, 1.44], [2.55, 1.43], [2.95, 1.33], [3.42, 0.98]], headY: 0.76, tailY: 0.95 },
  { name: 'pickup', L: 5.85, W: 2.02, r: 0.42, wheels: [1.25, 4.9], weight: 2,
    top: [[0.02, 0.42], [0.0, 1.22], [1.2, 1.24], [2.3, 1.24], [2.34, 1.32], [3.2, 1.33], [4.1, 1.32], [5.5, 1.27], [5.8, 1.16], [5.85, 0.62], [5.74, 0.42]],
    glass: [[2.36, 1.32], [2.44, 1.8], [2.6, 1.94], [3.4, 1.95], [3.6, 1.9], [4.15, 1.32]], headY: 1.05, tailY: 1.05 },
];

function extrudeProfile(points: P[], depth: number, bevel: number): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(points[0]![0], points[0]![1]);
  s.splineThru(points.slice(1).map(([x, y]) => new Vector2(x, y)));
  s.closePath();
  return new ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 10, steps: 1 });
}

/** Body (with wheel arches), glass greenhouse and painted roof for one body style. */
export function carGeometries(st: CarStyle) {
  const s = new Shape();
  s.moveTo(st.top[0]![0], st.top[0]![1]);
  s.splineThru(st.top.slice(1).map(([x, y]) => new Vector2(x, y)));
  const R = st.r + 0.07;
  for (const wx of [...st.wheels].sort((a, b) => b - a)) { s.lineTo(wx + R, st.r); s.absarc(wx, st.r, R, 0, Math.PI, false); }
  s.closePath();
  // A deep rounded bevel gives the shoulders and sills their curve (tumblehome).
  const bodyW = st.W - 0.4;
  const body = new ExtrudeGeometry(s, { depth: bodyW, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.1, bevelSegments: 6, curveSegments: 16, steps: 1 });
  const glassW = st.W * 0.84;
  const glass = extrudeProfile(st.glass, glassW, 0.06);
  const maxY = Math.max(...st.glass.map((p) => p[1]));
  const roofTop = st.glass.filter((p) => p[1] > maxY - 0.1);
  const roofPts: P[] = [...roofTop.map(([x, y]) => [x, y + 0.025] as P), ...[...roofTop].reverse().map(([x, y]) => [x, y - 0.04] as P)];
  const roof = extrudeProfile(roofPts, glassW + 0.04, 0.03);
  const place = (g: BufferGeometry, w: number) => g.translate(-st.L / 2, 0, -w / 2).rotateY(-Math.PI / 2);
  return { body: place(body, bodyW), glass: place(glass, glassW), roof: place(roof, glassW + 0.04) };
}

/** A five-spoke alloy wheel of radius 1, axis along x (scaled per car). */
export function rimGeometry() {
  const parts: BufferGeometry[] = [];
  parts.push(new CylinderGeometry(0.66, 0.66, 0.05, 24, 1, true).rotateZ(Math.PI / 2)); // barrel lip
  parts.push(new CylinderGeometry(0.16, 0.16, 0.12, 12).rotateZ(Math.PI / 2)); // hub
  for (let i = 0; i < 5; i++) parts.push(new BoxGeometry(0.06, 0.55, 0.2).translate(0, 0.33, 0).rotateX((i / 5) * Math.PI * 2));
  return mergeGeometries(parts.map((g) => (g.index ? g.toNonIndexed() : g)))!;
}

/** Canopy: an icosphere pushed in and out by noise. */
function canopyGeometry(seed: number) {
  const g = new IcosahedronGeometry(2.6, 2);
  const p = g.getAttribute('position'), v = new Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = fbm(v.x * 0.6 + seed * 13.1, v.y * 0.6 + v.z * 0.45 + seed * 7.7, 3);
    v.multiplyScalar(0.54 + n * 0.91);
    v.y *= 0.83;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

// ---- procedural textures ------------------------------------------------------------------
function canvasTex(w: number, h: number, draw: (x: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new CanvasTexture(c); if (srgb) t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = 8;
  return t;
}
/** Asphalt: speckled aggregate and tyre wear, plus a matching roughness map. */
function asphaltTextures(night: boolean) {
  const base = night ? 58 : 78, rand = rng(11);
  const color = canvasTex(256, 256, (x) => {
    x.fillStyle = `rgb(${base},${base + 2},${base + 6})`; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 9000; i++) { const v = base + (rand() - 0.5) * 46; x.fillStyle = `rgb(${v},${v},${v + 3})`; x.fillRect(rand() * 256, rand() * 256, 1 + rand() * 1.5, 1 + rand() * 1.5); }
    for (const lane of [-11.2,-7.4,-3.6,3.6,7.4,11.2]) for (const wheel of [-0.8,0.8]) {
      const center = 128 + (lane + wheel)*8;
      const wear = x.createLinearGradient(center-6,0,center+6,0);
      wear.addColorStop(0,'#10121500'); wear.addColorStop(0.5,'#10121544'); wear.addColorStop(1,'#10121500');
      x.fillStyle = wear; x.fillRect(center-6,0,12,256);
    }
    x.fillStyle = '#15171955'; x.fillRect(0,0,256,1);
  });
  const rough = canvasTex(256, 256, (x) => {
    x.fillStyle = '#d8d8d8'; x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6000; i++) { const v = 150 + rand() * 105; x.fillStyle = `rgb(${v},${v},${v})`; x.fillRect(rand() * 256, rand() * 256, 1.5, 1.5); }
  }, false);
  return { color, rough };
}
/** Facade with windows; an emissive version lights a random share of them at night. */
function windowTextures(night: boolean) {
  const draw = (lit: boolean) => (x: CanvasRenderingContext2D) => {
    const rand = rng(23);
    x.fillStyle = lit ? '#000' : '#cfd3d8'; x.fillRect(0, 0, 256, 512);
    for (let r = 0; r < 24; r++) for (let c = 0; c < 8; c++) {
      const on = rand() < 0.26, warm = rand() < 0.5;
      x.fillStyle = lit ? (on ? (warm ? '#ffc381' : '#bbdeff') : '#000') : ['#6e8499', '#879aab', '#5c7083', '#99a9b7'][Math.floor(rand()*4)]!;
      x.fillRect(2 + c * 32, 3 + r * 21, 29, 16);
    }
  };
  return { map: canvasTex(256, 512, draw(false)), emissive: night ? canvasTex(256, 512, draw(true)) : null };
}
function signTexture(lines: string[], arrow: 'up' | 'upright') {
  return canvasTex(512, 220, (x) => {
    x.fillStyle = '#0b6b3a'; x.fillRect(0, 0, 512, 220);
    x.strokeStyle = '#fff'; x.lineWidth = 8; x.beginPath(); x.roundRect(10, 10, 492, 200, 18); x.stroke();
    x.fillStyle = '#fff'; x.font = 'bold 50px system-ui, sans-serif'; x.textBaseline = 'middle';
    lines.forEach((t, i) => x.fillText(t, 40, 72 + i * 68));
    x.save(); x.translate(430, 110); x.rotate(arrow === 'up' ? 0 : Math.PI / 4);
    x.beginPath(); x.moveTo(0, -60); x.lineTo(34, -18); x.lineTo(12, -18); x.lineTo(12, 55); x.lineTo(-12, 55); x.lineTo(-12, -18); x.lineTo(-34, -18); x.closePath(); x.fill();
    x.restore();
  });
}

// ---- volumetric light ---------------------------------------------------------------------
/** An additive light cone: bright at the source, fading with distance and at grazing edges. */
function beamMaterial(color: string, intensity: number) {
  return new ShaderMaterial({
    uniforms: { color: { value: new Color(color) }, intensity: { value: intensity } },
    vertexShader: `
      varying float vAlong; varying vec3 vN; varying vec3 vView;
      void main() {
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = modelMatrix * instanceMatrix;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vAlong = uv.y;
        vN = normalize(mat3(m) * normal);
        vView = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 color; uniform float intensity;
      varying float vAlong; varying vec3 vN; varying vec3 vView;
      void main() {
        float fade = pow(vAlong, 1.8);
        float edge = pow(abs(dot(normalize(vN), normalize(vView))), 1.6);
        gl_FragColor = vec4(color * intensity * fade * edge, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
  });
}

/** Screen-space sun shafts: blur the sun's glow (with the scene blacked out) towards the sun. */
const RaysShader = {
  uniforms: { tDiffuse: { value: null }, tOcc: { value: null }, sun: { value: new Vector2(0.5, 0.5) }, color: { value: new Color('#fff') }, strength: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform sampler2D tOcc; uniform vec2 sun; uniform vec3 color; uniform float strength;
    varying vec2 vUv;
    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (strength <= 0.0) { gl_FragColor = base; return; }
      vec2 d = (vUv - sun) * (0.9 / 48.0);
      vec2 p = vUv; float decay = 1.0, acc = 0.0;
      for (int i = 0; i < 48; i++) { p -= d; acc += texture2D(tOcc, p).r * decay; decay *= 0.965; }
      gl_FragColor = base + vec4(color * acc * strength / 48.0, 0.0);
    }`,
};

// ---- the scene ----------------------------------------------------------------------------
export interface Flyover { setActive(on: boolean): void; destroy(): void; /** testing: jump to a point in the loop (0–1) */ seek(u: number): void }

export function mountFlyover(host: HTMLElement, opts: { dark: boolean; at: [number, number] | null; still: boolean; when?: Date }): Flyover | null {
  let renderer: WebGLRenderer;
  try { renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch { return null; }
  let pixelRatio = Math.min(devicePixelRatio, 1.75);
  renderer.setPixelRatio(pixelRatio);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  host.append(renderer.domElement);

  // ---- time of day
  const sun = opts.at ? sunPosition(opts.when ?? new Date(), opts.at[1], opts.at[0]) : null;
  const elevation = sun ? sun.elevation : opts.dark ? -20 : 32;
  const azimuth = sun?.azimuth ?? 215;
  const sky = skyColors(elevation, sun?.morning ?? false);
  const night = elevation < -4, dusk = !night && elevation < 8;
  const lampsOn = night || elevation < 3;
  renderer.toneMappingExposure = night ? 1.25 : dusk ? 0.95 : 0.9;
  const elR = (Math.max(elevation, 0.5) * Math.PI) / 180, azR = (azimuth * Math.PI) / 180;
  const sunDir = new Vector3(Math.sin(azR) * Math.cos(elR), Math.sin(elR), -Math.cos(azR) * Math.cos(elR)).normalize();
  // At night the shadows come from a high moon instead.
  const lightDir = night ? new Vector3(-0.35, 0.8, 0.45).normalize() : sunDir.clone().setY(Math.max(sunDir.y, 0.12)).normalize();

  const scene = new Scene();
  const fogColor = new Color(sky.horizon).lerp(new Color(sky.sky), 0.35);
  if (night) fogColor.lerp(new Color('#121a2b'), 0.55); // dark haze: bloom makes anything brighter glow grey
  scene.background = fogColor;
  scene.fog = new Fog(fogColor, 100, night ? 1980 : 2130);

  // Sky dome (also the source of reflections), with a sun disc
  const skyDome = () => {
    const g = new SphereGeometry(1000, 48, 24);
    const top = new Color(sky.top), mid = new Color(sky.sky), hor = new Color(sky.horizon), cols: number[] = [];
    const pa = g.getAttribute('position');
    for (let i = 0; i < pa.count; i++) {
      const y = pa.getY(i) / 1000;
      const c = y < 0 ? fogColor.clone() : y < 0.16 ? hor.clone().lerp(mid, y / 0.16) : mid.clone().lerp(top, (y - 0.16) / 0.84);
      cols.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new Float32BufferAttribute(cols, 3));
    return new Mesh(g, new MeshBasicMaterial({ vertexColors: true, side: BackSide, fog: false, depthWrite: false }));
  };
  const sunColor = new Color(dusk ? sky.horizon : '#fff3dc').lerp(new Color('#ffffff'), dusk ? 0.25 : 0);
  const sunUp = elevation > -2;
  const sunDisc = new Mesh(new SphereGeometry(22, 16, 8), new MeshBasicMaterial({ color: sunColor.clone().multiplyScalar(6), fog: false }));
  sunDisc.position.copy(sunDir).multiplyScalar(900);
  const dome = skyDome();
  scene.add(dome);
  if (sunUp) scene.add(sunDisc);

  // Environment map for PBR reflections, from the same sky
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new Scene(); envScene.add(skyDome());
  if (sunUp) envScene.add(sunDisc.clone());
  const envRT = pmrem.fromScene(envScene, 0.03);
  scene.environment = envRT.texture;
  scene.environmentIntensity = night ? 0.35 : dusk ? 0.8 : 1.0;

  scene.add(new HemisphereLight(new Color(sky.sky), new Color(night ? '#1b2230' : '#59603f'), night ? 0.9 : 0.55));
  const light = new DirectionalLight(night ? new Color('#a8bbff') : sunColor, night ? 0.9 : dusk ? 2.4 : 3.2);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 700 });
  light.shadow.bias = -0.0004; light.shadow.normalBias = 0.04;
  scene.add(light, light.target);

  // ---- materials (PBR)
  const asph = asphaltTextures(night);
  const asphalt = (rx: number, ry: number) => {
    const c = asph.color.clone(), r = asph.rough.clone(); c.repeat.set(rx, ry); r.repeat.set(rx, ry); c.needsUpdate = r.needsUpdate = true;
    return new MeshStandardMaterial({ map: c, roughnessMap: r, roughness: 1, metalness: 0 });
  };
  const concrete = new MeshStandardMaterial({ color: night ? '#9aa0a8' : '#c9ccd0', roughness: 0.85, metalness: 0 });
  const steel = new MeshStandardMaterial({ color: '#8e959d', roughness: 0.45, metalness: 0.85 });
  const paint = new MeshStandardMaterial({ color: '#f2f2ee', roughness: 0.6 });
  const yellow = new MeshStandardMaterial({ color: '#f0c234', roughness: 0.6 });

  // ---- terrain: noise displaced, flattened along the roads
  const ramps = [1, -1].flatMap((sx) => [1, -1].map((sz) => new CatmullRomCurve3([
    new Vector3(sx * 13.5, 0.06, sz * 100), new Vector3(sx * 19, 1.2, sz * 64), new Vector3(sx * 32, 3.8, sz * 36),
    new Vector3(sx * 50, 6.3, sz * 15), new Vector3(sx * 74, DECK + 0.02, sz * 4.5),
  ])));
  const rampPts = ramps.flatMap((c) => c.getSpacedPoints(24));
  const roadDist = (x: number, z: number) => {
    let d = Math.min(Math.abs(x) - 18, Math.abs(z) - 10);
    if (Math.abs(x) < 90 && Math.abs(z) < 115) for (const p of rampPts) d = Math.min(d, Math.hypot(p.x - x, p.z - z) - 5);
    return d;
  };
  const height = (x: number, z: number) => {
    const n = fbm(x * 0.0042 + 17, z * 0.0042 - 9);
    const ridges = 1 - Math.abs(fbm(x * 0.009, z * 0.009, 4) * 2 - 1);
    const h = Math.max(-1.5, (n - 0.42) * 70 + ridges * 9);
    const foothills = smooth(970, 1340, -z) * (65 + h * 5);
    return foothills + h * smooth(490, 710, Math.abs(x)) - 0.06;
  };
  {
    const SIZE = 3200, SEG = 210;
    const g = new PlaneGeometry(SIZE, SIZE, SEG, SEG).rotateX(-Math.PI / 2);
    const p = g.getAttribute('position'), cols: number[] = [];
    const grass = new Color(night ? '#33452f' : dusk ? '#82735e' : '#807864'), dry = new Color(night ? '#3e4433' : '#998f7b'), rock = new Color(night ? '#4a4a48' : '#8b857a');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = height(x, z);
      p.setY(i, y);
      const c = grass.clone().lerp(dry, fbm(x * 0.02, z * 0.02, 3) * 0.9).lerp(rock, smooth(16, 34, y));
      cols.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new Float32BufferAttribute(cols, 3));
    g.computeVertexNormals();
    const ground = new Mesh(g, new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
    ground.receiveShadow = true;
    scene.add(ground);
  }

  // ---- highway
  const add = <T extends Mesh | InstancedMesh>(m: T, cast = true, receive = true) => { m.castShadow = cast; m.receiveShadow = receive; scene.add(m); return m; };
  add(new Mesh(new BoxGeometry(32, 0.1, LENGTH), asphalt(1, 100)), false).position.z = MID;
  add(new Mesh(new BoxGeometry(0.7, 1.1, LENGTH), concrete)).position.set(0,0.55,MID); // median barrier
  for (const x of [-13.3, 13.3]) add(new Mesh(new BoxGeometry(0.22, 0.02, LENGTH), paint), false).position.set(x, 0.07, MID);
  for (const x of [-1.6, 1.6]) add(new Mesh(new BoxGeometry(0.22, 0.02, LENGTH), yellow), false).position.set(x, 0.07, MID);
  for (const x of [-16.2, 16.2]) {
    for (const [start,end] of [[NORTH,-105],[-55,55],[105,HALF]] as const) {
      add(new Mesh(new BoxGeometry(0.34, 1.05, end-start), concrete)).position.set(x, 0.52, (start+end)/2);
    }
  }
  const m4 = new Matrix4(), DASH = 12;
  const dashes = new InstancedMesh(new BoxGeometry(0.18, 0.02, 3.2), paint, 400); let di = 0;
  for (const x of [-9.3, -5.5, 5.5, 9.3]) for (let z = NORTH; z < HALF; z += DASH) dashes.setMatrixAt(di++, m4.makeTranslation(x, 0.07, z));
  dashes.count = di; add(dashes, false);

  // Frontage streets, sidewalks and a distant crossing hide the freeway terminus.
  const street = new MeshStandardMaterial({ color: '#484849', roughness: 0.95 });
  for (const side of [-1,1]) {
    add(new Mesh(new BoxGeometry(9,0.1,1100),street),false).position.set(29*side,0,-220);
    for (const x of [24,34]) add(new Mesh(new BoxGeometry(1,0.2,1100),concrete),false).position.set(x*side,0,-220);
    add(new Mesh(new BoxGeometry(0.12,0.01,1100),yellow),false).position.set(29*side,0.06,-220);
  }
  for (const z of [-405,-660]) {
    add(new Mesh(new BoxGeometry(74,1.8,12),concrete)).position.set(0,6.5,z);
    for (const x of [-18,18]) add(new Mesh(new BoxGeometry(2,6,10),concrete)).position.set(x,3,z);
  }

  // ---- overpass
  add(new Mesh(new BoxGeometry(HALF * 2, 1.2, 16), concrete)).position.set(0, DECK - 0.6, 0);
  add(new Mesh(new BoxGeometry(HALF * 2, 0.05, 14.6), asphalt(80, 1.5)), false).position.set(0, DECK + 0.02, 0);
  for (const z of [-7.6, 7.6]) {
    for (const [start,end] of [[-HALF,-76],[-48,48],[76,HALF]] as const) {
      add(new Mesh(new BoxGeometry(end-start, 0.9, 0.35), concrete)).position.set((start+end)/2, DECK + 0.45, z);
    }
  }
  add(new Mesh(new BoxGeometry(HALF * 2, 0.02, 0.2), yellow), false).position.set(0, DECK + 0.06, 0);
  const opDashes = new InstancedMesh(new BoxGeometry(3.2, 0.02, 0.16), paint, 160); let oi = 0;
  for (const z of [-3.6, 3.6]) for (let x = -HALF; x < HALF; x += DASH) opDashes.setMatrixAt(oi++, m4.makeTranslation(x, DECK + 0.06, z));
  opDashes.count = oi; add(opDashes, false);
  const pillarGeo = new CylinderGeometry(0.9, 1.1, 1, 14);
  const pillarM: Matrix4[] = [];
  for (let x = 24; x < HALF; x += 38) for (const sx of [1, -1]) for (const z of [-4.5, 4.5]) pillarM.push(new Matrix4().compose(new Vector3(sx * x, (DECK - 1.2) / 2, z), new Quaternion(), new Vector3(1, DECK - 1.2, 1)));
  for (const c of ramps) {
    add(new Mesh(ribbon(c, 6.4, 0.9, 70), asphalt(1, 1)));
    for (let t = 0.3; t < 0.98; t += 0.13) { const p = c.getPointAt(t); pillarM.push(new Matrix4().compose(new Vector3(p.x, (p.y - 0.9) / 2, p.z), new Quaternion(), new Vector3(0.7, p.y - 0.9, 0.7))); }
  }
  const pillars = new InstancedMesh(pillarGeo, concrete, pillarM.length);
  pillarM.forEach((m, i) => pillars.setMatrixAt(i, m)); add(pillars);

  // ---- sign gantries (emissive faces read at night, like reflective sheeting in headlights)
  const gantry = (z: number, facing: 1 | -1, signs: [string[], 'up' | 'upright', number][]) => {
    for (const x of [-16.5, 16.5]) add(new Mesh(new BoxGeometry(0.5, 9.4, 0.5), steel)).position.set(x, 4.7, z);
    add(new Mesh(new BoxGeometry(34, 0.7, 0.7), steel)).position.set(0, 9.2, z);
    for (const [lines, arrow, x] of signs) {
      const tex = signTexture(lines, arrow);
      const s = new Mesh(new PlaneGeometry(6.3, 2.7), new MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: new Color('#ffffff'), emissiveIntensity: lampsOn ? 0.45 : 0.05, roughness: 0.4, side: DoubleSide }));
      s.position.set(x, 8.3, z + facing * 0.45); if (facing < 0) s.rotation.y = Math.PI;
      add(s);
    }
  };
  gantry(-234, 1, [[['6th St', 'Wilshire'], 'upright', 11.2], [['110 NORTH', 'Pasadena'], 'up', 4.6]]);
  gantry(107, 1, [[['9th St', 'Downtown'], 'upright', 11.2], [['110 NORTH', 'Pasadena'], 'up', 4.6]]);
  gantry(340, -1, [[['Exit 15', 'Airport'], 'upright', -11.2], [['South', 'Harbor'], 'up', -4.6]]);

  // ---- streetlights: emissive heads, and volumetric cones when it's dark
  const lightZ: number[] = []; for (let z = NORTH + 25; z < HALF; z += 50) if (Math.abs(z) > 14) lightZ.push(z);
  const poles = new InstancedMesh(new CylinderGeometry(0.08, 0.13, 10, 8), steel, lightZ.length);
  const arms = new InstancedMesh(new BoxGeometry(7, 0.10, 0.10), steel, lightZ.length);
  const lampMat = new MeshStandardMaterial({ color: '#222', emissive: new Color('#ffd9a0'), emissiveIntensity: lampsOn ? 4 : 0.2 });
  const lamps = new InstancedMesh(new BoxGeometry(1.1, 0.22, 0.5), lampMat, lightZ.length * 2);
  const cones = lampsOn ? new InstancedMesh(new ConeGeometry(5.5, 9.7, 28, 1, true), beamMaterial('#ffcf8a', night ? 0.11 : 0.07), lightZ.length * 2) : null;
  lightZ.forEach((z, i) => {
    poles.setMatrixAt(i, m4.makeTranslation(0, 5, z)); arms.setMatrixAt(i, m4.makeTranslation(0, 9.9, z));
    for (const [k, x] of [[0, -3.3], [1, 3.3]] as const) {
      lamps.setMatrixAt(i * 2 + k, m4.makeTranslation(x, 9.75, z));
      cones?.setMatrixAt(i * 2 + k, m4.makeTranslation(x, 9.7 / 2, z));
    }
  });
  add(poles); add(arms); add(lamps, false, false);
  if (cones) { cones.frustumCulled = false; scene.add(cones); }

  // ---- trees (noise-displaced canopies) and buildings (generated facades)
  const rand = rng(7);
  const canopyGeos = [canopyGeometry(1), canopyGeometry(2), canopyGeometry(3)];
  const canopyMat = new MeshStandardMaterial({ color: night ? '#1f3a26' : '#46522c', roughness: 0.9 });
  const trunkMat = new MeshStandardMaterial({ color: '#4a3626', roughness: 1 });
  const treeSets: Matrix4[][] = [[], [], []], trunkM: Matrix4[] = [];
  let tries = 0;
  while (trunkM.length < 220 && tries++ < 2500) {
    const x = (rand() < 0.5 ? -1 : 1) * (19 + rand()*5), z = (rand() - 0.5) * 1000;
    if (roadDist(x, z) < 2) continue;
    if (fbm(x * 0.006 + 3, z * 0.006) < 0.46) continue; // trees grow in clumps
    const y = height(x, z), s = 0.48 + rand() * 0.61;
    trunkM.push(new Matrix4().compose(new Vector3(x, y + 1.6 * s, z), new Quaternion(), new Vector3(s, s, s)));
    treeSets[trunkM.length % 3]!.push(new Matrix4().compose(new Vector3(x, y + 4.6 * s, z), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), rand() * 6.28), new Vector3(s, s, s)));
  }
  const trunks = new InstancedMesh(new CylinderGeometry(0.22, 0.32, 3.2, 6), trunkMat, trunkM.length);
  trunkM.forEach((m, i) => trunks.setMatrixAt(i, m)); add(trunks);
  treeSets.forEach((set, k) => { const t = new InstancedMesh(canopyGeos[k]!, canopyMat, set.length); set.forEach((m, i) => t.setMatrixAt(i, m)); add(t); });
  // Downtown massing, compressed to fit the freeway vista. Batch by surface so
  // the number of draw calls stays independent of the number of city blocks.
  const cityRand = rng(719);
  const glass: BufferGeometry[] = [], masonry: BufferGeometry[] = [], trim: BufferGeometry[] = [];
  const neon: BufferGeometry[] = [];
  function piece(batch: BufferGeometry[], g: BufferGeometry, tint: string, x: number, y: number, z: number) {
    g.translate(x, y, z);
    const c = new Color(tint), colors = [];
    for (let i = 0; i < g.attributes.position!.count; i++) colors.push(c.r, c.g, c.b);
    g.setAttribute('color', new Float32BufferAttribute(colors, 3));
    batch.push(g);
  }
  function block(x: number, z: number, w: number, d: number, h: number, tint: string, base = -1, round = false) {
    const g = round ? new CylinderGeometry(w / 2, w / 2, h, 32).scale(1, 1, d / w) : new BoxGeometry(w, h, d);
    const uv = g.attributes.uv!;
    const offset = cityRand();
    for (let i = 0; i < uv.count; i++) {
      const width = round ? w * Math.PI : i < 8 ? d : w;
      uv.setXY(i, uv.getX(i) * width / 20 + offset, uv.getY(i) * h / 82);
    }
    piece(h > 36 || round ? glass : masonry, g, tint, x, base + h / 2, z);
    const roof = round ? new CylinderGeometry(w / 2, w / 2, 0.9, 32).scale(1, 1, d / w) : new BoxGeometry(w, 0.9, d);
    piece(trim, roof, '#99958f', x, base + h, z);
  }
  const colors = ['#abc9da', '#728fa7', '#e0d6c9', '#849ca9', '#c69d84', '#d6dbe2'];
  for (const side of [-1, 1]) {
    for (let row = 0; row < 24; row++) for (let col = 0; col < 9; col++) {
      const x = side * (54 + col * 52), z = 218 - row * 54;
      if (Math.abs(z) < 20 || (Math.abs(z) < 95 && col < 1)) continue;
      if (z < -625 && z > -900 && Math.abs(x) < 192) continue;
      const core = Math.max(0, 1 - Math.hypot(x, z + 810) / 490);
      const h = 6 + cityRand() * 16 + core * (26 + 142 * cityRand() ** 2);
      const w = 23 + cityRand() * 19, d = 20 + cityRand() * 23;
      block(x, z, w, d, h, colors[Math.floor(cityRand() * colors.length)]!);
      piece(trim, new BoxGeometry(w * 0.35, 3, d * 0.35), '#878789', x + 3, h, z);
    }
  }
  // Bunker Hill and Financial District silhouettes.
  for (const [x,z,w,h,tint] of [
    [-170,-810,44,137,'#e5d0ba'],[-124,-842,41,164,'#8193a2'],[-53,-862,52,123,'#b49782'],
    [8,-848,37,151,'#8197a6'],[115,-842,45,173,'#b5bccc'],[165,-802,46,145,'#ceaf94'],
    [-143,-685,35,92,'#7495a6'],[-34,-704,33,81,'#ddd4c3'],[100,-681,39,102,'#8bafc3'],
    [157,-700,39,76,'#d4d0c9']
  ] as const) block(x,z,w,w,h,tint);
  // A second layer of offices closes the view beyond the freeway.
  block(-9,-937,51,42,94,'#7f909f');
  block(66,-951,48,48,163,'#c0b4a6');
  block(-145,-966,52,43,183,'#96a4ba');
  for (let i = -3; i <= 3; i++) {
    piece(trim,new BoxGeometry(0.95,164,1.1),'#d5d4cc',-124+i*6.4,81,-821.4);
    piece(trim,new BoxGeometry(0.8,173,1.1),'#909aa3',115+i*7,85.5,-819.4);
  }
  // Library Tower's cascading shoulders and illuminated crown.
  for (const [base,w,h] of [[0,55,116],[116,48,39],[155,41,23],[178,34,16],[194,26,10]] as const) {
    block(59,-785,w,w,h,'#ede5da',base,true);
    if (base < 178) block(59,-785,w * 0.76,w * 0.76,h,'#e7dbcd',base);
  }
  for (const y of [195,200,204]) piece(neon,new CylinderGeometry(13.5,13.5,1.3,32),'#ffc78b',59,y,-785);
  // Wilshire Grand's elliptical curtain wall, sail and needle.
  block(-82,-739,49,32,174,'#729dbb',0,true);
  for (let i = 0; i < 12; i++) {
    const w = 46 * Math.sqrt(1 - (i / 12) ** 2);
    piece(trim,new CylinderGeometry(w/2,w/2,2,24).scale(1,1,0.6),'#7295ae',-82 - i*0.78,175+i*2,-739);
    piece(neon,new BoxGeometry(1.4,2.2,1.4),'#83dfff',-82-i*0.78+w/2,175+i*2,-739);
  }
  piece(trim,new CylinderGeometry(0.32,1,42,8),'#d9e2ef',-95,207,-739);
  piece(neon,new SphereGeometry(1,6,4),'#ff3731',-95,228,-739);
  const win = windowTextures(lampsOn);
  for (const batch of [glass,masonry]) {
    const tower = batch === glass;
    add(new Mesh(mergeGeometries(batch), new MeshStandardMaterial({
      vertexColors: true, map: win.map, roughness: tower ? 0.29 : 0.8, metalness: tower ? 0.48 : 0.08,
      ...(win.emissive ? { emissiveMap: win.emissive, emissive: '#fff', emissiveIntensity: tower ? 0.68 : 0.23 } : {}),
    })), !tower);
  }
  add(new Mesh(mergeGeometries(trim), new MeshStandardMaterial({ vertexColors: true })));
  add(new Mesh(mergeGeometries(neon), new MeshBasicMaterial({ vertexColors: true, color: new Color().setScalar(lampsOn ? 5 : 1) })),false,false);

  // Mexican fan palms along the embankments. Each drooping frond is a
  // tapered strip with a raised midrib, rotated around the growing tip.
  const leaves: number[] = [], stems: BufferGeometry[] = [];
  for (const side of [-1,1]) for (let z = -490; z < 206; z += 12 + cityRand()*19) {
    if (Math.abs(z) < 108) continue;
    const x = side * (20 + cityRand()*6), h = 10 + cityRand()*13;
    piece(stems,new CylinderGeometry(0.16,0.34,h+1,7),'#79614c',x,h/2-0.5,z);
    for (let j = 0; j < 23; j++) {
      const a = j*2.4, r = 2 + cityRand()*1.9, lift = 2.8 - j*0.22;
      const point = (t: number, edge: number) => [
        x + Math.cos(a)*r*t - Math.sin(a)*edge,
        h + lift*t + 4*t*(1-t) - Math.abs(edge)*0.55,
        z + Math.sin(a)*r*t + Math.cos(a)*edge,
      ];
      for (const e of [-0.54,0.54]) leaves.push(...point(0,0),...point(0.52,e),...point(0.52,0),...point(0.52,0),...point(0.52,e),...point(1,0));
    }
  }
  const fans = new BufferGeometry();
  fans.setAttribute('position',new Float32BufferAttribute(leaves,3));
  fans.computeVertexNormals();
  add(new Mesh(fans,new MeshStandardMaterial({ color:'#555f2a',side:DoubleSide })));
  add(new Mesh(mergeGeometries(stems),new MeshStandardMaterial({vertexColors:true})));


  // ---- cars
  type Motion = { kind: 'hw'; x: number; z: number; dir: 1 | -1; v: number } | { kind: 'op'; x: number; z: number; dir: 1 | -1; v: number } | { kind: 'ramp'; c: number; t: number; v: number; up: boolean };
  type Car = Motion & { style: number; spin: number };
  const cars: Car[] = [];
  const totalWeight = STYLES.reduce((s, x) => s + x.weight, 0);
  const pickStyle = () => { let r = rand() * totalWeight; for (let i = 0; i < STYLES.length; i++) { r -= STYLES[i]!.weight; if (r <= 0) return i; } return 0; };
  const counts = STYLES.map(() => 0);
  const newCar = (c: Motion) => { const style = pickStyle(); cars.push({ ...c, style, spin: 0 }); counts[style]!++; };
  for (const [x, dir, v] of [[-3.6, 1, 30], [-7.4, 1, 26], [-11.2, 1, 22], [3.6, -1, 31], [7.4, -1, 27], [11.2, -1, 23]] as [number, 1 | -1, number][])
    for (let i = 0; i < 45; i++) newCar({ kind: 'hw', x, z: NORTH + (i + rand() * 0.65) * (LENGTH / 45), dir, v: v * 0.74 });
  for (const [z, dir, v] of [[-5.4, -1, 18], [-1.9, -1, 15], [1.9, 1, 16], [5.4, 1, 19]] as [number, 1 | -1, number][])
    for (let i = 0; i < 12; i++) newCar({ kind: 'op', x: -HALF + (i + rand()*0.8) * (HALF * 2 / 12), z, dir, v });
  ramps.forEach((_, c) => { for (let i = 0; i < 2; i++) newCar({ kind: 'ramp', c, t: i / 2 + rand() * 0.2, v: 0.07, up: c === 0 || c === 3 }); });

  // Paint colours of cars on the road today: lots of white, black, grey and silver.
  const PAINT = ['#f4f4f2', '#f4f4f2', '#0e0f11', '#0e0f11', '#5a5f66', '#5a5f66', '#a9adb3', '#a9adb3', '#1d3557', '#7d1416', '#2e4636', '#c8c0b0', '#355d7a'];
  const carPaint = new MeshPhysicalMaterial({ color: '#ffffff', metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 });
  const glassMat = new MeshPhysicalMaterial({ color: '#0b1016', metalness: 0.3, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, envMapIntensity: 1.6 });
  const styleMeshes = STYLES.map((st, si) => {
    const g = carGeometries(st), n = Math.max(1, counts[si]!);
    const body = new InstancedMesh(g.body, carPaint, n), glass = new InstancedMesh(g.glass, glassMat, n), roof = new InstancedMesh(g.roof, carPaint, n);
    body.count = glass.count = roof.count = counts[si]!;
    for (const m of [body, glass, roof]) add(m);
    return { body, glass, roof };
  });
  const paints = cars.map((c,i) => new Color(PAINT[(i*5+c.style) % PAINT.length]));
  // Beyond the foreground, silhouettes replace detailed wheels and paint.
  const distant = add(new InstancedMesh(mergeGeometries([
    new BoxGeometry(1.88,0.85,4.6).translate(0,0.63,0),
    new BoxGeometry(1.64,0.52,2.65).translate(0,1.29,-0.22),
  ]), new MeshStandardMaterial({roughness:0.47}), cars.length),false);
  distant.frustumCulled = false;
  const N = cars.length;
  const contact = canvasTex(64,64,ctx => {
    const fade = ctx.createRadialGradient(32,32,10,32,32,32);
    fade.addColorStop(0,'#000d'); fade.addColorStop(1,'#0000');
    ctx.fillStyle = fade; ctx.fillRect(0,0,64,64);
  });
  const shadows = add(new InstancedMesh(new PlaneGeometry(3.6,7.6).rotateX(-Math.PI/2).translate(0,0.035,0),
    new MeshBasicMaterial({map:contact,transparent:true,depthWrite:false}),N),false,false);
  shadows.frustumCulled = false;
  const tires = add(new InstancedMesh(new CylinderGeometry(1, 1, 0.26, 22).rotateZ(Math.PI / 2), new MeshStandardMaterial({ color: '#141414', roughness: 0.92 }), N * 4));
  const rims = add(new InstancedMesh(rimGeometry(), new MeshStandardMaterial({ color: '#c8ccd2', metalness: 1, roughness: 0.28 }), N * 4), false);
  const headMat = new MeshStandardMaterial({ color: '#111', emissive: new Color('#f4f8ff'), emissiveIntensity: lampsOn ? 6 : 1.7 });
  const tailMat = new MeshStandardMaterial({ color: '#200', emissive: new Color('#ff1a26'), emissiveIntensity: lampsOn ? 7 : 2.5 });
  const heads = add(new InstancedMesh(new BoxGeometry(1, 0.085, 0.16), headMat, N), false, false);
  const tails = add(new InstancedMesh(new BoxGeometry(1, 0.1, 0.16), tailMat, N), false, false);
  const beams = lampsOn ? new InstancedMesh(new ConeGeometry(2.6, 16, 20, 1, true).translate(0, -8, 0).rotateX(-Math.PI / 2 + 0.06), beamMaterial('#dfe8ff', night ? 0.2 : 0.08), N) : null;
  if (beams) { beams.frustumCulled = false; scene.add(beams); }
  for (const m of [...styleMeshes.flatMap((s) => [s.body, s.glass, s.roof]), tires, rims, heads, tails]) m.frustumCulled = false;

  const dummy = new Object3D(), tmp = new Matrix4(), part = new Matrix4(), ahead = new Vector3();
  const q = new Quaternion(), xAxis = new Vector3(1, 0, 0), scl = new Vector3(), v3 = new Vector3();
  function moveCars(dt: number) {
    counts.fill(0);
    let farCount = 0, wheels = 0;
    cars.forEach((car, i) => {
      const st = STYLES[car.style]!;
      let speed: number;
      if (car.kind === 'ramp') {
        car.t += car.v * dt; if (car.t > 1) car.t -= 1;
        const t = car.up ? car.t : 1 - car.t, c = ramps[car.c]!;
        dummy.position.copy(c.getPointAt(t));
        ahead.copy(c.getTangentAt(t)).multiplyScalar(car.up ? 1 : -1).add(dummy.position);
        speed = car.v * 120;
      } else if (car.kind === 'hw') {
        car.z += car.dir * car.v * dt; if (car.z > HALF) car.z -= LENGTH; else if (car.z < NORTH) car.z += LENGTH;
        dummy.position.set(car.x, 0.05, car.z); ahead.set(car.x, 0.05, car.z + car.dir); speed = car.v;
      } else {
        car.x += car.dir * car.v * dt; if (car.x > HALF) car.x -= HALF * 2; else if (car.x < -HALF) car.x += HALF * 2;
        dummy.position.set(car.x, DECK + 0.05, car.z); ahead.set(car.x + car.dir, DECK + 0.05, car.z); speed = car.v;
      }
      dummy.lookAt(ahead); dummy.updateMatrix();
      const M = dummy.matrix, sm = styleMeshes[car.style]!;
      shadows.setMatrixAt(i,M);
      if (dummy.position.distanceToSquared(camera.position) < 95 ** 2) {
        const slot = counts[car.style]!++;
        for (const mesh of [sm.body,sm.glass,sm.roof]) mesh.setMatrixAt(slot,M);
        sm.body.setColorAt(slot,paints[i]!);
        sm.roof.setColorAt(slot,paints[i]!);
        car.spin += (speed * dt) / st.r;
        q.setFromAxisAngle(xAxis, car.spin);
        for (const wz of st.wheels) for (const side of [-1, 1]) {
          part.compose(v3.set(side * (st.W / 2 - 0.13), st.r, wz - st.L / 2), q, scl.set(1, st.r, st.r));
          tires.setMatrixAt(wheels, tmp.multiplyMatrices(M, part));
          part.compose(v3.set(side * (st.W / 2 - 0.01), st.r, wz - st.L / 2), q, scl.set(1, st.r, st.r));
          rims.setMatrixAt(wheels, tmp.multiplyMatrices(M, part));
          wheels++;
        }

      } else {
        distant.setMatrixAt(farCount,M);
        distant.setColorAt(farCount++,paints[i]!);
      }
      q.identity();
      heads.setMatrixAt(i, tmp.multiplyMatrices(M, part.compose(v3.set(0, st.headY, st.L / 2 + 0.07), q, scl.set(st.W * 0.82, 1, 1))));
      tails.setMatrixAt(i, tmp.multiplyMatrices(M, part.compose(v3.set(0, st.tailY, -st.L / 2 - 0.07), q, scl.set(st.W * 0.88, 1, 1))));
      beams?.setMatrixAt(i, tmp.multiplyMatrices(M, part.compose(v3.set(0, st.headY, st.L / 2 + 0.1), q, scl.set(1, 1, 1))));
    });
    distant.count = farCount;
    distant.instanceMatrix.needsUpdate = true;
    if (distant.instanceColor) distant.instanceColor.needsUpdate = true;
    tires.count = rims.count = wheels;
    styleMeshes.forEach((s,i) => {
      for (const m of [s.body,s.glass,s.roof]) {
        m.count = counts[i]!;
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
      }
    });
    for (const m of [tires, rims, heads, tails, beams, shadows]) if (m) m.instanceMatrix.needsUpdate = true;
  }

  // ---- the drone
  const camera = new PerspectiveCamera(51, 1, 0.5, 2200);
  const focus = new Vector3();
  let time = 0;
  function placeCamera() {
    // A closed tracking shot. The return leg climbs over the opposite lanes
    // while the gimbal stays pointed north throughout the loop.
    const a = time * 2 * Math.PI / LOOP_SECONDS;
    const x = 4 + 9 * Math.sin(a + 0.42);
    const y = 22 - 9 * Math.sin(a) + 2 * Math.cos(2*a);
    const z = 80 + 160 * Math.cos(a);
    camera.position.set(x,y,z);
    camera.lookAt(x * 0.76, y - 7.5, z - 100);
    focus.set(x,0,z - 40);
    light.target.position.copy(focus); light.position.copy(focus).addScaledVector(lightDir, 300);
    light.target.updateMatrixWorld();
  }

  // ---- post: sun shafts, bloom for everything emissive, tone mapping
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const occRT = new WebGLRenderTarget(256, 256);
  const rays = new ShaderPass(RaysShader);
  rays.uniforms.tOcc!.value = occRT.texture;
  rays.uniforms.color!.value = sunColor.clone().lerp(new Color('#ffffff'), 0.3);
  composer.addPass(rays);
  const bloom = new UnrealBloomPass(new Vector2(256, 256), night ? 0.34 : 0.19, 0.4, night ? 0.75 : 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const black = new MeshBasicMaterial({ color: '#000', fog: false });
  const blackBg = new Color('#000');
  const sunScene = new Scene();
  const sunGlow = new Mesh(new SphereGeometry(60, 16, 8), new MeshBasicMaterial({ color: '#ffffff', fog: false }));
  sunScene.add(sunGlow);
  const sunNdc = new Vector3();
  let raysOn = elevation > -1.5;

  function renderSunOcclusion() {
    rays.uniforms.strength!.value = 0;
    if (!raysOn) return;
    sunNdc.copy(camera.position).addScaledVector(sunDir, 900);
    sunGlow.position.copy(sunNdc);
    sunNdc.project(camera);
    if (sunNdc.z > 1 || Math.abs(sunNdc.x) > 1.6 || Math.abs(sunNdc.y) > 1.6) return; // sun behind or far off screen
    const bg = scene.background;
    scene.background = blackBg; scene.overrideMaterial = black; dome.visible = false; sunDisc.visible = false;
    if (cones) cones.visible = false;
    if (beams) beams.visible = false;
    renderer.setRenderTarget(occRT); renderer.clear(); renderer.render(scene, camera);
    renderer.autoClear = false; renderer.render(sunScene, camera); renderer.autoClear = true;
    renderer.setRenderTarget(null);
    scene.background = bg; scene.overrideMaterial = null; dome.visible = true; sunDisc.visible = true;
    if (cones) cones.visible = true;
    if (beams) beams.visible = true;
    rays.uniforms.sun!.value.set((sunNdc.x + 1) / 2, (sunNdc.y + 1) / 2);
    rays.uniforms.strength!.value = (dusk ? 1.1 : 0.75) * (1 - Math.max(0, Math.abs(sunNdc.x) - 1) / 0.6);
  }

  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pixelRatio); composer.setSize(w, h);
    occRT.setSize(Math.max(64, Math.round(w / 4)), Math.max(64, Math.round(h / 4)));
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  function render(dt: number) {
    placeCamera(); moveCars(dt);
    renderSunOcclusion();
    composer.render(dt);
  }
  let active = true;
  const ro = new ResizeObserver(() => { resize(); if (opts.still || !active) render(0); });
  ro.observe(host);
  resize();

  // ---- loop, with automatic quality drop on slow phones
  let raf = 0, last = performance.now(), slowFrames = 0, frames = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now; // first rAF stamp can predate "last"
    if (!active) return;
    time += dt;
    render(dt);
    if (++frames > 30) {
      slowFrames = dt > 1 / 35 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      if (slowFrames > 45) {
        slowFrames = 0;
        if (pixelRatio > 0.8) { pixelRatio = Math.max(0.75, pixelRatio - 0.35); resize(); }
        else if (raysOn) raysOn = false;
        else if (light.shadow.mapSize.x > 1024) { light.shadow.mapSize.set(1024, 1024); light.shadow.map?.dispose(); light.shadow.map = null; }
      }
    }
  };
  if (opts.still) render(0); else raf = requestAnimationFrame(frame);

  return {
    setActive(on) { active = on; last = performance.now(); },
    seek(u) { time = u * LOOP_SECONDS; render(0); },
    destroy() {
      cancelAnimationFrame(raf); ro.disconnect();
      composer.dispose(); occRT.dispose(); envRT.dispose(); pmrem.dispose();
      renderer.dispose(); renderer.domElement.remove();
    },
  };
}
