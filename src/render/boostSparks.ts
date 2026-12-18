import * as THREE from 'three';
import { CUT_DURATION } from '../sim/constants';
import type { PlayerState } from '../sim/sim';
import type { Actor } from './modelAvatar';

const COUNT = 10;
const UP = new THREE.Vector3(0, 1, 0);

/** A single draw call per burst, driven by the same boost timer on both clients. */
export class BoostSparks {
  readonly mesh = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({ toneMapped: false }), COUNT,
  );
  private particle = new THREE.Object3D();
  private velocity = new THREE.Vector3();
  private heading = 0;

  constructor() {
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const colors = [0xffc126, 0xfff8c0, 0xff8b1f];
    for (let i = 0; i < COUNT; i++) this.mesh.setColorAt(i, new THREE.Color(colors[i % colors.length]));
  }

  update(player: PlayerState, actor: Actor): void {
    const age = CUT_DURATION - player.cut;
    // Let the initial braking step finish so the sparks fly away from the turn.
    if (player.cut <= 0 || age < 0.02 || !actor.root.visible) {
      this.mesh.visible = false;
      return;
    }
    if (!this.mesh.visible) {
      this.mesh.visible = true;
      const { x, z, vx, vz } = player;
      this.heading = Math.atan2(-vz, -vx);
      const [left, right] = actor.footAnchors?.() ?? [];
      const origin = this.mesh.position;
      if (left && right) {
        // The rear shoe plants while the leading foot lifts.
        left.getWorldPosition(origin);
        const other = right.getWorldPosition(this.velocity);
        if ((other.x - origin.x) * vx + (other.z - origin.z) * vz < 0) origin.copy(other);
      } else {
        origin.set(x + 0.2 * Math.cos(this.heading), 0, z + 0.2 * Math.sin(this.heading));
      }
      origin.y = 0.045;
    }
    const t = age - 0.02;
    for (let i = 0; i < COUNT; i++) {
      const angle = this.heading + (i - 4.5) * 0.42;
      const speed = 1.6 + (i * 7 % 10) * 0.21;
      const lift = 0.85 + (i * 3 % 7) * 0.29;
      const v = this.velocity.set(Math.cos(angle) * speed, lift - 9.8 * t, Math.sin(angle) * speed);
      const p = this.particle;
      p.position.set(v.x * t, lift * t - 4.9 * t * t, v.z * t);
      p.quaternion.setFromUnitVectors(UP, v.normalize());
      const size = Math.min(1, player.cut / 0.11);
      p.scale.set(0.021, 0.03 * speed, 0.021).multiplyScalar(size);
      p.updateMatrix();
      this.mesh.setMatrixAt(i, p.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
