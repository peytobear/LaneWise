import { PMREMGenerator } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { sedanModel, axles, radius } from './sedan';
import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight,
  DoubleSide, ExtrudeGeometry, Float32BufferAttribute, Fog, HemisphereLight, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry,
  RepeatWrapping, Scene, Shape, SRGBColorSpace, TextureLoader, Vector2, WebGLRenderer,
  type Material, type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { skyPainter, weatherFeed } from './avenueSky';

function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }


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
  return new ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 6, steps: 1 });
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
  const body = new ExtrudeGeometry(s, { depth: bodyW, bevelEnabled: true, bevelThickness: 0.2, bevelSize: 0.1, bevelSegments: 4, curveSegments: 8, steps: 1 });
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


export interface Flyover { setWeather(enabled: boolean): void; setLocation(at: [number, number] | null): void; setActive(on: boolean): void; destroy(): void; /** testing: jump to a point in the loop (0–1) */ seek(u: number): void }

export function mountFlyover(host: HTMLElement, opts: { live?: boolean; cover?: number; at: [number, number] | null; still: boolean; when?: Date }): Flyover | null {
  let renderer: WebGLRenderer;
  try { renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch { return null; }

  const scene=new Scene(), camera=new PerspectiveCamera(54.4,1,0.12,230);
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 768; skyCanvas.height = 960;
  const paintSky = skyPainter(skyCanvas);
  const sky = new CanvasTexture(skyCanvas);
  sky.colorSpace = SRGBColorSpace;
  scene.background = sky;
  const fog = new Fog('#dee8f3',18,164);
  scene.fog = fog;
  const ambient = new HemisphereLight('#fffefa','#aaa69e',2.35);
  scene.add(ambient);
  const softbox = new DirectionalLight('#fffdf7',1.24);
  softbox.position.set(-4,9,3);
  scene.add(softbox);
  let active=true, destroyed=false, seconds=0, raf=0;
  const rand=rng(182), textures:Texture[]=[];
  const loader=new TextureLoader();
  function load(name:string) {
    const t=loader.load(new URL('./avenue/'+name,document.baseURI).href,()=>{
      if(!destroyed && (opts.still||!active)) draw();
    });
    t.colorSpace=SRGBColorSpace;
    t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    textures.push(t);
    return t;
  }
  function canvas(w:number,h:number,fn:(ctx:CanvasRenderingContext2D)=>void) {
    const c=document.createElement('canvas'); c.width=w; c.height=h;
    fn(c.getContext('2d')!); return c;
  }
  host.append(renderer.domElement);
  const fronts=load('fronts.jpg'), road=load('road.jpg'), people=load('people.png');
  road.wrapS=road.wrapT=RepeatWrapping;
  const matte=new MeshStandardMaterial({vertexColors:true,roughness:0.88});
  const luminous=new MeshBasicMaterial({vertexColors:true});
  const street=new MeshBasicMaterial({map:road});
  const stone=new MeshBasicMaterial({map:fronts,vertexColors:true});
  const crowd=new MeshBasicMaterial({map:people,alphaTest:0.38,vertexColors:true,side:DoubleSide});
  const batches=new Map<Material,BufferGeometry[]>();
  function part(mat:Material,g:BufferGeometry,x:number,y:number,z:number,tint='#ffffff') {
    g.translate(x,y,z);
    const c=new Color(tint), colors=new Float32Array(g.attributes.position!.count*3);
    for(let i=0;i<colors.length;i+=3) c.toArray(colors,i);
    g.setAttribute('color',new Float32BufferAttribute(colors,3));
    if(!batches.has(mat)) batches.set(mat,[]);
    batches.get(mat)!.push(g);
  }
  function box(x:number,y:number,z:number,w:number,h:number,d:number,color:string,mat:Material=matte) {
    part(mat,new BoxGeometry(w,h,d),x,y,z,color);
  }
  function panel(w:number,h:number,u=0,v=0,du=1,dv=1) {
    const g=new PlaneGeometry(w,h), uv=g.attributes.uv!;
    for(let i=0;i<4;i++) uv.setXY(i,u+du*uv.getX(i),v+dv*uv.getY(i));
    return g;
  }
  function paint(w:number,h:number,fn:(ctx:CanvasRenderingContext2D)=>void) {
    const t=new CanvasTexture(canvas(w,h,fn)); t.colorSpace=SRGBColorSpace; textures.push(t);
    return new MeshBasicMaterial({map:t,transparent:true,depthWrite:false});
  }
  const shade=paint(64,64,c=>{
    const g=c.createRadialGradient(32,32,5,32,32,32);
    g.addColorStop(0,'#000c'); g.addColorStop(1,'#0000');
    c.fillStyle=g; c.fillRect(0,0,64,64);
  });
  const worn=paint(128,256,c=>{
    c.fillStyle='#e8e5daab'; c.fillRect(0,0,128,256);
    for(let i=0;i<2300;i++) c.clearRect(rand()*128,rand()*256,rand()*6,rand()*3);
  });
  function sign(label:string,bg:string,ink:string) {
    return paint(512,112,c=>{
      c.fillStyle=bg; c.fillRect(0,0,512,112);
      c.strokeStyle=ink; c.lineWidth=4; c.strokeRect(5,5,502,102);
      c.fillStyle=ink; c.font='bold 72px Arial'; c.textAlign='center'; c.fillText(label,256,81,470);
    });
  }
  const oneWay=sign('ONE WAY  →','#eeeae3','#17191a');
  const freight=sign('METRO  EXPRESS','#263d4d','#f7dfb2');
  const streets=['W 28 St','W 29 St','W 30 St','W 31 St'].map(t=>sign(t,'#155345','#f8f8f4'));
  const iron='#303033', length=72, period=4*length;
  const chunks:{index:number;meshes:Mesh[]}[]=[];
  // Merge by material within each independently recycled block.
  for(let b=0;b<4;b++) {
    part(street,panel(56,length,0,0,8,9).rotateX(-Math.PI/2),0,0,-36);
    for(const x of [-1.62,1.62]) for(let j=0;j<6;j++)
      part(worn,panel(0.12,3.3).rotateX(-Math.PI/2),x,0.012,-4-j*10);
    for(let i=-6;i<=6;i++) part(worn,panel(0.55,3.4).rotateX(-Math.PI/2),i*1.08,0.012,-60);
    part(worn,panel(9.6,0.36).rotateX(-Math.PI/2),0,0.012,-57);
    for(const side of [-1,1]) {
      const yaw=-side*Math.PI/2;
      box(side*9.15,0.055,-29,3.9,0.16,58,'#a09b90');
      box(side*7.25,0.09,-29,0.22,0.18,58,'#bbb7ab');
      for(let j=0;j<29;j++) box(side*9.25,0.14,-j*2,3.7,0.008,0.021,'#66625d');
      for(let j=0;j<6;j++) {
        const z=-(j+0.5)*58/6, w=58/6;
        const id=(j+b+(side===1?1:2))%4;
        const extra=Math.floor(rand()*4), h=17+extra*3.8;
        const tint=['#ede7df','#d9d5cd','#f2efe9','#dedddb'][Math.floor(rand()*4)]!;
        box(side*17,h/2,z,12,h,w,['#784f40','#b7a892','#67463c','#9c8167'][id]!);
        if (j===0) {
          // Return the facade around the corner onto the cross street.
          part(stone,panel(11.98,h,id/4+0.001,0,0.248,1),side*17,h/2,0.018,tint);
        }
        if(j===2 || j===5) {
          const height=38+rand()*33;
          const x=side*(20+rand()*12);
          box(x,height/2,z,12,height,13,'#776d66');
          for(let k=0;k<4;k++) {
            const y=(k+0.5)*height/4;
            part(stone,panel(12,height/4,id/4+0.001,0.35,0.248,0.64),x,y,z+6.51,tint);
            part(stone,panel(13,height/4,id/4+0.001,0.35,0.248,0.64).rotateY(yaw),x-side*6.01,y,z,tint);
          }
        }
        const face=(height:number,base:number,v:number,dv:number)=>
          part(stone,panel(w,height,id/4+0.001,v,0.248,dv).rotateY(yaw),side*10.986,base+height/2,z,tint);
        face(4.3,0.14,0,0.33);
        for(let k=0;k<extra;k++) face(3.8,4.44+k*3.8,0.38,0.18);
        face(12.56,4.44+extra*3.8,0.33,0.67);
        for(const [dy,depth] of [[0,0.62],[-0.36,0.39],[-0.63,0.24]] as const)
          box(side*10.96,h+dy,z,depth,0.2,w,iron);
        if(id%2===0) for(let y=h-4;y>4.5;y-=3.8) {
          box(side*10.45,y,z,1.1,0.11,4.9,iron);
          box(side*9.94,y+0.95,z,0.055,0.065,4.9,iron);
          for(let n=-6;n<=6;n++) box(side*9.94,y+0.48,z+n*0.39,0.035,0.97,0.035,iron);
          if(y>8.3) for(const x of [10.2,10.7]) part(matte,new BoxGeometry(0.055,4.8,0.09).rotateX(0.655),side*x,y-1.9,z,iron);
        }
        const cloth=['#234e41','#953d35','#29282a','#293952'][id]!;
        part(matte,new BoxGeometry(1.55,0.08,w-0.4).rotateZ(side*0.46),side*10.34,3.69,z,cloth);
        box(side*9.66,3.19,z,0.07,0.38,w-0.4,cloth);
        box(side*9.65,3.06,z,0.09,0.035,w-0.4,'#d9c9aa');
        box(side*10.88,2.91,z,0.12,0.06,4.2,'#ffe0ad',luminous);
      }
      // Waiting pedestrians are cutouts at distinct sidewalk depths.
      const edge=[0,0.119,0.251,0.368,0.5,0.633,0.754,0.877,1];
      for(let i=0;i<53;i++) {
        const n=Math.floor(rand()*8), u=edge[n]!, du=edge[n+1]!-u;
        const h=1.58+rand()*0.36, x=side*(7.72+rand()*2.93), z=-0.6-i*1.065-rand()*0.47;
        part(crowd,panel(h*du*2.99,h,u,0,du,1).rotateY(-side*0.48),x,0.14+h/2,z,'#ebe7de');
        part(shade,panel(1.1,0.89).rotateX(-Math.PI/2),x,0.153,z);
      }
      for(const z of [-2,-27,-56]) {
        part(matte,new CylinderGeometry(0.064,0.114,7.6,9),side*7.5,3.8,z,iron);
        box(side*6.35,7.55,z,2.4,0.09,0.1,iron);
        box(side*5.26,7.46,z,1.08,0.16,0.43,iron);
        box(side*5.26,7.37,z,0.93,0.04,0.39,'#ffe1b4',luminous);
      }
      part(streets[b]!,panel(2.22,0.48),side*7.5,3.67,-55.86);
      part(oneWay,panel(1.48,0.32),side*7.5,3.12,-55.86);
      box(side*4.8,6.2,-56,5.5,0.095,0.11,iron);
      box(side*2.2,5.64,-56,0.44,1.2,0.36,'#bd7a22');
      for(let i=0;i<3;i++) {
        box(side*2.2,5.99-i*0.35,-55.81,0.31,0.32,0.12,iron);
        part(luminous,new CylinderGeometry(0.112,0.112,0.03,14).rotateX(Math.PI/2),side*2.2,5.99-i*0.35,-55.73,i===2?'#62ffba':'#281f1c');
      }
      const z=side===1?-34-b*3:-18-b*4, x=side*5.99;
      box(x,2,z,2.2,2.62,4.74,'#cecac0');
      box(x,1.1,z-3.36,2.13,1.36,2.1,'#b6b4ac');
      box(x,2.15,z-3.14,2,0.95,1.45,'#34414b');
      box(x,2.68,z-3.14,2.16,0.14,1.63,'#dedbd3');
      box(x,0.53,z+2.4,2.27,0.19,0.18,iron);
      for(let i=0;i<13;i++) box(x,0.94+i*0.177,z+2.38,2,0.016,0.02,'#817d76');
      for(const s of [-1,1]) {
        box(x+s,0.83,z+2.42,0.15,0.24,0.09,'#b52920',luminous);
        for(const dz of [-3.4,1.46]) part(matte,new CylinderGeometry(0.49,0.49,0.32,18).rotateZ(Math.PI/2),x+s*0.94,0.49,z+dz,'#201f1d');
      }
      part(freight,panel(1.86,0.41),x,2.43,z+2.405);
      part(shade,panel(4.4,10).rotateX(-Math.PI/2),x,0.02,z-1);
    }
    const meshes:Mesh[]=[];
    for(const [mat,geos] of batches) {
      const mesh=new Mesh(mergeGeometries(geos),mat);
      scene.add(mesh); meshes.push(mesh);
    }
    chunks.push({index:b,meshes});
    batches.clear();
  }
  const traffic:{x:number;start:number;lane:number}[]=[];
  for(const s of [-1,1]) {
    for(let i=0;i<18;i++) traffic.push({x:s*3.24,start:i*16+rand()*7,lane:s});
    for(let b=0;b<4;b++) for(const d of [6,23,45,54]) {
      if(Math.abs(d-(s===1?34+b*3:18+b*4))>7) traffic.push({x:s*5.96,start:b*length+d,lane:0});
    }
  }
  const instances:InstancedMesh[]=[];
  function fleet(g:BufferGeometry,m:Material) {
    const mesh=new InstancedMesh(g,m,traffic.length);
    mesh.frustumCulled=false;
    instances.push(mesh); scene.add(mesh); return mesh;
  }
  const sedan=carGeometries(STYLES[1]!);
  const body=fleet(sedan.body,new MeshStandardMaterial({roughness:0.38}));
  const roof=fleet(sedan.roof,body.material);
  fleet(sedan.glass,new MeshStandardMaterial({color:'#36434c',roughness:0.23}));
  const wheelParts:BufferGeometry[]=[], lights:BufferGeometry[]=[], chrome:BufferGeometry[]=[];
  const trim:BufferGeometry[]=[
    new BoxGeometry(1.67,0.12,0.15).translate(0,0.34,-2.45),
    new BoxGeometry(0.49,0.234,0.05).translate(0,0.52,-2.55),
    new BoxGeometry(1.55,0.027,0.04).translate(0,0.7,-2.55),
  ];
  chrome.push(new BoxGeometry(1.54,0.027,0.06).translate(0,0.74,-2.56));
  chrome.push(new CylinderGeometry(0.063,0.063,0.04,12).rotateX(Math.PI/2).translate(0,0.858,-2.557));
  for(const s of [-1,1]) {
    for(const z of [-1.475,1.405]) wheelParts.push(new CylinderGeometry(0.34,0.34,0.26,16).rotateZ(Math.PI/2).translate(0.8*s,0.34,z));
    trim.push(new BoxGeometry(0.23,0.135,0.23).translate(0.99*s,1.06,0.72));
    trim.push(new BoxGeometry(0.04,0.47,0.105).translate(0.823*s,1.21,-0.05));
    for(const z of [-1.475,1.405]) chrome.push(new CylinderGeometry(0.204,0.204,0.04,12).rotateZ(Math.PI/2).translate(0.94*s,0.34,z));
    trim.push(new BoxGeometry(0.51,0.165,0.16).translate(s*0.6,0.83,-2.484));
    lights.push(new BoxGeometry(0.46,0.083,0.17).translate(s*0.6,0.85,-2.51));
    lights.push(new BoxGeometry(0.16,0.04,0.04).translate(s*0.69,0.42,-2.53));
    chrome.push(new BoxGeometry(0.17,0.028,0.08).translate(s*0.48,0.786,-2.545));
  }
  fleet(mergeGeometries(trim),new MeshStandardMaterial({color:'#222226'}));
  fleet(mergeGeometries(chrome),new MeshStandardMaterial({color:'#bcbab4'}));
  const cab=fleet(new BoxGeometry(0.73,0.255,0.36).translate(0,1.62,-0.36),new MeshStandardMaterial({color:'#27282b'}));
  const cabLight=fleet(new BoxGeometry(0.55,0.145,0.38).translate(0,1.62,-0.36),new MeshBasicMaterial({color:'#ffefbb'}));
  fleet(mergeGeometries(wheelParts),new MeshStandardMaterial({color:'#1a1919'}));
  const tailLights = new MeshBasicMaterial();
  fleet(mergeGeometries(lights),tailLights);
  fleet(new BoxGeometry(0.44,0.185,0.05).translate(0,0.52,-2.576),new MeshBasicMaterial({color:'#e9c577'}));
  fleet(new PlaneGeometry(3.6,7.3).rotateX(-Math.PI/2).translate(0,0.027,0),shade);
  // The full sedan is only used inside the first 14 m. Share the geometry,
  // environment and material batches across cars and all four wheel positions.
  const room = new RoomEnvironment(), pmrem = new PMREMGenerator(renderer);
  const reflections = pmrem.fromScene(room,0.04);
  room.dispose(); pmrem.dispose();
  const detail = sedanModel();
  function nearParts(group: typeof detail.body, capacity: number) {
    return group.children.map(child => {
      const source = child as Mesh;
      const mesh = new InstancedMesh(source.geometry,source.material,capacity);
      if (mesh.material instanceof MeshStandardMaterial) {
        mesh.material.envMap = reflections.texture;
        mesh.material.envMapIntensity = 0.42;
      }
      mesh.frustumCulled = false;
      scene.add(mesh);
      return mesh;
    });
  }
  const closeBody = nearParts(detail.body,traffic.length);
  const closeWheel = nearParts(detail.wheel,traffic.length*4);
  const closeShade = new InstancedMesh(new PlaneGeometry(3.65,7.35).rotateX(-Math.PI/2).translate(0,0.028,0),shade,traffic.length);
  closeShade.frustumCulled = false;
  scene.add(closeShade);
  closeBody.push(closeShade);
  const local = new Matrix4(), spin = new Matrix4(), wheelMatrix = new Matrix4();
  const paints=['#e6e3df','#e19a19','#343638','#abb0b2','#e69c10','#2d3a47','#663b38','#efebe7'];
  const colors: Color[]=[];
  const taxis = new Set<number>();
  traffic.forEach((car,i)=>{
    const id=Math.floor(rand()*paints.length);
    if(id===1||id===4) taxis.add(i);
    const color=new Color(paints[id]);
    colors.push(color);
  });
  const matrix=new Matrix4();
  const wrap=(value:number)=>((value%period)+period)%period;
  const loop=48;
  function draw() {
    const a=seconds*Math.PI*2/loop;
    // Integrate the speed curve analytically. Mean 6 m/s, always forward.
    const distance=period/(2*Math.PI)*(a+0.54*Math.sin(4*a)/4+0.27*Math.sin(7*a)/7);
    const x=1.19*Math.sin(5*a)+0.36*Math.sin(9*a);
    const drift=1.19*Math.cos(5*a)*5+0.36*Math.cos(9*a)*9;
    camera.position.set(x,1.74+0.025*Math.sin(13*a),-distance);
    camera.lookAt(x+drift*0.18,3.7,-distance-16);
    camera.rotateZ(-0.012*Math.sin(5*a));
    // Follow the vanishing point as the camera pans along the avenue.
    sky.offset.x = drift * 0.18 / (16 * camera.aspect * 2 * Math.tan(camera.fov * Math.PI / 360));
    for(const {index,meshes} of chunks) {
      const start=index*length;
      const z=-start-period*Math.floor((distance-start-length-3)/period);
      for(const mesh of meshes) mesh.position.z=z-period;
    }
    let visible=0, roofSigns=0, near=0, wheels=0;
    traffic.forEach(({x,start,lane},i)=>{
      const travel=lane===0 ? 0 : seconds*6+lane*8*Math.sin(3*a)+lane*3*Math.sin(6*a);
      const z=10-wrap(start+travel-distance+10)-distance;
      if(z+distance>3 || z+distance < -159) return;
      matrix.makeRotationY(Math.PI).setPosition(x,0,z);
      if(taxis.has(i)) {
        cab.setMatrixAt(roofSigns,matrix);
        cabLight.setMatrixAt(roofSigns++,matrix);
      }
      if (z + distance > -14 && z + distance < 0.5) {
        for (const mesh of closeBody) {
          mesh.setMatrixAt(near,matrix);
          if (mesh.material === detail.paint) mesh.setColorAt(near,colors[i]!);
        }
        for (const axle of axles) for (const side of [-1,1]) {
          local.makeRotationY(side < 0 ? Math.PI : 0).setPosition(side*0.807,radius,axle);
          spin.makeRotationX(side*travel/radius);
          wheelMatrix.multiplyMatrices(matrix,local).multiply(spin);
          for (const mesh of closeWheel) mesh.setMatrixAt(wheels,wheelMatrix);
          wheels++;
        }
        near++;
        return;
      }
      for(const mesh of instances) if(mesh!==cab && mesh!==cabLight) mesh.setMatrixAt(visible,matrix);
      body.setColorAt(visible,colors[i]!); roof.setColorAt(visible,colors[i]!);
      visible++;
    });
    for(const batch of [closeBody,closeWheel]) for(const mesh of batch) {
      mesh.count = batch === closeBody ? near : wheels;
      mesh.instanceMatrix.needsUpdate = true;
      if(mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    for(const mesh of instances) {
      mesh.count=mesh===cab||mesh===cabLight ? roofSigns : visible;
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
    }
    renderer.render(scene,camera);
  }
  let live = opts.live === true;
  let location = opts.at;
  const weather = weatherFeed(refreshSky);
  function refreshSky() {
    if (destroyed || !active) return;
    if (!opts.when) weather.update(live ? location : null);
    const { day, palette, cover } = paintSky(opts.when ?? new Date(), location, opts.cover ?? weather.cover(), camera.aspect);
    sky.needsUpdate = true;
    fog.color.set(palette.fog).lerp(new Color(palette.sky),0.20 + palette.glow*0.35).lerp(new Color('#bbc2ca'), cover * day * 0.65);
    fog.far = 205 - cover * 48;
    ambient.color.set('#98b4ed').lerp(new Color('#fffefa'), day);
    ambient.intensity = 0.84 + 1.53*day;
    softbox.color.set('#fffdf7').lerp(new Color('#ffb373'), palette.glow*(1-cover));
    softbox.intensity = 0.55 + day*(1.17 - 0.95*cover);
    street.color.set('#747d8e').lerp(new Color('#fffefa'),day*(1-cover*0.16));
    stone.color.set('#7582a4').lerp(new Color('#ffffff'),day*(1-cover*0.1));
    crowd.color.copy(stone.color);
    for (const mesh of [...closeBody,...closeWheel]) {
      if (mesh.material instanceof MeshStandardMaterial) mesh.material.envMapIntensity = 0.12+0.36*day;
    }
    detail.red.color.set('#ff493a').lerp(new Color('#e41a10'),day);
    tailLights.color.set('#ff3324').lerp(new Color('#be271b'),day);
    if (opts.still) draw();
  }
  const clock = opts.when ? undefined : setInterval(refreshSky, 60_000);
  let ratio=Math.min(devicePixelRatio,1.75);
  function resize() {
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h) return;
    renderer.setPixelRatio(ratio); renderer.setSize(w,h,false);
    camera.aspect=w/h; camera.updateProjectionMatrix();
    refreshSky();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(host); resize();
  let last=performance.now(), slow=0;
  function frame(now:number) {
    if(!active||destroyed) return;
    const dt=Math.max(0,Math.min(0.1,(now-last)/1000));
    last=now; seconds=(seconds+dt)%loop;
    draw();
    slow=dt>1/31 ? slow+1 : Math.max(0,slow-1);
    if(slow>45 && ratio>0.9) {ratio=Math.max(0.9,ratio-0.25); resize(); slow=0;}
    raf=requestAnimationFrame(frame);
  }
  draw();
  if(!opts.still) raf=requestAnimationFrame(frame);
  return {
    setWeather(enabled) {
      live = enabled;
      if (!live) weather.update(null);
      refreshSky();
    },
    setLocation(at) {
      location = at;
      if (!at) weather.update(null);
      refreshSky();
    },
    seek(u) { seconds=u*loop; draw(); },
    setActive(on) {
      if(active===on) return;
      active=on; cancelAnimationFrame(raf);
      if(on) refreshSky();
      if(on&&!opts.still) {last=performance.now(); raf=requestAnimationFrame(frame);}
    },
    destroy() {
      reflections.dispose();
      clearInterval(clock); weather.stop(); sky.dispose();
      destroyed=true; cancelAnimationFrame(raf); observer.disconnect();
      const materials=new Set<Material>();
      scene.traverse(obj=>{
        if(obj instanceof Mesh) {
          obj.geometry.dispose(); materials.add(obj.material);
          if(obj instanceof InstancedMesh) obj.dispose();
        }
      });
      materials.forEach(m=>m.dispose()); textures.forEach(t=>t.dispose());
      renderer.dispose(); renderer.domElement.remove();
    },
  };
}
