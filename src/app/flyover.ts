import { PMREMGenerator } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createTraffic, flight, duration, block, routeLength } from './traffic';
import {
  BoxGeometry, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DirectionalLight,
  DoubleSide, Float32BufferAttribute, Fog, HemisphereLight, InstancedMesh,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry,
  RepeatWrapping, Scene, SRGBColorSpace, TextureLoader, WebGLRenderer,
  type Material, type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { skyPainter, weatherFeed } from './avenueSky';

function rng(seed: number) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }


export interface Flyover { setWeather(enabled: boolean): void; setLocation(at: [number, number] | null): void; setActive(on: boolean): void; destroy(): void; /** testing: jump to a point in the loop (0–1) */ seek(u: number): void }

export function mountFlyover(host: HTMLElement, opts: { live?: boolean; cover?: number; at: [number, number] | null; still: boolean; when?: Date }): Flyover | null {
  let renderer: WebGLRenderer;
  try { renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch { return null; }

  const scene=new Scene(), camera=new PerspectiveCamera(54.4,1,0.12,380);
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
  // Reveal one complete frame when the textures arrive, including on a cold start.
  renderer.domElement.style.opacity='0';
  renderer.domElement.style.transition=opts.still?'none':'opacity 0.45s';
  let remaining=3;
  const loaded=()=>{
    if(destroyed) return;
    if(--remaining===0) {
      draw();
      renderer.domElement.style.opacity='1';
      last=performance.now();
    }
  };
  const loader=new TextureLoader();
  function load(name:string) {
    const t=loader.load(new URL('./avenue/'+name,document.baseURI).href,loaded,undefined,loaded);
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
  const length=block, period=routeLength;
  const iron='#303033';
  const officeMap = new CanvasTexture(canvas(256,512,c=>{
    const random = rng(81);
    c.fillStyle='#adb5bd'; c.fillRect(0,0,256,512);
    for(let y=0;y<32;y++) for(let x=0;x<12;x++) {
      c.fillStyle=['#435466','#697c8a','#42566b','#8d9da8','#465a6b'][Math.floor(random()*5)]!;
      c.fillRect(x*21.33+1,y*16+2,19,12);
    }
  }));
  officeMap.colorSpace=SRGBColorSpace; officeMap.wrapS=officeMap.wrapT=RepeatWrapping;
  textures.push(officeMap);
  const windows = new CanvasTexture(canvas(256,512,c=>{
    const random=rng(211);
    c.fillStyle='#000'; c.fillRect(0,0,256,512);
    for(let y=0;y<32;y++) for(let x=0;x<12;x++) if(random()<0.25) {
      c.fillStyle=random()<0.5?'#f2c594':'#d8edff';
      c.fillRect(x*21.33+2,y*16+3,16,9);
    }
  }));
  windows.colorSpace=SRGBColorSpace; windows.wrapS=windows.wrapT=RepeatWrapping;
  textures.push(windows);
  const office=new MeshStandardMaterial({map:officeMap,vertexColors:true,roughness:0.38,metalness:0.19,
    emissiveMap:windows,emissive:'#fff',emissiveIntensity:0});
  // Let the distant skyline retain contrast as the foreground fades into haze.
  // Fade its silhouette into the sky before the far plane, including roof detail.
  office.transparent=true;
  office.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
      float haze = smoothstep(20.0, 340.0, vFogDepth);
      gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, haze);
      gl_FragColor.a *= 1.0-smoothstep(245.0,336.0,vFogDepth);
    `);
  };
  const rooftop=new MeshStandardMaterial({vertexColors:true,transparent:true});
  rooftop.onBeforeCompile=office.onBeforeCompile;
  function tower(x:number,z:number,w:number,d:number,h:number,tint:string,base=0) {
    const g=new BoxGeometry(w,h,d);
    const uv=g.attributes.uv!;
    for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)*w/20,uv.getY(i)*h/79);
    part(office,g,x,base+h/2,z,tint);
    box(x,base+h,z,w+0.3,0.57,d+0.3,'#999c9f',rooftop);
    box(x,base+h+1,z,w*0.48,2.3,d*0.42,'#676a70',rooftop);
  }
  const chunks:{index:number;meshes:Mesh[]}[]=[];
  for(let b=0;b<period/length;b++) {
    part(street,panel(56,length,0,0,8,9).rotateX(-Math.PI/2),0,0,-36);
    box(0,-0.21,-36,800,0.38,72,'#6d6b67');
    // Extend the grid beyond both curbs for the overhead passes.
    const cityRand=rng(7919+b*83);
    for(const side of [-1,1]) for(let i=0;i<5;i++) for(let j=0;j<2;j++) {
      const x=side*(54+i*33), z=-16-j*36;
      const deep=b>=3&&b<=6;
      const h=9+cityRand()*(deep?67:23)+i*4;
      tower(x,z,20+cityRand()*6,24,h,['#c5c4c8','#efd8c6','#a9bac6','#d5cdbe'][Math.floor(cityRand()*4)]!);
    }
    avenue(b%4);
    const meshes:Mesh[]=[];
    for(const [mat,geos] of batches) {
      const mesh=new Mesh(mergeGeometries(geos),mat);
      scene.add(mesh); meshes.push(mesh);
    }
    chunks.push({index:b,meshes});
    batches.clear();
  }
  function avenue(b:number) {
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
        // Parapets, stair enclosures, vents and water tanks for the aerial passes.
        box(side*17,h+0.04,z,11.8,0.14,w-0.12,'#706f6d');
        box(side*17,h+0.28,z+w/2-0.09,12,0.5,0.18,'#938c83');
        box(side*19,h+0.99,z-1.1,3.5,1.85,2.7,'#898078');
        box(side*14.5,h+0.49,z+1.3,2.18,0.84,1.31,'#aba9a6');
        for(const dz of [0.85,1.78]) part(matte,new CylinderGeometry(0.42,0.42,0.08,10),side*14.5,h+0.94,z+dz,'#434649');
        if((j+b+side)%5===0) {
          for(const offset of [-1,1]) box(side*17+offset,h+1.15,z,0.17,2.3,0.17,iron);
          part(matte,new CylinderGeometry(1.48,1.48,2.9,16),side*17,h+3.5,z,'#715341');
          part(matte,new CylinderGeometry(0.04,1.62,0.94,16),side*17,h+5.42,z,iron);
        }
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
  }
  const room = new RoomEnvironment(), pmrem = new PMREMGenerator(renderer);
  const reflections = pmrem.fromScene(room,0.04);
  room.dispose(); pmrem.dispose();
  const traffic = createTraffic(scene,shade,reflections.texture,rng(914));
  function draw() {
    const {x,height,d,pitch,yaw,bank} = flight(seconds);
    camera.position.set(x,height,-d);
    camera.rotation.set(pitch,-yaw,bank,'YXZ');
    // Project the horizon upwards during climbs, so the sun stays in the sky.
    const fov = 2*Math.tan(camera.fov*Math.PI/360);
    sky.offset.set(Math.tan(yaw)/(camera.aspect*fov),(Math.tan(pitch)-0.115)/fov);
    for(const {index,meshes} of chunks) {
      const start=index*length;
      const depth=(start-d+period+150)%period-150;
      for(const mesh of meshes) {
        const skyline=mesh.material===office || mesh.material===rooftop;
        mesh.visible=depth<=(skyline?345:220) && depth>=-length-Math.max(8,height);
        mesh.position.z=-d-depth;
      }
    }
    traffic.draw(seconds,d,camera,fog.far);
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
    fog.far = 176 - cover * 27;
    ambient.color.set('#98b4ed').lerp(new Color('#fffefa'), day);
    ambient.intensity = 0.84 + 1.53*day;
    softbox.color.set('#fffdf7').lerp(new Color('#ffb373'), palette.glow*(1-cover));
    softbox.intensity = 0.55 + day*(1.17 - 0.95*cover);
    street.color.set('#747d8e').lerp(new Color('#fffefa'),day*(1-cover*0.16));
    stone.color.set('#7582a4').lerp(new Color('#ffffff'),day*(1-cover*0.1));
    crowd.color.copy(stone.color);
    traffic.light(day);
    office.emissiveIntensity=0.67*(1-day);
    if (opts.still) draw();
  }
  const clock = opts.when ? undefined : setInterval(refreshSky, 60_000);
  const ratio=Math.min(devicePixelRatio,1.5);
  function resize() {
    const w=host.clientWidth,h=host.clientHeight;
    if(!w||!h) return;
    renderer.setPixelRatio(ratio); renderer.setSize(w,h,false);
    camera.aspect=w/h; camera.updateProjectionMatrix();
    refreshSky();
  }
  const observer=new ResizeObserver(resize);
  observer.observe(host); resize();
  let last=performance.now();
  function frame(now:number) {
    if(!active||destroyed) return;
    if(remaining>0) {raf=requestAnimationFrame(frame); return;}
    const dt=Math.max(0,Math.min(0.25,(now-last)/1000));
    last=now; seconds=(seconds+dt)%duration;
    draw();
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
    seek(u) { seconds=u*duration; draw(); },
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
