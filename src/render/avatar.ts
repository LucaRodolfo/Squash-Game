import * as THREE from 'three';
import { ModelAvatar, PLAYER_HEIGHT, type PlayerAsset } from './modelAvatar';
import { digits, joints, rigMap, type JointKey } from './rigMap';

// Offline/load-failure model. Give the simple shapes the same anatomical
// parents and bind frames so there is only one animation implementation.
function skeleton(): PlayerAsset {
  const scene = new THREE.Group();
  const map = rigMap('boy');
  const add = (key: JointKey, parent: THREE.Object3D, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = map[key];
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const hips = add('Hips', scene, 0, 0.95, 0);
  const spine = add('Spine', hips, 0, 0.095, 0);
  const mid = add('Spine1', spine, 0, 0.146, 0);
  const chest = add('Spine2', mid, 0, 0.145, 0);
  const neck = add('Neck', chest, 0, 0.19, 0);
  add('Head', neck, 0, 0.098, 0);
  for (const side of ['Left', 'Right'] as const) {
    const sign = side === 'Left' ? 1 : -1;
    const thigh = add(`${side}UpLeg`, hips, sign * 0.1, -0.02, 0);
    const shin = add(`${side}Leg`, thigh, 0, -0.415, 0.02);
    const ankle = add(`${side}Foot`, shin, 0, -0.409, -0.04);
    add(`${side}ToeBase`, ankle, 0, -0.075, 0.137);
    const shoulder = add(`${side}Shoulder`, chest, sign * 0.054, 0.111, 0);
    const arm = add(`${side}Arm`, shoulder, sign * 0.15, 0, 0);
    const fore = add(`${side}ForeArm`, arm, sign * 0.11, -0.276, 0);
    const hand = add(`${side}Hand`, fore, sign * 0.08, -0.246, 0.015);
    hand.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
    for (const [i, digit] of digits.entries()) {
      const thumb = digit === 'Thumb';
      let parent = hand;
      for (const [j, joint] of joints.entries()) {
        const key = `${side}${digit}${joint}` as const;
        parent = j ? add(key, parent, 0, i === 4 ? 0.024 : 0.032, 0)
          : add(key, hand, thumb ? 0.03 * sign : 0, thumb ? 0.041 : 0.106, thumb ? 0.044 : 0.065 - i * 0.026);
      }
    }
  }
  return { scene, height: PLAYER_HEIGHT, floor: 0, character: 'boy', clips: [], clipNames: [], boneNames: Object.values(map), map: null };
}

export class Avatar extends ModelAvatar {
  constructor(shirt: number, shorts: number, skin = 0xe0ac7e) {
    super(skeleton(), false);
    const part = (key: JointKey, geometry: THREE.BufferGeometry, color: number) => {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
      mesh.castShadow = true;
      this.rig.get(key).add(mesh);
      return mesh;
    };
    const segment = (key: JointKey, end: JointKey, r: number, color: number) => {
      const v = this.rig.get(end).position.clone();
      const shape = new THREE.CapsuleGeometry(r, Math.max(0.001, v.length() - 1.3 * r), 4, 10);
      const mesh = part(key, shape, color);
      mesh.position.copy(v).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize());
    };
    part('Hips', new THREE.SphereGeometry(0.127), shorts).scale.x = 1.35;
    segment('Spine', 'Spine1', 0.139, shirt);
    part('Spine1', new THREE.CapsuleGeometry(0.14, 0.112), shirt).scale.x = 1.13;
    part('Spine2', new THREE.CapsuleGeometry(0.14, 0.075), shirt).position.y = 0.053;
    segment('Neck', 'Head', 0.055, skin);
    part('Head', new THREE.SphereGeometry(0.106), skin).position.y = 0.065;
    part('Head', new THREE.SphereGeometry(0.111, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.48), 0x2b2118).position.y = 0.074;
    for (const side of ['Left', 'Right'] as const) {
      segment(`${side}UpLeg`, `${side}Leg`, 0.079, shorts);
      segment(`${side}Leg`, `${side}Foot`, 0.056, skin);
      part(`${side}Foot`, new THREE.BoxGeometry(0.108, 0.085, 0.238), 0xffffff).position.set(0, -0.063, 0.051);
      segment(`${side}Shoulder`, `${side}Arm`, 0.076, shirt);
      segment(`${side}Arm`, `${side}ForeArm`, 0.05, skin);
      segment(`${side}ForeArm`, `${side}Hand`, 0.04, skin);
      part(`${side}Hand`, new THREE.BoxGeometry(0.041, 0.11, 0.083), skin).position.y = 0.053;
      for (const digit of digits) for (const joint of joints) {
        part(`${side}${digit}${joint}`, new THREE.CapsuleGeometry(0.01, 0.014, 2, 6), skin).position.y = 0.014;
      }
    }
  }
}
