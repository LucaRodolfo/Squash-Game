import type { CelebrationPose } from './celebration';
import { CharacterRig } from './characterRig';
import type { Character } from './rigMap';
import { buildRacket } from './racket';
import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Locomotion } from './locomotion';
import { tossSeconds, type Delivery } from '../sim/motion';
import type { JointKey } from './rigMap';
import { Stroke } from './stroke';
import type { ShotType } from '../sim/shots';
import { V3, clamp } from '../sim/math';
import { PlayerState } from '../sim/sim';
import { CEL, makeCelMaterial, syncCel } from './cel';

/** Where the player model lives (served from public/models, copied into dist by the build). */
export const playerModelUrl = (female: boolean) => 'models/player_model_blue' + (female ? '_female' : '') + '.web.glb';
/** Height the character is scaled to, metres. */
export const PLAYER_HEIGHT = 1.8;

/** Anything the view can draw as a player. */
export interface Actor {
  footAnchors?(): [THREE.Object3D | null, THREE.Object3D | null];
  readonly racketHead?: THREE.Object3D;
  readonly serviceBall?: THREE.Vector3;
  readonly headAnchor?: THREE.Object3D;
  root: THREE.Object3D;
  update(dt: number, p: PlayerState, ball: V3, watchBall: boolean, velocity?: V3, pose?: CelebrationPose, serveTarget?: V3): void;
  contact?(point: V3, shot: ShotType | 'serve', volley?: boolean, delivery?: Delivery): void;
  resetMotion?(): void;
  /** Per-frame material upkeep (cel shader uniforms). */
  frame?(camera: THREE.Camera, dt: number): void;
  /** A clean hit: brief flash on the body. */
  flash?(): void;
}

export interface PlayerAsset {
  racket?: THREE.Group;
  scene: THREE.Object3D;
  clips: THREE.AnimationClip[];
  map: THREE.Texture | null;
  height: number;
  floor: number;
  character: Character;
  boneNames: string[];
  clipNames: string[];
}

/** Load the model. Uses XMLHttpRequest because it also works from file:// inside the desktop app. */
function loadGlb(url: string, onProgress?: (fraction: number | null) => void): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'arraybuffer';
    xhr.onerror = () => reject(new Error('could not read ' + url));
    if (onProgress) xhr.onprogress = (e) => onProgress(e.lengthComputable && e.total > 0 ? e.loaded / e.total : null);
    xhr.onload = () => {
      const data = xhr.response as ArrayBuffer | null;
      if (!data || data.byteLength < 100 || xhr.status >= 400) { reject(new Error(`could not read ${url} (status ${xhr.status})`)); return; }
      new GLTFLoader().parse(data, '', resolve, reject);
    };
    xhr.send();
  });
}

let racketAsset: Promise<THREE.Group | undefined> | undefined;

export async function loadPlayerAsset(url = playerModelUrl(false), onProgress?: (fraction: number | null) => void): Promise<PlayerAsset> {
  racketAsset ??= loadGlb('models/racket.web.glb').then(({ scene }) => {
    const frame = scene.getObjectByName('Frame');
    if (!frame?.getObjectByName('Stringbed')) throw Error('Missing racket frame or strings');
    frame.castShadow = true;
    return scene;
  }).catch(error => {
    console.warn('Using fallback racket', error);
    return undefined;
  });
  const [gltf, racket] = await Promise.all([loadGlb(url, onProgress), racketAsset]);
  let map: THREE.Texture | null = null;
  const character = gltf.scene.userData.character;
  if (character !== 'boy' && character !== 'girl') throw Error('Unknown player rig: ' + url);
  const bounds = new THREE.Box3();
  gltf.scene.updateMatrixWorld(true);
  const boneNames: string[] = [];
  gltf.scene.traverse(o => {
    if ((o as THREE.Bone).isBone) boneNames.push(o.name);
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh) {
      const old = m.material as THREE.MeshStandardMaterial;
      if (!map && old.map) map = old.map;
      m.geometry.computeBoundingBox();
      bounds.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
    }
  });
  if (boneNames.length !== 52 || bounds.isEmpty() || !map) throw Error('Incomplete player asset: ' + url);
  return { scene: gltf.scene, racket, clips: gltf.animations, map, height: bounds.max.y - bounds.min.y, floor: bounds.min.y, character,
    boneNames, clipNames: gltf.animations.map(c => c.name) };
}

/** The racket arm's standing pose. Angles in degrees; directions are right / up / back as the player sees them. */
export const POSE = {
  /** Upper arm: round the body (0 = out to the right, 90 = straight ahead) and lift (0 = hanging, 90 = level). */
  readySweep: 40,
  readyRaise: 30,
  /** Bend at the elbow: at about 100 the forearm points forwards and up, hand in front of the chest. */
  readyElbow: 86,
  /** How far the wrist is cocked, 0..1, and where the racket head points when it is. */
  cock: 1,
  cockReady: [0.06, 0.93, -0.32] as [number, number, number],
};

const D = Math.PI / 180;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const ease = (t: number): number => t * t * (3 - 2 * t);
const smooth = (a: number, b: number, x: number): number => ease(clamp((x - a) / (b - a), 0, 1));

interface Track { bone: THREE.Bone; quat: THREE.Interpolant | null; pos: THREE.Interpolant | null }
interface Clip { duration: number; tracks: Track[]; time: number }

// scratch objects
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const qI = new THREE.Quaternion();
const sc = new THREE.Vector3();
// Shared only during one synchronous solve. aim() and turn() use v1..v5 instead.
const shoulder = new THREE.Vector3(), elbowPoint = new THREE.Vector3(), wrist = new THREE.Vector3();
const line = new THREE.Vector3(), bend = new THREE.Vector3(), elbowDir = new THREE.Vector3();
const shaftAxis = new THREE.Vector3(), handAxis = new THREE.Vector3(), lateralAxis = new THREE.Vector3();
const hipPoint = new THREE.Vector3(), kneePoint = new THREE.Vector3(), anklePoint = new THREE.Vector3();
const ankleTarget = new THREE.Vector3(), footHint = new THREE.Vector3();
const footRotation = new THREE.Quaternion();
const basis = new THREE.Matrix4();
const lowerClips: JointKey[] = ['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase',
  'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];
const spinePitch = [.58,.29,.13];
const spineLean = [.52,.29,.19];
const spineTurn = [.23,.34,.43];
const headJoints = ['Neck','Head'] as const;
const legIndices = [0,1] as const;
const upper: JointKey[] = ['Spine', 'Spine1', 'Spine2', 'LeftShoulder', 'RightShoulder'];
const freeArm: JointKey[] = ['LeftArm', 'LeftForeArm', 'LeftHand'];
const hittingArm: JointKey[] = ['RightArm', 'RightForeArm', 'RightHand'];
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);

/** Carry the bend direction through a straight/vertical pose, where the
 * cross product can reverse in a single frame. Only limit twist about the
 * limb axis so that the reach and the position of the strings stay intact. */
class BendPlane {
  private axis = new THREE.Vector3();
  private pole = new THREE.Vector3();

  reset(): void {
    this.axis.set(0, 0, 0);
  }

  guide(axis: THREE.Vector3, pole: THREE.Vector3, maxTurn: number): void {
    if (this.axis.lengthSq() > 0) {
      this.pole.applyQuaternion(q1.setFromUnitVectors(this.axis, axis));
      const turn = Math.atan2(v1.crossVectors(this.pole, pole).dot(axis), this.pole.dot(pole));
      pole.copy(this.pole).applyAxisAngle(axis, clamp(turn, -maxTurn, maxTurn));
    }
    this.pole.copy(pole);
    this.axis.copy(axis);
  }
}

/**
 * Shared pose solver for both rigs. Retargeted walk and run tracks add
 * lower-body detail underneath the procedural footwork and stroke layers.
 */
export class ModelAvatar implements Actor {
  root = new THREE.Group();
  private model: THREE.Object3D;
  private mats: THREE.ShaderMaterial[] = [];
  readonly rig: CharacterRig;
  private walk: Clip | null = null;
  private run: Clip | null = null;
  private wWalk = 0;
  private wRun = 0;
  private gait = new Locomotion();
  private initialized = false;
  private freeCurl = 0;
  private freeSpread = 0;
  private pressure = 0;
  readonly serviceBall = new THREE.Vector3();
  private readonly racketAxis = new THREE.Vector3();
  private readonly stretchStep = new THREE.Vector3();
  private readonly releasePoint = new THREE.Vector3();
  private released = false;
  private readonly stroke = new Stroke();
  private readonly elbowPlane = new BendPlane();
  private readonly wristPlane = new BendPlane();
  private yaw = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private flashK = 0;
  private readonly plants = [new THREE.Vector3(), new THREE.Vector3()];
  private readonly planted = [false, false];
  private readonly plantYaw = [0, 0];
  private ankleRest: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private footRest: [THREE.Quaternion, THREE.Quaternion] = [new THREE.Quaternion(), new THREE.Quaternion()];
  /** Names actually wired up, for reporting. */
  readonly hooked: { bones: string[]; clips: string[] };

  constructor(asset: PlayerAsset, kitSwap: boolean) {
    const inner = new THREE.Group();
    // the model was exported facing +z; the game's "forward" for a player is -z
    inner.rotation.y = Math.PI;
    inner.scale.setScalar(PLAYER_HEIGHT / asset.height);
    inner.position.y = -asset.floor * inner.scale.y;
    this.model = cloneSkinned(asset.scene);
    inner.add(this.model);
    this.root.add(inner);

    this.rig = new CharacterRig(this.model, asset.character);
    this.model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isMesh) {
        const mat = makeCelMaterial(asset.map, kitSwap);
        m.material = mat;
        this.mats.push(mat);
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false; // its bounds do not follow the skeleton
      }
    });

    const clipNames: string[] = [];
    for (const c of asset.clips) {
      const clip = this.bindClip(c);
      if (/run/i.test(c.name) && !this.run) { this.run = clip; clipNames.push(c.name); }
      else if (/walk/i.test(c.name) && !this.walk) { this.walk = clip; clipNames.push(c.name); }
    }

    const racket = buildRacket(asset.racket);
    const socket = this.rig.socket;
    racket.scale.setScalar(1 / socket.getWorldScale(sc).x);
    this.racketHead = new THREE.Object3D();
    this.racketHead.position.y = -0.47;
    racket.add(this.racketHead);
    socket.add(racket);
    this.restoreGrip();
    const wrist = this.rig.get('RightHand');
    wrist.worldToLocal(this.racketHead.getWorldPosition(this.racketAxis)).normalize();
    this.rig.hands();

    // remember where the feet stand at rest, to plant them when crouching and lunging
    this.root.updateMatrixWorld(true);
    (['LeftFoot', 'RightFoot'] as const).forEach((n, k) => {
      const f = this.bone(n);
      if (!f) return;
      this.ankleRest[k].setFromMatrixPosition(f.matrixWorld);
      f.matrixWorld.decompose(v1, this.footRest[k], sc);
    });

    this.hooked = { bones: [...this.rig.bones.keys()], clips: clipNames };
  }

  racketHead?: THREE.Object3D;
  get headAnchor(): THREE.Object3D | undefined { return this.bone('Head') ?? undefined; }

  private anchors?: [THREE.Bone | null, THREE.Bone | null];
  footAnchors(): [THREE.Bone | null, THREE.Bone | null] {
    return this.anchors ??= [this.bone('LeftFoot'), this.bone('RightFoot')];
  }

  private bone(key: string): THREE.Bone | null {
    return this.rig.bones.get(key) ?? null;
  }

  private bindClip(c: THREE.AnimationClip): Clip {
    const byBone = new Map<THREE.Bone, Track>();
    for (const t of c.tracks) {
      const dot = t.name.lastIndexOf('.');
      const bone = this.rig.resolve(t.name.slice(0, dot));
      if (!bone || !lowerClips.some(key => bone === this.rig.get(key))) continue;
      const prop = t.name.slice(dot + 1);
      let tr = byBone.get(bone);
      if (!tr) { tr = { bone, quat: null, pos: null }; byBone.set(bone, tr); }
      const interp = (t as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant();
      if (prop === 'quaternion') tr.quat = interp;
      else if (prop === 'position') tr.pos = interp;
    }
    return { duration: c.duration, tracks: [...byBone.values()], time: 0 };
  }

  /** Rest pose, then Walking and Running blended in by weight. */
  private pose(): void {
    this.rig.reset();
    const total = this.wWalk + this.wRun;
    if (total < 0.001) return;
    const amount = Math.min(1, total);
    // Applying a run sample attenuates the previous sample by (1 - run).
    // Compensate so the final pose keeps exactly the requested walk share.
    const walk = this.run ? this.wWalk : amount;
    const run = this.walk ? this.wRun : amount;
    const apply = (clip: Clip | null, rotation: number, travel: number): void => {
      if (!clip || travel <= 0.0002) return;
      for (const t of clip.tracks) {
        if (t.quat) {
          const r = t.quat.evaluate(clip.time) as ArrayLike<number>;
          q1.set(r[0], r[1], r[2], r[3]);
          this.rig.sample(t.bone, q1, rotation);
        }
        if (t.pos) {
          const r = t.pos.evaluate(clip.time) as ArrayLike<number>;
          v1.set(r[0], r[1], r[2]);
          t.bone.position.lerp(v1, travel);
        }
      }
    };
    const rot = this.run ? run * 0.16 : 0, pos = this.run ? run * 0.46 : 0;
    apply(this.walk, walk * 0.16 / (1 - rot), walk * 0.46 / (1 - pos));
    apply(this.run, rot, pos);
  }

  /** Turn a bone by a rotation given in world space. */
  private turn(bone: THREE.Bone, worldDelta: THREE.Quaternion): void {
    this.rig.turn(bone, worldDelta);
  }

  /** Point a bone (towards its child) along a world direction. */
  private aim(bone: THREE.Bone | null, child: THREE.Bone | null, dir: THREE.Vector3, w: number): void {
    if (!bone || !child || w <= 0.001) return;
    v1.setFromMatrixPosition(bone.matrixWorld);
    v2.setFromMatrixPosition(child.matrixWorld).sub(v1).normalize();
    q1.setFromUnitVectors(v2, v3.copy(dir).normalize());
    if (w < 1) q1.copy(qI.identity().slerp(q1, w));
    this.turn(bone, q1);
  }

  /** Two-bone leg: put the ankle on a world point, knee bending towards `hint`. */
  private leg(side: 'Left' | 'Right', k: 0 | 1, ankle: THREE.Vector3, hint: THREE.Vector3, yaw: number, rise: number): void {
    const up = this.bone(side + 'UpLeg'), low = this.bone(side + 'Leg'), foot = this.bone(side + 'Foot');
    if (!up || !low || !foot) return;
    const H = hipPoint.setFromMatrixPosition(up.matrixWorld);
    const K = kneePoint.setFromMatrixPosition(low.matrixWorld);
    const A = anklePoint.setFromMatrixPosition(foot.matrixWorld);
    const a = H.distanceTo(K), b = K.distanceTo(A);
    // If a quick turn takes a foot beyond reach, give up horizontal distance
    // first. Keeping the ankle height avoids lifting the supporting shoe.
    const u = line.subVectors(ankle, H);
    const limit = a + b - 0.003;
    const radius = Math.sqrt(Math.max(0, limit * limit - u.y * u.y));
    const span = Math.hypot(u.x, u.z);
    if (span > radius) { u.x *= radius / span; u.z *= radius / span; }
    const d = clamp(u.length(), Math.abs(a - b) + 0.01, limit);
    u.normalize();
    const along = (a * a + d * d - b * b) / (2 * d);
    const pole = bend.copy(hint).addScaledVector(u, -u.dot(hint)).normalize();
    K.copy(u).multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
    A.copy(H).addScaledVector(u, d);
    this.aim(up, low, K, 1);
    v4.setFromMatrixPosition(low.matrixWorld);
    this.aim(low, foot, A.sub(v4), 1);
    foot.matrixWorld.decompose(v5, q1, sc);
    const delta = footRotation.setFromAxisAngle(UP, yaw);
    if (rise > 0) delta.multiply(qI.setFromAxisAngle(RIGHT, -0.62 * rise));
    delta.multiply(this.footRest[k]).multiply(q1.invert());
    this.turn(foot, delta);
    const toe = this.bone(side + 'ToeBase');
    if (toe) {
      this.rig.sample(toe, this.rig.rest.get(toe)!.q, 1);
      if (rise > 0) this.turn(toe, q1.setFromAxisAngle(v1.copy(RIGHT).applyAxisAngle(UP, yaw), 0.5 * rise));
      toe.updateMatrixWorld(true);
    }
  }

  /** Keep a supporting shoe at its court-space landing position. Release
   * gradually on pivots/braking instead of dragging the knee across the body. */
  private support(i: 0 | 1, target: THREE.Vector3, weight: number): number {
    const anchor = this.plants[i];
    if (weight < 0.05) { this.planted[i] = false; return this.yaw; }
    if (!this.planted[i]) {
      anchor.copy(target);
      this.plantYaw[i] = this.yaw;
      this.planted[i] = true;
    }
    const drift = Math.hypot(anchor.x - target.x, anchor.z - target.z);
    const turn = this.yaw - this.plantYaw[i];
    const hold = weight * (1 - smooth(0.065, 0.215, drift)) * (1 - smooth(0.18, 0.62, Math.abs(turn)));
    if (hold < 0.001) this.planted[i] = false;
    target.x = lerp(target.x, anchor.x, hold);
    target.z = lerp(target.z, anchor.z, hold);
    return this.yaw - turn * hold;
  }

  /** Solve shoulder to elbow to string bed. The grip sits off the wrist
   * on all three hand axes, so its reach changes as the wrist uncocks. */
  private reachRacket(hand: THREE.Bone, rootQ: THREE.Quaternion, dt: number): void {
    const arm = this.bone('RightArm'), fore = this.bone('RightForeArm');
    if (!arm || !fore || !this.racketHead) return;
    const stroke = this.stroke;
    shoulder.setFromMatrixPosition(arm.matrixWorld);
    elbowPoint.setFromMatrixPosition(fore.matrixWorld);
    wrist.setFromMatrixPosition(hand.matrixWorld);
    const upper = shoulder.distanceTo(elbowPoint);
    const lower = elbowPoint.distanceTo(wrist);
    const scale = sc.setFromMatrixScale(hand.matrixWorld).y;
    const handle = sc.setFromMatrixScale(this.racketHead.matrixWorld).y * this.racketHead.position.length();
    line.copy(stroke.head).applyQuaternion(rootQ).add(this.root.position).sub(shoulder);
    let distance = line.length();
    if (distance < 0.01) return;
    line.divideScalar(distance);
    const angle = (lerp(-22, 46 + 23 * stroke.extend, smooth(0.46, 0.94, distance))
      + 8 * stroke.snap - 9 * stroke.through) * D;
    const grip = this.rig.grip;
    const x = grip.x * scale, y = grip.y * scale + lower * Math.cos(angle), z = handle + grip.z * scale + lower * Math.sin(angle);
    const reach = Math.hypot(x, y, z);
    // A late, low ball can be outside the arm arc even after the normal
    // weight transfer. Move the pelvis toward it before solving planted legs.
    if (distance > upper + reach && line.y < 0.12) {
      const hips = this.rig.get('Hips');
      v1.setFromMatrixPosition(hips.matrixWorld);
      // Preserve knee clearance on a ball at shoe height. Once the pelvis
      // reaches its squat limit, gain the remaining reach with a wider step.
      const radius = upper + reach - 0.005;
      const drop = Math.max(0.515 - v1.y, line.y * (distance - radius)) * stroke.attack;
      const planar = Math.hypot(line.x, line.z);
      const remaining = Math.sqrt(Math.max(0, radius * radius - (distance * line.y - drop) ** 2));
      const travel = clamp(planar * distance - remaining, 0, 0.47) * stroke.attack;
      v2.set(line.x, 0, line.z).normalize().multiplyScalar(travel);
      this.stretchStep.copy(v2).multiplyScalar(0.92);
      v2.y = drop;
      hips.position.copy(hips.parent!.worldToLocal(v1.add(v2)));
      hips.updateMatrixWorld(true);
      distance = line.multiplyScalar(distance).sub(v2).length();
      line.normalize();
    }
    const d = clamp(distance, Math.abs(reach - upper) + 0.012, reach + upper - 0.004);
    const along = (upper * upper + d * d - reach * reach) / (2 * d);
    // The elbow clears the ribs on the backhand and drops below the shoulder in guard.
    bend.set(0.55, -1, -0.64 - 0.7 * Math.max(0, stroke.twist)).applyQuaternion(rootQ);
    bend.addScaledVector(line, -bend.dot(line));
    if (bend.lengthSq() < 0.001) bend.crossVectors(line, UP);
    this.elbowPlane.guide(line, bend.normalize(), 19 * dt);
    elbowDir.copy(line).multiplyScalar(along)
      .addScaledVector(bend, Math.sqrt(Math.max(0, upper * upper - along * along)));
    line.multiplyScalar(d).sub(elbowDir).normalize();

    // The shaft points outside the forearm on extension, upwards during recovery.
    const side = stroke.handSide;
    const lift = stroke.handLift;
    bend.set(side * (1 - lift), lift - 0.52 * (1 - lift), 0.65 - lift * 0.45).applyQuaternion(rootQ);
    lateralAxis.crossVectors(line, bend);
    if (lateralAxis.lengthSq() < 0.001) lateralAxis.crossVectors(line, UP);
    lateralAxis.normalize().applyAxisAngle(line, stroke.faceRoll);
    this.wristPlane.guide(line, lateralAxis, 24 * dt);
    bend.crossVectors(lateralAxis, line);
    // Correct the sideways offset of the grip before resolving its Y/Z components.
    line.applyAxisAngle(bend, Math.asin(x / reach));
    lateralAxis.crossVectors(line, bend).normalize();
    handAxis.copy(line).multiplyScalar(y).addScaledVector(bend, -z).normalize();
    shaftAxis.crossVectors(lateralAxis, handAxis).normalize();
    wrist.copy(handAxis).multiplyScalar(Math.cos(angle)).addScaledVector(shaftAxis, Math.sin(angle));
    this.aim(arm, fore, elbowDir, stroke.weight);
    this.aim(fore, hand, wrist, stroke.weight);
    this.rig.socket.matrixWorld.decompose(v1, q1, sc);
    qI.setFromRotationMatrix(basis.makeBasis(lateralAxis, handAxis, shaftAxis)).multiply(q1.invert());
    this.turn(hand, q1.identity().slerp(qI, stroke.weight));
  }

  flash(): void {
    this.flashK = 1;
  }

  frame(camera: THREE.Camera, dt: number): void {
    this.flashK = Math.max(0, this.flashK - dt * 12);
    for (const m of this.mats) {
      syncCel(m, camera);
      m.uniforms.uFlash.value = this.flashK * CEL.hitFlash;
    }
  }

  contact(point: V3, shot: ShotType | 'serve', volley?: boolean, delivery?: Delivery): void {
    this.stroke.contact(point, shot, volley, delivery);
  }

  private celebrating = false;

  private restoreGrip(): void {
    const racket = this.racketHead?.parent;
    if (!racket) return;
    racket.rotation.set(-Math.PI / 2, -Math.PI / 2, 0);
    racket.position.copy(this.rig.grip);
  }

  private gesture(pose: CelebrationPose, root: THREE.Quaternion): void {
    this.celebrating = true;
    const dir = (v: number[]) => this.temp().fromArray(v).applyQuaternion(root);
    for (const side of ['Left', 'Right'] as const) {
      const fore = this.bone(side + 'ForeArm');
      this.aim(this.bone(side + 'Arm'), fore, dir(side === 'Left' ? pose.leftUpper : pose.rightUpper), 1);
      this.aim(fore, this.bone(side + 'Hand'), dir(side === 'Left' ? pose.leftLower : pose.rightLower), 1);
    }
    const fist = this.bone('LeftHand');
    if (fist && pose.pump) {
      const axis = v1.set(0, 1, 0).applyQuaternion(fist.getWorldQuaternion(q1));
      this.turn(fist, q1.setFromUnitVectors(axis, dir(pose.leftLower).normalize()));
    }
    for (const name of ['Neck', 'Head']) {
      const joint = this.bone(name);
      if (!joint) continue;
      this.turn(joint, q1.setFromAxisAngle(UP, (pose.gaze - pose.twist * 0.6) / 2));
      this.turn(joint, q1.setFromAxisAngle(dir([1, 0, 0]), pose.pitch / 2));
    }

    const hand = this.bone('RightHand'), racket = this.racketHead?.parent;
    if (!hand || !racket) return;
    this.restoreGrip();
    // The shaft follows the wrist. Keep the heel of the hand in line with the forearm.
    const shaft = dir([Math.sin(pose.shaftAngle), -Math.cos(pose.shaftAngle), -0.35]).normalize();
    const lateral = dir(pose.rightLower).cross(shaft).normalize();
    const palm = this.temp().copy(shaft).cross(lateral);
    const socket = this.rig.socket;
    socket.getWorldQuaternion(q1);
    this.turn(hand, qI.setFromRotationMatrix(basis.makeBasis(lateral, palm, shaft)).multiply(q1.invert()));

    racket.rotateY(pose.roll);
    if (pose.arc > 0) {
      // Toss about the balance point. The arm holds the same launch and catch pose,
      // so the handle meets the palm even if a frame skips past the catch.
      const pivot = this.temp().set(0, -0.29, 0);
      const centre = racket.localToWorld(this.temp().copy(pivot));
      centre.y += pose.arc;
      racket.getWorldQuaternion(q1);
      q1.premultiply(this.poseRotation.setFromAxisAngle(dir([0, 0, 1]), -2 * Math.PI * pose.flight));
      const scale = racket.getWorldScale(sc);
      const grip = centre.sub(pivot.multiply(scale).applyQuaternion(q1));
      // Let the elbow relax under the airborne racket, then reach back into the catch.
      const fore = this.bone('RightForeArm');
      if (fore) this.turn(fore, this.poseRotation.setFromAxisAngle(dir([1, 0, 0]), -0.53 * pose.arc));
      racket.position.copy(socket.worldToLocal(grip));
      racket.quaternion.copy(socket.getWorldQuaternion(q2).invert().multiply(q1));
    } else if (pose.spin) {
      // Roll the strings while circling the grip in the fingers.
      const axis = dir([-0.45, 0, 1]).normalize().applyQuaternion(socket.getWorldQuaternion(q1).invert());
      racket.rotateOnWorldAxis(axis, -pose.spin);
    }
    racket.updateMatrixWorld(true);
  }

  resetMotion(): void {
    this.restoreGrip();
    this.celebrating = this.initialized = this.released = false;
    this.gait = new Locomotion();
    this.stroke.reset();
    this.elbowPlane.reset();
    this.wristPlane.reset();
    this.planted.fill(false);
    this.freeCurl = this.freeSpread = this.pressure = this.flashK = 0;
    this.lookYaw = this.lookPitch = this.yaw = 0;
    this.rig.reset();
    this.rig.hands();
  }

  update(dt: number, p: PlayerState, ball: V3, watchBall: boolean, velocity?: V3,
    pose?: CelebrationPose, serveTarget?: V3): void {
    this.cursor = 0;
    if (this.celebrating && !pose) this.resetMotion();
    const jump = Math.hypot(p.x - this.root.position.x, p.z - this.root.position.z) > 0.85;
    if (!this.initialized || jump) {
      this.planted.fill(false);
      this.yaw = -p.face;
    }
    this.root.position.set(p.x, 0, p.z);
    const facing = this.stroke.facing(dt, p, ball, watchBall);
    const angledLunge = (p.lunge || p.lungeBonus > 0.92) && Math.abs(p.lungeAngle) > 1.09;
    const open = -Math.sign(p.lungeAngle) * (Math.abs(p.lungeAngle) - 0.88);
    const diff = (angledLunge ? open : facing) - this.yaw;
    this.yaw += Math.atan2(Math.sin(diff), Math.cos(diff)) * (1 - Math.exp(-dt * (p.shuffling ? 32 : 23)));
    this.root.rotation.y = this.yaw;
    const rootQ = this.root.quaternion;
    const gait = this.gait, stroke = this.stroke;
    gait.update(dt, p, this.yaw);
    stroke.update(dt, p, this.yaw, ball, watchBall, velocity, serveTarget);
    // The donor clips supply only leg roll and pelvis travel. Upper-body
    // animation never inherits the running arm or the donor's wrist twist.
    this.wWalk = gait.walk;
    this.wRun = gait.moving * gait.run * (1 - gait.shuffle) * (1 - gait.lunge);
    if (this.walk) this.walk.time = gait.phase * this.walk.duration;
    if (this.run) this.run.time = gait.phase * this.run.duration;
    this.pose();
    this.root.updateMatrixWorld(true);
    this.stretchStep.set(0, 0, 0);
    this.pelvis(pose);
    this.upperBody(rootQ, dt, pose, serveTarget);
    this.legs(rootQ, pose);
    this.animateHands(dt, pose, serveTarget);
    if (serveTarget) this.tossBall(serveTarget, p);
    else this.released = false;
    if (!pose) this.track(dt, p, serveTarget ? this.serviceBall : ball, watchBall || !!serveTarget);
    this.initialized = true;
  }

  // Separate slots keep upper/lower arm directions alive through nested IK calls.
  private scratch = Array.from({ length: 32 }, () => new THREE.Vector3());
  private readonly poseRotation = new THREE.Quaternion();
  private cursor = 0;
  private temp() { return this.scratch[this.cursor++]; }

  private local(x: number, y: number, z: number): THREE.Vector3 {
    return this.temp().set(x, y, z).applyQuaternion(this.root.quaternion);
  }

  private pelvis(pose?: CelebrationPose): void {
    const g = this.gait, s = this.stroke;
    const L = g.lunge, still = 1 - Math.min(1, this.wWalk + this.wRun);
    const shuffle = g.shuffle * (1 - L);
    const step = shuffle * g.moving;
    const bounce = Math.abs(Math.sin(g.phase * 2 * Math.PI));
    const rise = still * (1 - L) * (1 - shuffle) * s.extend;
    const heel = 0.105 * rise;
    const hips = this.rig.get('Hips');
    const motionDrop = (1 - still) * lerp(0.055, 0.035, g.run);
    const transfer = (0.082 * s.load + 0.13 * s.stretch) * (1 - L);
    const stance = 0.093 + 0.006 * g.breath + 0.047 * shuffle - 0.031 * step * bounce;
    const dip = 0.064 * g.brake + 0.066 * g.cut + 0.074 * g.split - 0.057 * g.hop;
    const swing = (0.155 + 0.15 * s.low) * s.low + 0.078 * Math.abs(s.stretch) * s.low + 0.034 * Math.abs(s.load) * (1 - s.overhead)
      - 0.056 * s.overhead - 0.025 * s.extend;
    const drop = lerp(motionDrop + still * stance + dip + swing * (0.89 + 0.11 * still),
      0.31 + 0.03 * s.low, L) - 0.032 * rise;
    const advance = 0.15 * L - 0.045 * g.push;
    const sway = 0.024 * g.cycle * (1 - g.strafe);
    v1.setFromMatrixPosition(hips.matrixWorld).add(this.local(advance * g.reachX - sway + 0.05 * g.cut * g.side
      + transfer + (pose?.shift ?? 0), heel - (pose?.drop ?? drop),
      advance * g.reachZ - 0.035 * still - 0.085 * rise - 0.03 * s.snap));
    hips.parent!.worldToLocal(v1);
    hips.position.copy(v1);
    this.turn(hips, q1.setFromAxisAngle(UP, pose ? pose.twist * 0.19 : s.hips + 0.075 * g.cycle));
    this.turn(hips, q1.setFromAxisAngle(this.local(0, 0, 1), -0.034 * g.cycle - 0.046 * transfer));
  }

  private legs(rootQ: THREE.Quaternion, pose?: CelebrationPose): void {
    const g = this.gait, L = g.lunge;
    const still = 1 - Math.min(1, this.wWalk + this.wRun);
    const shuffle = g.shuffle * (1 - L), step = shuffle * g.moving;
    const gait = (this.wRun + this.wWalk) * (1 - g.strafe);
    const rise = still * (1 - L) * (1 - shuffle) * this.stroke.extend;
    for (const i of legIndices) {
      const name = i ? 'Right' : 'Left', sign = i ? 1 : -1;
      const foot = this.rig.get(`${name}Foot`);
      const phase = (g.phase + i * 0.5) % 1;
      const lift = phase < 0.5 ? 0 : Math.sin((phase - 0.5) * 2 * Math.PI);
      const travel = 0.8 * Math.max(step, g.strafe * g.moving * (1 - L))
        * (phase < 0.5 ? 0.25 - phase : 0.5 * ease(2 * phase - 1) - 0.25);
      const lead = sign === g.lead;
      const reach = L * (lead ? 0.47 : -0.38);
      const width = 0.032 * still + 0.083 * shuffle + 0.064 * g.cut + 0.075 * (g.split + 0.5 * g.hop);
      const height = (0.084 * step + 0.108 * g.strafe * (1 - shuffle) * (1 - L)) * lift +
        0.058 * g.cut * Math.max(0, sign * g.side) + (lead ? 0.112 * Math.sin(L * Math.PI) : 0) + 0.034 * g.hop;
      // Continue from the planted foot into a return arc, flexing the
      // knee before extending again at touchdown.
      const u = (phase + 0.77) % 1;
      const stanceTime = lerp(0.55, 0.335, g.run);
      const recovery = clamp((u - stanceTime) / (1 - stanceTime), 0, 1);
      const arc = Math.sin(Math.PI * recovery);
      const span = lerp(0.6, 0.78, g.run) * (1 - 0.38 * g.back);
      const contact = smooth(0, 0.05, u) * (1 - smooth(stanceTime - 0.046, stanceTime, u));
      const strideZ = span * (u <= stanceTime ? u / stanceTime - 0.5
        : 0.5 - ease(recovery) + Math.sin(2 * Math.PI * recovery) * 0.11);
      const strideY = arc * arc * lerp(0.108, 0.255, g.run) * (1 - 0.47 * g.back);
      const swingHeel = arc * (1 - smooth(0.22, 0.82, recovery)) * gait * (1 - g.back);
      const toeRise = Math.max(rise, !lead ? L * 0.66 : g.push * 0.36, 0.08 * still * (1 - L),
        swingHeel * (0.58 + g.run * 0.55));
      ankleTarget.set(sign * width + g.side * travel + g.reachX * reach,
        height + gait * strideY + 0.081 * toeRise,
        -g.forward * travel + g.reachZ * reach + gait * strideZ - 0.072 * toeRise +
          (pose ? sign * pose.shift * 0.5 : -0.048 * sign * still))
        .add(this.ankleRest[i]).applyQuaternion(rootQ).add(this.root.position);
      const outside = this.stretchStep.x * Math.cos(this.yaw) - this.stretchStep.z * Math.sin(this.yaw);
      if (sign === (outside < -0.03 ? -1 : 1)) {
        ankleTarget.x += this.stretchStep.x;
        ankleTarget.z += this.stretchStep.z;
      }
      const lock = lerp((1 - smooth(0, 0.04, height)) * (1 - g.cut), contact, gait);
      const yaw = this.support(i, ankleTarget, lock);
      const point = L * (lead ? 0.86 : 0.32);
      const heading = clamp(Math.atan2(g.reachX, -g.reachZ), -1.5, 1.5) * point;
      footHint.set(sign * 0.19 + g.side * step * 0.26 + Math.sin(heading), 0, -Math.cos(heading)).applyQuaternion(rootQ);
      this.leg(name, i, ankleTarget, footHint, yaw - heading - sign * 0.08 * still, toeRise);
    }
  }

  private upperBody(rootQ: THREE.Quaternion, dt: number, pose?: CelebrationPose, serveTarget?: V3): void {
    const g = this.gait, s = this.stroke, L = g.lunge;
    const breath = g.breath * (1 - s.attack);
    const turn = pose?.twist ?? (s.twist - 0.17 * g.cycle * (1 - s.weight));
    const pitch = pose?.lean ?? (0.17 + 0.17 * L + g.pitch + 0.1 * g.split + 0.22 * s.low
      - 0.16 * s.overhead + 0.11 * s.extend + 0.12 * s.through + 0.015 * breath - 0.08 * g.push);
    const lean = g.bank + 0.31 * L * g.reachX +
      ((0.23 + 0.22 * s.low) * s.reach + 0.32 * s.stretch) * (1 - 0.55 * L);
    for (let i=0;i<3;i++) {
      const joint = this.rig.get(upper[i]);
      this.turn(joint, q1.setFromAxisAngle(this.local(1, 0, 0), -pitch * spinePitch[i]));
      this.turn(joint, q1.setFromAxisAngle(this.local(0, 0, 1), -lean * spineLean[i]));
      this.turn(joint, q1.setFromAxisAngle(UP, turn * spineTurn[i]));
    }
    const collar = this.rig.get('RightShoulder');
    this.turn(collar, q1.setFromAxisAngle(this.local(0, 0, 1), 0.026 * breath + 0.26 * s.overhead + 0.39 * s.extend));
    this.turn(collar, q1.setFromAxisAngle(UP, 0.16 * s.snap - 0.11 * s.weight + 0.056 * g.cycle));
    this.turn(this.rig.get('LeftShoulder'), q1.setFromAxisAngle(this.local(0, 0, 1),
      -0.024 * breath - 0.15 * L - 0.26 * s.lift - (pose?.fist ?? 0) * 0.18));
    const ease = (rate: number) => this.initialized ? 1 - Math.exp(-rate * dt) : 1;
    this.rig.blend(upper, Math.max(s.impact, ease(34 + 40 * s.attack)));
    this.rig.get('Spine').updateMatrixWorld(true);
    if (pose) {
      this.gesture(pose, rootQ);
      return;
    }

    const stride = g.cycle * (1 - s.weight);
    const sweep = POSE.readySweep * D + 0.18 * stride;
    const raise = POSE.readyRaise * D + 0.11 * stride + 0.045 * g.split;
    const elbow = POSE.readyElbow * D - 0.19 * stride;
    const U = this.temp().set(Math.sin(raise) * Math.cos(sweep), -Math.cos(raise), -Math.sin(raise) * Math.sin(sweep));
    const ref = this.temp().set(0, 0.55, -0.85);
    const perp = ref.addScaledVector(U, -U.dot(ref)).normalize();
    const F = this.temp().copy(U).multiplyScalar(Math.cos(elbow)).addScaledVector(perp, Math.sin(elbow));
    this.aim(this.bone('RightArm'), this.bone('RightForeArm'), U.applyQuaternion(rootQ), 1);
    this.aim(this.bone('RightForeArm'), this.bone('RightHand'), F.applyQuaternion(rootQ), 1);
    const hand = this.rig.get('RightHand');
    const shaft = this.local(...POSE.cockReady).normalize();
    const lateral = v2.crossVectors(F, shaft).normalize();
    const palm = v3.crossVectors(lateral, F).normalize();
    const angle = lerp(55 * D, Math.asin(clamp(F.dot(shaft), -0.86, 0.86)), POSE.cock);
    palm.multiplyScalar(Math.cos(angle)).addScaledVector(F, Math.sin(angle)).normalize();
    v4.crossVectors(palm, lateral).normalize();
    this.rig.socket.matrixWorld.decompose(v1, q1, sc);
    this.turn(hand, qI.setFromRotationMatrix(basis.makeBasis(lateral, v4, palm)).multiply(q1.invert()));
    if (s.weight > 0.001) this.reachRacket(hand, rootQ, dt);
    else { this.elbowPlane.reset(); this.wristPlane.reset(); }
    const limit = !this.initialized || s.impact === 1 ? Math.PI : Math.max(0, dt * 79);
    if (this.initialized && s.weight > 0.1) this.rig.stabilizeWrist(this.racketAxis, Math.min(1.3, 59 * dt));
    this.rig.blend(hittingArm, Math.max(s.impact, ease(39 + 70 * s.attack)), limit);
    this.rig.get('RightArm').updateMatrixWorld(true);

    // The non-dominant arm counter-swings with the opposite knee. During a
    // serve, lift the open palm and let the tossed ball leave the fingertips.
    const reach = Math.max(L, g.cut * 0.55);
    const drive = g.cycle * (0.46 + 0.42 * g.run) * (1 - L) * (1 - s.weight);
    const balance = g.shuffle * 0.29 + g.split * 0.32 + 0.42 * s.weight;
    const upperDir = serveTarget ? this.local(-0.36, -0.87 + 1.54 * s.lift, -0.52)
      : this.local(-0.39 - 0.38 * reach - balance, -0.96 + 0.57 * reach + 0.3 * s.overhead,
        -0.13 + 0.81 * reach + 0.45 * turn + drive);
    const lowerDir = serveTarget ? this.local(0.13, 0.06 + 0.96 * s.lift, -0.87)
      : this.local(-0.19 - 0.55 * reach - 0.24 * g.cut, -0.46 + 0.34 * g.shuffle + 0.91 * s.overhead + 0.54 * g.run + 0.52 * drive,
        -0.84 + 1.42 * reach + 0.41 * drive);
    const arm = this.rig.get('LeftArm'), fore = this.rig.get('LeftForeArm'), free = this.rig.get('LeftHand');
    this.aim(arm, fore, upperDir, 1);
    this.aim(fore, free, lowerDir, 1);
    const along = v2.set(0, 1, 0).applyQuaternion(free.getWorldQuaternion(q1));
    this.turn(free, q1.setFromUnitVectors(along, lowerDir.normalize()));
    if (serveTarget) {
      const normal = this.temp().copy(this.rig.leftPalmNormal).applyQuaternion(free.getWorldQuaternion(q1));
      const across = v3.crossVectors(lowerDir, normal).normalize();
      const up = v4.copy(UP).addScaledVector(lowerDir, -lowerDir.y).normalize();
      this.turn(free, q1.setFromAxisAngle(lowerDir, Math.atan2(across.dot(up), normal.dot(up))));
    }
    this.rig.blend(freeArm, ease(28 + 21 * s.lift));
    arm.updateMatrixWorld(true);
  }

  private animateHands(dt: number, pose?: CelebrationPose, serveTarget?: V3): void {
    const g = this.gait, s = this.stroke;
    const open = pose ? pose.open : serveTarget ? 0.32 + 0.68 * smooth(0.03, 0.21, s.toss)
      : Math.max(g.lunge, g.split * 0.66, g.shuffle * 0.45, s.weight * 0.61);
    const curl = pose ? pose.fist : 0.31 * g.run * (1 - open);
    const ease = this.initialized ? 1 - Math.exp(-dt * 26) : 1;
    this.freeSpread = lerp(this.freeSpread, open, ease);
    this.freeCurl = lerp(this.freeCurl, curl, ease);
    this.pressure = Math.max(s.impact, this.pressure * Math.exp(-dt * 22));
    this.rig.hands(pose ? 1 - smooth(0, 0.1, pose.arc) : 1, this.freeCurl, this.freeSpread, this.pressure);
  }

  private tossBall(target: V3, p: PlayerState): void {
    const hand = this.rig.get('LeftHand');
    if (!this.released || p.toss < 0.18) {
      this.releasePoint.copy(this.rig.leftPalmNormal).multiplyScalar(0.044).y += 0.114;
      hand.localToWorld(this.releasePoint);
      this.released = p.toss >= 0.18;
    }
    const u = clamp((p.toss - 0.18) / 0.82, 0, 1);
    this.serviceBall.copy(this.releasePoint).lerp(target, u);
    this.serviceBall.y += 4.905 * (tossSeconds(p.delivery) * 0.82) ** 2 * u * (1 - u);
  }

  private track(dt: number, p: PlayerState, ball: V3, visible: boolean): void {
    const bx = ball.x - p.x, bz = ball.z - p.z;
    const dist = Math.hypot(bx, bz);
    const look = Math.atan2(-bx, -bz) - this.yaw - this.stroke.twist - this.stroke.hips;
    const yaw = Math.atan2(Math.sin(look), Math.cos(look));
    const pitch = Math.atan2(ball.y - (1.57 - this.gait.lunge * 0.3), dist);
    const rate = 1 - Math.exp(-dt * 12);
    this.lookYaw = lerp(this.lookYaw, visible && dist > 0.18 ? clamp(yaw, -1.04, 1.04) : 0, rate);
    this.lookPitch = lerp(this.lookPitch, visible ? clamp(pitch, -0.39, 0.59) : 0, rate);
    for (const key of headJoints) {
      const share = key === 'Neck' ? 0.42 : 0.58;
      const joint = this.rig.get(key);
      this.turn(joint, q1.setFromAxisAngle(UP, this.lookYaw * share));
      this.turn(joint, q1.setFromAxisAngle(this.local(1, 0, 0), this.lookPitch * share));
    }
  }
}
