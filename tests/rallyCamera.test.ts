import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { RallyCamera } from '../src/render/rallyCamera';
import { Sim } from '../src/sim/sim';
import { COURT, PLAYER_R } from '../src/sim/constants';

const home = new Vector3(0, 5, COURT.L + 6.3);

function setup(aspect = 16 / 9) {
  const sim = new Sim({ seed: 1 });
  sim.phase = 'live';
  sim.ballVisible = true;
  sim.ball.p = { x: 2, y: 1, z: 2 };
  Object.assign(sim.players[0], { x: 2, z: 2 });
  Object.assign(sim.players[1], { x: 1, z: 3 });
  const camera = new PerspectiveCamera(aspect < 1.5 ? 54 : 46, aspect, 0.1, 80);
  const rig = new RallyCamera();
  function draw(frames = 1, minimal = false, rate = 60) {
    for (let i = 0; i < frames; i++) rig.update(camera, sim, 1 / rate, minimal);
    camera.updateMatrixWorld();
    return camera.position.clone();
  }
  return { rig, camera, sim, draw };
}

describe('rally camera', () => {
  it('follows both players smoothly and restores the original pose when disabled', () => {
    const { rig, sim, camera, draw } = setup();
    const first = draw(), close = draw(120);
    expect(first.x).toBeGreaterThan(0);
    expect(first.x).toBeLessThan(close.x);
    expect(close.z).toBeLessThan(home.z - 1);
    sim.players[1].z = COURT.L - PLAYER_R;
    expect(draw(60).z).toBeGreaterThan(home.z);
    rig.dynamic = false;
    expect(draw()).toEqual(home);
    const original = new PerspectiveCamera();
    original.position.copy(home);
    original.lookAt(0, 1.25, 3);
    expect(camera.quaternion.angleTo(original.quaternion)).toBeLessThan(1e-6);
  });

  it('ignores the hidden partner in drills and recentres for serves', () => {
    const { sim, rig, draw } = setup();
    sim.soloPractice = true;
    sim.players[1].z = 9;
    expect(draw(90).z).toBeLessThan(home.z - 1);
    sim.phase = 'preServe';
    rig.reset();
    expect(draw()).toEqual(home);
  });

  it('tracks at the same rate at 30 and 144 fps', () => {
    const a = setup().draw(15, false, 30);
    const b = setup().draw(72, false, 144);
    expect(a.distanceTo(b)).toBeLessThan(1e-6);
  });

  it.each([16 / 9, 4 / 3, 1, 9 / 16])('frames rear corners even after a sudden return at aspect %f', aspect => {
    const { sim, camera, draw } = setup(aspect);
    draw(120);
    const inFrame = (v: Vector3) => {
      v.project(camera);
      expect(Math.max(Math.abs(v.x), Math.abs(v.y))).toBeLessThan(0.98);
    };
    for (const y of [0.02, COURT.BACK_OUT, COURT.CEILING]) {
      sim.ball.p = { x: -COURT.HW, y, z: COURT.L };
      draw();
      inFrame(new Vector3().copy(sim.ball.p));
    }
    Object.assign(sim.players[1], { x: -COURT.HW + PLAYER_R, z: COURT.L - PLAYER_R });
    draw();
    for (const y of [0, 1.8, 2.35]) inFrame(new Vector3(-COURT.HW, y, COURT.L));
  });

  it('makes one brief impact, independent of tracking, with a stronger smash', () => {
    const { rig, draw } = setup();
    rig.dynamic = false;
    rig.hit(20, 2, false, 1);
    expect(draw()).toEqual(home);
    rig.hit(36, 2, false, 1);
    const drive = draw(2).distanceTo(home);
    expect(drive).toBeGreaterThan(0);
    rig.hit(36, 2, true, 1);
    expect(draw(2).distanceTo(home)).toBeGreaterThan(drive);
    expect(draw(30)).toEqual(home);
    rig.hit(41, 2, true, 1);
    expect(draw(1, true)).toEqual(home);
    rig.shakeEnabled = false;
    rig.hit(41, 2, true, 1);
    expect(draw()).toEqual(home);
    rig.dynamic = true;
    expect(draw(30).z).toBeLessThan(home.z);
  });
});
