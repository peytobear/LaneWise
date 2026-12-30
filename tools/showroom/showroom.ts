// Dev-only: the four procedural car body styles side by side, for checking their shapes.
import { ACESFilmicToneMapping, Color, CylinderGeometry, DirectionalLight, HemisphereLight, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, WebGLRenderer } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { STYLES, carGeometries, rimGeometry } from '../../src/app/flyover';
const host = document.getElementById('v')!;
const r = new WebGLRenderer({ antialias: true }); r.setSize(1200, 500); r.toneMapping = ACESFilmicToneMapping; r.shadowMap.enabled = true; host.append(r.domElement);
const s = new Scene(); s.background = new Color('#b8c4d0');
s.environment = new PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
s.add(new HemisphereLight('#fff', '#556', 0.6));
const sun = new DirectionalLight('#fff', 2.5); sun.position.set(5, 10, 6); sun.castShadow = true; s.add(sun);
const floor = new Mesh(new PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new MeshStandardMaterial({ color: '#5a5f66', roughness: 0.9 })); floor.receiveShadow = true; s.add(floor);
const colors = ['#f4f4f2', '#7d1416', '#1d3557', '#5a5f66'];
STYLES.forEach((st, i) => {
  const g = carGeometries(st);
  const paint = new MeshPhysicalMaterial({ color: colors[i], metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.06 });
  const glass = new MeshPhysicalMaterial({ color: '#0b1016', metalness: 0.3, roughness: 0.04, clearcoat: 1 });
  const x = 0, zOff = (i - 1.5) * 6.6;
  for (const [geo, mat] of [[g.body, paint], [g.glass, glass], [g.roof, paint]] as const) { const m = new Mesh(geo, mat); m.position.set(x, 0, zOff); m.castShadow = true; s.add(m); }
  for (const wz of st.wheels) for (const side of [-1, 1]) {
    const t = new Mesh(new CylinderGeometry(st.r, st.r, 0.26, 22).rotateZ(Math.PI / 2), new MeshStandardMaterial({ color: '#141414', roughness: 0.9 }));
    t.position.set(x + side * (st.W / 2 - 0.13), st.r, wz - st.L / 2 + zOff); s.add(t);
    const rim = new Mesh(rimGeometry(), new MeshStandardMaterial({ color: '#c8ccd2', metalness: 1, roughness: 0.28 }));
    rim.scale.set(1, st.r, st.r); rim.position.set(x + side * (st.W / 2 - 0.01), st.r, wz - st.L / 2 + zOff); s.add(rim);
  }
});
const view = new URLSearchParams(location.search).get('view') ?? 'side';
const cam = new PerspectiveCamera(15, 1200 / 500, 0.1, 200);
if (view === "side") cam.position.set(52, 2.4, 0); else cam.position.set(30, 9, 26);
cam.lookAt(0, 0.8, 0);
r.render(s, cam);
(window as unknown as { done: boolean }).done = true;
