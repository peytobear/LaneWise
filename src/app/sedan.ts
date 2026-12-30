// Street sedan. Coordinates are metres, +Z is forward and Y is up.
import {
  BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, DoubleSide,
  ExtrudeGeometry, Float32BufferAttribute, Group, Path, Shape, LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial,
  MeshStandardMaterial, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3,
  type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const V = (x:number,y:number,z:number) => new Vector3(x,y,z);
const tau = 2*Math.PI;
export const radius = 0.351;
export const axles = [-1.46,1.43];
const mix = (a:number,b:number,t:number) => a+(b-a)*t;
const sq = (x:number) => x*x;
const clamp = (x:number) => Math.min(1,Math.max(0,x));
const ease = (t:number) => clamp(t)**2*(3-2*clamp(t));

const ring = (r:number,t:number,n:number) => new TorusGeometry(r,t,6,n).rotateY(Math.PI/2);
const disk = (r:number,d:number,n:number) => new CylinderGeometry(r,r,d,n).rotateZ(Math.PI/2);

function sample(n:number,point:(t:number)=>Vector3) {
  return Array.from({length:n+1},(_,i)=>point(i/n));
}

// Adjacent patches share their boundary functions, including the door returns.
function patch(n:number,m:number,point:(u:number,v:number)=>Vector3) {
  const p:number[]=[], index:number[]=[];
  for(let j=0;j<=m;j++) for(let i=0;i<=n;i++) {
    point(i/n,j/m).toArray(p,p.length);
    const a=j*(n+1)+i, b=a+n+1;
    if(i<n && j<m) index.push(a,a+1,b,b,a+1,b+1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position',new Float32BufferAttribute(p,3));
  g.setIndex(index); g.computeVertexNormals();
  return g;
}

// One mesh per finish, shared by every nearby vehicle.
function batches() {
  const map=new Map<Material,BufferGeometry[]>();
  function add(mat:Material,g:BufferGeometry,x=0,y=0,z=0) {
    if(!map.has(mat)) map.set(mat,[]);
    const part=g;
    if (!part.index) part.setIndex(Array.from({length:part.attributes.position!.count},(_,i)=>i));
    part.deleteAttribute('uv');
    map.get(mat)!.push(part.translate(x,y,z));
  }
  function finish() {
    const group=new Group();
    for(const [mat,parts] of map) {
      const mesh=new Mesh(mergeGeometries(parts),mat);
      mesh.castShadow=mesh.receiveShadow=true;
      group.add(mesh);
    }
    return group;
  }
  return {add,finish};
}

export const vehicleTypes = ['sedan','suv','pickup','sport','taxi','borough'] as const;
export type VehicleType = typeof vehicleTypes[number];

export function sedanModel(studio=false, type:VehicleType='sedan') {
  const pickup = type==='pickup', sport = type==='sport';
  const suv = type==='suv' || type==='borough';
  const scale = pickup ? V(1.10,1.15,1.15) : suv ? V(1.045,1.064,1.064)
    : sport ? V(1.04,0.933,0.933) : V(1,1,1);
  const {add,finish}=batches();
  const round = (w:number,h:number,d:number,r:number,detail=1) =>
    studio ? new RoundedBoxGeometry(w,h,d,detail,r) : new BoxGeometry(w,h,d);
  const rail = (points:Vector3[],r:number,n=16) =>
    new TubeGeometry(new CatmullRomCurve3(points),studio?n:Math.max(2,Math.floor(n*0.28)),r,studio?6:3,false);
  const paint=new MeshPhysicalMaterial({color:'#ffffff',metalness:0.52,roughness:0.255,
    clearcoat:1,clearcoatRoughness:0.105,side:DoubleSide});
  const glass=new MeshPhysicalMaterial({color:'#101a23',roughness:0.105,metalness:0.32,
    clearcoat:1,clearcoatRoughness:0.04,ior:1.51,side:DoubleSide});
  const trim=new MeshStandardMaterial({color:'#101216',roughness:0.45,side:DoubleSide});
  const rubber=new MeshStandardMaterial({color:'#17191b',roughness:0.86,side:DoubleSide});
  const alloy=new MeshStandardMaterial({color:'#c3c8ce',metalness:0.92,roughness:0.24,side:DoubleSide});
  const red=new MeshBasicMaterial({color:'#ff3026',side:DoubleSide});
  const white=new MeshBasicMaterial({color:new Color('#e1f5ff').multiplyScalar(2.7),side:DoubleSide});
  const redGlass=new MeshPhysicalMaterial({color:'#840914',clearcoat:1,roughness:0.21});
  const lens=new MeshPhysicalMaterial({color:'#d7eaff',ior:1.52,roughness:0.045,thickness:0.016,
    transmission:studio?0.97:0,transparent:!studio,opacity:studio?1:0.16,depthWrite:false});
  const n=studio?120:16;
  const half=2.425;
  const crease=studio?0.004:0.007;
  const width=(z:number)=>0.925+0.026*Math.exp(-sq((Math.abs(z)-1.45)/0.54))-0.093*ease((Math.abs(z)-1.92)/0.505);
  const top=(z:number)=>1.015-0.024*z-0.127*ease((z-1.48)/0.945)-0.029*ease((-z-2.15)/0.275);
  const end=(z:number,f:number)=>z-Math.sign(z)*0.144*Math.abs(f)**3*ease((Math.abs(z)-1.9)/0.525);
  const crown=(side:number,z:number,t:number)=>V(side*width(z)*t,top(z)-0.047*t*t-0.057*t**12,end(z,t));
  const arch=(z:number)=>{
    const d=Math.min(...axles.map(a=>Math.abs(a-z)));
    return 0.194+0.157*ease((0.424-d)/0.034)+Math.sqrt(Math.max(0,0.39**2-d*d));
  };
  const flank=(side:number,z:number,v:number)=>{
    const y=mix(top(z)-0.104,arch(z),v);
    const inset=0.048*ease((0.44-y)/0.25)+0.014*Math.exp(-sq((y-0.64)/0.15));
    return V(side*(width(z)+0.016*Math.sin(Math.PI*clamp((y-0.2)/0.72))-inset),y,end(z,1));
  };
  add(trim,round(1.46,0.125,4.34,0.05),0,0.246,0);
  for(const side of [-1,1]) {
    const deckStart=pickup ? -0.76 : -half;
    add(paint,patch(studio?24:6,n,(u,v)=>crown(side,mix(deckStart,half,v),u)));
    if(pickup) {
      add(paint,patch(5,12,(u,v)=>crown(side,mix(-half,deckStart,v),0.84+u*0.16)));
      add(trim,round(0.065,0.055,1.52,0.017),side*0.794,1.025,-1.52);
      add(trim,new BoxGeometry(0.048,0.4,1.56),side*0.771,0.818,-1.55);
      add(trim,new BoxGeometry(0.022,0.65,0.014),side*0.931,0.604,-0.775);
    }
    const edges=pickup?[-half,-0.76,-0.041,0.993,half]:[-half,-1.14,-0.215,0.993,half];
    // Individually tessellated doors, with inset dark backing and rolled edges.
    const boundary=(i:number,v:number)=>edges[i]!+
      (i===1&&!pickup?0.235*ease(v*1.6):i===2?0.025*v:i===3?-0.029*v:0);
    for(let i=0;i<4;i++) {
      const at=(u:number,v:number)=>flank(side,mix(boundary(i,v)+(i && !(sport&&i===2)?crease:0),
        boundary(i+1,v)-(i<3 && !(sport&&i===1)?crease:0),u),v);
      add(paint,patch(i===0||i===3?n:Math.ceil(n/4),studio?28:5,at));
      if(i>0 && !(sport && i===2)) {
        add(trim,patch(studio?2:1,studio?24:5,(u,v)=>flank(side,boundary(i,v)+(2*u-1)*crease*1.4,v)));
        add(paint,rail(sample(22,v=>at(0,v)),crease*0.44,24));
      }
    }
    for(const a of axles) {
      const lip=sample(40,t=>flank(side,a-0.414*Math.cos(t*Math.PI),1));
      add(trim,rail(lip,0.015,42));
      if(studio) add(paint,rail(lip.map(p=>p.clone().add(V(side*0.004,0.016,0))),0.011,42));
      add(trim,disk(0.38,0.06,studio?48:10),side*0.624,radius+0.033,a);
      add(trim,new CylinderGeometry(0.383,0.383,0.312,studio?48:10,1,true,-0.35,Math.PI+0.7).rotateZ(Math.PI/2),side*0.766,radius,a);
    }
    add(trim,round(0.096,0.087,2.035,0.028),side*0.883,0.195,0);
    add(alloy,round(0.014,0.016,1.94,0.006),side*0.93,0.214,0);
    for(const z of sport?[-0.823]:pickup?[-0.57,0.114]:[-0.91,0.025]) {
      const p=flank(side,z,0.163);
      add(trim,round(0.032,0.049,0.204,0.015),p.x,p.y,z);
      add(paint,round(0.048,0.033,0.177,0.014),p.x+side*0.012,p.y+0.004,z);
    }
    for(const sign of (pickup||suv ? [1] : [-1,1])) {
      const gap=sample(28,t=>crown(side,sign*mix(sign>0?0.98:1.52,half,t),0.83-0.12*t));
      add(trim,rail(gap,crease,30));
      add(trim,rail(sample(22,t=>flank(side,sign*mix(1.875,half,t),0.53-0.13*t)),crease,22));
    }
  }

  // A continuous bowed canopy. The glass narrows toward the roof rail.
  const roofY=(z:number)=>suv
    ? 1.685-0.041*sq(z+0.56)-0.56*ease((-z-1.83)/0.43)-0.615*ease((z-0.36)/0.9)
    : pickup ? 1.632-0.03*sq(z)-0.62*ease((-z-0.59)/0.17)-0.614*ease((z-0.43)/0.84)
    : sport ? 1.351-0.11*sq(z+0.22)-0.218*ease((z-0.04)/1.11)-0.15*ease((-z-0.57)/1.04)
    : 1.467-0.094*sq(z+0.24)-0.30*ease((z-0.18)/1.03)-0.222*ease((-z-0.66)/1.08);
  const belt=(z:number)=>top(z)-0.039;
  const railW=(z:number)=>0.865-0.164*clamp((roofY(z)-belt(z))/0.39);
  const roof=(z:number,t:number)=>V(railW(z)*t,roofY(z)-0.062*t*t,z);
  const windowAt=(s:number,z:number,v:number)=>V(s*mix(0.868,railW(z),v),
    mix(belt(z)-0.025,roofY(z)-0.062,v),z);
  const rear=suv?-2.26:pickup?-0.76:-1.54, front=suv||pickup?1.26:sport?1.12:1.19;
  const roofStart=suv?-1.85:pickup?-0.59:-0.815, roofEnd=sport?0.109:pickup||suv?0.412:0.275;
  for(const [a,b,mat] of [[rear,roofStart,glass],[roofStart,roofEnd,paint],[roofEnd,front,glass]] as const) {
    add(mat,patch(studio?32:6,studio?32:6,(u,v)=>roof(mix(a,b,v),2*u-1)));
    add(trim,rail(sample(18,u=>roof(a,2*u-1)),crease,20));
  }
  for(const side of [-1,1]) {
    add(glass,patch(n,studio?6:1,(u,v)=>windowAt(side,mix(rear,front,u),v)));
    const border=sample(38,t=>roof(mix(rear,front,t),side));
    add(paint,rail(border,0.033,40));
    add(alloy,rail(border.map(p=>p.clone().add(V(side*0.021,-0.027,0))),0.009,40));
    add(trim,rail(sample(24,t=>windowAt(side,mix(rear,front,t),0.045)),0.024,26));
    add(alloy,rail(sample(24,t=>V(0.88*side,belt(mix(rear,front,t)),mix(rear,front,t))),0.009,26));
    const pillars:[number,number,number,Material][] = [[0.98,0.066,-0.36,paint]];
    if(!sport) pillars.push([pickup?-0.041:-0.215,0.112,0.054,trim]);
    if(!pickup) pillars.push([-1.13,0.105,0.206,paint]);
    if(suv) pillars.push([-1.93,0.146,0.07,paint]);
    for(const [z,w,tilt,mat] of pillars) {
      add(mat,patch(studio?3:1,studio?12:3,(u,v)=>windowAt(side,z+(u-0.5)*w+v*tilt,v).add(V(side*0.008,0,0))));
    }
    const pillar=suv?-1.93:pickup?-0.66:-1.12;
    add(paint,patch(studio?10:3,studio?5:3,(u,v)=>windowAt(side,mix(rear,pillar+(suv?0.07:pickup?0.09:0.19)*v,u),v).add(V(side*0.006,0,0))));
    if(suv) {
      add(trim,rail(sample(12,t=>roof(mix(-1.74,0.2,t),side*0.81).add(V(0,0.051,0))),0.028,14));
      add(trim,round(0.14,0.06,1.98,0.021),side*0.944,0.219,0);
      const pillarLamp=sample(10,t=>roof(mix(-2.25,-2.049,t),side).add(V(0,0,-0.018)));
      add(redGlass,rail(pillarLamp,0.046,12));
      add(red,rail(pillarLamp.map(p=>p.clone().add(V(0,0,-0.041))),0.013,12));
    }
    if(sport) {
      add(trim,round(0.042,0.156,0.131,0.02),side*0.94,0.455,-0.849);
      add(trim,round(0.05,0.093,0.077,0.016),side*0.53,1.105,-2.157);
    }
    add(trim,rail([V(side*0.842,1.003,0.78),V(side*0.917,1.035,0.75),V(side*1.01,1.061,0.72)],0.028,8));
    add(trim,round(0.218,0.105,0.143,0.049,2),side*1.018,1.089,0.737);
    add(paint,round(0.219,0.081,0.137,0.036,2),side*1.018,1.112,0.744);
    add(glass,round(0.175,0.071,0.014,0.006),side*1.018,1.095,0.668);
  }
  if(pickup) {
    add(trim,new BoxGeometry(1.56,0.052,1.63),0,0.647,-1.561);
    for(let i=-6;i<=6;i++) add(rubber,new BoxGeometry(0.041,0.025,1.48),i*0.114,0.681,-1.55);
    add(trim,new BoxGeometry(1.575,0.39,0.054),0,0.824,-0.782);
    add(paint,round(1.58,0.394,0.108,0.03),0,0.835,-2.34);
    add(trim,round(0.349,0.059,0.032,0.014),0,0.943,-2.462);
    add(alloy,round(1.76,0.113,0.19,0.04),0,0.322,-2.378);
    add(trim,round(1.16,0.326,0.08,0.034),0,0.58,2.428);
    for(let i=-3;i<=3;i++) add(alloy,new BoxGeometry(0.042,0.27,0.022),i*0.146,0.58,2.476);
  }
  if(sport) {
    add(trim,round(1.63,0.043,0.218,0.021),0,1.164,-2.157);
    add(red,round(1.09,0.023,0.026,0.011),0,0.877,-2.469);
    add(trim,round(1.72,0.049,0.28,0.024),0,0.195,2.316);
  }
  if(suv) add(paint,round(1.55,0.066,0.272,0.032),0,1.585,-1.942);
  if(type==='taxi'||type==='borough') {
    const h=suv?1.673:1.46, w=suv?0.84:0.625;
    add(trim,round(w,0.236,0.38,0.043),0,h+0.101,-0.299);
    add(white,round(w-0.062,0.146,0.391,0.018),0,h+0.107,-0.299);
    for(const s of [-1,1]) {
      if(suv) add(alloy,round(0.029,0.071,1.94,0.01),s*0.932,0.51,0);
      else for(let k=0;k<16;k++) add(trim,new BoxGeometry(0.027,0.055,0.058),s*0.931,0.485+0.055*(k%2),-0.914+0.116*k);
      add(trim,disk(0.114,0.031,studio?24:10),s*0.929,0.703,0.494);
      add(white,new BoxGeometry(0.014,0.116,0.028),s*0.947,0.691,0.494);
      add(white,new BoxGeometry(0.014,0.027,0.125),s*0.947,0.757,0.494);
    }
  }
  for(const s of [-1,1]) {
    const z=s*half;
    const face=(f:number,v:number)=>{
      const p=crown(1,z,f);
      p.y=mix(p.y,0.198,v);
      p.z+=s*(0.035*Math.sin(v*Math.PI)-0.024*ease((v-0.82)*6));
      p.x*=1-0.048*ease((v-0.68)*3);
      return p;
    };
    add(paint,patch(studio?48:10,studio?14:5,(u,v)=>face(2*u-1,v)));
    add(trim,rail(sample(44,u=>face(2*u-1,0.4)),crease,46));
    add(trim,rail(sample(44,u=>face(2*u-1,0.94)),0.025,46));
    for(const side of [-1,1]) {
      add(paint,patch(studio?4:1,studio?16:4,(u,v)=>flank(side,z,v).lerp(face(side,v),u)));
      add(trim,rail(sample(5,t=>flank(side,z,0.4).lerp(face(side,0.4),t)),crease,6));
      add(trim,rail(sample(16,t=>face(side*mix(0.71,0.83,t),0.4*t)),crease,16));
    }
  }
  // Lower grille, splitter, diffuser and twin outlets.
  add(trim,round(1.29,0.234,0.124,0.057,2),0,0.39,2.407);
  add(trim,round(0.86,0.14,0.078,0.036,2),0,0.649,2.418);
  add(trim,round(1.51,0.137,0.144,0.058,2),0,0.302,-2.369);
  for(let k=-2;k<=2;k++) add(rubber,new BoxGeometry(1.15,0.012,0.018),0,0.39+k*0.039,2.477);
  for(const s of [-1,1]) {
    add(alloy,round(0.205,0.077,0.109,0.037,2),s*0.593,0.29,-2.408);
    add(trim,round(0.181,0.057,0.034,0.027),s*0.593,0.29,-2.455);
    // Individual lamp buckets follow the curvature of the fascia.
    const light=(mat:Material,g:BufferGeometry,x:number,y:number,depth:number,dir:number)=>{
      // Bend the whole light stack to match the fascia, including the cover.
      const pos=g.attributes.position!;
      for(let i=0;i<pos.count;i++) {
        const f=Math.abs(s*x+pos.getX(i))/0.832;
        const base=half-0.144*f**3+(y<0.55?0.033:0.024);
        pos.setZ(i,pos.getZ(i)+dir*(base+depth));
      }
      g.computeVertexNormals();
      add(mat,g,s*x,y,0);
    };
    light(trim,round(0.496,0.14,0.09,0.041,2),0.585,0.691,-0.024,1);
    light(lens,round(0.488,0.137,0.061,0.03,2),0.585,0.691,0.036,1);
    for(let j=0;j<3;j++) {
      const x=0.49+0.104*j, z=0.032;
      if(studio) light(alloy,new TorusGeometry(0.033,0.005,6,20),x,0.68,z,1);
      light(white,new CylinderGeometry(0.025,0.025,0.016,studio?18:6).rotateX(Math.PI/2),x,0.68,z,1);
      if(studio) light(lens,new SphereGeometry(0.03,24,12).scale(1,1,0.62),x,0.68,z+0.006,1);
    }
    light(white,round(0.41,0.012,0.012,0.005),0.587,0.739,0.034,1);
    light(trim,round(0.16,0.184,0.09,0.039),0.718,0.407,-0.026,1);
    light(trim,round(0.579,0.153,0.104,0.045),0.537,0.85,-0.028,-1);
    light(redGlass,round(0.554,0.134,0.086,0.038),0.537,0.85,-0.012,-1);
    for(const dy of [-0.033,0.033])
      light(red,round(0.487,0.016,0.015,0.007),0.54,0.85+dy,0.035,-1);
    for(let j=0;j<5;j++) light(red,new BoxGeometry(0.013,0.054,0.013),0.654+j*0.024,0.85,0.035,-1);
    light(redGlass,round(0.165,0.033,0.058,0.016),0.676,0.44,-0.014,-1);
  }
  for(const s of [-1,1]) {
    add(trim,rail(sample(20,t=>crown(s,pickup?-0.76:-1.14,1-0.062*t)),crease));
    if(!sport) add(trim,rail(sample(20,t=>crown(s,pickup?-0.041:-0.215,1-0.062*t)),crease));
    add(trim,rail(sample(20,t=>crown(s,0.993,1-0.12*t)),crease));
  }
  add(trim,round(0.464,0.201,0.054,0.022),0,0.599,-2.463);
  const plate=new MeshBasicMaterial({color:'#edcb78'});
  add(plate,round(0.378,0.161,0.018,0.008),0,0.599,-2.498);
  add(alloy,round(0.406,0.019,0.028,0.009),0,0.73,-2.47);
  add(alloy,disk(0.046,0.026,studio?24:8).rotateY(Math.PI/2),0,0.885,-2.453);
  if(studio) add(trim,disk(0.033,0.027,24).rotateY(Math.PI/2),0,0.885,-2.456);
  if(!pickup&&!suv&&!sport) add(red,round(0.38,0.016,0.022,0.007),0,1.159,-1.278);

  // One spinning assembly per wheel. Local +X faces outboard.
  const wheels=batches(), put=wheels.add, sides=studio?96:12;
  const tread:number[][]=[];
  if(studio) for(const x of [-0.071,-0.027,0.016,0.063])
    tread.push([radius,x-0.005],[0.343,x-0.003],[0.343,x+0.003],[radius,x+0.005]);
  const profile=[
    [0.233,-0.106],[0.271,-0.128],[0.313,-0.126],[0.342,-0.115],[0.35,-0.099],
    [radius,-0.079],...tread,[radius,0.075],[0.35,0.099],[0.342,0.115],[0.313,0.126],
    [0.271,0.128],[0.238,0.115],[0.233,0.106],
  ];
  put(rubber,new LatheGeometry((studio?profile:[[0.229,-0.11],[radius,-0.11],[radius,0.11],[0.229,0.11]]).map(([r,x])=>new Vector2(r,x)),sides).rotateZ(-Math.PI/2));
  put(trim,disk(0.234,0.09,sides),-0.054);
  if(studio) put(alloy,ring(0.231,0.009,sides),0.114);
  else put(alloy,new CylinderGeometry(0.231,0.231,0.018,sides,1,true).rotateZ(Math.PI/2),0.106);
  put(alloy,disk(0.055,0.031,sides),0.094);
  if(studio) put(trim,disk(0.031,0.012,24),0.108);
  const steel=new MeshStandardMaterial({color:'#73767a',metalness:0.65,roughness:0.42});
  if(studio) {
    const rotor=new Shape();
    rotor.absarc(0,0,0.191,0,tau,false);
    for(let j=0;j<22;j++) for(let k=0;k<3;k++) {
      const a=tau*j/22+k*0.074, r=0.132+k*0.023;
      const hole=new Path();
      hole.absarc(r*Math.cos(a),r*Math.sin(a),0.004,0,tau,true);
      rotor.holes.push(hole);
    }
    put(steel,new ExtrudeGeometry(rotor,{depth:0.022,curveSegments:8,bevelSize:0.0004,bevelThickness:0.0004,bevelSegments:1}).rotateY(Math.PI/2),0.034);
  } else put(steel,disk(0.191,0.022,sides),0.045);
  if(studio) put(trim,disk(0.081,0.03,sides),0.045);
  for(let i=0;i<5;i++) {
    const a=tau*i/5;
    for(const s of [-1,1]) {
      const spoke=studio?round(0.027,0.197,0.023,0.008):new BoxGeometry(0.027,0.197,0.023);
      put(alloy,spoke.rotateX(s*0.21).rotateZ(-0.082).translate(0.094,0.134,s*0.024).rotateX(a));
    }
    if(studio) put(alloy,disk(0.007,0.016,8),0.106,0.041*Math.cos(a),0.041*Math.sin(a));
  }
  if(studio) {
    for(const r of [0.248,0.254,0.316]) put(trim,ring(r,0.0015,96),0.125);
    // Moulded tread ribs, shoulder blocks and staggered drainage grooves.
    for(let j=0;j<68;j++) {
      for(const [x,w,angle] of [[-0.089,0.031,0.32],[-0.049,0.038,-0.48],[-0.005,0.036,-0.46],
        [0.039,0.044,0.61],[0.087,0.039,0.31]] as const) {
        put(trim,new BoxGeometry(w,0.0012,0.004).rotateY(angle).translate(x,0.3507,0).rotateX(tau*j/68+x));
      }
    }
    for(const a of axles) for(const s of [-1,1])
      add(redGlass,round(0.039,0.185,0.068,0.019),s*0.876,radius,a-0.145);
  }
  return {body:finish(),wheel:wheels.finish(),paint,red,scale};
}

export function displaySedan(color:string,type:VehicleType="sedan") {
  const car=sedanModel(true,type);
  car.body.scale.copy(car.scale);
  car.paint.color.set(color);
  for(const a of axles) for(const side of [-1,1]) {
    const wheel=car.wheel.clone();
    wheel.position.set(0.807*side,radius,a);
    if(side<0) wheel.rotation.y=Math.PI;
    car.body.add(wheel);
  }
  return car.body;
}
