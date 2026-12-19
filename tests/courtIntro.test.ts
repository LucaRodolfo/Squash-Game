import { PerspectiveCamera } from 'three';
import { expect, it } from 'vitest';
import { frameIntro } from '../src/render/courtIntro';
import { RallyCamera } from '../src/render/rallyCamera';
import { Sim } from '../src/sim/sim';

it.each(['court_pro_glass', 'court_club', 'court_rooftop', 'court_meadow'] as const)('%s eases into the selected serve camera', court => {
  const sim = new Sim({ seed: 9 });
  sim.startMatch(0);
  for (const dynamic of [true, false]) {
    for (const aspect of [16 / 9, 9 / 16]) {
      const rig = new RallyCamera();
      rig.dynamic = dynamic;
      const camera = new PerspectiveCamera(aspect < 1.5 ? 54 : 46, aspect);
      rig.update(camera, sim, 1 / 60, false);
      const end = camera.clone();
      frameIntro(camera, court, 0);
      expect(camera.position.distanceTo(end.position)).toBeGreaterThan(3);
      for (let i = 1; i <= 180; i++) {
        const previous = camera.quaternion.clone();
        rig.update(camera, sim, 1 / 60, false);
        frameIntro(camera, court, i / 180);
        expect(camera.quaternion.angleTo(previous)).toBeLessThan(0.04);
        if (i === 179) expect(camera.position.distanceTo(end.position)).toBeLessThan(0.005);
      }
      expect(camera.position).toEqual(end.position);
      expect(camera.quaternion.angleTo(end.quaternion)).toBeLessThan(1e-6);
    }
  }
});
