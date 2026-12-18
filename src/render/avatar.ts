import * as THREE from 'three';
import { SWING_START, SWING_TOTAL } from '../sim/constants';
import { V3, clamp } from '../sim/math';
import { PlayerState } from '../sim/sim';

const D = Math.PI / 180;

/** A capsule that hangs down from its origin, for limbs that pivot at the top. */
function limb(len: number, r: number, mat: THREE.Material): THREE.Mesh {
  const g = new THREE.CapsuleGeometry(r, Math.max(0.01, len - 2 * r), 4, 10);
  g.translate(0, -len / 2, 0);
  const m = new THREE.Mesh(g, mat);
  m.castShadow = true;
  return m;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const ease = (t: number): number => t * t * (3 - 2 * t);

/** Procedural squash player: runs, watches the ball and swings forehand or backhand. */
export class Avatar {
  root = new THREE.Group();
  private body = new THREE.Group();
  private torso = new THREE.Group();
  private head: THREE.Mesh;
  get headAnchor(): THREE.Object3D { return this.head; }
  private hipL = new THREE.Group();
  private hipR = new THREE.Group();
  private kneeL = new THREE.Group();
  private kneeR = new THREE.Group();
  private shoulderR = new THREE.Group();
  private elbowR = new THREE.Group();
  private shoulderL = new THREE.Group();
  private elbowL = new THREE.Group();
  private phase = 0;
  private yaw = 0;
  private swingSide = 1;
  private wasSwinging = false;
  private pvx = 0;
  private pvz = 0;
  private leanX = 0;
  private leanZ = 0;
  private lungeK = 0;
  private readyK = 0;

  constructor(shirt: number, shorts: number, skin = 0xe0ac7e) {
    const mShirt = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.8 });
    const mShorts = new THREE.MeshStandardMaterial({ color: shorts, roughness: 0.85 });
    const mSkin = new THREE.MeshStandardMaterial({ color: skin, roughness: 0.7 });
    const mShoe = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.6 });
    const mFrame = new THREE.MeshStandardMaterial({ color: 0x1c1c22, roughness: 0.4, metalness: 0.3 });
    const mGrip = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.9 });
    const mString = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide });

    this.root.add(this.body);
    this.body.position.y = 0.93;

    // hips and legs
    const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.115, 0.14, 4, 10), mShorts);
    pelvis.rotation.z = 90 * D;
    pelvis.castShadow = true;
    this.body.add(pelvis);
    for (const [hip, knee, sx] of [[this.hipL, this.kneeL, -1], [this.hipR, this.kneeR, 1]] as const) {
      hip.position.set(sx * 0.1, -0.02, 0);
      const thigh = limb(0.44, 0.075, mShorts);
      hip.add(thigh);
      knee.position.y = -0.44;
      const shin = limb(0.42, 0.055, mSkin);
      knee.add(shin);
      const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.07, 0.25), mShoe);
      shoe.position.set(0, -0.44, -0.05);
      shoe.castShadow = true;
      knee.add(shoe);
      hip.add(knee);
      this.body.add(hip);
    }

    // torso and head
    this.torso.position.y = 0.05;
    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.3, 4, 12), mShirt);
    chest.position.y = 0.27;
    chest.scale.set(1.15, 1, 0.8);
    chest.castShadow = true;
    this.torso.add(chest);
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 8), mSkin);
    neck.position.y = 0.6;
    this.torso.add(neck);
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), mSkin);
    this.head.position.y = 0.73;
    this.head.castShadow = true;
    this.torso.add(this.head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshStandardMaterial({ color: 0x2b2118, roughness: 0.9 }));
    hair.position.y = 0.745;
    hair.rotation.x = 0.35;
    this.torso.add(hair);
    this.body.add(this.torso);

    // arms
    for (const [sh, el, sx] of [[this.shoulderL, this.elbowL, -1], [this.shoulderR, this.elbowR, 1]] as const) {
      sh.position.set(sx * 0.215, 0.5, 0);
      sh.rotation.order = 'YXZ';
      const sleeve = limb(0.14, 0.058, mShirt);
      sh.add(sleeve);
      const upper = limb(0.29, 0.045, mSkin);
      sh.add(upper);
      el.position.y = -0.29;
      const fore = limb(0.27, 0.038, mSkin);
      el.add(fore);
      sh.add(el);
      this.torso.add(sh);
    }

    // racket, held in the right hand, extending along the forearm
    const racket = new THREE.Group();
    racket.position.y = -0.27;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.2, 8), mGrip);
    handle.position.y = -0.06;
    racket.add(handle);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.2, 6), mFrame);
    shaft.position.y = -0.25;
    racket.add(shaft);
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.009, 6, 24), mFrame);
    hoop.scale.set(0.92, 1.55, 1);
    hoop.position.y = -0.49;
    hoop.castShadow = true;
    racket.add(hoop);
    const strings = new THREE.Mesh(new THREE.CircleGeometry(0.095, 20), mString);
    strings.scale.set(0.92, 1.55, 1);
    strings.position.y = -0.49;
    racket.add(strings);
    racket.rotation.y = 90 * D;
    this.elbowR.add(racket);
  }

  update(dt: number, p: PlayerState, ball: V3, watchBall: boolean): void {
    this.root.position.set(p.x, 0, p.z);
    const speed = Math.hypot(p.vx, p.vz);

    // the body faces where the simulation says; the head follows the ball
    const target = -p.face;
    let dy = target - this.yaw;
    while (dy > Math.PI) dy -= 2 * Math.PI;
    while (dy < -Math.PI) dy += 2 * Math.PI;
    this.yaw += dy * Math.min(1, dt * 14);
    this.root.rotation.y = this.yaw;
    let look = 0;
    if (watchBall) {
      const bx = ball.x - p.x;
      const bz = ball.z - p.z;
      if (Math.hypot(bx, bz) > 0.2) {
        look = Math.atan2(-bx, -bz) - this.yaw;
        while (look > Math.PI) look -= 2 * Math.PI;
        while (look < -Math.PI) look += 2 * Math.PI;
      }
    }
    // legs: a run cycle scaled by speed, and a ready crouch when still
    const run = clamp(speed / 3.2, 0, 1);
    this.phase += dt * (4 + speed * 2.6) * (run > 0.05 ? 1 : 0);
    const s = Math.sin(this.phase);
    const c = Math.cos(this.phase);
    const crouch = 1 - run;
    this.hipL.rotation.x = s * 0.85 * run + 0.32 * crouch;
    this.hipR.rotation.x = -s * 0.85 * run + 0.32 * crouch;
    this.kneeL.rotation.x = -(Math.max(0, c) * 1.15 * run + 0.62 * crouch + 0.12);
    this.kneeR.rotation.x = -(Math.max(0, -c) * 1.15 * run + 0.62 * crouch + 0.12);
    this.hipL.rotation.z = -0.12 * crouch;
    this.hipR.rotation.z = 0.12 * crouch;
    this.body.position.y = 0.93 - 0.07 * crouch + Math.abs(s) * 0.035 * run;
    this.body.rotation.x = -(0.14 * run + 0.16 * crouch);
    // lean into changes of direction, so movement reads as weight shifting rather than sliding
    const ax = (p.vx - this.pvx) / Math.max(dt, 1e-3);
    const az = (p.vz - this.pvz) / Math.max(dt, 1e-3);
    this.pvx = p.vx; this.pvz = p.vz;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const side = clamp((ax * cy - az * sy) * 0.012, -0.3, 0.3);
    const fwd = clamp((ax * sy + az * cy) * 0.012, -0.3, 0.3);
    this.leanX += (fwd - this.leanX) * Math.min(1, dt * 8);
    this.leanZ += (-side - this.leanZ) * Math.min(1, dt * 8);
    this.body.rotation.x += this.leanX;
    this.body.rotation.z = this.leanZ;
    // lunge: front leg thrown out, back leg trailing, body low
    const lunging = !!p.lunge || p.lungeBonus > 0.55;
    this.lungeK += ((lunging ? 1 : 0) - this.lungeK) * Math.min(1, dt * 16);
    if (this.lungeK > 0.02) {
      const k = this.lungeK;
      this.hipR.rotation.x = lerp(this.hipR.rotation.x, 1.25, k);
      this.kneeR.rotation.x = lerp(this.kneeR.rotation.x, -1.0, k);
      this.hipL.rotation.x = lerp(this.hipL.rotation.x, -0.75, k);
      this.kneeL.rotation.x = lerp(this.kneeL.rotation.x, -0.35, k);
      this.body.position.y -= 0.3 * k;
      this.body.rotation.x -= 0.25 * k;
    }

    // swing
    const swinging = p.swingT >= 0;
    if (swinging && !this.wasSwinging) {
      // forehand if the ball is on the racket side, as seen by the player
      const dx = ball.x - p.x;
      const dz = ball.z - p.z;
      const right = dx * Math.cos(this.yaw) - dz * Math.sin(this.yaw);
      this.swingSide = right >= 0 ? 1 : -1;
    }
    this.wasSwinging = swinging;

    let sweep = 55 * D; // around the vertical axis: 0 = arm out to the right, 90 = forwards
    let raise = 38 * D; // 0 = hanging down, 90 = horizontal
    let elbow = 75 * D;
    let twist = 0;
    if (swinging) {
      const u = p.swingT / SWING_TOTAL;
      const hitU = (SWING_START + 0.03) / SWING_TOTAL;
      const lob = p.swingShot === 'lob';
      const drop = p.swingShot === 'drop';
      const back = drop ? -35 : -80;
      const through = drop ? 95 : 165;
      const contactRaise = lob ? 42 : 58;
      const endRaise = lob ? 150 : drop ? 70 : 105;
      let f: number;
      if (u < hitU) {
        const k = ease(u / hitU);
        f = lerp(back, 35, k);
        raise = lerp(115, contactRaise, k) * D;
        elbow = lerp(70, 12, k) * D;
      } else {
        const k = ease(clamp((u - hitU) / (1 - hitU), 0, 1));
        f = lerp(35, through, Math.min(1, k * 1.6));
        raise = lerp(contactRaise, endRaise, Math.min(1, k * 1.6)) * D;
        elbow = lerp(12, 80, k) * D;
      }
      sweep = (this.swingSide > 0 ? f : 180 - f) * D;
      twist = ((f - 35) / 130) * 0.7 * this.swingSide;
    }
    // racket held ready: taken back and up, waiting for the release
    this.readyK += ((p.ready && !swinging ? 1 : 0) - this.readyK) * Math.min(1, dt * 14);
    if (!swinging && this.readyK > 0.01) {
      sweep = lerp(sweep, -70 * D, this.readyK);
      raise = lerp(raise, 118 * D, this.readyK);
      elbow = lerp(elbow, 95 * D, this.readyK);
      twist = -0.45 * this.readyK;
    }
    this.shoulderR.rotation.set(0, sweep, raise);
    this.elbowR.rotation.x = swinging ? -elbow * 0.4 : -elbow;
    this.elbowR.rotation.z = swinging ? 0 : -0.3;
    this.torso.rotation.y = twist;
    // the free arm balances
    this.shoulderL.rotation.set(-s * 0.6 * run - 0.25 * crouch, 0, -(18 + 10 * crouch) * D);
    this.elbowL.rotation.x = -(0.5 + 0.5 * run);
    this.head.rotation.y = clamp(look, -1.1, 1.1);
  }
}
