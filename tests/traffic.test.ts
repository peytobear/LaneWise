import { describe, expect, it } from 'vitest';
import { Box3 } from 'three';
import { sedanModel, vehicleTypes } from '../src/app/sedan';
import { block, duration, flight, routeLength } from '../src/app/traffic';

describe('avenue, bird’s-eye and rooftops', () => {
  it('completes a continuous lap, always travelling forward', () => {
    const end=flight(duration), start=flight(0);
    expect(end.d-start.d).toBeCloseTo(routeLength);
    for(const field of ['x','height','pitch','yaw','bank'] as const)
      expect(end[field]).toBeCloseTo(start[field]);
    const samples=Array.from({length:duration*30+1},(_,i)=>flight(i/30));
    for(const [i,s] of samples.entries()) {
      if(i>0) expect(s.d).toBeGreaterThan(samples[i-1]!.d);
      if(s.height<3) expect(Math.abs(s.x)).toBeLessThan(1.6);
      // Clear each intersection's suspended traffic signals.
      if(Math.abs(s.d%block-56)<1) expect(s.height<4 || s.height>7).toBe(true);
    }
    expect(samples.some(s=>s.pitch < -1.3)).toBe(true);
    expect(flight(0).height).toBeCloseTo(1.77);
    expect(flight(15).pitch).toBeLessThan(-1.3);
    expect(flight(27).height).toBeGreaterThan(70);
    expect(samples.filter(s=>s.d>=180 && s.d<=425).every(s=>s.height>60)).toBe(true);
  });
  it('uses different profiles for all six traffic and showroom bodies', () => {
    for(const studio of [false,true]) {
      const bodies=vehicleTypes.map(type=>{
        const model=sedanModel(studio,type);
        const size=new Box3().setFromObject(model.body);
        const height=size.max.y*model.scale.y;
        expect(height).toBeGreaterThan(1.15);
        return height.toFixed(3);
      });
      expect(new Set(bodies).size).toBe(6);
    }
  });
});
