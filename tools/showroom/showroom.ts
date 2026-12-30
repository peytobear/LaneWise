import { CanvasTexture, MeshBasicMaterial, ACESFilmicToneMapping, Color, DirectionalLight, HemisphereLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Scene, WebGLRenderer, PCFSoftShadowMap } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { displaySedan, vehicleTypes, type VehicleType } from '../../src/app/sedan';

const params=new URLSearchParams(location.search);
const view=params.get('view')??'three';
const renderer=new WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
renderer.setSize(1200,675);
renderer.toneMapping=ACESFilmicToneMapping;
renderer.shadowMap.enabled=true;
renderer.shadowMap.type=PCFSoftShadowMap;
renderer.shadowMap.autoUpdate=false;
renderer.shadowMap.needsUpdate=true;
document.getElementById('v')!.append(renderer.domElement);
const scene=new Scene();
scene.background=new Color('#a5aab1');
const env=new RoomEnvironment(), pm=new PMREMGenerator(renderer);
scene.environment=pm.fromScene(env,0.04).texture;
env.dispose(); pm.dispose();
scene.add(new HemisphereLight('#fff','#595862',0.38));
const sun=new DirectionalLight('#fff5e9',2.35);
sun.position.set(3,8,5); sun.castShadow=true;
sun.shadow.mapSize.set(2048,2048);
Object.assign(sun.shadow.camera,{left:-4,right:4,top:4,bottom:-4});
sun.shadow.bias=-0.00018; sun.shadow.normalBias=0.005;
scene.add(sun);
const floor=new Mesh(new PlaneGeometry(1200,1200).rotateX(-Math.PI/2), new MeshStandardMaterial({color:'#535862',roughness:0.74}));
floor.receiveShadow=true; scene.add(floor);
const shade=document.createElement('canvas');
shade.width=shade.height=256;
const ctx=shade.getContext('2d')!;
const gradient=ctx.createRadialGradient(128,128,0,128,128,128);
gradient.addColorStop(0,'#000f');gradient.addColorStop(0.58,'#000b');gradient.addColorStop(1,'#0000');
ctx.fillStyle=gradient;ctx.fillRect(0,0,256,256);
const shadow=new MeshBasicMaterial({map:new CanvasTexture(shade),transparent:true,depthWrite:false});
function contact(x:number,z:number,w:number,d:number) {
  const m=new Mesh(new PlaneGeometry(w,d).rotateX(-Math.PI/2),shadow);
  m.position.set(x,0.002,z); scene.add(m);
}
contact(0,0,3.27,6.87);
for(const x of [-0.805,0.805]) for(const z of [-1.46,1.43]) contact(x,z,0.75,0.92);
const kind=vehicleTypes.find(t=>t===params.get('model')) ?? 'sedan';
const finishes={sedan:'#426481',suv:'#495964',sport:'#a91a20',pickup:'#a6acb3',taxi:'#ffb012',borough:'#87b836'};
let car=displaySedan(finishes[kind],kind);
scene.add(car);
const cam=new PerspectiveCamera(22,16/9,0.1,200);
if(view==='side') cam.position.set(8.7,1.38,0);
else if(view==='rear') cam.position.set(6,2.5,-6.6);
else if(view==='wheel') cam.position.set(2.72,0.6,2.51);
else cam.position.set(6.2,2.46,6.1);
if(view==='wheel') cam.lookAt(0.82,0.353,1.43); else cam.lookAt(0,0.69,0);
if(kind==='pickup' && view!=='wheel') cam.position.multiplyScalar(1.17);
renderer.render(scene,cam);
const controls=new OrbitControls(cam,renderer.domElement);
if(view==='wheel') controls.target.set(0.82,0.353,1.43); else controls.target.set(0,0.69,0);
controls.maxPolarAngle=Math.PI*0.496;
controls.minDistance=1.5;
controls.maxDistance=16;
controls.update();
controls.addEventListener('change',()=>renderer.render(scene,cam));
function selectModel(next:VehicleType) {
  if(!vehicleTypes.includes(next)) return;
  scene.remove(car);
  car.traverse(part=>{
    if(part instanceof Mesh) {part.geometry.dispose();part.material.dispose();}
  });
  car=displaySedan(finishes[next],next);
  scene.add(car);
  controls.target.set(0,0.79,0);
  cam.position.set(6,2.5,-6.6).multiplyScalar(next==='pickup'?1.17:1);
  renderer.shadowMap.needsUpdate=true;
  controls.update();
  renderer.render(scene,cam);
}
Object.assign(window,{done:true,renderer,cam,scene,controls,selectModel});
