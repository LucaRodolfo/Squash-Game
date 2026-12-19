import { CubicBezierCurve3, MathUtils, Vector3, type PerspectiveCamera } from 'three';
import type { Court } from '../courts';

export const INTRO_SECONDS = 3.6;

// All paths end at the current gameplay pose, including the extra
// distance needed to fit the court on narrow screens.
const paths = {
  court_club: new CubicBezierCurve3(
    new Vector3(2.1, 1.1, 7), new Vector3(-1, 1.8, 8), new Vector3(-1.5, 4, 12)),
  court_pro_glass: new CubicBezierCurve3(
    new Vector3(-2.15, 0.36, 5.1), new Vector3(1.6, 0.55, 8.5), new Vector3(0.75, 5.8, 13.3)),
  court_rooftop: new CubicBezierCurve3(
    new Vector3(-3.85, 4.08, 8.85), new Vector3(-3.24, 3.75, 11.6), new Vector3(2.2, 1.4, 14.1)),
  court_meadow: new CubicBezierCurve3(
    new Vector3(4.6, 0.18, 10.6), new Vector3(6.8, 0.65, 12.8), new Vector3(4.5, 6.7, 15.7)),
};
const target = new Vector3();
const endTarget = new Vector3();

/** Called after the normal camera has been positioned for this frame. */
export function frameIntro(camera: PerspectiveCamera, court: Court, progress: number): void {
  if (progress >= 1) return;
  const path = paths[court];
  path.v3.copy(camera.position);
  camera.getWorldDirection(endTarget).multiplyScalar(13.5).add(camera.position);
  // Start already moving, then decelerate gently into the serve.
  const t = progress * (1 + progress * (1 - progress));
  path.getPoint(t, camera.position);
  if (court === 'court_pro_glass') target.set(0.6, 0.32, 0.6);
  else if (court === 'court_rooftop') target.set(0.65, 2.6, 3.4);
  else target.set(0.6, 1.65, 4.3);
  target.lerp(endTarget, MathUtils.smoothstep(t, 0, 1));
  camera.lookAt(target);
}
