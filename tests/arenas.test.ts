import { readFileSync } from 'node:fs';
import { Box3, Mesh } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { expect, it } from 'vitest';
import { availableCourts, defaultCourt, resolveCourt } from '../src/courts';
import { prepareArena } from '../src/render/arenas';
import { COURT } from '../src/sim/constants';

it('migrates saved courts and drops unavailable choices', () => {
  expect(resolveCourt('missing')).toBe(defaultCourt);
  expect(resolveCourt('meadow')).toBe(resolveCourt('court_meadow'));
  expect(resolveCourt('neon')).toBe(resolveCourt('court_rooftop'));
});

it.each(availableCourts)('%s aligns the exported playing surfaces', async id => {
  // Keep the GLB geometry and node transforms, omit browser-only image decoding.
  const bytes = readFileSync('public/models/courts/' + id + '.glb');
  const end = 20 + bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.toString('utf8', 20, end));
  json.materials = json.materials.map(() => ({}));
  bytes.fill(32, 20, end);
  bytes.write(JSON.stringify(json), 20);
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const root = prepareArena(scene, id, []);
  root.updateMatrixWorld(true);
  const bounds = (name: string) => new Box3().setFromObject(root.getObjectByName('COURT_' + name)!, true);
  const floor = bounds('Floor');
  expect(floor.min.x).toBeCloseTo(-COURT.HW, 5);
  expect(floor.max.x).toBeCloseTo(COURT.HW, 5);
  expect(floor.max.y).toBeCloseTo(0, 5);
  expect(floor.min.z).toBeCloseTo(0, 5);
  expect(floor.max.z).toBeCloseTo(COURT.L, 5);
  expect(bounds('Tin').max.y).toBeCloseTo(COURT.TIN, 5);
  const positions = (name: string, axis: 'X' | 'Y' | 'Z') => {
    const values = new Set<number>();
    root.getObjectByName('COURT_' + name)!.traverse(mesh => {
      if (!(mesh instanceof Mesh)) return;
      const p = mesh.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) values.add(+p['get' + axis](i).toFixed(5));
    });
    return values;
  };
  expect(positions('GlassBack', 'Z')).toContain(COURT.L / 2);
  expect(positions('FrontWall', 'Z')).toContain(-COURT.L / 2);
  const sides = positions('SideWalls', 'X');
  for (const x of [-COURT.HW, COURT.HW]) expect(sides).toContain(x);
  const lines = positions('Lines', 'Y');
  for (const y of [COURT.TIN, COURT.SERVICE_LINE, COURT.FRONT_OUT, COURT.BACK_OUT]) expect(lines).toContain(y);
  expect(positions('Lines', 'Z')).toContain(+(COURT.SHORT_Z - COURT.L / 2).toFixed(5));
});
