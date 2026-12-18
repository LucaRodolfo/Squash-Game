import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BALL_R, COURT, LUNGE_DIST, REACH, sideOutHeight } from '../sim/constants';
import { V3 } from '../sim/math';
import { FOOT_R, feetOf, footInBox, footWhollyInBox } from '../sim/rules';
import { Sim } from '../sim/sim';
import { FrameBudget } from './frameBudget';
import { Avatar } from './avatar';
import { BoostSparks } from './boostSparks';
import { CEL, LOOK } from './cel';
import { Actor, ModelAvatar, loadPlayerAsset } from './modelAvatar';

const PATH_MAX = 420;
const TRAIL_N = 30;

const LINE_RED = LOOK.line;
const EPS = 0.004;

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d') as CanvasRenderingContext2D);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Tiny seeded random so the procedural textures look the same every run. */
function rand(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Stylised court floor: warm boards in a few flat tones with bold seams, like a painted backdrop. */
function woodTexture(): THREE.CanvasTexture {
  return canvasTexture(1024, 2048, (g) => {
    const r = rand(7);
    const planks = 16;
    const pw = 1024 / planks;
    const tones = [LOOK.floorLight, LOOK.floorDark, LOOK.floorLight, '#e89b4c'];
    for (let i = 0; i < planks; i++) {
      let y = -r() * 500;
      while (y < 2048) {
        const len = 420 + r() * 520;
        g.fillStyle = tones[Math.floor(r() * tones.length)];
        g.fillRect(i * pw, y, pw, len);
        // a couple of broad brush strokes per board rather than fine grain
        for (let k = 0; k < 2; k++) {
          g.fillStyle = r() < 0.5 ? 'rgba(255,225,170,0.16)' : 'rgba(150,70,20,0.13)';
          const sx = i * pw + r() * pw * 0.7;
          g.fillRect(sx, y + r() * len * 0.6, pw * (0.12 + r() * 0.22), len * (0.2 + r() * 0.4));
        }
        g.strokeStyle = LOOK.floorSeam;
        g.lineWidth = 3;
        g.strokeRect(i * pw + 1, y, pw - 2, len);
        y += len;
      }
    }
  });
}

/** Cool-tinted show-court wall: a vertical colour ramp with soft painterly blotches. */
function wallTexture(seed: number, bottom: string, top: string): THREE.CanvasTexture {
  return canvasTexture(1024, 1024, (g) => {
    const r = rand(seed);
    const grad = g.createLinearGradient(0, 1024, 0, 0);
    grad.addColorStop(0, bottom);
    grad.addColorStop(1, top);
    g.fillStyle = grad;
    g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 90; i++) {
      g.save();
      g.translate(r() * 1024, r() * 1024);
      g.rotate((r() - 0.5) * 0.5);
      g.fillStyle = r() < 0.5 ? 'rgba(210,225,255,0.05)' : 'rgba(20,30,80,0.06)';
      g.beginPath();
      g.ellipse(0, 0, 60 + r() * 200, 14 + r() * 40, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
  });
}

function quad(a: number[], b: number[], c: number[], d: number[], mat: THREE.Material): THREE.Mesh {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
  g.computeVertexNormals();
  return new THREE.Mesh(g, mat);
}

interface Mark {
  mesh: THREE.Mesh;
  size: number;
  life: number;
}

export interface AimView {
  origin: V3;
  point: V3;
  surface: 'front' | 'right' | 'back' | 'left';
  /** drop / lob modifier held, for the marker colour */
  mode: 'drive' | 'drop' | 'lob';
}

// scratch colours for the ball trail, so drawing it makes no garbage
const TRAIL_SLOW = new THREE.Color(), TRAIL_FAST = new THREE.Color(), TRAIL_C = new THREE.Color();

export class View {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private avatars: [Actor, Actor];
  private sparks = [new BoostSparks(), new BoostSparks()];
  private roster = new Map<boolean, [ModelAvatar, ModelAvatar, ModelAvatar]>();
  private picks = [false, false];
  private menuFemale = false;

  isFemale(i: number): boolean {
    return this.avatars[i] === this.roster.get(true)?.[i];
  }

  selectPlayers(first: boolean, second: boolean): void {
    this.picks = [first, second];
    for (const i of [0, 1] as const) {
      const next = (this.roster.get(this.picks[i]) ?? this.roster.get(false))?.[i];
      if (!next || next === this.avatars[i]) continue;
      next.root.visible = this.avatars[i].root.visible;
      this.scene.remove(this.avatars[i].root);
      this.scene.add(next.root);
      this.avatars[i] = next;
    }
  }

  selectPortrait(female: boolean): void {
    this.menuFemale = female;
    const next = (this.roster.get(female) ?? this.roster.get(false))?.[2];
    if (!next || next === this.portrait) return;
    if (this.portrait) this.studio.remove(this.portrait.root);
    this.portrait = next;
    this.studio.add(next.root);
  }
  /** 'loading', 'ready', or 'failed: reason' (the simple built-in figures stay in use if it fails). */
  modelStatus = 'loading';
  modelInfo: { bones: string[]; clips: string[]; allBones: string[]; allClips: string[] } | null = null;
  private ball: THREE.Group;
  private blob: THREE.Mesh;
  private trail!: THREE.Mesh;
  private trailPos: { x: number; y: number; z: number; heat: number }[] = [];
  private markGeometry = new THREE.RingGeometry(0.55, 1, 20);
  private impactCore = new THREE.CircleGeometry(0.8, 20);
  private impactRing = new THREE.RingGeometry(1, 1.22, 28);
  private fx: { mesh: THREE.Mesh; size: number; life: number; max: number; grow: number; face: boolean }[] = [];
  private marks: Mark[] = [];
  /**
   * Materials for the hit flashes and bounce marks are reused, never thrown away. Disposing the
   * last one also discards its compiled shader, which then has to be rebuilt on the next hit: a
   * small hitch on every single shot.
   */
  private fxMats: THREE.MeshBasicMaterial[] = [];
  private markMats: THREE.MeshBasicMaterial[] = [];
  private fxMat(col: THREE.Color | number): THREE.MeshBasicMaterial {
    const m = this.fxMats.pop() ?? new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending, toneMapped: false });
    m.color.set(col);
    m.opacity = 1;
    m.userData.peak = undefined;
    return m;
  }
  private markMat(col: number): THREE.MeshBasicMaterial {
    const m = this.markMats.pop() ?? new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    m.color.set(col);
    m.opacity = 0.75;
    return m;
  }
  /** Build every shader the match will need now, behind the loading screen, not at the first hit. */
  private warmUp(): void {
    const g = new THREE.CircleGeometry(0.01, 3);
    const temps = [new THREE.Mesh(g, this.fxMat(0xffffff)), new THREE.Mesh(g, this.markMat(0xffffff))];
    for (const t of temps) this.scene.add(t);
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } });
    try { this.renderer.compile(this.scene, this.camera); } catch { /* it will compile on first use instead */ }
    for (const o of hidden) o.visible = false;
    for (const t of temps) this.scene.remove(t);
    this.fxMats.push(temps[0].material as THREE.MeshBasicMaterial);
    this.markMats.push(temps[1].material as THREE.MeshBasicMaterial);
    g.dispose();
  }
  private reticle: THREE.Group;
  private aimLine: THREE.Line;
  private pathLine: THREE.Mesh;
  private pathN = 0;
  private reticleMat: THREE.MeshBasicMaterial;
  private landing: THREE.Mesh;
  private reachRing: THREE.Mesh;
  private lungeRing: THREE.Mesh;
  private boxGlow: THREE.Mesh;
  private footMarks: THREE.Mesh[] = [];
  private shake = 0;
  private t = 0;
  shakeEnabled = true;
  showLanding = true;
  landingPoint: V3 | null = null;

  /** onLoad: progress of the player model download, 0..1, or null when its size is not known. */
  constructor(canvas: HTMLCanvasElement, onLoad?: (fraction: number | null) => void) {
    // high-performance: on a machine with two graphics chips, ask for the fast one
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    // asking the driver whether every shader compiled stalls the frame
    this.renderer.debug.checkShaderErrors = false;

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // crisp-edged shadows suit the cel look
    this.renderer.toneMapping = THREE.NeutralToneMapping; // keeps colours saturated
    this.renderer.toneMappingExposure = 1.0;
    this.scene.background = new THREE.Color(LOOK.background);
    this.scene.fog = new THREE.Fog(LOOK.background, 22, 46);
    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 80);

    this.buildCourt();
    this.buildLights();

    this.avatars = [new Avatar(0x1f6fd6, 0x14203a), new Avatar(0xd63a2f, 0x2a1414, 0xc68e5e)];
    for (const a of this.avatars) { a.root.visible = false; this.scene.add(a.root); }
    for (const burst of this.sparks) this.scene.add(burst.mesh);
    // swap in the real player model once it has loaded
    const progress = [0, 0];
    const load = async (female: boolean) => {
      const base = 'models/player_model_blue' + (female ? '_female' : '');
      const progressForPlayer = (f: number | null) => {
        progress[Number(female)] = f ?? 0;
        onLoad?.((progress[0] + progress[1]) / 2);
      };
      const original = () => loadPlayerAsset(base + '.glb', progressForPlayer);
      const asset = window.desktop ? await original()
        : await loadPlayerAsset(base + '.web.glb', progressForPlayer).catch(original);
      this.roster.set(female, [new ModelAvatar(asset, false),
        new ModelAvatar(asset, true), new ModelAvatar(asset, false)]);
      this.selectPlayers(!!this.picks[0], !!this.picks[1]);
      this.selectPortrait(this.menuFemale);
      return asset;
    };
    Promise.all([load(false), load(true)]).then(([asset]) => {
      const hooked = this.roster.get(false)![0].hooked;
      this.modelInfo = { bones: hooked.bones, clips: hooked.clips, allBones: asset.boneNames, allClips: asset.clipNames };
      // Warm the actual skins, court textures and shadow targets before the first serve.
      if (!window.desktop && this.inMenu) {
        this.warmUp();
        this.camera.position.set(0, 5, COURT.L + 6.3);
        this.camera.lookAt(0, 1.25, 3);
        for (const a of this.avatars) a.root.visible = true;
        this.renderer.render(this.scene, this.camera);
        for (const a of this.avatars) a.root.visible = false;
      }
      this.modelStatus = 'ready';
    }).catch((e: Error) => {
      this.modelStatus = 'failed: ' + e.message;
      console.error('player model: ' + e.message);
    });

    // ball (drawn a little larger than life so it reads at speed) with its two yellow dots
    this.ball = new THREE.Group();
    const bm = new THREE.Mesh(new THREE.SphereGeometry(BALL_R * 1.5, 20, 14), new THREE.MeshBasicMaterial({ color: 0x0b0d18 }));
    bm.castShadow = true;
    this.ball.add(bm);
    for (const sx of [-1, 1]) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd400 }));
      dot.position.set(sx * 0.008, BALL_R * 1.45, 0);
      this.ball.add(dot);
    }
    this.scene.add(this.ball);

    this.blob = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false }));
    this.blob.rotation.x = -Math.PI / 2;
    this.scene.add(this.blob);

    // ribbon trail behind the ball: widens, brightens and shifts hue with pace
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 3), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL_N * 2 * 4), 4));
    const ti: number[] = [];
    for (let i = 0; i < TRAIL_N - 1; i++) ti.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    tg.setIndex(ti);
    tg.setDrawRange(0, 0);
    this.trail = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 2;
    this.scene.add(this.trail);

    // aim reticle on the front wall
    this.reticle = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x1f9bff, transparent: true, opacity: 0.85, depthWrite: false });
    this.reticle.add(new THREE.Mesh(new THREE.RingGeometry(0.19, 0.235, 40), ringMat));
    this.reticle.add(new THREE.Mesh(new THREE.CircleGeometry(0.04, 16), ringMat));
    this.reticleMat = ringMat;
    ringMat.side = THREE.DoubleSide;
    ringMat.depthTest = false;
    this.reticle.renderOrder = 5;
    this.scene.add(this.reticle);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
    this.aimLine = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x1f9bff, transparent: true, opacity: 0.9, depthTest: false }));
    this.aimLine.renderOrder = 4;
    this.aimLine.frustumCulled = false;
    this.scene.add(this.aimLine);

    // predicted flight of the ball: a thin, faint blue line
    // (a ribbon facing the camera, because WebGL lines are always one pixel wide)
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PATH_MAX * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < PATH_MAX - 1; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    pg.setIndex(idx);
    pg.setDrawRange(0, 0);
    this.pathLine = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ color: 0x0a2f8f, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }));
    this.pathLine.frustumCulled = false;
    this.pathLine.renderOrder = 3;
    this.scene.add(this.pathLine);

    this.landing = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.21, 32), new THREE.MeshBasicMaterial({ color: 0xffc400, transparent: true, opacity: 0.8, depthWrite: false }));
    this.landing.rotation.x = -Math.PI / 2;
    this.landing.visible = false;
    this.scene.add(this.landing);

    this.reachRing = new THREE.Mesh(new THREE.RingGeometry(REACH - 0.03, REACH, 64), new THREE.MeshBasicMaterial({ color: 0x1f9bff, transparent: true, opacity: 0.18, depthWrite: false }));
    this.reachRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.reachRing);
    this.lungeRing = new THREE.Mesh(new THREE.RingGeometry(LUNGE_DIST - 0.015, LUNGE_DIST, 72), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.13, depthWrite: false }));
    this.lungeRing.rotation.x = -Math.PI / 2;
    this.scene.add(this.lungeRing);

    this.boxGlow = new THREE.Mesh(new THREE.PlaneGeometry(COURT.BOX, COURT.BOX), new THREE.MeshBasicMaterial({ color: 0x1f9bff, transparent: true, opacity: 0.2, depthWrite: false }));
    this.boxGlow.rotation.x = -Math.PI / 2;
    this.boxGlow.visible = false;
    this.scene.add(this.boxGlow);
    for (let k = 0; k < 2; k++) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(FOOT_R, 20), new THREE.MeshBasicMaterial({ color: 0x38e07b, transparent: true, opacity: 0.9, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      this.scene.add(m);
      this.footMarks.push(m);
    }

    this.resize();
    if (window.desktop) this.warmUp();
  }

  private buildCourt(): void {
    const { L, HW, W, CEILING, LINE } = COURT;
    const start = this.scene.children.length;
    const wood = woodTexture();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.85, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, L / 2);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // walls carry some of their own light, so the one facing away from the key light is not lost in shadow
    const frontTex = wallTexture(11, LOOK.wallBottom, LOOK.wallTop);
    const frontMat = new THREE.MeshStandardMaterial({ map: frontTex, roughness: 1, emissive: 0xffffff, emissiveMap: frontTex, emissiveIntensity: LOOK.wallGlow });
    const front = new THREE.Mesh(new THREE.PlaneGeometry(W, CEILING), frontMat);
    front.position.set(0, CEILING / 2, 0);
    front.receiveShadow = true;
    this.scene.add(front);

    for (const sx of [-1, 1]) {
      const sideTex = wallTexture(20 + sx, LOOK.sideWallBottom, LOOK.sideWallTop);
      const mat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 1, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: sideTex, emissiveIntensity: LOOK.wallGlow });
      // the side walls step down towards the back, following the out-line
      const top = (z: number): number => Math.min(CEILING, sideOutHeight(z) + 0.55);
      const wall = quad([sx * HW, 0, 0], [sx * HW, 0, L], [sx * HW, top(L), L], [sx * HW, top(0), 0], mat);
      const uv = [0, 0, 1, 0, 1, top(L) / CEILING, 0, 0, 1, top(L) / CEILING, 0, top(0) / CEILING];
      wall.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      wall.receiveShadow = true;
      this.scene.add(wall);
    }

    const red = new THREE.MeshBasicMaterial({ color: LINE_RED, side: THREE.DoubleSide });
    const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material = red): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.scene.add(m);
      return m;
    };
    // front wall: out line, service line (measured to their lower edges)
    addBox(W, LINE, 0.004, 0, COURT.FRONT_OUT + LINE / 2, EPS);
    addBox(W, LINE, 0.004, 0, COURT.SERVICE_LINE + LINE / 2, EPS);
    // the tin: a metal strip with a red top band
    const tin = addBox(W, COURT.TIN - LINE, 0.03, 0, (COURT.TIN - LINE) / 2, 0.015, new THREE.MeshStandardMaterial({ color: 0x1b2140, roughness: 0.9, metalness: 0 }));
    tin.receiveShadow = true;
    addBox(W, LINE, 0.045, 0, COURT.TIN - LINE / 2, 0.0225);
    // side wall lines: straight diagonals from the front wall line to the back wall line
    for (const sx of [-1, 1]) {
      const x = sx * (HW - EPS);
      this.scene.add(quad([x, COURT.FRONT_OUT, 0], [x, COURT.BACK_OUT, L], [x, COURT.BACK_OUT + LINE, L], [x, COURT.FRONT_OUT + LINE, 0], red));
    }
    // floor lines
    const fl = (w: number, d: number, x: number, z: number): void => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), red);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, EPS, z);
      this.scene.add(m);
    };
    fl(W, LINE, 0, COURT.SHORT_Z - LINE / 2); // short line
    fl(LINE, L - COURT.SHORT_Z, 0, (L + COURT.SHORT_Z) / 2); // half-court line
    for (const sx of [-1, 1]) {
      const inner = HW - COURT.BOX;
      fl(LINE, COURT.BOX + LINE, sx * (inner - LINE / 2), COURT.SHORT_Z + (COURT.BOX + LINE) / 2);
      fl(COURT.BOX, LINE, sx * (inner + COURT.BOX / 2), COURT.SHORT_Z + COURT.BOX + LINE / 2);
    }

    // glass back wall with its out line along the top edge
    const glass = new THREE.Mesh(
      new THREE.PlaneGeometry(W, COURT.BACK_OUT),
      new THREE.MeshPhysicalMaterial({ color: 0xbfe3ff, transparent: true, opacity: 0.07, roughness: 0.05, side: THREE.DoubleSide, depthWrite: false, forceSinglePass: true }),
    );
    glass.position.set(0, COURT.BACK_OUT / 2, L);
    this.scene.add(glass);
    const backLine = new THREE.Mesh(new THREE.BoxGeometry(W, 0.02, 0.012), new THREE.MeshBasicMaterial({ color: LINE_RED, transparent: true, opacity: 0.3 }));
    backLine.position.set(0, COURT.BACK_OUT + 0.01, L);
    this.scene.add(backLine);
    const frameMat = new THREE.MeshBasicMaterial({ color: 0x9fb6c8, transparent: true, opacity: 0.35 });
    for (const x of [-HW, -0.45, 0.45, HW]) addBox(0.012, COURT.BACK_OUT, 0.012, x, COURT.BACK_OUT / 2, L, frameMat);

    // the hall around the court
    const hall = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.MeshStandardMaterial({ color: 0x0c1022, roughness: 1 }));
    hall.rotation.x = -Math.PI / 2;
    hall.position.set(0, -0.01, L / 2);
    this.scene.add(hall);
    // lighting gantry over the court
    const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff6e0 });
    for (const z of [1.6, 4.9, 8.2]) for (const x of [-1.9, 1.9]) addBox(1.5, 0.05, 0.35, x, CEILING + 0.6, z, lampMat);
    // Bake same-material court details into one draw per material. All of these
    // pieces are rigid and the shader only needs positions (no textures).
    const court = this.scene.children.slice(start) as THREE.Mesh[];
    for (const m of court) {
      m.updateMatrix();
      m.matrixAutoUpdate = false;
    }
    for (const material of [red, lampMat, frameMat]) {
      const pieces = court.filter(m => m.material === material);
      const parts = pieces.map(m => {
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
        g.deleteAttribute('uv');
        return g.applyMatrix4(m.matrix);
      });
      const batch = new THREE.Mesh(mergeGeometries(parts), material);
      batch.matrixAutoUpdate = false;
      this.scene.remove(...pieces);
      this.scene.add(batch);
      for (const g of parts) g.dispose();
    }
  }

  private buildLights(): void {
    // cool fill from the hall, so anything not in the key light reads blue
    this.scene.add(new THREE.HemisphereLight(LOOK.skyColor, LOOK.groundColor, LOOK.fillIntensity));
    // one strong overhead arena key light; it comes from the same direction the cel shader uses
    const key = new THREE.DirectionalLight(LOOK.keyColor, LOOK.keyIntensity);
    const d = new THREE.Vector3(CEL.lightDir[0], CEL.lightDir[1], CEL.lightDir[2]).normalize();
    key.target.position.set(0, 0, COURT.L / 2);
    key.position.copy(key.target.position).addScaledVector(d, 14);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -5.5; c.right = 5.5; c.top = 8; c.bottom = -8; c.near = 1; c.far = 30;
    key.shadow.bias = -0.0006;
    this.scene.add(key, key.target);
    this.keyLight = key;
  }

  private budget = new FrameBudget();
  get resScale(): number { return this.budget.scale; }

  adapt(dt: number): void {
    if (!this.budget.sample(dt)) return;
    const light = this.keyLight;
    if (light) {
      const size = this.resScale <= 0.8 ? 1024 : this.resScale >= 0.99 ? 2048 : light.shadow.mapSize.x;
      if (size !== light.shadow.mapSize.x) {
        light.shadow.mapSize.set(size, size);
        light.shadow.map?.dispose();
        light.shadow.map = null;
      }
    }
    this.resize();
  }
  private keyLight: THREE.DirectionalLight | null = null;

  resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    // the pixel ratio changes with browser zoom and when the window moves to another monitor
    // Avoid supersampling millions of extra pixels on high-DPI displays.
    // Resize the drawing buffer once instead of reallocating it twice.
    const maxRatio = window.desktop ? 2 : Math.max(1, Math.sqrt(3_686_400 / (w * h)));
    this.renderer.setDrawingBufferSize(w, h, Math.min(window.devicePixelRatio, 2, maxRatio) * this.resScale);
    this.camera.aspect = w / h;
    // keep the whole width of the court in view on narrow windows
    this.camera.fov = w / h < 1.5 ? 54 : 46;
    this.camera.updateProjectionMatrix();
  }

  /** A fading ring where the ball struck a surface. */
  addMark(surface: string, p: V3, speed: number, tin: boolean): void {
    const size = 0.05 + Math.min(0.1, speed * 0.004);
    if (!['floor', 'front', 'back', 'left', 'right'].includes(surface)) return;
    const mat = this.markMat(tin ? 0xff3b30 : 0xf2f6ff);
    const m = new THREE.Mesh(this.markGeometry, mat);
    m.position.set(p.x, p.y, p.z);
    if (surface === 'floor') { m.rotation.x = -Math.PI / 2; m.position.y = EPS * 2; }
    else if (surface === 'front') m.position.z = tin ? 0.05 : EPS * 2;
    else if (surface === 'back') { m.position.z = COURT.L - EPS * 2; }
    else if (surface === 'left') { m.rotation.y = Math.PI / 2; m.position.x = -COURT.HW + EPS * 2; }
    else if (surface === 'right') { m.rotation.y = -Math.PI / 2; m.position.x = COURT.HW - EPS * 2; }
    else return;
    this.scene.add(m);
    this.marks.push({ mesh: m, size, life: tin ? 1.4 : 0.7 });
  }

  /** A clean hit: a flash where the ball was struck, an arc where the racket swept, a flash on the hitter. */
  hitFx(p: V3, speed: number, player: number): void {
    const heat = Math.min(1, Math.max(0, (speed - 12) / (LOOK.trailHotSpeed - 12)));
    const colour = new THREE.Color(LOOK.trailSlow).lerp(new THREE.Color(LOOK.trailFast), heat);
    const add = (geo: THREE.BufferGeometry, col: THREE.Color | number, life: number, grow: number, face: boolean, size = 1): THREE.Mesh => {
      const m = new THREE.Mesh(geo, this.fxMat(col));
      m.renderOrder = 6;
      this.scene.add(m);
      this.fx.push({ mesh: m, size, life, max: life, grow, face });
      return m;
    };
    // impact: a white core that pops and a coloured ring that snaps outwards
    const size = 0.07 + heat * 0.1;
    add(this.impactCore, 0xffffff, 0.07, 0.6, true, size).position.set(p.x, p.y, p.z);
    add(this.impactRing, colour, 0.14, 1.3 + heat * 1.2, true, size).position.set(p.x, p.y, p.z);
    // swing arc: a slice of ring around the hitter, through the ball
    const a = this.avatars[player];
    if (a) {
      const dx = p.x - a.root.position.x, dz = p.z - a.root.position.z;
      const r = Math.max(0.45, Math.min(1.4, Math.hypot(dx, dz)));
      const span = 1.25;
      const arc = add(new THREE.RingGeometry(r - 0.028, r + 0.028, 28, 1, Math.atan2(-dz, dx) - span / 2, span), colour.clone().lerp(new THREE.Color(0xffffff), 0.5), 0.15, 0.08, false);
      (arc.material as THREE.MeshBasicMaterial).userData.peak = 0.6;
      arc.rotation.x = -Math.PI / 2;
      arc.position.set(a.root.position.x, Math.max(0.25, Math.min(1.7, p.y)), a.root.position.z);
      if (a.flash) a.flash();
    }
  }

  kick(amount: number): void {
    if (this.shakeEnabled) this.shake = Math.min(0.09, this.shake + amount);
  }

  /** For inspection shots: overrides the fixed match camera. */
  debugCamera: { pos: [number, number, number]; look: [number, number, number] } | null = null;

  /** Show the landing ring even when it is not the human's turn (serve preview). */
  forceLanding = false;

  /** Number of points of predicted flight being drawn. */
  pathCount(): number { return this.pathN; }
  trailCount(): number { return this.trail.geometry.drawRange.count; }

  /** Show the ball's predicted flight (null hides it). `strong` draws it bolder, for the serve preview. */
  setPath(points: V3[] | null, strong = false): void {
    const g = this.pathLine.geometry;
    if (!points || points.length < 2) { g.setDrawRange(0, 0); this.pathN = 0; return; }
    // thin the points out to fit, always keeping the last one
    const step = Math.max(1, Math.ceil(points.length / (PATH_MAX - 1)));
    const last = points.length - 1;
    const count = Math.ceil(last / step) + 1;
    const pos = g.getAttribute('position') as THREE.BufferAttribute;
    const cam = this.camera.position;
    const k = strong ? 0.0021 : 0.0017; // half-width as a fraction of the distance: a few pixels on screen
    let sx = 0, sy = 1, sz = 0;
    for (let i = 0; i < count; i++) {
      const p = points[Math.min(last, i * step)];
      const a = points[Math.max(0, (i - 1) * step)], b = points[Math.min(last, (i + 1) * step)];
      const tx = b.x - a.x, ty = b.y - a.y, tz = b.z - a.z;
      const cx = cam.x - p.x, cy = cam.y - p.y, cz = cam.z - p.z;
      // sideways on screen: across both the direction of flight and the line of sight
      let ox = ty * cz - tz * cy, oy = tz * cx - tx * cz, oz = tx * cy - ty * cx;
      const ol = Math.hypot(ox, oy, oz);
      if (ol > 1e-9) { sx = ox / ol; sy = oy / ol; sz = oz / ol; }
      const w = Math.hypot(cx, cy, cz) * k;
      pos.setXYZ(2 * i, p.x + sx * w, p.y + sy * w, p.z + sz * w);
      pos.setXYZ(2 * i + 1, p.x - sx * w, p.y - sy * w, p.z - sz * w);
    }
    pos.clearUpdateRanges();
    pos.addUpdateRange(0, count * 6);
    pos.needsUpdate = true;
    this.pathN = count;
    g.setDrawRange(0, (count - 1) * 6);
    (this.pathLine.material as THREE.MeshBasicMaterial).opacity = strong ? 0.95 : 0.8;
  }

  update(sim: Sim, dt: number, human: number, aim: AimView | null, showAim: boolean): void {
    this.inMenu = false;
    this.t += dt;
    const b = sim.ball.p;
    const live = sim.phase === 'live' || sim.phase === 'dead' || sim.phase === 'preServe';
    for (const i of [0, 1] as const) {
      this.avatars[i].root.visible = sim.phase !== 'idle' && !(sim.soloPractice && i === 1);
      if (!this.avatars[i].root.visible) { this.sparks[i].mesh.visible = false; continue; }
      this.avatars[i].update(dt, sim.players[i], b, sim.ballVisible);
      this.avatars[i].frame?.(this.camera, dt);
      this.sparks[i].update(sim.players[i], this.avatars[i]);
    }

    this.ball.visible = live && (sim.ballVisible || sim.phase === 'preServe');
    this.ball.position.set(b.x, b.y, b.z);
    this.ball.rotation.x += dt * 9;
    this.blob.visible = this.ball.visible;
    this.blob.position.set(b.x, EPS * 2.5, b.z);
    const bs = 1 + b.y * 0.55;
    this.blob.scale.set(bs, bs, 1);
    (this.blob.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.42 - b.y * 0.1);

    // ribbon trail
    const sp = Math.hypot(sim.ball.v.x, sim.ball.v.y, sim.ball.v.z);
    if (sim.ballVisible && sim.phase === 'live') {
      const heat = Math.min(1, Math.max(0, (sp - 12) / (LOOK.trailHotSpeed - 12)));
      const head = this.trailPos[0];
      if (!head || Math.hypot(head.x - b.x, head.y - b.y, head.z - b.z) > 0.02) this.trailPos.unshift({ x: b.x, y: b.y, z: b.z, heat });
      if (this.trailPos.length > TRAIL_N) this.trailPos.pop();
    } else this.trailPos.length = 0;
    {
      const n = this.trailPos.length;
      const g = this.trail.geometry;
      if (n < 2) g.setDrawRange(0, 0);
      else {
        const pos = g.getAttribute('position') as THREE.BufferAttribute;
        const col = g.getAttribute('color') as THREE.BufferAttribute;
        const cam = this.camera.position;
        const slow = TRAIL_SLOW.set(LOOK.trailSlow), fast = TRAIL_FAST.set(LOOK.trailFast), c = TRAIL_C;
        let sx = 0, sy = 1, sz = 0;
        for (let i = 0; i < n; i++) {
          const p = this.trailPos[i];
          const a = this.trailPos[Math.max(0, i - 1)], q = this.trailPos[Math.min(n - 1, i + 1)];
          const tx = q.x - a.x, ty = q.y - a.y, tz = q.z - a.z;
          const cx = cam.x - p.x, cy = cam.y - p.y, cz = cam.z - p.z;
          const ox = ty * cz - tz * cy, oy = tz * cx - tx * cz, oz = tx * cy - ty * cx;
          const ol = Math.hypot(ox, oy, oz);
          if (ol > 1e-9) { sx = ox / ol; sy = oy / ol; sz = oz / ol; }
          const k = 1 - i / (TRAIL_N - 1); // 1 at the ball, 0 at the tail
          const w = (0.018 + 0.05 * p.heat) * k;
          pos.setXYZ(2 * i, p.x + sx * w, p.y + sy * w, p.z + sz * w);
          pos.setXYZ(2 * i + 1, p.x - sx * w, p.y - sy * w, p.z - sz * w);
          c.copy(slow).lerp(fast, p.heat);
          const alpha = Math.pow(k, 1.4) * (0.3 + 0.7 * p.heat);
          col.setXYZW(2 * i, c.r, c.g, c.b, alpha);
          col.setXYZW(2 * i + 1, c.r, c.g, c.b, alpha);
        }
        pos.needsUpdate = true;
        col.needsUpdate = true;
        g.setDrawRange(0, (n - 1) * 6);
      }
    }

    // hit effects
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.life -= dt;
      const u = 1 - Math.max(0, f.life) / f.max;
      const fm = f.mesh.material as THREE.MeshBasicMaterial;
      fm.opacity = (1 - u * u) * ((fm.userData.peak as number | undefined) ?? 1);
      f.mesh.scale.setScalar(f.size * (1 + f.grow * u));
      if (f.face) f.mesh.quaternion.copy(this.camera.quaternion);
      if (f.life <= 0) {
        this.scene.remove(f.mesh);
        if (f.mesh.geometry !== this.impactCore && f.mesh.geometry !== this.impactRing) f.mesh.geometry.dispose();
        this.fxMats.push(fm);
        this.fx.splice(i, 1);
      }
    }

    for (let i = this.marks.length - 1; i >= 0; i--) {
      const mk = this.marks[i];
      mk.life -= dt;
      (mk.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, mk.life) * 1.1;
      mk.mesh.scale.setScalar(mk.size * (1 + (0.7 - Math.min(0.7, mk.life)) * 1.2));
      if (mk.life <= 0) {
        this.scene.remove(mk.mesh);
        this.markMats.push(mk.mesh.material as THREE.MeshBasicMaterial);
        this.marks.splice(i, 1);
      }
    }

    // the aimpoint and the straight line that ties it to the player
    this.reticle.visible = !!aim;
    this.aimLine.visible = !!aim;
    if (aim) {
      const p = aim.point;
      const off = EPS * 4;
      this.reticle.rotation.set(0, 0, 0);
      if (aim.surface === 'front') this.reticle.position.set(p.x, p.y, off);
      else if (aim.surface === 'back') { this.reticle.position.set(p.x, p.y, COURT.L - off); this.reticle.rotation.y = Math.PI; }
      else if (aim.surface === 'left') { this.reticle.position.set(-COURT.HW + off, p.y, p.z); this.reticle.rotation.y = Math.PI / 2; }
      else { this.reticle.position.set(COURT.HW - off, p.y, p.z); this.reticle.rotation.y = -Math.PI / 2; }
      const colour = aim.mode === 'drop' ? 0x38e07b : aim.mode === 'lob' ? 0xffc400 : 0x1f9bff;
      this.reticleMat.color.setHex(colour);
      (this.aimLine.material as THREE.LineBasicMaterial).color.setHex(colour);
      const pos = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, aim.origin.x, aim.origin.y, aim.origin.z);
      pos.setXYZ(1, this.reticle.position.x, this.reticle.position.y, this.reticle.position.z);
      pos.needsUpdate = true;
    }
    const me = sim.players[human];
    const myTurn = sim.phase === 'live' && sim.toPlay === human;
    this.landing.visible = !!this.landingPoint && (this.forceLanding || (this.showLanding && myTurn && sim.flags.bounces === 0));
    if (this.landingPoint) {
      this.landing.position.set(this.landingPoint.x, EPS * 3, this.landingPoint.z);
      this.landing.scale.setScalar(1 + Math.sin(this.t * 9) * 0.08);
    }
    this.reachRing.visible = showAim && sim.phase === 'live';
    this.reachRing.position.set(me.x, EPS * 2, me.z);
    this.lungeRing.visible = this.reachRing.visible;
    this.lungeRing.position.set(me.x, EPS * 2, me.z);
    const ready = sim.canHit(human as 0 | 1) && sim.inReach(human as 0 | 1);
    const rm = this.reachRing.material as THREE.MeshBasicMaterial;
    rm.opacity = ready ? 0.85 : 0.16;
    rm.color.setHex(ready ? 0x38e07b : 0x1f9bff);

    this.boxGlow.visible = sim.phase === 'preServe';
    if (this.boxGlow.visible) {
      const side = sim.serveBox === 'R' ? 1 : -1;
      this.boxGlow.position.set(side * (COURT.HW - COURT.BOX / 2), EPS * 1.5, COURT.SHORT_Z + COURT.BOX / 2);
      const mine = sim.server === human;
      // your box is blue while your stance is legal, amber when serving now would be a foot fault
      const legal = !mine || footInBox(me.x, me.z, sim.serveBox, me.face);
      (this.boxGlow.material as THREE.MeshBasicMaterial).color.setHex(mine ? (legal ? 0x1f9bff : 0xffa000) : 0xd63a2f);
      (this.boxGlow.material as THREE.MeshBasicMaterial).opacity = 0.16 + Math.sin(this.t * 4) * 0.06;
    }

    // the server's feet: green when wholly inside the box (one is enough), red when not
    const showFeet = sim.phase === 'preServe' && sim.server === human;
    const feet = showFeet ? feetOf(me.x, me.z, me.face) : null;
    this.footMarks.forEach((m, k) => {
      m.visible = showFeet;
      if (!feet) return;
      m.position.set(feet[k].x, EPS * 4, feet[k].z);
      (m.material as THREE.MeshBasicMaterial).color.setHex(footWhollyInBox(feet[k], sim.serveBox) ? 0x38e07b : 0xe5484d);
    });

    // camera: fixed above the court, behind the glass back wall
    this.shake *= Math.exp(-dt * 9);
    const sx = (Math.sin(this.t * 71) + Math.sin(this.t * 113)) * this.shake;
    const sy = (Math.cos(this.t * 89) + Math.sin(this.t * 131)) * this.shake;
    this.camera.position.set(sx, 5.0 + sy, COURT.L + 6.3);
    this.camera.lookAt(0, 1.25, 3.0);
    if (this.debugCamera) {
      const d = this.debugCamera;
      this.camera.position.set(d.pos[0], d.pos[1], d.pos[2]);
      this.camera.lookAt(d.look[0], d.look[1], d.look[2]);
    }
  }

  // An independent pose keeps the menu from affecting either player's swing or IK.
  private studio = new THREE.Scene();
  private portrait?: ModelAvatar;
  private inMenu = true;
  private studioCamera = new THREE.PerspectiveCamera(32, 1, 0.1, 10);
  private pose = new Sim({ seed: 1 }).players[0];
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  updateMenuCamera(dt: number): void {
    this.inMenu = true;
    if (!this.portrait) return;
    this.t += dt;
    const cam = this.studioCamera;
    const aspect = this.camera.aspect;
    const narrow = aspect <= 1;
    const distance = Math.max(2.56, (narrow ? 2.33 : 3.83) / aspect);
    cam.position.set(-0.38 * distance, 1.12, -0.925 * distance);
    cam.lookAt(0, narrow ? 1.52 - distance * 0.12 : 1.21, 0);
    cam.setViewOffset(aspect, 1, (narrow ? -0.08 : -0.228) * aspect, 0, aspect, 1);
    cam.updateMatrixWorld();
    const p = this.pose;
    p.x = p.z = 0;
    const time = this.reducedMotion.matches ? 0 : this.t;
    p.face = 0.06 * Math.sin(time * 0.55);
    this.portrait.update(dt, p, { x: 1.1, y: 1.48, z: -3 }, true);
    this.portrait.root.position.y = 0.006 * Math.sin(time * 2);
    this.portrait.frame(cam, dt);
  }

  private projectedHeads = [new THREE.Vector3(), new THREE.Vector3()];
  playerScreen(i: 0 | 1): THREE.Vector3 {
    const actor = this.avatars[i], head = actor.headAnchor;
    const p = this.projectedHeads[i].setFromMatrixPosition((head ?? actor.root).matrixWorld);
    p.y += head ? 0.29 : 1.84;
    return p.project(this.camera);
  }

  private projectedBall = new THREE.Vector3();
  ballScreen(): THREE.Vector3 | null {
    if (!this.ball.visible) return null;
    const p = this.projectedBall.copy(this.ball.position).project(this.camera);
    return p.z < -1 || p.z > 1 ? null : p;
  }

  /** Where the ball is drawn right now, as one number that changes whenever it moves. */
  ballDrawn(): number {
    const p = this.ball.position;
    return p.x * 7.13 + p.y * 3.71 + p.z;
  }

  render(): void {
    if (this.inMenu) this.renderer.render(this.studio, this.studioCamera);
    else this.renderer.render(this.scene, this.camera);
  }
}
