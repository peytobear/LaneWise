import { describe, expect, it } from 'vitest';
import { Mesh } from 'three';
import { sedanModel, radius } from '../src/app/sedan';

describe('sedan detail levels', () => {
  for (const studio of [false,true]) {
    it('produces finite body and wheel surfaces for ' + (studio ? 'the showroom' : 'traffic'), () => {
      const model=sedanModel(studio);
      for (const group of [model.body,model.wheel]) {
        expect(group.children.length).toBeGreaterThan(2);
        for (const part of group.children) {
          if (!(part instanceof Mesh)) throw new Error('Expected a batched mesh');
          const {position,normal}=part.geometry.attributes;
          const indices=part.geometry.getIndex();
          expect((indices?.count ?? position.count)%3).toBe(0);
          if(indices) expect(indices.array.every((i:number)=>i>=0 && i<position.count)).toBe(true);
          expect(position.count).toBe(normal.count);
          expect(position.array.every(Number.isFinite)).toBe(true);
          expect(normal.array.every(Number.isFinite)).toBe(true);
          if(group===model.wheel) {
            part.geometry.computeBoundingBox();
            expect(part.geometry.boundingBox.max.y).toBeLessThan(radius+0.005);
          }
        }
      }
    });
  }
});
