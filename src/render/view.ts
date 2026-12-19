import { PERFECT_CONTACT } from '../sim/constants';
import { serveContact } from '../sim/shots';
import { frameIntro } from './courtIntro';
import { RigPreview } from './rigPreview';
import { Celebration } from './celebration';
import { RallyCamera } from './rallyCamera';
import { FloorIndicators } from './floorIndicators';
import { targetMaterial } from './aim';
import { BallEffects } from './ballEffects';
import type { SimEvent } from '../sim/sim';
import { Court, defaultCourt } from '../courts';
import type { Settings } from '../ui';
import { Graphics, profiles } from './graphics';
import { ArenaCache, releaseArena, outdoor } from './arenas';
import * as THREE from 'three';
import { BALL_R, COURT } from '../sim/constants';
import { V3 } from '../sim/math';
import { FOOT_R, feetOf, footInBox, footWhollyInBox } from '../sim/rules';
import { Sim } from '../sim/sim';
import { FrameBudget } from './frameBudget';
import { Avatar } from './avatar';
import { BoostSparks } from './boostSparks';
import { courtLights, LOOK } from './cel';
import { Actor, ModelAvatar, loadPlayerAsset, playerModelUrl } from './modelAvatar';

const PATH_MAX = 420;


const EPS = 0.004;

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

export class View {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private avatars: [Actor, Actor];
  private sparks = [new BoostSparks(), new BoostSparks()];
  private roster = new Map<boolean, [ModelAvatar, ModelAvatar, ModelAvatar]>();
  private picks = [false, true];
  private menuFemale = false;

  isFemale(i: number): boolean {
    return this.avatars[i] === this.roster.get(true)?.[i];
  }

  private detach(actor: Actor) {
    actor.root.removeFromParent();
    // Clones own their bone textures and cel materials. Never discard shared racket assets.
    actor.root.traverse(node => {
      if (!(node instanceof THREE.SkinnedMesh)) return;
      node.skeleton.dispose();
      (node.material as THREE.Material).dispose();
    });
  }

  selectPlayers(first: boolean, second: boolean): void {
    this.picks = [first, second];
    for (const i of [0, 1] as const) {
      const next = (this.roster.get(this.picks[i]) ?? this.roster.get(false))?.[i];
      if (!next || next === this.avatars[i]) continue;
      next.resetMotion();
      next.root.visible = this.avatars[i].root.visible;
      this.detach(this.avatars[i]);
      this.scene.add(next.root);
      this.avatars[i] = next;
    }
  }

  createRigPreview(): RigPreview | null {
    const boy = this.roster.get(false), girl = this.roster.get(true);
    return boy && girl ? new RigPreview([boy[2], girl[2]]) : null;
  }

  selectPortrait(female: boolean): void {
    this.menuFemale = female;
    const next = (this.roster.get(female) ?? this.roster.get(false))?.[2];
    if (!next || next === this.portrait) return;
    if (this.portrait) this.detach(this.portrait);
    this.portrait = next;
    this.studio.add(next.root);
  }
  /** 'loading', 'ready', or 'failed: reason' (the simple built-in figures stay in use if it fails). */
  modelStatus = 'loading';
  modelInfo: { bones: string[]; clips: string[]; allBones: string[]; allClips: string[] } | null = null;
  private ball: THREE.Group;
  private readonly impactAnchor = new THREE.Vector3();
  private impactPoint: THREE.Vector3 | null = null;
  private blob: THREE.Mesh;
  readonly effects = new BallEffects();
  charging = false;
  private spin = new THREE.Group();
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
  private pathLine: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private pathN = 0;
  private reticleMat: THREE.MeshBasicMaterial;
  private landing: THREE.Mesh;
  private readonly rings = new FloorIndicators();
  private boxGlow: THREE.Mesh;
  private footMarks: THREE.Mesh[] = [];
  readonly rallyCamera = new RallyCamera();
  introProgress: number | null = null;
  private t = 0;
  showLanding = true;
  indicatorOpacity = 1;
  landingPoint: V3 | null = null;

  /** onLoad: progress of the player model download, 0..1, or null when its size is not known. */
  constructor(canvas: HTMLCanvasElement, initialCourt: Court, onLoad?: (fraction: number | null) => void) {
    // high-performance: on a machine with two graphics chips, ask for the fast one
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });

    this.graphics = new Graphics(this.renderer, this.scene);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap; // crisp-edged shadows suit the cel look
    this.renderer.toneMapping = THREE.NeutralToneMapping; // keeps colours saturated
    this.renderer.toneMappingExposure = 1.0;
    this.scene.background = new THREE.Color(LOOK.background);
    this.scene.fog = new THREE.Fog(LOOK.background, 22, 46);
    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.1, 350);

    this.scene.add(this.venue);
    this.buildLights();

    this.avatars = [new Avatar(0x1f6fd6, 0x14203a), new Avatar(0xd63a2f, 0x2a1414, 0xc68e5e)];
    for (const a of this.avatars) { a.root.visible = false; this.scene.add(a.root); }
    for (const burst of this.sparks) this.scene.add(burst.mesh);
    // swap in the real player model once it has loaded
    const progress = [0, 0];
    const load = async (female: boolean) => {
      const progressForPlayer = (f: number | null) => {
        progress[Number(female)] = f ?? 0;
        onLoad?.((progress[0] + progress[1]) / 2);
      };
      const asset = await loadPlayerAsset(playerModelUrl(female), progressForPlayer);
      this.roster.set(female, [new ModelAvatar(asset, false),
        new ModelAvatar(asset, true), new ModelAvatar(asset, false)]);
      this.selectPlayers(!!this.picks[0], !!this.picks[1]);
      this.selectPortrait(this.menuFemale);
      return asset;
    };
    Promise.all([load(false), load(true), this.selectCourt(initialCourt)]).then(([asset]) => {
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
      console.error('game models: ' + e.message);
    });

    // ball (drawn a little larger than life so it reads at speed) with its two yellow dots
    this.ball = new THREE.Group();
    const bm = new THREE.Mesh(new THREE.SphereGeometry(BALL_R * 1.5, 20, 14), this.ballMaterial);
    bm.castShadow = true;
    // Draw the opaque ball last in the effects queue so a flash or cone
    // cannot cover it. Keep normal depth testing against players and walls.
    this.spin.renderOrder = 8;
    bm.material.transparent = true;
    this.ball.add(this.spin);
    this.spin.add(bm);
    for (const sx of [-1, 1]) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd400 }));
      dot.position.set(sx * 0.008, BALL_R * 1.45, 0);
      dot.material.transparent = true;
      this.spin.add(dot);
    }
    this.scene.add(this.ball);

    this.blob = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false }));
    const material = this.blob.material as THREE.MeshBasicMaterial;
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec2 contactUV;\n' + shader.vertexShader.replace(
        '#include <begin_vertex>', 'contactUV=uv;\n#include <begin_vertex>');
      shader.fragmentShader = 'varying vec2 contactUV;\n' + shader.fragmentShader.replace(
        '#include <opaque_fragment>', 'diffuseColor.a *= 1.-smoothstep(.17,.5,length(contactUV-.5));\n#include <opaque_fragment>');
    };
    this.blob.rotation.x = -Math.PI / 2;
    this.scene.add(this.blob);

    this.scene.add(this.effects.trail, this.effects.sparks);

    // aim reticle on the front wall
    this.reticle = new THREE.Group();
    this.reticleMat = targetMaterial();
    this.reticle.add(new THREE.Mesh(new THREE.PlaneGeometry(0.68, 0.68), this.reticleMat));
    this.reticle.renderOrder = 5;
    this.scene.add(this.reticle);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
    this.aimLine = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: 0x1f9bff, transparent: true, opacity: 0.9, depthTest: false }));
    this.aimLine.renderOrder = 4;
    this.aimLine.frustumCulled = false;
    this.scene.add(this.aimLine);

    // A camera-facing ribbon keeps prediction legible at either end of the court.
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(PATH_MAX * 8), 4).setUsage(THREE.DynamicDrawUsage));
    pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PATH_MAX * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < PATH_MAX - 1; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    pg.setIndex(idx);
    pg.setDrawRange(0, 0);
    this.pathLine = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({
      color: 0x0a265f, transparent: true, vertexColors: true, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
    }));
    this.pathLine.frustumCulled = false;
    this.pathLine.renderOrder = 3;
    this.scene.add(this.pathLine);

    this.landing = new THREE.Mesh(new THREE.PlaneGeometry(0.63, 0.63), targetMaterial(true));
    this.landing.renderOrder = 4;
    this.landing.rotation.x = -Math.PI / 2;
    this.landing.visible = false;
    this.scene.add(this.landing);

    this.rings.mesh.position.y = EPS * 2;
    this.scene.add(this.rings.mesh);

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

  private readonly shoePositions = Array.from({ length: 4 }, () => new THREE.Vector3(0, 1, 0));

  private readonly venue = new THREE.Group();
  private readonly spotlight = new THREE.SpotLight(0xe0efff, 0, 0, 0.68, 0.65);
  private readonly fill = new THREE.HemisphereLight(LOOK.skyColor, LOOK.groundColor);
  private readonly arenas = new ArenaCache(this.shoePositions);
  readonly graphics: Graphics;
  dirty = true;
  private requested?: Court;
  preload(court: Court) {
    void this.arenas.get(court).catch(error => console.warn('Court preload', error));
  }
  private readonly ballMaterial = new THREE.MeshBasicMaterial();

  get activeArenas(): string[] { return this.venue.children.map(root => root.name); }

  async selectCourt(court: Court): Promise<void> {
    this.requested = court;
    if (this.venue.children[0]?.name === court) return;
    let arena: THREE.Group;
    try { arena = await this.arenas.get(court); }
    catch (error) {
      if (this.requested !== court) return;
      if (court === defaultCourt) throw error;
      console.warn('Court unavailable', error);
      return this.selectCourt(defaultCourt);
    }
    if (this.requested !== court || arena.parent === this.venue) return;
    this.camera.userData.court = court;
    releaseArena(this.venue);
    this.venue.clear();
    this.venue.add(arena);
    this.graphics.configure(this.graphics.preset, arena);
    this.dirty = true;
    this.ballMaterial.color.setHex(outdoor(court) ? 0xeaff20 : 0x0b0d18);
    this.effects.trailContrast = outdoor(court) ? 1.22 : 1;
    const light = courtLights[court], key = this.keyLight!;
    this.spotlight.intensity = court === 'court_pro_glass' ? 95 : 0;
    this.fill.color.setHex(light.sky);
    this.fill.intensity = light.fill;
    key.intensity = light.intensity;
    key.color.setHex(light.color);
    key.position.copy(key.target.position).addScaledVector(new THREE.Vector3().fromArray(light.direction).normalize(), 14);
    this.scene.background = new THREE.Color(court === 'court_meadow' ? 0x98ddff :
      court === 'court_rooftop' ? 0x342454 : LOOK.background);
    this.scene.fog = null;
  }

  private buildLights(): void {
    this.spotlight.position.set(0, 10, COURT.L / 2);
    this.spotlight.target.position.set(0, 0, COURT.L / 2);
    this.scene.add(this.fill, this.spotlight, this.spotlight.target);
    const key = new THREE.DirectionalLight();
    key.target.position.set(0, 0, COURT.L / 2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    const c = key.shadow.camera;
    c.left = -5.5; c.right = 5.5; c.top = 8; c.bottom = -8; c.near = 1; c.far = 30;
    key.shadow.bias = -0.0006;
    this.scene.add(key, key.target);
    this.keyLight = key;
  }

  private budget = new FrameBudget();
  private adaptive = true;
  private supersample = false;
  private configured = false;
  private kick = 0;
  get resScale(): number { return this.renderer.getPixelRatio(); }

  configure(s: Settings) {
    this.graphics.stats(s.performanceStats);
    const tier = s.graphics, profile = profiles[tier];
    const adaptive = profile.rank < 2 || (tier === 'cinematic' && s.adaptiveCinema);
    if (this.configured && this.graphics.preset === tier && this.adaptive === adaptive && this.supersample === s.supersample) return;
    const changed = !this.configured || this.graphics.preset !== tier;
    this.configured = true;
    this.adaptive = adaptive;
    this.supersample = s.supersample;
    this.budget = new FrameBudget();
    if (changed) {
      this.graphics.configure(tier, this.venue.children[0]);
      this.effects.ultra = this.camera.userData.ultra = tier === 'ultra';
      this.effects.intensity = profile.rank === 0 ? 'minimal' : tier === 'ultra' ? 'cinematic' : 'standard';
      this.renderer.shadowMap.type = profile.rank === 0 ? THREE.BasicShadowMap : THREE.PCFShadowMap;
      const shadow = this.keyLight!.shadow;
      shadow.map?.dispose();
      shadow.map = null;
      shadow.mapSize.setScalar(profile.map);
      shadow.radius = profile.radius;
      shadow.bias = tier === 'ultra' ? -.00012 : -.00045;
      shadow.normalBias = tier === 'ultra' ? .003 : .009;
      Object.assign(shadow.camera, { left:-5.8, right:5.8, top:6.5, bottom:-6.5 });
      shadow.camera.updateProjectionMatrix();
    }
    this.resize();
  }

  adapt(dt: number): void {
    if (!this.adaptive || !this.budget.sample(dt)) return;
    const { min, max } = profiles[this.graphics.preset];
    this.renderer.setPixelRatio(Math.max(min,Math.min(window.devicePixelRatio,max)*this.budget.scale));
  }
  private keyLight: THREE.DirectionalLight | null = null;

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    const tier = this.graphics.preset;
    const {min,max} = profiles[tier];
    const base = Math.min(window.devicePixelRatio, max);
    this.budget.minimum = Math.min(1,min/base);
    this.budget.scale = Math.max(this.budget.minimum,this.budget.scale);
    const ratio = tier === 'ultra' ? base * (this.supersample ? 1.25 : 1) : Math.max(min,base*this.budget.scale);
    this.renderer.setDrawingBufferSize(w,h,ratio);
    this.dirty = true;
    this.camera.aspect = w / h;
    // keep the whole width of the court in view on narrow windows
    this.camera.fov = w / h < 1.5 ? 54 : 46;
    this.camera.updateProjectionMatrix();
  }

  celebration: Celebration | null = null;

  celebrate(sim: Sim, winner: 0 | 1): void {
    if (!(this.avatars[winner] instanceof ModelAvatar) || sim.phase !== 'dead') return;
    const celebration = Celebration.forPoint(sim, winner);
    if (!celebration) return;
    this.resetEffects();
    this.setPath(null);
    this.celebration = celebration;
  }

  resetEffects(): void {
    this.celebration = null;
    this.effects.reset();
    this.kick = 0;
    this.impactPoint = null;
    this.rings.reset();
    for (const actor of this.avatars) actor.resetMotion?.();
    this.rallyCamera.reset();
    this.charging = false;
    for (const f of this.fx) f.life = 0;
    for (const m of this.marks) m.life = 0;
  }

  /** A fading ring where the ball struck a surface. */
  addMark(surface: string, p: V3, speed: number, tin: boolean): void {
    const size = 0.05 + Math.min(0.1, speed * 0.004);
    if (!['floor', 'front', 'back', 'left', 'right'].includes(surface)) return;
    const normal = { x: surface === 'left' ? 1 : surface === 'right' ? -1 : 0,
      y: surface === 'floor' ? 1 : 0, z: surface === 'front' ? 1 : surface === 'back' ? -1 : 0 };
    if (tin && !this.effects.minimal) this.rallyCamera.kick(0.38 * this.effects.scale);
    const impact = this.effects.bounce(p, normal, speed, surface, tin);
    const mat = this.markMat(impact.color);
    const m = new THREE.Mesh(this.markGeometry, mat);
    m.position.set(p.x, p.y, p.z);
    if (surface === 'floor') { m.rotation.x = -Math.PI / 2; m.position.y = EPS * 2; }
    else if (surface === 'front') m.position.z = tin ? 0.05 : EPS * 2;
    else if (surface === 'back') { m.position.z = COURT.L - EPS * 2; }
    else if (surface === 'left') { m.rotation.y = Math.PI / 2; m.position.x = -COURT.HW + EPS * 2; }
    else if (surface === 'right') { m.rotation.y = -Math.PI / 2; m.position.x = COURT.HW - EPS * 2; }
    else return;
    this.scene.add(m);
    const radius = size * this.effects.scale * impact.scale;
    m.scale.setScalar(radius);
    if (this.effects.ultra && !this.effects.minimal && surface !== 'floor' && speed > 18) {
      const wave = new THREE.Mesh(this.impactRing, this.fxMat(0xb4eaff));
      wave.position.copy(m.position);
      wave.rotation.copy(m.rotation);
      wave.material.userData.peak = .45;
      this.scene.add(wave);
      this.fx.push({mesh:wave, size:.09, life:.17, max:.17, grow:5, face:false});
    }
    this.marks.push({ mesh: m, size: radius, life: tin ? 1.4 : 0.7 });
  }

  /** A clean hit: a flash where the ball was struck, an arc where the racket swept, a flash on the hitter. */
  hitFx(e: Extract<SimEvent, { type: 'hit' }>): void {
    const { p, speed, player, shot } = e;
    // The current simulation step may already be past contact by the time
    // we draw. Present the ball and strings at the event together for one frame.
    this.impactPoint = this.impactAnchor.set(p.x,p.y,p.z);
    this.avatars[player].contact?.(p, shot, e.volley, e.delivery);
    const quality = e.quality ?? 0.8;
    const heat = Math.min(1, Math.max(0, (speed - 12) / (LOOK.trailHotSpeed - 12)));
    const colour = new THREE.Color(this.effects.hit(e));
    if (!this.effects.minimal) this.rallyCamera.hit(speed, e.v.x, shot === 'smash', this.effects.scale);
    const add = (geo: THREE.BufferGeometry, col: THREE.Color | number, life: number, grow: number, face: boolean, size = 1): THREE.Mesh => {
      const m = new THREE.Mesh(geo, this.fxMat(col));
      m.renderOrder = 6;
      this.scene.add(m);
      this.fx.push({ mesh: m, size, life, max: life, grow, face });
      return m;
    };
    // impact: a white core that pops and a coloured ring that snaps outwards
    const size = (0.07 + heat * 0.082) * this.effects.scale * (0.55 + quality * 0.6);
    if (quality >= 0.48 && !this.effects.minimal) add(this.impactCore, 0xffffff, 0.055, 0.3, true, size * 0.67).position.set(p.x, p.y, p.z);
    if (quality >= 0.48) add(this.impactRing, colour, 0.14, 1.3 + heat * 1.2, true, size).position.set(p.x, p.y, p.z);
    // swing arc: a slice of ring around the hitter, through the ball
    if (quality < 0.48 || this.effects.minimal) return;
    const a = this.avatars[player];
    if (a) {
      const dx = p.x - a.root.position.x, dz = p.z - a.root.position.z;
      const r = Math.max(0.45, Math.min(1.4, Math.hypot(dx, dz)));
      const span = 1.25;
      const arc = add(new THREE.RingGeometry(r - 0.028, r + 0.028, 28, 1, Math.atan2(-dz, dx) - span / 2, span), colour.clone().lerp(new THREE.Color(0xffffff), 0.5), 0.15, 0.08, false);
      (arc.material as THREE.MeshBasicMaterial).userData.peak = 0.6;
      arc.rotation.x = -Math.PI / 2;
      arc.position.set(a.root.position.x, Math.max(0.25, Math.min(1.7, p.y)), a.root.position.z);
      if (this.effects.ultra) {
        const echo = add(new THREE.RingGeometry(r+.04,r+.052,44,1,Math.atan2(-dz,dx)-span*.6,span),colour,.19,.1,false);
        echo.position.copy(arc.position);
        echo.rotation.copy(arc.rotation);
        if (quality >= PERFECT_CONTACT && this.effects.rail) this.graphics.impact();
      }
      if (quality >= PERFECT_CONTACT) a.flash?.();
    }
  }

  /** For inspection shots: overrides the match camera. */
  debugCamera: { pos: [number, number, number]; look: [number, number, number] } | null = null;

  /** Show the landing ring even when it is not the human's turn (serve preview). */
  forceLanding = false;

  /** Number of points of predicted flight being drawn. */
  pathCount(): number { return this.pathN; }
  trailCount(): number { return this.effects.trail.geometry.drawRange.count; }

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
    const colors = g.getAttribute('color') as THREE.BufferAttribute;
    const h = window.innerHeight;
    const k = (strong ? 1.12 : 0.92) * 2 / (h * this.camera.projectionMatrix.elements[5]);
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
      const start = points[0];
      const gap = strong ? 1 : Math.min(1, Math.hypot(p.x - start.x, p.y - start.y, p.z - start.z) / 0.55);
      const alpha = (strong ? 0.8 : 0.65) * gap * (1 - 0.7 * i / (count - 1));
      colors.setXYZW(2 * i, 1, 1, 1, alpha);
      colors.setXYZW(2 * i + 1, 1, 1, 1, alpha);
      const w = Math.hypot(cx, cy, cz) * k;
      pos.setXYZ(2 * i, p.x + sx * w, p.y + sy * w, p.z + sz * w);
      pos.setXYZ(2 * i + 1, p.x - sx * w, p.y - sy * w, p.z - sz * w);
    }
    pos.clearUpdateRanges();
    pos.addUpdateRange(0, count * 6);
    pos.needsUpdate = true;
    colors.clearUpdateRanges();
    colors.addUpdateRange(0, count * 8);
    colors.needsUpdate = true;
    this.pathN = count;
    g.setDrawRange(0, (count - 1) * 6);
  }

  update(sim: Sim, dt: number, human: number, aim: AimView | null, showAim: boolean): void {
    this.inMenu = false;
    if (this.celebration && sim.phase !== 'dead') this.resetEffects();
    const celebration = this.celebration;
    const rank = profiles[this.graphics.preset].rank;
    const velocity = sim.ball.v;
    const power = Math.min(1, Math.hypot(velocity.x, velocity.y, velocity.z)/42);
    const targetKick = sim.phase === 'live' && this.rallyCamera.dynamic && !this.effects.minimal ? power * (rank === 1 ? .65 : 1.65) : 0;
    this.kick = targetKick ? THREE.MathUtils.damp(this.kick, targetKick, 9, dt) : 0;
    const fov = (this.camera.aspect < 1.5 ? 54 : 46) + this.kick;
    if (this.camera.fov !== fov) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    this.rallyCamera.update(this.camera, sim, dt, !!this.effects.minimal);
    if (rank >= 2) this.camera.rotation.z = -.003 * this.kick * Math.tanh(velocity.x / 12);
    this.camera.userData.introRim = this.introProgress === null ? 0 : 1 - THREE.MathUtils.smoothstep(this.introProgress, 0.53, 0.89);
    if (this.introProgress !== null) frameIntro(this.camera, this.camera.userData.court, this.introProgress);
    const pose = celebration?.frame(this.camera, sim.time);
    if (this.debugCamera) {
      this.camera.position.set(...this.debugCamera.pos);
      this.camera.lookAt(...this.debugCamera.look);
    }
    // Effects and player labels project through this frame's camera.
    this.camera.updateMatrixWorld();
    this.t += dt;
    this.graphics.update(dt,this.t);
    const server = sim.players[sim.server];
    const serving = !celebration && (sim.phase === 'preServe' || server.toss >= 0);
    const target = serving ? serveContact(server.x, server.z, sim.serveBox, server.delivery === 'lob') : undefined;
    const b = serving ? this.avatars[sim.server].serviceBall ?? sim.ball.p : this.impactPoint ?? sim.ball.p;
    this.impactPoint = null;
    const live = sim.phase === 'live' || sim.phase === 'dead' || sim.phase === 'preServe';
    for (const i of [0, 1] as const) {
      this.avatars[i].root.visible = sim.phase !== 'idle' && !(sim.soloPractice && i === 1)
        && (!celebration || celebration.winner === i);
      this.shoePositions[2 * i].y = this.shoePositions[2 * i + 1].y = 1;
      if (!this.avatars[i].root.visible) { this.sparks[i].mesh.visible = false; continue; }
      this.avatars[i].update(dt, celebration?.player ?? sim.players[i], sim.ball.p, !celebration && sim.ballVisible,
        sim.ball.v, pose, i === sim.server ? target : undefined);
      this.avatars[i].frame?.(this.camera, dt);
      if (this.effects.ultra) {
        const feet = this.avatars[i].footAnchors?.();
        feet?.[0]?.getWorldPosition(this.shoePositions[2 * i]);
        feet?.[1]?.getWorldPosition(this.shoePositions[2 * i + 1]);
      }
      if (celebration || this.effects.minimal) this.sparks[i].mesh.visible = false;
      else this.sparks[i].update(sim.players[i], this.avatars[i]);
    }

    this.ball.visible = !celebration && this.introProgress === null && live && (sim.ballVisible || sim.phase === 'preServe');
    this.ball.position.set(b.x, b.y, b.z);
    if (!this.effects.minimal) this.spin.rotation.x += dt * 9;
    this.blob.visible = this.ball.visible;
    this.blob.position.set(b.x, EPS * 2.5, b.z);
    const bs = 1 + b.y * 0.55;
    const contact = this.effects.ultra ? 1 - THREE.MathUtils.smoothstep(b.y,0,.42) : 0;
    this.blob.scale.set(bs + contact*.45, bs + contact*.45, 1);
    (this.blob.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.42 + .16 * contact - b.y * 0.1);

    this.effects.update(dt, this.camera, this.ball, sim.ball.v, sim.ballVisible && sim.phase === 'live',
      this.charging ? this.avatars[human].racketHead : undefined);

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
    this.aimLine.visible = !!aim && (sim.phase !== 'preServe' || !this.pathN);
    if (aim) {
      const p = aim.point;
      const off = EPS * 4;
      this.reticle.rotation.set(0, 0, 0);
      if (aim.surface === 'front') this.reticle.position.set(p.x, p.y, off);
      else if (aim.surface === 'back') { this.reticle.position.set(p.x, p.y, COURT.L - off); this.reticle.rotation.y = Math.PI; }
      else if (aim.surface === 'left') { this.reticle.position.set(-COURT.HW + off, p.y, p.z); this.reticle.rotation.y = Math.PI / 2; }
      else { this.reticle.position.set(COURT.HW - off, p.y, p.z); this.reticle.rotation.y = -Math.PI / 2; }
      const colour = aim.mode === 'drop' ? 0x58ff9a : aim.mode === 'lob' ? 0xffdb4d : 0x72f4ff;
      this.reticleMat.color.setHex(colour);
      (this.aimLine.material as THREE.LineBasicMaterial).color.setHex(colour);
      const pos = this.aimLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      pos.setXYZ(0, aim.origin.x, aim.origin.y, aim.origin.z);
      pos.setXYZ(1, this.reticle.position.x, this.reticle.position.y, this.reticle.position.z);
      pos.needsUpdate = true;
    }
    const me = sim.players[human];
    const myTurn = sim.phase === 'live' && sim.toPlay === human;
    this.landing.visible = !celebration && !!this.landingPoint && (this.forceLanding || (this.showLanding && myTurn && sim.flags.bounces === 0));
    if (this.landingPoint) {
      this.landing.position.set(this.landingPoint.x, EPS * 3, this.landingPoint.z);
      this.landing.scale.setScalar(0.84);
    }
    this.rings.update(sim, human as 0 | 1, showAim, this.reducedMotion.matches, this.indicatorOpacity);

    this.boxGlow.visible = this.introProgress === null && sim.phase === 'preServe';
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
    const showFeet = this.boxGlow.visible && sim.server === human;
    const feet = showFeet ? feetOf(me.x, me.z, me.face) : null;
    this.footMarks.forEach((m, k) => {
      m.visible = showFeet;
      if (!feet) return;
      m.position.set(feet[k].x, EPS * 4, feet[k].z);
      (m.material as THREE.MeshBasicMaterial).color.setHex(footWhollyInBox(feet[k], sim.serveBox) ? 0x38e07b : 0xe5484d);
    });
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
    cam.userData.studio = true;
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

  contactScreen(point: V3, velocity?: V3): THREE.Vector3 {
    const projected = this.projectedHit[velocity ? 1 : 0].copy(point);
    if (velocity) projected.addScaledVector(velocity, 0.04);
    return projected.project(this.camera);
  }

  private projectedHit = [new THREE.Vector3(), new THREE.Vector3()];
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
    if (this.inMenu) {
      this.graphics.hideStats();
      this.renderer.render(this.studio, this.studioCamera);
    }
    else this.graphics.render(this.camera);
  }
}
