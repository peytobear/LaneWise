import {
  Color, Frustum, Sphere, type Camera, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  PlaneGeometry, Float32BufferAttribute, type BufferGeometry, type Material, type Scene, type Texture,
  DoubleSide,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { axles, radius, sedanModel, vehicleTypes, type VehicleType } from './sedan';

export const block = 72, blocks = 8, routeLength = block * blocks, duration = 40;
const tau = Math.PI * 2;
const smooth = (lo: number, hi: number, t: number) => {
  const x = Math.min(1,Math.max(0,(t-lo)/(hi-lo)));
  return x*x*(3-2*x);
};

export function flight(seconds: number) {
  const a = seconds * tau / duration;
  // Integral of a periodic speed curve. Complete one lap without a velocity cut.
  const d = routeLength/tau * (a - 0.29*Math.sin(a) + 0.045*Math.sin(4*a));
  const lift = (from:number,up:number,down:number,end:number) =>
    smooth(from,up,d)*(1-smooth(down,end,d));
  // Rise from the avenue, tilt straight down, then bank across the roofs.
  // The two smooth envelopes overlap so the camera stays aloft between them.
  const overhead = lift(92,180,256,360);
  const downtown = lift(256,360,425,515);
  const x = 1.06*Math.sin(4*a)+0.33*Math.sin(7*a) + overhead*3.4 - downtown*4.3;
  const height = 1.77 + 64*overhead + 73*downtown;
  const pitch = 0.115 - 1.48*overhead - 1.26*downtown;
  const yaw = (0.075*Math.cos(4*a)+0.028*Math.cos(7*a))*(1-overhead)*(1-downtown);
  return {d,x,height,pitch,yaw,bank:0.016*Math.sin(4*a)+0.14*overhead-0.11*downtown};
}

const sequence: VehicleType[] = [
  'suv','taxi','pickup','sport','sedan','borough','suv','sport','pickup','taxi','sedan','suv',
];
const paints = ['#f0f1ed','#20475a','#a7a9ac','#393d42','#7c2526','#c7bfb4','#ebece7','#24324c'];
export function createTraffic(scene:Scene, shade:Material, reflections:Texture, random:()=>number) {
  const vehicles:{x:number; start:number; speed:number; kind:VehicleType; color:Color}[]=[];
  function vehicle(x:number,start:number,speed:number,seed:number) {
    const kind=sequence[seed%sequence.length]!;
    const paint = kind==='taxi' ? '#ffb012' : kind==='borough' ? '#89bc34' :
      kind==='sport' ? ['#ba3024','#195dab','#eaeae6'][Math.floor(random()*3)]! : paints[Math.floor(random()*paints.length)]!;
    vehicles.push({x,start,speed,kind,color:new Color(paint)});
  }
  for(const s of [-1,1]) {
    for(let i=0;i<routeLength/16;i++) vehicle(3.24*s,i*16+random()*4+(s>0?3:0),routeLength/duration,i+(s>0?1:6));
    for(let b=0;b<blocks;b++) for(const offset of [6,23,45,54]) {
      if(Math.abs(offset-(s===1?34+(b%4)*3:18+(b%4)*4))>7)
        vehicle(s*5.96,b*block+offset,0,b+offset+(s>0?0:5));
    }
  }
  const batches:InstancedMesh[]=[];
  function batch(geometry:BufferGeometry,material:Material,capacity:number) {
    const mesh=new InstancedMesh(geometry,material,capacity);
    mesh.frustumCulled=false; mesh.count=0; scene.add(mesh); batches.push(mesh);
    return mesh;
  }
  const bright=new MeshBasicMaterial({vertexColors:true,side:DoubleSide});
  const fittings=new MeshStandardMaterial({vertexColors:true,roughness:0.47,metalness:0.34,side:DoubleSide,envMap:reflections});
  // Keep the same geometry all the way to the fog. Batch fixed-colour
  // finishes together, reserving separate draws for paint and glazing.
  function parts(group:Group,paint:Material|null,capacity:number) {
    const solid:BufferGeometry[]=[], lit:BufferGeometry[]=[], meshes:InstancedMesh[]=[];
    for(const child of group.children) {
      const source=child as Mesh<BufferGeometry,MeshStandardMaterial>;
      const mat=source.material, g=source.geometry;
      if(mat===paint || (mat.roughness<0.14 && !mat.transparent)) {
        mat.envMap=reflections;
        if(mat===paint) {
          mat.roughness=0.34;
          mat.metalness=0.38;
        }
        meshes.push(batch(g,mat,capacity)); continue;
      }
      if(mat.transparent) continue; // Projectors remain visible without a transmission pass.
      const c=new Float32Array(g.attributes.position!.count*3);
      for(let i=0;i<c.length;i+=3) mat.color.toArray(c,i);
      g.setAttribute('color',new Float32BufferAttribute(c,3));
      (mat instanceof MeshBasicMaterial ? lit : solid).push(g);
    }
    if(solid.length) meshes.push(batch(mergeGeometries(solid),fittings,capacity));
    if(lit.length) meshes.push(batch(mergeGeometries(lit),bright,capacity));
    return meshes;
  }
  const wheelMeshes:InstancedMesh[]=[];
  const types=new Map(vehicleTypes.map(kind=>{
    const model=sedanModel(false,kind);
    if(!wheelMeshes.length) wheelMeshes.push(...parts(model.wheel,null,vehicles.length*4));
    return [kind,{paint:model.paint,scale:model.scale,meshes:parts(model.body,model.paint,vehicles.length)}] as const;
  }));
  const shadows=batch(new PlaneGeometry(3.68,7.35).rotateX(-Math.PI/2).translate(0,0.025,0),shade,vehicles.length);
  const base=new Matrix4(), local=new Matrix4(), spin=new Matrix4(), wheel=new Matrix4();
  const frustum = new Frustum(), projection = new Matrix4(), bounds = new Sphere(undefined,3.4);
  function draw(seconds:number,d:number,camera:Camera,visibility:number) {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const mesh of batches) mesh.count=0;
    const a=seconds*tau/duration;
    for(const {x:lane,start,speed,kind,color} of vehicles) {
      const travel=speed===0?0:seconds*speed + Math.sign(lane)*(10*Math.sin(3*a)+4*Math.sin(6*a))+2*Math.sin(4*a+start);
      const depth=((start+travel-d+routeLength*4+100)%routeLength)-100;
      if(depth < -85 || depth>visibility+8) continue;
      const x = lane;
      bounds.center.set(x,0.9,-d-depth);
      if(!frustum.intersectsSphere(bounds)) continue;

      const {meshes,paint,scale}=types.get(kind)!;
      base.makeRotationY(Math.PI).scale(scale).setPosition(x,0,-d-depth);
      for(const mesh of meshes) {
        if(mesh.material===paint) mesh.setColorAt(mesh.count,color);
        mesh.setMatrixAt(mesh.count++,base);
      }
      shadows.setMatrixAt(shadows.count++,base);
      for(const axle of axles) for(const side of [-1,1]) {
        local.makeRotationY(side<0?Math.PI:0).setPosition(0.807*side,radius,axle);
        // Integer wheel turns per lap keep the spokes continuous through time zero.
        const turns = Math.round(routeLength/(tau*radius*scale.y));
        spin.makeRotationX(side*travel*turns*tau/routeLength);
        wheel.multiplyMatrices(base,local).multiply(spin);
        for(const mesh of wheelMeshes) mesh.setMatrixAt(mesh.count++,wheel);
      }
    }
    for(const mesh of batches) {
      mesh.instanceMatrix.needsUpdate=true;
      if(mesh.instanceColor) mesh.instanceColor.needsUpdate=true;
    }
  }
  function light(day:number) {
    for(const mesh of batches) if(mesh.material instanceof MeshStandardMaterial)
      mesh.material.envMapIntensity=0.09+0.24*day;
  }
  return {draw,light};
}
