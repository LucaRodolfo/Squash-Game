export type Character = 'boy' | 'girl';
export type Side = 'Right' | 'Left';
export const digits = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky'] as const;
export const joints = ['Proximal', 'Intermediate', 'Distal'] as const;
export type Digit = typeof digits[number];
export type FingerKey = `${Side}${Digit}${typeof joints[number]}`;
export type JointKey = 'Hips' | 'Spine' | 'Spine1' | 'Spine2' | 'Neck' | 'Head'
  | `${Side}${'Shoulder' | 'Arm' | 'ForeArm' | 'Hand' | 'UpLeg' | 'Leg' | 'Foot' | 'ToeBase'}` | FingerKey;
export type RigMap = Readonly<Record<JointKey, string>>;

/** Anatomical sides, looking along the mesh's +Z. Each chain is numbered tip first. */
export function rigMap(character: Character): RigMap {
  const ids: Partial<Record<JointKey, number>> = {
    Hips: 0, Spine: 3, Spine1: 2, Spine2: 1, Neck: 21, Head: 20,
    RightShoulder: 15, RightArm: 14, RightForeArm: 13, RightHand: 12,
    LeftShoulder: 19, LeftArm: 18, LeftForeArm: 17, LeftHand: 16,
    RightUpLeg: 11, RightLeg: 10, RightFoot: 9, RightToeBase: 8,
    LeftUpLeg: 7, LeftLeg: 6, LeftFoot: 5, LeftToeBase: 4,
  };
  // Ordered by proximity to the thumb in the bind pose, not by node order.
  const roots = character === 'boy' ? [36, 24, 27, 30, 33] : [36, 27, 24, 30, 33];
  for (const side of ['Right', 'Left'] as const) {
    digits.forEach((digit, i) => joints.forEach((joint, j) => {
      ids[`${side}${digit}${joint}`] = roots[i] + (side === 'Left' ? 15 : 0) - j;
    }));
  }
  return Object.fromEntries(Object.entries(ids).map(([key, i]) =>
    [key, 'Bone_' + String(i).padStart(3, '0')])) as RigMap;
}
