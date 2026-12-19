const handSides = ['Right', 'Left'] as const;
import { Bone, Group, Object3D, Quaternion, Vector3, Matrix4 } from 'three';
import { digits, joints, rigMap, type Character, type JointKey, type Side, type RigMap } from './rigMap';

export const probes = ['knee', 'elbow', 'forward', 'side', 'twist', 'curl', 'thumb'] as const;
export type Probe = typeof probes[number];
type Bind = { q: Quaternion; inverse: Quaternion; p: Vector3; world: Quaternion; point: Vector3; last: Quaternion };
type FingerPose = { bone: Bone; relaxed: Quaternion; bent: Quaternion; spread: Quaternion; squeeze: Quaternion; axis: Vector3 };
const Y = new Vector3(0, 1, 0);
const rad = Math.PI / 180;
// Centreline radii around the grip, in mm, from knuckle to tip. Account for
// different pad thicknesses without changing the lengths of the bones.
const wrap = {
  boy:  { Index: [32, 31, 29], Middle: [30, 30, 30], Ring: [30, 31, 31], Pinky: [25, 25, 25] },
  girl: { Index: [33, 28, 30], Middle: [29, 26, 24], Ring: [24, 24, 24], Pinky: [24, 24, 24] },
};

/** One instance per skin. Calibration happens in the neutral player frame
 * (+X right, +Y up, -Z forward), before placement in the court. */
export class CharacterRig {
  readonly map: RigMap;
  readonly bones = new Map<string, Bone>();
  readonly rest = new Map<Bone, Bind>();
  readonly socket = new Group();
  readonly leftPalmNormal = new Vector3();
  readonly grip = new Vector3();
  private readonly fingers: Record<Side, FingerPose[]> = { Right: [], Left: [] };
  private readonly keys = new Map<string, JointKey>();
  private readonly delta = new Quaternion();
  private readonly parent = new Quaternion();
  private readonly temp = new Quaternion();

  constructor(root: Object3D, readonly character: Character) {
    this.map = rigMap(character);
    root.updateWorldMatrix(true, true);
    for (const key of Object.keys(this.map) as JointKey[]) {
      const name = this.map[key];
      const bone = root.getObjectByName(name);
      if (!(bone instanceof Bone) || this.keys.has(name)) throw Error(character + ': invalid joint ' + name);
      this.keys.set(name, key);
      this.bones.set(key, bone);
      const q = bone.quaternion.clone().normalize();
      this.rest.set(bone, {
        q, inverse: q.clone().invert(), last: new Quaternion(), p: bone.position.clone(),
        world: bone.getWorldQuaternion(new Quaternion()).normalize(), point: bone.getWorldPosition(new Vector3()),
      });
    }
    this.calibrateHand('Right');
    this.calibrateHand('Left');
  }

  get(key: JointKey): Bone { return this.bones.get(key)!; }
  resolve(name: string): Bone | undefined { return this.bones.get(this.keys.get(name) ?? name); }
  bind(key: JointKey): Bind { return this.rest.get(this.get(key))!; }

  reset(): void {
    for (const [bone, bind] of this.rest) {
      bone.quaternion.copy(bind.q);
      bone.position.copy(bind.p);
    }
  }

  /** Convert a player-space bend axis into this joint's own rest frame. */
  localAxis(key: JointKey, axis: Vector3): Vector3 {
    return axis.clone().normalize().applyQuaternion(this.bind(key).world.clone().invert());
  }

  rotate(key: JointKey, axis: Vector3, degrees: number): void {
    this.apply(this.get(key), this.delta.setFromAxisAngle(axis, degrees * rad));
  }

  /** The only rotation write for an animation target. A layer always supplies a
   * delta in the local bind frame, even for world-space constraints. */
  private apply(bone: Bone, delta: Quaternion): void {
    bone.quaternion.copy(this.rest.get(bone)!.q).multiply(delta).normalize();
  }

  sample(bone: Bone, target: Quaternion, weight: number): void {
    const bind = this.rest.get(bone)!;
    this.delta.multiplyQuaternions(bind.inverse, bone.quaternion);
    this.temp.multiplyQuaternions(bind.inverse, target);
    this.apply(bone, this.delta.slerp(this.temp, weight));
  }

  turn(bone: Bone, rotation: Quaternion): void {
    const bind = this.rest.get(bone)!;
    this.parent.setFromRotationMatrix(this.rotationMatrix.extractRotation(bone.parent!.matrixWorld));
    this.temp.copy(this.parent).invert().multiply(rotation).multiply(this.parent);
    this.delta.copy(bind.inverse).multiply(this.temp).multiply(bone.quaternion);
    this.apply(bone, this.delta);
    bone.updateMatrixWorld(true);
  }
  private readonly rotationMatrix = new Matrix4();

  /** Reduce axial roll at a fast change of direction. The tip axis is in
   * wrist-local coordinates, so rolling around it leaves string contact fixed. */
  stabilizeWrist(tipAxis: Vector3, limit: number): void {
    const bone = this.get('RightHand'), bind = this.rest.get(bone)!;
    const last = this.parent.copy(bind.q).multiply(bind.last);
    if (last.angleTo(bone.quaternion) <= limit) return;
    const change = this.temp.copy(last).invert().multiply(bone.quaternion);
    const roll = change.x * tipAxis.x + change.y * tipAxis.y + change.z * tipAxis.z;
    const twist = this.delta.set(tipAxis.x * roll, tipAxis.y * roll, tipAxis.z * roll, change.w).normalize();
    const minimal = this.temp.copy(bone.quaternion).multiply(twist.invert());
    const swing = last.angleTo(minimal);
    const remaining = Math.acos(Math.min(1, Math.cos(limit / 2) / Math.max(1e-6, Math.cos(swing / 2)))) * 2;
    const arc = minimal.angleTo(bone.quaternion);
    if (arc < 1e-5) return;
    minimal.slerp(bone.quaternion, Math.min(1, remaining / arc));
    this.apply(bone, this.delta.multiplyQuaternions(bind.inverse, minimal));
  }

  /** Ease independent channels after composition. The striking chain must reach
   * its solved target exactly on the hit frame. Foot locks are solved separately. */
  blend(keys: readonly JointKey[], amount: number, maxAngle = Math.PI): void {
    for (const key of keys) {
      const bone = this.get(key), bind = this.rest.get(bone)!;
      this.delta.multiplyQuaternions(bind.inverse, bone.quaternion);
      // High-speed changes in the IK bend plane can produce equivalent
      // targets a half-turn apart. Take the short arc at a bounded speed.
      const arc = maxAngle < Math.PI ? bind.last.angleTo(this.delta) : 0;
      const weight = arc * amount > maxAngle ? maxAngle / arc : amount;
      this.apply(bone, bind.last.slerp(this.delta, weight));
    }
  }

  private calibrateHand(side: Side): void {
    const hand = this.get(`${side}Hand`);
    const wrist = this.rest.get(hand)!;
    const scale = hand.getWorldScale(new Vector3()).x;
    const sign = side === 'Right' ? 1 : -1;
    const bases = digits.slice(1).map(d => this.bind(`${side}${d}Proximal`).point.clone().sub(wrist.point));
    const centre = bases.reduce((p, v) => p.add(v), new Vector3()).multiplyScalar(0.25);
    // Socket Z points along the handle from pinky to index, Y along the palm.
    const z = bases[0].clone().sub(bases[3]).normalize();
    const x = centre.clone().cross(z).normalize();
    const y = z.clone().cross(x);
    const frame = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
    const inverse = frame.clone().invert();
    const boy = this.character === 'boy';
    // The knuckles are farther from the wrist on the boy. Dimensions in metres.
    const grip = new Vector3(-sign * (boy ? 0.032 : 0.030), centre.dot(y) - (boy ? 0.012 : 0.014), centre.dot(z));
    if (side === 'Right') {
      this.socket.name = 'Right palm socket';
      this.socket.quaternion.copy(wrist.world).invert().multiply(frame);
      this.grip.copy(grip).divideScalar(scale);
      hand.add(this.socket);
    } else this.leftPalmNormal.copy(x).applyQuaternion(wrist.world.clone().invert());

    for (const [i, digit] of digits.entries()) {
      const thumb = digit === 'Thumb';
      const keys = joints.map(j => `${side}${digit}${j}` as const);
      const point = this.bind(keys[0]).point.clone().sub(wrist.point).applyQuaternion(inverse);
      const parent = wrist.world.clone();
      for (const [j, key] of keys.entries()) {
        const bone = this.get(key), bind = this.bind(key);
        const length = j < 2 ? this.bind(keys[j + 1]).point.distanceTo(bind.point) : 0.023;
        const dir = new Vector3();
        if (digit === 'Thumb') {
          // Oppose the fingers, crossing the handle below the index knuckle.
          dir.set(-sign * [0.022, 0.032, 0.024][j], [-0.048, -0.016, 0.008][j],
            [0.019, 0.024, 0.012][j]).add(grip).sub(point).normalize();
        } else {
          // Wrap a chain of fixed-length segments around the 16 mm handle.
          // Leave room for the pads, and separate the index from the other fingers.
          const dx = point.x - grip.x, dy = point.y - grip.y;
          const r = Math.hypot(dx, dy);
          const dz = (i === 1 ? 0.14 : i === 2 && boy ? 0.09 : -0.035) * length;
          const span = Math.sqrt(length * length - dz * dz);
          const radius = wrap[this.character][digit][j] / 1000;
          const arc = Math.acos(Math.max(-1, Math.min(1, (r*r + radius*radius - span*span) / (2*r*radius))));
          const a = Math.atan2(dy, dx) + sign * arc;
          dir.set(radius * Math.cos(a) - dx, radius * Math.sin(a) - dy, dz).normalize();
        }
        point.addScaledVector(dir, length);
        // Aim local +Y down the phalanx. Work relative to the bind rotation
        // and already curled parent, so differently rolled joints keep their twist.
        const restWorld = parent.clone().multiply(bind.q);
        dir.applyQuaternion(frame).applyQuaternion(restWorld.invert());
        const delta = new Quaternion().setFromUnitVectors(Y, dir);
        const axis = new Vector3(delta.x, delta.y, delta.z).normalize();
        const bent = delta.clone();
        const relax = (thumb ? [7, 9, 8] : [11 + i * 2, 15 + i * 2, 9])[j];
        const relaxed = new Quaternion().setFromAxisAngle(axis, relax * rad);
        const fan = z.clone().applyQuaternion(bind.world.clone().invert());
        const spread = new Quaternion().setFromAxisAngle(axis, 2 * rad);
        if (!j) spread.multiply(new Quaternion().setFromAxisAngle(Y.clone().cross(fan).normalize(),
          [12, 7, 2, -3, -9][i] * rad));
        const squeeze = bent.clone().multiply(new Quaternion().setFromAxisAngle(axis, (j ? 1.45 : 0.45) * rad));
        this.fingers[side].push({ bone, relaxed, bent, spread, squeeze, axis });
        parent.multiply(bind.q).multiply(bent);
      }
    }
  }

  hands(grip = 1, fist = 0, spread = 0, squeeze = 0): void {
    for (const side of handSides) {
      const amount = side === 'Right' ? grip : fist;
      for (const finger of this.fingers[side]) {
        const { bone, relaxed, bent } = finger;
        this.delta.copy(relaxed).slerp(bent, amount);
        if (side === 'Left' && spread > 0) this.delta.slerp(finger.spread, spread);
        if (side === 'Right' && squeeze > 0) this.delta.slerp(finger.squeeze, squeeze);
        this.apply(bone, this.delta);
      }
    }
  }

  /** Single-joint checks in the neutral pose. Angles are deltas in degrees. */
  probe(test: Probe, side: Side): { key: JointKey; axis: Vector3; degrees: number } {
    const sign = side === 'Right' ? 1 : -1;
    const key: JointKey = test === 'twist' ? 'Spine2' : test === 'knee' ? `${side}Leg`
      : test === 'elbow' ? `${side}ForeArm` : test === 'curl' ? `${side}IndexProximal`
      : test === 'thumb' ? `${side}ThumbProximal` : `${side}Arm`;
    const base = Y.clone().applyQuaternion(this.bind(key).world);
    const toward = (v: Vector3) => this.localAxis(key, base.cross(v));
    switch (test) {
      case 'knee': return { key, axis: toward(new Vector3(0, 0, 1)), degrees: 68 };
      case 'elbow': return { key, axis: toward(new Vector3(-sign * 0.55, 0, -1)), degrees: 82 };
      case 'forward': return { key, axis: toward(new Vector3(0, 0, -1)), degrees: 78 };
      case 'side': return { key, axis: this.localAxis(key, new Vector3(0, 0, sign)), degrees: 57 };
      case 'twist': return { key, axis: this.localAxis(key, Y), degrees: 32 };
      case 'curl': return { key, axis: this.fingers[side][3].axis.clone(), degrees: 55 };
      case 'thumb': return { key, axis: this.fingers[side][0].axis.clone(), degrees: 38 };
    }
  }
}
