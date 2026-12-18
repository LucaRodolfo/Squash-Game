import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { CUT_DURATION, OVERHEAD_Y, SWING_START, SWING_TOTAL } from '../sim/constants';
import { V3, clamp } from '../sim/math';
import { PlayerState } from '../sim/sim';
import { CEL, makeCelMaterial, syncCel } from './cel';

/** Where the player model lives (served from public/models, copied into dist by the build). */
export const PLAYER_MODEL_URL = 'models/player_model_blue.glb';
/** Height the character is scaled to, metres. */
export const PLAYER_HEIGHT = 1.8;

/** Anything the view can draw as a player. */
export interface Actor {
  readonly headAnchor?: THREE.Object3D;
  root: THREE.Object3D;
  update(dt: number, p: PlayerState, ball: V3, watchBall: boolean): void;
  /** Per-frame material upkeep (cel shader uniforms). */
  frame?(camera: THREE.Camera, dt: number): void;
  /** A clean hit: brief flash on the body. */
  flash?(): void;
}

export interface PlayerAsset {
  scene: THREE.Object3D;
  clips: THREE.AnimationClip[];
  map: THREE.Texture | null;
  height: number;
  boneNames: string[];
  clipNames: string[];
}

/** "mixamorig:RightHand", "mixamorigRightHand" and "RightHand" all become "RightHand". */
const boneKey = (name: string): string => name.replace(/[^A-Za-z0-9_]/g, '').replace(/^mixamorig\d*/i, '');

/** Load the model. Uses XMLHttpRequest because it also works from file:// inside the desktop app. */
export function loadPlayerAsset(url = PLAYER_MODEL_URL, onProgress?: (fraction: number | null) => void): Promise<PlayerAsset> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url);
    xhr.responseType = 'arraybuffer';
    xhr.onerror = () => reject(new Error('could not read ' + url));
    if (onProgress) xhr.onprogress = (e) => onProgress(e.lengthComputable && e.total > 0 ? e.loaded / e.total : null);
    xhr.onload = () => {
      const data = xhr.response as ArrayBuffer | null;
      if (!data || data.byteLength < 100 || xhr.status >= 400) { reject(new Error(`could not read ${url} (status ${xhr.status})`)); return; }
      new GLTFLoader().parse(data, '', (gltf) => {
        let map: THREE.Texture | null = null;
        let height = 0;
        const boneNames: string[] = [];
        gltf.scene.traverse((o) => {
          if ((o as THREE.Bone).isBone) boneNames.push(o.name);
          const m = o as THREE.SkinnedMesh;
          if (m.isMesh) {
            // keep only the base colour texture; every other PBR input is dropped with the old material
            const old = m.material as THREE.MeshStandardMaterial;
            if (!map && old.map) map = old.map;
            if (m.isSkinnedMesh) closeGrip(m);
            m.geometry.computeBoundingBox();
            const bb = m.geometry.boundingBox as THREE.Box3;
            height = Math.max(height, bb.max.y - Math.min(0, bb.min.y));
          }
        });
        if (!boneNames.length) { reject(new Error('the model has no skeleton')); return; }
        resolve({ scene: gltf.scene, clips: gltf.animations, map, height: height || 1.8, boneNames, clipNames: gltf.animations.map((c) => c.name) });
      }, (e) => reject(e instanceof Error ? e : new Error(String((e as ErrorEvent).message ?? e))));
    };
    xhr.send();
  });
}

// This export has a single rigid hand joint. Bend the fingers once in its bind
// frame (centimetres), around the same +Z axis as the grip. Both kits share it.
const gripX = -2.7, gripY = 9.5;
function closeGrip(mesh: THREE.SkinnedMesh): void {
  const index = mesh.skeleton.bones.findIndex(b => boneKey(b.name) === 'RightHand');
  if (index < 0) return;
  const toHand = mesh.skeleton.boneInverses[index].clone().multiply(mesh.bindMatrix);
  const fromHand = toHand.clone().invert();
  const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes;
  const point = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    let weight = 0;
    for (let j = 0; j < 4; j++) {
      if (skinIndex.getComponent(i, j) === index) weight += skinWeight.getComponent(i, j);
    }
    if (weight < 0.5) continue;
    point.fromBufferAttribute(position, i).applyMatrix4(toHand);
    // Leave the thumb and heel of the palm in the original pose.
    if (point.y <= gripY || point.x < -3.5) continue;
    const angle = Math.min(3.45, (point.y - gripY) / 3.4);
    const radius = Math.max(1.65, point.x - gripX);
    point.x = gripX + radius * Math.cos(angle);
    point.y = gripY + radius * Math.sin(angle);
    point.applyMatrix4(fromHand);
    position.setXYZ(i, point.x, point.y, point.z);
    point.fromBufferAttribute(normal, i).transformDirection(toHand)
      .applyAxisAngle(gripAxis, angle).transformDirection(fromHand);
    normal.setXYZ(i, point.x, point.y, point.z);
  }
}
const gripAxis = new THREE.Vector3(0, 0, 1);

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
  /** ... and with the racket taken back while aiming. */
  cockBack: [0.2, 0.93, 0.3] as [number, number, number],
  /** Share of the racket arm kept in the ready pose while running (the rest follows the run clip). */
  runArmShare: 0.82,
};

const D = Math.PI / 180;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const ease = (t: number): number => t * t * (3 - 2 * t);
const smooth = (a: number, b: number, x: number): number => ease(clamp((x - a) / (b - a), 0, 1));

interface Track { bone: THREE.Bone; quat: THREE.Interpolant | null; pos: THREE.Interpolant | null }
interface Clip { duration: number; tracks: Track[]; time: number }

function buildRacket(grip: number): THREE.Group {
  // built hanging down from the grip (along -y); the caller turns it to run along the hand
  const racket = new THREE.Group();
  const mFrame = new THREE.MeshBasicMaterial({ color: 0x11131c });
  const mGrip = new THREE.MeshBasicMaterial({ color: grip });
  const mString = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.2, 8), mGrip);
  handle.position.y = -0.04;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.2, 6), mFrame);
  shaft.position.y = -0.23;
  const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.011, 6, 24), mFrame);
  hoop.scale.set(0.92, 1.55, 1);
  hoop.position.y = -0.47;
  hoop.castShadow = true;
  const strings = new THREE.Mesh(new THREE.CircleGeometry(0.095, 20), mString);
  strings.scale.set(0.92, 1.55, 1);
  strings.position.y = -0.47;
  racket.add(handle, shaft, hoop, strings);
  return racket;
}

// scratch objects
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3(), v5 = new THREE.Vector3();
const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
const qI = new THREE.Quaternion();
const sc = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The rigged player model. Walking and Running come from the clips in the file, blended by how
 * fast the player is moving; the ready stance, swing, lunge and head turn are layered on the
 * bones in code (the file has no idle or swing clips).
 */
export class ModelAvatar implements Actor {
  root = new THREE.Group();
  private model: THREE.Object3D;
  private mats: THREE.ShaderMaterial[] = [];
  private bones = new Map<string, THREE.Bone>();
  private rest = new Map<THREE.Bone, { q: THREE.Quaternion; p: THREE.Vector3 }>();
  private walk: Clip | null = null;
  private run: Clip | null = null;
  private wWalk = 0;
  private wRun = 0;
  private stride = 0;
  private shuffle = 0;
  private stepPhase = 0;
  private breath = 0;
  private lastX = 0;
  private lastZ = 0;
  private bank = 0;
  private pitch = 0;
  private reachX = 0;
  private reachZ = -1;
  private contactHeight = 1;
  private yaw = 0;
  private swingSide = 1;
  private wasSwinging = false;
  private lungeK = 0;
  private readyK = 0;
  private cockK = 1;
  private overhead = false;
  private lookYaw = 0;
  private lookPitch = 0;
  private flashK = 0;
  private ankleRest: [THREE.Vector3, THREE.Vector3] = [new THREE.Vector3(), new THREE.Vector3()];
  private footRest: [THREE.Quaternion, THREE.Quaternion] = [new THREE.Quaternion(), new THREE.Quaternion()];
  /** Names actually wired up, for reporting. */
  readonly hooked: { bones: string[]; clips: string[] };

  constructor(asset: PlayerAsset, kitSwap: boolean, grip: number) {
    // The second export numbers its spine from the shoulders down.
    if (asset.boneNames.includes('Spine02')) this.aliases = {
      Spine02: 'Spine', Spine01: 'Spine1', Spine: 'Spine2', neck: 'Neck',
    };
    const inner = new THREE.Group();
    // the model was exported facing +z; the game's "forward" for a player is -z
    inner.rotation.y = Math.PI;
    inner.scale.setScalar(PLAYER_HEIGHT / asset.height);
    this.model = cloneSkinned(asset.scene);
    inner.add(this.model);
    this.root.add(inner);

    this.model.traverse((o) => {
      const b = o as THREE.Bone;
      if (b.isBone) {
        this.bones.set(this.key(b.name), b);
        this.rest.set(b, { q: b.quaternion.clone(), p: b.position.clone() });
      }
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

    // racket in the right hand: grip in the palm, shaft running on along the hand
    const hand = this.bone('RightHand');
    if (hand) {
      const racket = buildRacket(grip);
      hand.updateWorldMatrix(true, false);
      hand.matrixWorld.decompose(v1, q1, sc);
      racket.scale.setScalar(1 / (sc.x / inner.scale.x)); // undo the armature's centimetre scale
      racket.rotation.set(-Math.PI / 2, -Math.PI / 2, 0);
      racket.position.set(gripX, gripY, 0);
      hand.add(racket);
    }

    // remember where the feet stand at rest, to plant them when crouching and lunging
    this.root.updateMatrixWorld(true);
    (['LeftFoot', 'RightFoot'] as const).forEach((n, k) => {
      const f = this.bone(n);
      if (!f) return;
      this.ankleRest[k].setFromMatrixPosition(f.matrixWorld);
      f.matrixWorld.decompose(v1, this.footRest[k], sc);
    });

    const used = ['Hips', 'Spine', 'Spine2', 'Neck', 'Head', 'RightArm', 'RightForeArm', 'RightHand', 'LeftArm', 'LeftForeArm',
      'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot'];
    this.hooked = { bones: used.filter((n) => this.bones.has(n)).map((n) => (this.bones.get(n) as THREE.Bone).name), clips: clipNames };
  }

  get headAnchor(): THREE.Object3D | undefined { return this.bone('Head') ?? undefined; }

  private bone(key: string): THREE.Bone | null {
    return this.bones.get(key) ?? null;
  }

  private aliases: Record<string, string> = {};
  private key(name: string): string {
    const key = boneKey(name);
    return this.aliases[key] ?? key;
  }

  private bindClip(c: THREE.AnimationClip): Clip {
    const byBone = new Map<THREE.Bone, Track>();
    for (const t of c.tracks) {
      const dot = t.name.lastIndexOf('.');
      const bone = this.bones.get(this.key(t.name.slice(0, dot)));
      if (!bone) continue;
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
    for (const [b, r] of this.rest) { b.quaternion.copy(r.q); b.position.copy(r.p); }
    const total = this.wWalk + this.wRun;
    if (total < 0.001) return;
    const amount = Math.min(1, total);
    const runShare = this.wRun / total;
    const apply = (clip: Clip | null, w: number): void => {
      if (!clip || w <= 0.0005) return;
      for (const t of clip.tracks) {
        if (t.quat) {
          const r = t.quat.evaluate(clip.time) as ArrayLike<number>;
          q1.set(r[0], r[1], r[2], r[3]);
          t.bone.quaternion.slerp(q1, w);
        }
        if (t.pos) {
          const r = t.pos.evaluate(clip.time) as ArrayLike<number>;
          v1.set(r[0], r[1], r[2]);
          t.bone.position.lerp(v1, w);
        }
      }
    };
    // walk first, then run over it by its share: an ordinary two-way crossfade
    if (this.walk && this.run) { apply(this.walk, amount); apply(this.run, amount * runShare); }
    else apply(this.walk ?? this.run, amount);
  }

  /** Turn a bone by a rotation given in world space. */
  private turn(bone: THREE.Bone, worldDelta: THREE.Quaternion): void {
    (bone.parent as THREE.Object3D).matrixWorld.decompose(v5, q2, sc);
    q3.copy(q2).invert().multiply(worldDelta).multiply(q2).multiply(bone.quaternion);
    bone.quaternion.copy(q3).normalize();
    bone.updateMatrixWorld(true);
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
  private leg(side: 'Left' | 'Right', k: 0 | 1, ankle: THREE.Vector3, hint: THREE.Vector3, rootQ: THREE.Quaternion, w: number): void {
    const up = this.bone(side + 'UpLeg'), low = this.bone(side + 'Leg'), foot = this.bone(side + 'Foot');
    if (!up || !low || !foot || w <= 0.001) return;
    const H = new THREE.Vector3().setFromMatrixPosition(up.matrixWorld);
    const K = new THREE.Vector3().setFromMatrixPosition(low.matrixWorld);
    const A = new THREE.Vector3().setFromMatrixPosition(foot.matrixWorld);
    const a = H.distanceTo(K), b = K.distanceTo(A);
    const to = ankle.clone().sub(H);
    const d = clamp(to.length(), Math.abs(a - b) + 0.01, a + b - 0.005);
    const u = to.normalize();
    const cosA = clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
    const h = hint.clone().addScaledVector(u, -u.dot(hint)).normalize();
    const knee = H.clone().addScaledVector(u, a * cosA).addScaledVector(h, a * Math.sqrt(1 - cosA * cosA));
    const target = H.clone().addScaledVector(u, d);
    this.aim(up, low, knee.clone().sub(H), w);
    v4.setFromMatrixPosition(low.matrixWorld);
    this.aim(low, foot, target.sub(v4), w);
    // keep the sole flat: the foot keeps the direction it has at rest
    foot.matrixWorld.decompose(v5, q1, sc);
    const want = rootQ.clone().multiply(this.footRest[k]);
    const delta = want.multiply(q1.invert());
    if (w < 1) delta.copy(qI.identity().slerp(delta, w));
    this.turn(foot, delta);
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

  update(dt: number, p: PlayerState, ball: V3, watchBall: boolean): void {
    this.root.position.set(p.x, 0, p.z);
    const speed = Math.hypot(p.vx, p.vz);

    // facing comes from the simulation
    let dy = -p.face - this.yaw;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    this.yaw += dy * (1 - Math.exp(-dt * (p.shuffling ? 30 : 21)));
    this.root.rotation.y = this.yaw;
    const fwdX = -Math.sin(this.yaw), fwdZ = -Math.cos(this.yaw);
    const along = p.vx * fwdX + p.vz * fwdZ; // + = moving the way they face

    const acrossSpeed = p.vx * Math.cos(this.yaw) - p.vz * Math.sin(this.yaw);
    const side = acrossSpeed / Math.max(1, speed);
    const forward = along / Math.max(1, speed);
    const cut = Math.sin(Math.PI * p.cut / CUT_DURATION);
    const k = 1 - Math.exp(-dt * 18);
    // Bank into acceleration, including braking and reversing without turning.
    const ax = (p.vx - this.lastX) / Math.max(dt, 0.01);
    const az = (p.vz - this.lastZ) / Math.max(dt, 0.01);
    this.lastX = p.vx;
    this.lastZ = p.vz;
    this.bank = lerp(this.bank, clamp((ax * Math.cos(this.yaw) - az * Math.sin(this.yaw)) * 0.005, -0.23, 0.23), k);
    this.pitch = lerp(this.pitch, clamp((ax * fwdX + az * fwdZ) * 0.004, -0.14, 0.2), k);
    this.breath += dt * (2.5 + 1.6 * (1 - p.endurance / p.enduranceMax));
    this.shuffle = lerp(this.shuffle, p.shuffling ? 1 : 0, k);
    const tRun = smooth(2.3, 3.7, speed) * (1 - this.shuffle);
    const tWalk = smooth(0.1, 0.85, speed) * (1 - this.shuffle - tRun);
    this.wRun += (tRun - this.wRun) * k;
    this.wWalk += (tWalk - this.wWalk) * k;
    const backwards = along < -0.3 * speed ? -1 : 1;
    // Both clips sample the same stride phase so transitions don't swap support legs.
    const strideLength = lerp(1.6, 2.9, smooth(1.6, 4.6, speed));
    this.stride = (1 + this.stride + dt * Math.min(2.3, speed / strideLength) * backwards) % 1;
    if (this.walk) this.walk.time = this.stride * this.walk.duration;
    if (this.run) this.run.time = this.stride * this.run.duration;
    this.stepPhase = (this.stepPhase + dt * Math.min(3.1, speed / 0.96)) % 1;
    this.pose();
    this.root.updateMatrixWorld(true);
    const rootQ = new THREE.Quaternion();
    this.root.matrixWorld.decompose(v1, rootQ, sc);
    const local = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyQuaternion(rootQ);
    const still = 1 - Math.min(1, this.wWalk + this.wRun);

    // ---- stance: ready crouch when still, deep lunge on a lunge
    if (p.lunge && speed > 1) {
      this.reachX = side;
      this.reachZ = -forward;
    }
    const lunging = !!p.lunge || p.lungeBonus > 0.8;
    this.lungeK = lerp(this.lungeK, lunging ? 1 : 0, 1 - Math.exp(-dt * (lunging ? 22 : 10)));
    const L = this.lungeK;
    const shuffle = this.shuffle * (1 - L);
    const plant = Math.max(still, L, shuffle, cut);
    const step = shuffle * smooth(0.1, 1, speed);
    const bounce = Math.abs(Math.sin(this.stepPhase * 2 * Math.PI));
    const hips = this.bone('Hips');
    if (hips && plant > 0.001) {
      const drop = lerp(still * (0.075 + 0.006 * Math.sin(this.breath)) + shuffle * 0.055
        - 0.034 * step * bounce + 0.105 * cut, 0.29, L);
      v1.setFromMatrixPosition(hips.matrixWorld).add(local(0.12 * L * this.reachX + 0.06 * cut * side,
        -drop, 0.12 * L * this.reachZ - 0.02 * still));
      (hips.parent as THREE.Object3D).worldToLocal(v1);
      hips.position.copy(v1);
      hips.updateMatrixWorld(true);
    }
    const spine = this.bone('Spine');
    if (spine) {
      const lean = 0.2 * still * (1 - L) + 0.29 * L + this.pitch + 0.12 * cut * forward;
      this.turn(spine, q1.setFromAxisAngle(local(1, 0, 0), -lean));
      const bank = this.bank + side * (0.12 * step + 0.22 * cut) + 0.26 * L * this.reachX;
      this.turn(spine, q1.setFromAxisAngle(local(0, 0, 1), -bank));
    }
    if (plant > 0.001) {
      // Move the supporting foot backwards at court speed. Lift only the returning shoe.
      for (const i of [0, 1] as const) {
        const sign = i ? 1 : -1;
        const phase = (this.stepPhase + i * 0.5) % 1;
        const lift = phase < 0.5 ? 0 : Math.sin((phase - 0.5) * 2 * Math.PI);
        const travel = step * (phase < 0.5 ? 0.24 - 0.96 * phase : 0.48 * ease(2 * phase - 1) - 0.24);
        const lead = this.reachX < -0.25 ? -1 : 1;
        const reach = L * (sign === lead ? 0.44 : -0.26);
        const width = 0.075 * shuffle + 0.1 * cut;
        const target = this.ankleRest[i].clone().add(new THREE.Vector3(
          sign * width + side * travel + this.reachX * reach,
          0.09 * lift * step + 0.085 * cut * Math.max(0, sign * side),
          -forward * travel + this.reachZ * reach)).applyQuaternion(rootQ).add(this.root.position);
        this.leg(i ? 'Right' : 'Left', i, target, local(sign * 0.32 + side * step * 0.3, 0, -1), rootQ, plant);
      }
    }

    // ---- swing, ready and carry of the racket arm
    const swinging = p.swingT >= 0;
    if (swinging && !this.wasSwinging) {
      // forehand if the ball is on the racket side, as the player sees it
      const dx = ball.x - p.x, dz = ball.z - p.z;
      this.swingSide = dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw) >= 0 ? 1 : -1;
      // a ball above the head (the serve, a high volley) is taken with an overhead swing
      this.overhead = ball.y > OVERHEAD_Y;
      this.contactHeight = ball.y;
    }
    this.wasSwinging = swinging;
    // the standing pose is the ready position: racket up in front, elbow bent, wrist cocked
    let sweep = POSE.readySweep * D; // round the body: 0 = out to the right, 90 = straight ahead
    let raise = POSE.readyRaise * D; // 0 = hanging down, 90 = level
    let elbow = POSE.readyElbow * D;
    let twist = 0;
    let cock = 1; // 1 = wrist cocked (racket head up), 0 = racket in line with the forearm
    const smash = p.swingShot === 'smash';
    if (swinging && (this.overhead || smash)) {
      const u = p.swingT / SWING_TOTAL;
      const hitU = (SWING_START + 0.03) / SWING_TOTAL;
      if (u < hitU) {
        const e = ease(u / hitU);
        sweep = lerp(55, 82, e) * D;
        raise = lerp(140, 168, e) * D;
        elbow = lerp(115, 6, e) * D;
        cock = 1 - e;
      } else {
        const e = ease(clamp((u - hitU) / (1 - hitU) * (smash ? 1.35 : 1), 0, 1));
        sweep = lerp(82, 118, e) * D;
        raise = lerp(168, smash ? 20 : 48, e) * D;
        elbow = lerp(6, 35, e) * D;
        cock = 0;
      }
      twist = lerp(-0.25, 0.45, u);
    } else if (swinging) {
      const u = p.swingT / SWING_TOTAL;
      const hitU = (SWING_START + 0.03) / SWING_TOTAL;
      const lob = p.swingShot === 'lob';
      const drop = p.swingShot === 'drop';
      // Keep the right elbow in front of the chest on backhand preparation.
      const back = this.swingSide < 0 ? 15 : drop ? -35 : -65;
      const through = drop ? 95 : 165;
      const contactRaise = clamp((lob ? 42 : 58) + (this.contactHeight - 0.85) * 34, 30, 103);
      const endRaise = lob ? 150 : drop ? 70 : 105;
      let f: number;
      if (u < hitU) {
        const e = ease(u / hitU);
        f = lerp(back, 35, e);
        raise = lerp(115, contactRaise, e) * D;
        elbow = lerp(70, 12, e) * D;
        cock = 1 - e;
      } else {
        const e = ease(clamp((u - hitU) / (1 - hitU), 0, 1));
        f = lerp(35, through, Math.min(1, e * 1.6));
        raise = lerp(contactRaise, endRaise, Math.min(1, e * 1.6)) * D;
        elbow = lerp(12, 42, e) * D;
        cock = 0;
      }
      if (this.swingSide > 0) {
        sweep = Math.min(f, 118) * D;
        twist = ((f - 35) / 130) * 0.7;
      } else {
        // Advance the hitting shoulder instead of pulling the elbow through the ribs.
        sweep = (145 - 0.8 * f) * D;
        twist = lerp(0.8, -0.32, f / 165);
      }
    }
    this.readyK += ((p.ready && !swinging ? 1 : 0) - this.readyK) * (1 - Math.exp(-dt * 14));
    const stroke = swinging ? smooth(0, 0.055, p.swingT) * (1 - smooth(0.25, SWING_TOTAL, p.swingT)) : 0;
    sweep = lerp(lerp(POSE.readySweep, -65, this.readyK) * D, sweep, stroke);
    raise = lerp(lerp(POSE.readyRaise, 118, this.readyK) * D, raise, stroke);
    elbow = lerp(lerp(POSE.readyElbow, 95, this.readyK) * D, elbow, stroke);
    twist = lerp(-0.45 * this.readyK, twist, stroke);
    cock = lerp(1, cock, stroke);
    for (const name of ['Spine', 'Spine1', 'Spine2']) {
      const joint = this.bone(name);
      if (joint && Math.abs(twist) > 0.001) this.turn(joint, q1.setFromAxisAngle(UP, twist / 3));
    }

    // the racket arm is always carried by the code; while running the clip keeps a share of it
    const armW = Math.max(stroke, this.readyK, lerp(POSE.runArmShare, 1, still));
    const U = new THREE.Vector3(Math.sin(raise) * Math.cos(sweep), -Math.cos(raise), -Math.sin(raise) * Math.sin(sweep));
    const ref = new THREE.Vector3(0, 0.55, -0.85);
    const perp = ref.addScaledVector(U, -U.dot(ref)).normalize();
    const F = U.clone().multiplyScalar(Math.cos(elbow)).addScaledVector(perp, Math.sin(elbow));
    this.aim(this.bone('RightArm'), this.bone('RightForeArm'), U.applyQuaternion(rootQ), armW);
    this.aim(this.bone('RightForeArm'), this.bone('RightHand'), F.applyQuaternion(rootQ), armW);
    // the wrist: cocked so the racket head stands up above the hand; it straightens through a swing
    this.cockK += (cock - this.cockK) * Math.min(1, dt * (swinging ? 40 : 10));
    const hand = this.bone('RightHand');
    if (hand) {
      // Keep knuckles (+Y) following the forearm and the thumb (+Z) along the shaft.
      const shaft = new THREE.Vector3(...POSE.cockReady).lerp(v1.set(...POSE.cockBack), this.readyK)
        .applyQuaternion(rootQ).normalize();
      const across = local(Math.sin(sweep), 0, Math.cos(sweep));
      const lateral = v2.crossVectors(F, shaft).lerp(across, 1 - this.cockK);
      // Orthogonalize after blending. A shaft parallel to the arm has no
      // preferred roll, so use the swing plane as the reference there.
      lateral.addScaledVector(F, -lateral.dot(F));
      if (lateral.lengthSq() < 0.01) {
        lateral.copy(across).addScaledVector(F, -across.dot(F));
        if (lateral.lengthSq() < 0.01) lateral.crossVectors(F, UP);
      }
      lateral.normalize();
      const palm = v3.crossVectors(lateral, F).normalize();
      const angle = lerp(55 * D, Math.asin(clamp(F.dot(shaft), -0.86, 0.86)), this.cockK * POSE.cock);
      palm.multiplyScalar(Math.cos(angle)).addScaledVector(F, Math.sin(angle)).normalize();
      v4.crossVectors(palm, lateral).normalize();
      hand.matrixWorld.decompose(v1, q1, sc);
      const delta = qI.setFromRotationMatrix(new THREE.Matrix4().makeBasis(lateral, v4, palm)).multiply(q1.invert());
      this.turn(hand, delta);
    }
    // the free arm balances when standing; the clips swing it when moving
    const freeW = Math.max(still, L, stroke, cut, shuffle) * 0.95;
    this.aim(this.bone('LeftArm'), this.bone('LeftForeArm'), local(-0.42 - 0.3 * L - 0.42 * stroke, -0.86, -0.22 + 0.5 * L + twist), freeW);
    this.aim(this.bone('LeftForeArm'), this.bone('LeftHand'), local(-0.2 - 0.5 * L - 0.45 * cut, -0.5 + 0.55 * step, -0.84 + 0.6 * L), freeW);

    // ---- the head follows the ball
    const bx = ball.x - p.x, bz = ball.z - p.z;
    const dist = Math.hypot(bx, bz);
    const look = Math.atan2(-bx, -bz) - this.yaw - twist;
    const follow = 1 - Math.exp(-dt * 12);
    const yaw = Math.atan2(Math.sin(look), Math.cos(look));
    this.lookYaw = lerp(this.lookYaw, watchBall && dist > 0.2 ? clamp(yaw, -1, 1) : 0, follow);
    const pitch = Math.atan2(ball.y - (1.55 - L * 0.3), dist);
    this.lookPitch = lerp(this.lookPitch, watchBall ? clamp(pitch, -0.42, 0.55) : 0, follow);
    for (const name of ['Neck', 'Head']) {
      const joint = this.bone(name);
      if (!joint) continue;
      this.turn(joint, q1.setFromAxisAngle(UP, this.lookYaw * 0.5));
      this.turn(joint, q1.setFromAxisAngle(local(1, 0, 0), this.lookPitch * 0.5));
    }
  }
}
