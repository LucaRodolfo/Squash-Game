import { SPLIT_TIME } from './sim/motion';
import { Court, isCourt, resolveCourt } from './courts';
import { installFeedback } from './feedback';
import { Sound } from './audio';
import { Music } from './music';
import { BOAST_BUTTON, PAD_NAMES } from './gamepad';
import { InputManager } from './input';
import { PadMenu } from './padmenu';
import { AimView, View } from './render/view';
import { PointFade } from './render/pointFade';
import { ShotReplay } from './render/replay';
import { INTRO_SECONDS } from './render/courtIntro';
import { TitleLogo } from './render/title';
import { AIController, DIFFICULTY } from './sim/ai';
import { COURT, DT, boxSide } from './sim/constants';
import { clamp, V3 } from './sim/math';
import { gameWon, newFlags, trace } from './sim/rules';
import { AimPoint, ShotType, aimPointFrom, SERVE_AIM_Y, railAimHeight, serveContact, serveVelocity, yawTo } from './sim/shots';
import { Net, SERVER_URL } from './net';
import { Claim, HOST_EVENTS, Pose, Snapshot, applySnapshot, judgeClaim, poseOf, takeSnapshot } from './sim/online';
import { Idx, Input, Sim, SimEvent, T_SPOT, emptyInput } from './sim/sim';
import { Tutorial } from './sim/tutorial';
import { Boast, boastSide, boastStyle, Lane, Swipe, rallySwipeType, readSwipe } from './sim/swipe';
import { Settings, Stats2, UI, loadSettings, selectedFemale, statEffects } from './ui';

declare global {
  interface Window {
    desktop?: { quit(): void; toggleFullscreen(): void; setFullscreen(on: boolean): void };
    __squash: unknown;
  }
}

/** Which of the two players this screen controls: 0 offline and when hosting, 1 as the guest of an online match. */
let HUMAN: Idx = 0;
/** True inside the desktop app; false when the game is a web page. */
const DESKTOP = !!window.desktop;

// ------------------------------------------------------------------ loading screen
const loader = document.getElementById('loading');
/** fraction 0..1, or null when the size of the download is not known. */
function loadProgress(fraction: number | null, label?: string): void {
  if (!loader) return;
  const bar = loader.querySelector<HTMLElement>('.bar');
  const fill = loader.querySelector<HTMLElement>('.bar i');
  const text = loader.querySelector<HTMLElement>('.label');
  if (bar) bar.classList.toggle('unknown', fraction === null);
  if (fill && fraction !== null) fill.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
  if (text && label) text.textContent = label;
}
let loaderDone = false;
function loadFinished(): void {
  if (loaderDone || !loader) return;
  loaderDone = true;
  loadProgress(1);
  loader.classList.add('done');
  window.setTimeout(() => loader.remove(), 230);
}
// if the game cannot start at all (no WebGL, say), say so instead of loading for ever
let started = false;
window.addEventListener('error', (e) => {
  if (!loaderDone && !started) loadProgress(0, 'The game could not start: ' + (e.message || 'unknown error') + '. Try a current version of Chrome, Edge or Firefox.');
});

const canvas = document.getElementById('game') as HTMLCanvasElement;
// the code has arrived (the first slice of the bar); the player model is the rest
loadProgress(0.12, 'Loading the court and players…');
const logo = new TitleLogo();
const settings = loadSettings();
const view: View = new View(canvas, settings.court, (f) => loadProgress(f === null ? null : 0.12 + 0.86 * f));
started = true;
const sound = new Sound();

// a web page cannot open in fullscreen by itself: the setting follows what the browser is doing
if (!DESKTOP) settings.fullscreen = false;

let sim: Sim | null = null;
let tutorial: Tutorial | null = null;
let online: OnlineState | null = null;
const replay = new ShotReplay();
const pointFade = new PointFade();
let pendingPoint: Extract<SimEvent, { type: 'rallyEnd' }> | null = null;
let replayTime = 0;
let servicePreview: Sim | null = null;
let intro: { elapsed: number; guestReady: boolean } | null = null;
let ai: AIController | null = null;
let autoplay: AIController | null = null;
let assist: AIController | null = null;
let mode: 'menu' | 'playing' | 'paused' = 'menu';
let timeScale = 1;
let acc = 0;
let seedCounter = (Date.now() & 0xffff) + 1;
let lastHumanShot: string | null = null;
/** Strength of the last controller buzz, for the automated tests. */
let lastRumble = -1;

// ------------------------------------------------------------------ input state
/** Keyboard, mouse and controller in one place; whichever was touched last drives the prompts. */
const input = new InputManager({
  device: (device, kind) => {
    ui.setDevice(device === 'pad', kind);
    if (device !== 'pad') padMenu.clear();
  },
  padConnection: (connected, kind, wasInUse) => {
    const name = kind === 'ps' ? 'PlayStation controller' : 'Controller';
    ui.toast(connected ? `${name} connected` : `${name} disconnected`);
    if (!connected && wasInUse) {
      // unplugged or out of battery mid-rally: let go of everything and stop the game
      aim.holding = false;
      if (playable() && !autoplay) { pauseReasons.push('controller disconnected'); setPaused(true); }
    }
  },
});
/** Aim: a direction from the player (yaw) and a height on whichever wall that direction meets. */
const aim = {
  source: 'left' as 'left' | 'right' | 'pad', tilted: false, modifier: null as 'drop' | 'lob' | null,
  holding: false, yaw: 0, h: 1.3, centred: false, dx: 0, dy: 0, swipe: null as Swipe | null };
/**
 * Shuffling or lunging lines up a rail: the aimpoint goes straight ahead of the player on the
 * front wall (same distance from the side wall as the player), at the ball's height right now.
 * It stays in line with the player as they move, until the mouse takes over.
 */
function railAim(): void {
  if (!sim || (aim.holding && aim.swipe)) return;
  aim.yaw = 0;
  // the ball's height, kept inside the band that makes a length drive from here: the ball can be
  // anywhere from the floor to the ceiling at the moment the key goes down
  const pl = sim.players[HUMAN];
  aim.h = railAimHeight({ x: pl.x, y: 0.8, z: pl.z }, pl.x, sim.ball.heat, pl.driveSpeed, sim.ball.p.y);
  aim.centred = true;
}
/**
 * Serve timing bar: starts when the left button goes down for a serve. A marker runs back and
 * forth; pressing Space while it is in the green zone makes the serve a power serve. One try.
 */
const qte = { active: false, pos: 0, dir: 1, zone: [0.5, 0.62] as [number, number], result: null as 'hit' | 'miss' | null };
const QTE_SPEED = 1.5; // bar lengths per second
const QTE_ZONE = 0.12;
let qPower = false;
function qtePress(): void {
  if (!qte.active || qte.result) return;
  qte.result = qte.pos >= qte.zone[0] && qte.pos <= qte.zone[1] ? 'hit' : 'miss';
  if (qte.result === 'hit') sound.click();
}
let qSwing: ShotType | null = null;
let qSwipe: Lane | undefined;
let qBoast: Boast | undefined;
let qTarget: { x: number; y: number; z: number } | null = null;
let qLet = false;
let qBox = false;
let qSkip = false;
let qLunge = false;
let qShuffle = false;
let qRail = false;
/**
 * Lunge lock-on. Space down starts the lunge; letting go of Space hits the ball as a rail as
 * soon as it can be struck, with no click needed. Pressing the left button during the lunge
 * takes over instead: then you aim, and releasing the button hits.
 */
const lock = { live: false, aimed: false, wantLunge: false, t: 0 };
const LOCK_SECONDS = 2.5;
function clearLock(): void { lock.live = false; lock.aimed = false; lock.wantLunge = false; lock.t = 0; }
/** Once Space is up after a lunge: swing when the ball is there to be hit. */
function lockOnSwing(): void {
  if (!sim || !lock.live) return;
  const pl = sim.players[HUMAN];
  if (sim.phase !== 'live' || sim.toPlay !== HUMAN || lock.t > LOCK_SECONDS) { clearLock(); return; }
  if (lock.aimed || aim.holding || input.lungeHeld() || pl.swingT >= 0) return;
  if (!sim.canHit(HUMAN) || !sim.inReach(HUMAN)) return;
  // wait for the ball to come close, unless it is already on its way out of reach
  const b = sim.ball;
  const dx = b.p.x - pl.x, dz = b.p.z - pl.z;
  const d = Math.hypot(dx, dz);
  const closing = d > 1e-6 ? -((b.v.x - pl.vx) * dx + (b.v.z - pl.vz) * dz) / d : 0;
  if (d > 0.95 && closing > 0.5 && pl.lunge) return;
  qSwing = shotMode();
  qTarget = { x: pl.x, y: railAimHeight({ x: b.p.x, y: b.p.y, z: b.p.z }, pl.x, b.heat, pl.driveSpeed, b.p.y), z: 0 };
  qRail = true;
  lock.aimed = true; // one swing per lunge
}
let wantLock = false;

const YAW_PER_PX = 0.0023;
const HEIGHT_PER_PX = 0.0065;
/** Right stick at full push: how fast the aimpoint turns (radians/s) and climbs (m/s). */
const STICK_YAW_PER_S = 2.0;
const STICK_HEIGHT_PER_S = 3.8;

function applySettings(): void {
  view.selectPortrait(selectedFemale(settings, online?.role === 'guest'));
  if (!sim && online?.role === 'guest' && ui.screen === 'room') {
    online.net.send('hello', { name: myName('Guest'), stats: settings.stats, female: selectedFemale(settings, true), supportsIntro: true });
  }
  sound.setVolume(settings.volume);
  music.setVolume(settings.musicVolume);
  sound.voice = settings.voice;
  if (!settings.voice) sound.hush();
  view.showLanding = settings.landing;
  view.indicatorOpacity = settings.indicatorOpacity / 100;
  if (!settings.replay) {
    if (replay.active) finishReplay();
    else replay.clear();
  }
  view.rallyCamera.dynamic = settings.dynamicCamera && settings.graphics !== 'performance';
  if (!settings.celebrations && view.celebration) view.resetEffects();
  view.rallyCamera.shakeEnabled = settings.shake;
  if (!sim) view.preload(settings.court);
  view.configure(settings);
  view.dirty = true;
  input.rumbleEnabled = settings.rumble;
  applyFullscreen();
}

/** Make the window match the fullscreen setting. */
function applyFullscreen(): void {
  if (window.desktop) { window.desktop.setFullscreen(settings.fullscreen); return; }
  // on the web this only does anything straight after the player flips the setting: the browser
  // refuses fullscreen unless it was asked for by a click or a key press
  const is = !!document.fullscreenElement;
  if (settings.fullscreen === is) return;
  const refused = (): void => {
    syncFullscreen();
    if (input.usingPad) ui.toast('Fullscreen needs the keyboard or mouse: press F', 4);
  };
  try {
    const r = settings.fullscreen ? document.documentElement.requestFullscreen() : document.exitFullscreen();
    if (r && typeof r.catch === 'function') r.catch(refused);
  } catch { refused(); }
}
/** Web only: the setting shows what the browser is actually doing (Esc leaves fullscreen by itself). */
function syncFullscreen(): void {
  if (DESKTOP) return;
  const is = !!document.fullscreenElement;
  if (settings.fullscreen !== is) { settings.fullscreen = is; ui.syncSettings(); }
  view.resize();
}
document.addEventListener('fullscreenchange', syncFullscreen);

const feedback = installFeedback(() => [
  tutorial ? 'Tutorial: ' + tutorial.lesson.title : online ? 'Online' : sim ? 'AI: ' + settings.difficulty : 'Main menu',
  input.usingPad ? input.padKind : 'Mouse and keyboard', settings.aimMode + ' aiming',
].join(' · '));

const ui = new UI(document.getElementById('ui') as HTMLElement, settings, {
  feedback: feedback.open,
  tutorial: () => startMatch(new Tutorial()),
  start: () => startMatch(),
  resume: () => setPaused(false),
  restart: () => startMatch(tutorial ? new Tutorial() : null),
  menu: () => toMenu(),
  quit: () => (window.desktop ? window.desktop.quit() : window.close()),
  skipInterval: () => { qSkip = true; },
  settingsChanged: applySettings,
  click: () => { sound.unlock(); sound.click(); },
  createRoom: () => { void createRoom(); },
  roomCourt: court => {
    if (online?.role !== 'host' || sim) return;
    online.court = court;
    view.preload(court);
    if (online.peer) online.net.send('court', court);
  },
  roomPrediction: enabled => {
    if (online?.role !== 'host' || sim) return;
    online.prediction = enabled;
    if (online.peer) online.net.send('prediction', enabled);
  },
  joinRoom: (code) => { void joinRoom(code); },
  startOnline: () => startOnline(),
  leaveRoom: () => toMenu(),
});
const music = new Music(title => ui.track(title));
ui.setOnlineAvailable(!!SERVER_URL);
const zero = document.getElementById('bagel-zero')!;
applySettings();
music.start();
window.addEventListener('keydown', () => music.start(), true);
window.addEventListener('pointerdown', () => music.start(), true);

// ------------------------------------------------------------------ pointer lock: the cursor cannot leave while playing
function lockPointer(): void {
  if (autoplay) return;
  wantLock = true;
  if (document.pointerLockElement !== canvas) {
    try {
      const r = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && typeof r.catch === 'function') r.catch(() => undefined);
    } catch { /* not available: the game still works with a free cursor */ }
  }
}
function unlockPointer(): void {
  wantLock = false;
  if (document.pointerLockElement) { selfUnlock = true; document.exitPointerLock(); }
}
/** True while a release of the mouse that the game itself asked for is still in flight. */
let selfUnlock = false;
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement) { selfUnlock = false; return; }
  if (selfUnlock) {
    // our own release has just completed; if play resumed in the meantime, capture the mouse again
    selfUnlock = false;
    if (wantLock) lockPointer();
    return;
  }
  // Esc releases the lock at browser level; treat that as "pause"
  if (!document.pointerLockElement && wantLock && mode === 'playing' && ui.screen === null && !autoplay) {
    lockLostAt = performance.now();
    if (!online) pauseReasons.push('pointer lock lost');
    setPaused(true);
  }
});
/** When Esc both drops the lock and arrives as a key press, it must not pause and then resume. */
let lockLostAt = -1e9;
const pauseReasons: string[] = [];

const playable = (): boolean => !intro && !!sim && mode === 'playing' && ui.screen === null;

function currentAim(): AimPoint | null {
  if (!sim || aim.swipe) return null;
  const pl = sim.players[HUMAN];
  return aimPointFrom(pl.x, pl.z, aim.yaw, aim.h);
}

function boastSelected(): boolean {
  return aim.source === 'right' || (aim.source === 'pad' && aim.modifier === 'drop');
}

function shotMode(): ShotType {
  if (aim.source === 'pad' && aim.holding) return aim.modifier ?? 'drive';
  if (aim.holding && aim.swipe) return aim.swipe.shot;
  return input.dropHeld() ? 'drop' : input.lobHeld() ? 'lob' : 'drive';
}

function beginAim(mode = settings.aimMode, source: typeof aim.source = 'left'): void {
  if (aim.holding || !playable() || !sim || tutorial?.settings) return;
  const serving = sim.phase === 'preServe' && sim.server === HUMAN;
  if (sim.phase !== 'live' && (!serving || sim.players[HUMAN].toss >= 0)) return;
  const swipe = !serving && (tutorial && !tutorial.match ? tutorial.swipe : mode === 'swipe');
  if (source === 'right' && !swipe) return;
  aim.holding = true;
  aim.source = source;
  const pad = source === 'pad';
  aim.tilted = false;
  const modifierButton = swipe ? BOAST_BUTTON[input.padKind] : 'x';
  aim.modifier = pad && input.pad.held[modifierButton] ? 'drop' : pad && !swipe && input.pad.held.b ? 'lob' : null;
  aim.dx = aim.dy = 0;
  aim.swipe = swipe ? readSwipe(0, 0) : null;
  if (lock.live) lock.aimed = true; // a click during a lunge takes over from the lock-on
  // Serve from either box with the crosshair at the centre of the front wall.
  const pl = sim.players[HUMAN];
  aim.yaw = serving ? yawTo(pl.x, pl.z, 0, 0) : pl.face;
  aim.h = serving ? SERVE_AIM_Y : 1.3;
  aim.centred = false;
  // shuffling, or just out of a lunge: set up for a rail
  if (!serving && (input.shuffleHeld() || !!pl.lunge || pl.lungeBonus > 0)) railAim();
  qte.active = serving;
  if (serving) {
    const start = 0.3 + Math.random() * (0.95 - QTE_ZONE - 0.3);
    qte.zone = [start, start + QTE_ZONE];
    qte.pos = 0; qte.dir = 1; qte.result = null;
  }
}

function releaseAim(type?: ShotType): void {
  if (!aim.holding) return;
  const shot = type ?? aim.swipe?.shot ?? shotMode();
  aim.holding = false;
  const power = qte.active && qte.result === 'hit';
  qte.active = false;
  const a = currentAim();
  if ((!a && !aim.swipe) || !playable()) return;
  qSwing = shot;
  qSwipe = aim.swipe?.lane;
  qBoast = aim.swipe && boastSelected() ? boastStyle(aim.swipe.shot) : undefined;
  if (qBoast) qSwing = 'boast';
  qTarget = a?.p ?? null;
  qRail = !aim.swipe && aim.centred;
  qPower = power;
}

function toggleFullscreen(): void {
  settings.fullscreen = !settings.fullscreen;
  ui.syncSettings();
  applySettings();
}
/** Esc / P / the controller's Menu button: pause, resume, or step back out of a menu screen. */
function pauseOrBack(): void {
  if (performance.now() - lockLostAt < 300) return;
  if (mode === 'playing' && ui.screen === null) setPaused(true);
  else if (online && sim && ui.screen === 'settings') ui.show('pause');
  else if (online && sim && ui.screen === 'pause') setPaused(false);
  else if (mode === 'paused') { if (ui.screen === 'settings') ui.show('pause'); else setPaused(false); }
  else if (mode === 'menu' && ui.screen !== 'menu') ui.show('menu');
}
/** Space / A: stop the serve timing bar, or lunge. */
function lungePress(): void {
  if (qte.active && aim.holding) qtePress(); else { qLunge = true; lock.wantLunge = true; }
}
/** Shift / left trigger going down while the racket is ready: line up a rail. */
function shufflePress(): void {
  qShuffle = true; // retain a quick tap even if released before the next simulation step
  if (aim.holding && sim && sim.phase === 'live') railAim();
}

// ------------------------------------------------------------------ controller
const padMenu = new PadMenu(document.getElementById('ui') as HTMLElement);
/** A result screen that has just come up ignores A and B for a moment, so a press meant for the rally cannot click through it. */
let padGuard = 0;
let padScreen: typeof ui.screen = ui.screen;
/** Act on the controller. Runs once a frame, in every mode, straight after it has been read. */
function handlePad(dt: number): void {
  if (ui.screen !== padScreen) {
    padScreen = ui.screen;
    if (padScreen === 'interval' || padScreen === 'over') padGuard = 0.6;
  }
  padGuard = Math.max(0, padGuard - dt);
  const pad = input.pad;
  if (!pad.connected) return;
  if (feedback.dialog.open) {
    if (pad.pressed.has('b') || pad.pressed.has('menu')) feedback.dialog.close();
    return;
  }
  if (pad.active) unlockSound();
  if (ui.screen === 'title') {
    if (loaderDone && pad.pressed.size) {
      ui.show('menu');
      padMenu.highlight();
      sound.click();
    }
    return;
  }
  if (pad.pressed.has('view')) toggleFullscreen();
  if (pad.pressed.has('menu')) { pauseOrBack(); return; }

  // a menu screen is up: the pad works the menu, and nothing reaches the game
  if (ui.screen !== null) {
    if (!input.usingPad) return;
    // the first touch of the controller in a menu only shows the highlight
    if (input.padJustTookOver || padGuard > 0) { padMenu.highlight(); return; }
    if (pad.pressed.has('b')) { sound.click(); pauseOrBack(); return; }
    padMenu.update(pad, dt);
    return;
  }
  if (mode !== 'playing') return;

  if (replay.active) {
    if (pad.pressed.has('a')) pointFade.endReplay();
    return;
  }
  if (intro) {
    if (pad.pressed.has('a')) finishIntro();
    return;
  }
  if (tutorial?.settings) {
    if (pad.pressed.has('a')) qSkip = true;
    return;
  }
  if (pad.pressed.has('rt')) beginAim(settings.aimMode, 'pad');
  if (aim.holding && aim.source === 'pad') {
    // Latch face buttons so the same thumb can then aim with the stick.
    if (!pad.pressed.has('rt')) {
      if (pad.pressed.has(aim.swipe ? BOAST_BUTTON[input.padKind] : 'x')) aim.modifier = aim.modifier === 'drop' ? null : 'drop';
      if (!aim.swipe && pad.pressed.has('b')) aim.modifier = aim.modifier === 'lob' ? null : 'lob';
    }
    const tilt = Math.hypot(pad.rx, pad.ry);
    // Separate thresholds preserve direction through spring-back and reject drift.
    if (tilt >= (aim.swipe ? 0.35 : 0.12)) {
      aim.tilted = true;
      if (aim.swipe) aim.swipe = readSwipe(pad.rx * 80, pad.ry * 80);
    }
    if (aim.tilted && tilt <= 0.06) releaseAim();
    else if (pad.released.has('rt')) {
      if (!aim.tilted) releaseAim(); // straight drive or centred serve
      else { aim.holding = false; qte.active = false; }
    }
  }
  if (pad.pressed.has('a')) lungePress();
  if (pad.pressed.has('lt')) shufflePress();
  if (pad.pressed.has('y')) qLet = true;
  if (sim?.phase === 'preServe' && (pad.pressed.has('lb') || pad.pressed.has('rb'))) qBox = true;
  // Precision aiming and serves use continuous stick steering.
  if (aim.holding && aim.source === 'pad' && !aim.swipe && Math.hypot(pad.rx, pad.ry) >= 0.12) {
    aim.centred = false;
    const k = settings.sensitivity * dt;
    // gentle near the centre for fine placement, full speed at the rim
    const curve = 0.3 + 0.7 * Math.hypot(pad.rx, pad.ry);
    aim.yaw += pad.rx * curve * STICK_YAW_PER_S * k;
    aim.h = clamp(aim.h - pad.ry * curve * STICK_HEIGHT_PER_S * k, 0.03, COURT.CEILING - 0.05);
  }
}

/**
 * Sound can only start after the browser has seen a click or a key press. A controller button
 * does not count on the web, so a pad-only player is told once what to do.
 */
let soundHintShown = false;
let rigPreview: ReturnType<View['createRigPreview']> = null;
function unlockSound(): void {
  sound.unlock();
  if (input.usingPad && !soundHintShown && !window.desktop && (settings.volume > 0 || settings.musicVolume > 0)) {
    soundHintShown = true;
    window.setTimeout(() => { if (!sound.running()) ui.toast('Click or press any key once to turn the sound on', 6); }, 3000);
  }
}
window.addEventListener('keydown', (e) => {
  if (feedback.dialog.open) return;
  if (rigPreview || (e.code === 'F9' && loaderDone && !online)) {
    e.preventDefault();
    input.keys.clear();
    if (e.repeat) return;
    if (!rigPreview) {
      if (sim && mode === 'playing') setPaused(true);
      rigPreview = view.createRigPreview();
    } else if (e.code === 'Escape') {
      rigPreview.close();
      rigPreview = null;
      view.dirty = true;
    } else rigPreview.key(e.code, e.shiftKey);
    return;
  }
  if (ui.screen === 'title') {
    if (!loaderDone || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    input.keys.clear();
    unlockSound();
    sound.click();
    ui.show('menu');
    return;
  }
  // typing a name or a room code: the letters are not game keys
  if (e.target instanceof HTMLInputElement && e.target.type === 'text') {
    if (e.code === 'Escape') { e.target.blur(); pauseOrBack(); }
    return;
  }
  if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  sound.unlock();
  if (e.code === 'KeyF' || e.code === 'F11') {
    e.preventDefault();
    toggleFullscreen();
  }
  if (e.code === 'Escape' || e.code === 'KeyP') {
    pauseOrBack();
    return;
  }
  if (mode !== 'playing') return;
  if (replay.active) {
    if (ui.screen === null && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      pointFade.endReplay();
    }
    return;
  }
  if (intro) {
    if (ui.screen === null && (e.code === 'Space' || e.code === 'Enter')) {
      e.preventDefault();
      finishIntro();
    }
    return;
  }
  if (e.code === 'Enter') qSkip = true;
  if (e.code === 'KeyR') qLet = true;
  if (e.code === 'Tab') qBox = true;
  if (e.code === 'Space') lungePress();
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') shufflePress();
});
window.addEventListener('blur', () => {
  aim.holding = false;
  // an online match cannot be paused: the other player is still playing
  if (mode === 'playing' && ui.screen === null && !autoplay && !online) { pauseReasons.push('window lost focus'); setPaused(true); }
});
// a hidden tab stops drawing: stop the rally too, so the player does not come back to a lost point
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  aim.holding = false;
  if (mode === 'playing' && ui.screen === null && !autoplay && !online) { pauseReasons.push('tab hidden'); setPaused(true); }
});
window.addEventListener('resize', () => { view.resize(); lastDraw = 0; });
canvas.addEventListener('webglcontextrestored', () => { lastDraw = 0; });
window.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('mousemove', (e) => {
  if (!aim.holding || aim.source === 'pad' || (e.movementX === 0 && e.movementY === 0)) return;
  aim.centred = false;
  const k = settings.sensitivity;
  if (aim.swipe) {
    aim.dx += e.movementX * k;
    aim.dy += e.movementY * k;
    aim.swipe = readSwipe(aim.dx, aim.dy);
    return;
  }
  aim.yaw += e.movementX * YAW_PER_PX * k;
  aim.h = clamp(aim.h - e.movementY * HEIGHT_PER_PX * k, 0.03, COURT.CEILING - 0.05);
});
document.addEventListener('mousedown', (e) => {
  sound.unlock();
  if (replay.active && ui.screen === null && e.button === 0 && !feedback.dialog.open) {
    pointFade.endReplay();
    return;
  }
  if (intro && ui.screen === null && e.button === 0 && !feedback.dialog.open) {
    finishIntro();
    return;
  }
  if (feedback.dialog.open || (e.button !== 0 && e.button !== 2) || !playable() || aim.holding) return;
  if ((e.target as HTMLElement).closest && (e.target as HTMLElement).closest('button')) return;
  if (document.pointerLockElement !== canvas) lockPointer();
  beginAim(settings.aimMode, e.button === 2 ? 'right' : 'left');
});
document.addEventListener('mouseup', (e) => {
  if ((aim.source === 'left' && e.button === 0) || (aim.source === 'right' && e.button === 2)) releaseAim();
});

const moveInput = emptyInput();
const stepInput = emptyInput();
const offlineInputs: [Input, Input] = [stepInput, emptyInput()];
function humanInput(): Input {
  const inp = moveInput;
  // WASD, the left stick (analogue: a light push is a slower run) or the D-pad
  const m = input.move();
  inp.mx = m.x;
  inp.mz = m.z;
  inp.shuffle = input.shuffleHeld();
  inp.ready = aim.holding;
  const a = aim.holding ? currentAim() : null;
  inp.target = a ? a.p : null;
  return inp;
}

// ------------------------------------------------------------------ online play
/**
 * One room, one opponent. The host's game is the real match: it referees and keeps score. The
 * guest's game moves its own player at once and flies the ball itself between the host's
 * snapshots, so neither side waits on the network to see their own actions.
 */
interface OnlineState {
  net: Net;
  court: Court;
  prediction: boolean;
  role: 'host' | 'guest';
  /** Game speed for this match (the host's setting, used by both). */
  pace: number;
  /** Host: what the guest said about themselves on joining. */
  peer: { name: string; stats: Stats2; female: boolean; supportsIntro: boolean } | null;
  /** Host: the guest's latest position, and their requests waiting for the next step. */
  peerPose: Pose | null;
  peerLet: boolean;
  peerBox: 'L' | 'R' | null;
  peerSkip: boolean;
  mySkip: boolean;
  /** Host: events since the last snapshot, the newest claim ruled on, and the guest's clock to echo back. */
  out: SimEvent[];
  ack: number;
  echo: number;
  echoAt: number;
  claims: number;
  accepted: number;
  /** Guest: the hit or serve still waiting for the host's answer. */
  claimId: number;
  pending: { id: number; at: number } | null;
  /** Guest: round-trip time to the host, milliseconds. */
  rtt: number;
  lastSend: number;
}
const pace = (): number => tutorial && sim && !tutorial.match ? tutorial.pace(sim) : (online ? online.pace : settings.pace);
const myName = (fallback: string): string => settings.name.trim() || fallback;
const clean = (s: unknown, fallback: string): string => (typeof s === 'string' && s.trim() ? s.replace(/[<>&"']/g, '').trim().slice(0, 14) : fallback);
const unit = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? clamp(n, 0, 1) : 0.5);

function newOnline(role: 'host' | 'guest'): OnlineState {
  const net = new Net({
    peerJoined: () => { if (online && online.net === net) showRoom('Your friend is connecting…'); },
    peerLeft: () => { if (online && online.net === net) endOnline('Your opponent left', sim ? 'They disconnected or closed the game, so the match is over.' : 'They left the room.'); },
    down: () => { if (online && online.net === net) endOnline('Connection lost', 'The link to the multiplayer server dropped.'); },
    message: (type, data) => { if (online && online.net === net) { try { onNetMessage(type, data); } catch (e) { console.warn('bad network message', type, e); } } },
  });
  return { net, role, court: settings.court, prediction: settings.prediction, pace: settings.pace, peer: null, peerPose: null, peerLet: false, peerBox: null, peerSkip: false, mySkip: false, out: [], ack: 0, echo: 0, echoAt: 0, claims: 0, accepted: 0, claimId: 0, pending: null, rtt: 0, lastSend: 0 };
}

function showRoom(status: string): void {
  if (!online) return;
  const code = online.net.code;
  const link = code ? `${location.origin}${location.pathname}?room=${code}` : '';
  view.selectPortrait(selectedFemale(settings, online.role === 'guest'));
  ui.room({ code: code || '····', link, court: online.court, prediction: online.prediction, host: online.role === 'host', status, canStart: online.role === 'host' && !!online.peer });
}

async function createRoom(): Promise<void> {
  dropOnline();
  const o = newOnline('host');
  online = o;
  showRoom('Opening a room…');
  try {
    await o.net.create();
    if (online !== o) return;
    showRoom('Waiting for your friend. Send them the code or the link.');
  } catch (e) {
    if (online !== o) return;
    dropOnline();
    ui.notice('Could not open a room', (e as Error).message);
  }
}

async function joinRoom(raw: string): Promise<void> {
  const code = raw.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  if (code.length !== 4) { ui.join(code, 'A room code is 4 letters.'); return; }
  dropOnline();
  const o = newOnline('guest');
  online = o;
  ui.join(code, 'Joining…');
  try {
    await o.net.join(code);
    if (online !== o) return;
    o.net.send('hello', { name: myName('Guest'), stats: settings.stats, female: selectedFemale(settings, true), supportsIntro: true });
    showRoom('You are in. Waiting for the host to start the match…');
  } catch (e) {
    if (online !== o) return;
    dropOnline();
    ui.join(code, (e as Error).message);
  }
}

interface OnlineMatch {
  syncIntro: boolean;
  court: Court;
  prediction: boolean;
  female: [boolean, boolean];
  seed: number; bestOf: 3 | 5; pace: number; names: [string, string];
  speeds: [number, number]; sigmas: [number, number]; driveSpeeds: [number, number]; hitHeats: [number, number]; endurances: [number, number];
}

/** Host: both players are here. Work out the match and tell the guest. */
function startOnline(): void {
  const o = online;
  if (!o || o.role !== 'host' || !o.peer) return;
  const a = statEffects(settings.stats), b = statEffects(o.peer.stats);
  const m: OnlineMatch = {
    syncIntro: o.peer.supportsIntro,
    court: o.court, prediction: o.prediction,
    female: [settings.female, o.peer.female],
    seed: seedCounter++ * 7919, bestOf: settings.bestOf, pace: settings.pace,
    names: [myName('Host'), o.peer.name === myName('Host') ? o.peer.name + ' 2' : o.peer.name],
    speeds: [a.runSpeed, b.runSpeed], sigmas: [a.sigma, b.sigma], driveSpeeds: [a.driveSpeed, b.driveSpeed],
    hitHeats: [a.hitHeat, b.hitHeat], endurances: [a.enduranceMax, b.enduranceMax],
  };
  o.net.send('start', m);
  beginOnline(m);
}

/** Both sides: set up the match from the same description. */
function beginOnline(m: OnlineMatch): void {
  const o = online;
  if (!o) return;
  const host = o.role === 'host';
  HUMAN = host ? 0 : 1;
  o.court = resolveCourt(m.court);
  view.resetEffects();
  view.selectCourt(o.court);
  view.selectPlayers(m.female?.[0] === true, m.female?.[1] === true);
  sim = new Sim({ seed: m.seed, bestOf: m.bestOf, names: m.names, speeds: m.speeds, sigmas: m.sigmas, driveSpeeds: m.driveSpeeds, hitHeats: m.hitHeats, endurances: m.endurances });
  if (host) {
    sim.puppet = [false, true];
    // how long a "bounced twice" call waits for the guest's hit to arrive
    sim.remoteGrace = 0.15;
  } else {
    sim.puppet = [true, false];
    sim.follower = true;
  }
  o.pace = clamp(m.pace, 0.5, 1);
  o.peerPose = null; o.peerLet = false; o.peerBox = null; o.peerSkip = false; o.mySkip = false;
  o.out = []; o.ack = 0; o.claimId = 0; o.pending = null; o.claims = 0; o.accepted = 0;
  ai = null;
  assist = null;
  if (autoplay) autoplay = new AIController(HUMAN, DIFFICULTY.medium, seedCounter * 17);
  resetForMatch();
  o.prediction = m.prediction !== false;
  ui.setOnline(true, o.prediction);
  mode = 'playing';
  ui.show(null);
  ui.hud(true);
  canvas.classList.add('playing');
  if (host || m.syncIntro) sim.startMatch();
  if (!host) sim.drainEvents(); // The host sends the actual announcements.
  ui.updateBoard(sim);
  if (m.syncIntro) startIntro(o.court, sim.bestOf);
  lockPointer();
}

function onNetMessage(type: string, data: unknown): void {
  const o = online;
  if (!o) return;
  const d = (data ?? {}) as Record<string, unknown>;
  if (o.role === 'host') {
    if (intro) {
      if (type === 'introReady') {
        intro.guestReady = true;
        if (intro.elapsed >= INTRO_SECONDS) finishIntro();
      }
      return;
    }
    if (type === 'hello') {
      const st = (d.stats ?? {}) as Record<string, unknown>;
      o.peer = { supportsIntro: d.supportsIntro === true, name: clean(d.name, 'Guest'), female: d.female === true, stats: { power: unit(st.power), legs: unit(st.legs) } };
      if (!sim) {
        o.net.send('court', o.court);
        o.net.send('prediction', o.prediction);
        showRoom(`${o.peer.name} is here. Start the match when you are both ready.`);
      }
    } else if (type === 'p') {
      const pose = d.pose as Pose | undefined;
      if (!pose || ![pose.x, pose.z, pose.vx, pose.vz, pose.face, pose.swingT, pose.endurance].every((n) => typeof n === 'number' && Number.isFinite(n))) return;
      o.peerPose = pose;
      o.echo = typeof d.ts === 'number' ? d.ts : 0;
      o.echoAt = performance.now();
      if (sim) sim.setPose(1, pose);
    } else if (type === 'claim') {
      const c = data as Claim;
      if (!sim || !c || typeof c.id !== 'number') return;
      o.claims++;
      if (judgeClaim(sim, 1, c)) o.accepted++;
      o.ack = Math.max(o.ack, c.id);
    } else if (type === 'act') {
      if (d.let) o.peerLet = true;
      if (d.box === 'L' || d.box === 'R') o.peerBox = d.box;
      if (d.skip) o.peerSkip = true;
    }
  } else {
    if (type === 'court' && !sim && isCourt(data)) {
      o.court = data;
      view.preload(data);
      ui.syncRoomCourt(data);
    } else if (type === 'prediction' && !sim && typeof data === 'boolean') {
      o.prediction = data;
      ui.syncRoomPrediction(data);
    } else if (type === 'start') beginOnline(data as OnlineMatch);
    else if (type === 's') onSnapshot(data as Snapshot);
  }
}

/** Guest: the host's latest picture of the match. */
function onSnapshot(s: Snapshot): void {
  const o = online;
  if (!sim || !o || !s || !s.ball || !s.pose) return;
  if (intro) openPlay(); // The first snapshot releases the waiting guest.
  const now = performance.now();
  if (s.echo > 0) {
    const rtt = now - s.echo - s.hold;
    if (rtt >= 0 && rtt < 2000) o.rtt = o.rtt === 0 ? rtt : o.rtt + (rtt - o.rtt) * 0.1;
  }
  // after our own hit, keep our ball until the host has answered (or half a second passes)
  const hold = !!o.pending && s.ack < o.pending.id && now - o.pending.at < 600;
  if (o.pending && !hold) o.pending = null;
  const wasPhase = sim.phase, previousBox = sim.serveBox;
  applySnapshot(sim, s, { me: HUMAN, holdRally: hold, lead: Math.min(0.12, o.rtt / 1000) });
  for (const e of s.events ?? []) {
    if (e.type === 'hit' && e.player === HUMAN) continue; // already seen and heard when we struck it
    if (e.type === 'hit') sim.players[HUMAN].split = SPLIT_TIME;
    if (e.type === 'serveSetup') { sim.placeForServe(); before.valid = false; }
    if (e.type === 'rallyEnd') o.pending = null;
    handle(e);
  }
  if (sim.phase === 'preServe' && previousBox !== sim.serveBox) ui.updateBoard(sim);
  if (wasPhase === 'interval' && sim.phase !== 'interval' && ui.screen === 'interval') { ui.show(null); canvas.classList.add('playing'); lockPointer(); }
}

/** One step of the host's match: our input, plus what the guest has asked for. */
function hostStep(s: Sim, h: Input): void {
  const o = online as OnlineState;
  // Rule 7.2: the interval ends early only when both players have agreed, whenever each pressed
  if (s.phase === 'interval') { if (h.skip) o.mySkip = true; h.skip = o.mySkip; } else { o.mySkip = false; o.peerSkip = false; }
  const r = emptyInput();
  r.let = o.peerLet; r.box = o.peerBox; r.skip = o.peerSkip;
  o.peerLet = false; o.peerBox = null;
  if (o.peerPose) { r.ready = o.peerPose.ready; r.target = o.peerPose.target; r.shuffle = o.peerPose.shuffling; }
  s.step([h, r]);
}

/** One step of the guest's copy: our own player moves now; requests to the referee go to the host. */
function guestStep(s: Sim, h: Input): void {
  const o = online as OnlineState;
  if (h.box) o.net.send('act', { box: h.box });
  if (h.skip && s.phase === 'interval') o.net.send('act', { skip: true });
  s.step([emptyInput(), h]);
  if (s.wantLet) { s.wantLet = false; o.net.send('act', { let: true }); }
}

/** Every event from our own simulation passes through here on its way to the screen. */
function onlineEvent(e: SimEvent): void {
  const o = online;
  if (!o) return;
  if (o.role === 'host') {
    if (HOST_EVENTS.has(e.type)) o.out.push(e);
  } else if (e.type === 'hit' && e.player === HUMAN) {
    // we struck the ball on our screen: ask the host to make it so
    const c: Claim = { id: ++o.claimId, quality: e.quality, volley: e.volley, delivery: e.delivery,
      kind: e.shot === 'serve' ? 'serve' : 'hit', p: e.p, v: e.v, shot: e.shot === 'serve' ? 'drive' : e.shot };
    o.pending = { id: c.id, at: performance.now() };
    o.net.send('claim', c);
  }
}

/** Sixty times a second each side tells the other where things are. */
function onlineSend(now: number): void {
  const o = online;
  if (intro || !o || !sim || now - o.lastSend < 1000 / 60 - 1) return;
  o.lastSend = now;
  if (o.role === 'host') {
    if (!o.peer) return;
    o.net.send('s', takeSnapshot(sim, 0, o.out, o.ack, o.echo, now - o.echoAt));
    o.out = [];
  } else {
    o.net.send('p', { pose: poseOf(sim, 1), ts: now });
  }
}

/** Leave the room, if we are in one. */
function dropOnline(): void {
  servicePreview = null;
  pointFade.reset();
  ui.pointFade(0);
  pendingPoint = null;
  replay.clear();
  ui.replay(null);
  intro = null;
  view.introProgress = null;
  if (online) { const n = online.net; online = null; n.leave(); }
  HUMAN = 0;
  ui.setOnline(false);
  view.selectPortrait(settings.female);
}

/** The room is over (the opponent went, or the connection did): say so, and offer the way back. */
function endOnline(title: string, text: string): void {
  dropOnline();
  sim = null;
  mode = 'menu';
  aim.holding = false;
  sound.hush();
  unlockPointer();
  ui.hud(false);
  ui.qte(null);
  view.setPath(null);
  canvas.classList.remove('playing');
  ui.notice(title, text);
}

// ------------------------------------------------------------------ match control
// The simulation and serve clock stay still behind the camera move. Online,
// players skip independently and the host waits for the guest's ready signal.
function startIntro(court: Court, bestOf: number): void {
  if (!settings.courtIntro && !online) return;
  intro = { elapsed: 0, guestReady: false };
  view.introProgress = 0;
  view.setPath(null);
  ui.startIntro(court, bestOf);
  if (!settings.courtIntro) finishIntro();
}

function finishIntro(): void {
  if (!intro) return;
  if (intro.elapsed < INTRO_SECONDS) {
    intro.elapsed = INTRO_SECONDS;
    view.introProgress = 1;
    ui.introProgress(1);
    if (online?.role === 'guest') online.net.send('introReady', true);
  }
  if (!online || (online.role === 'host' && intro.guestReady)) openPlay();
}

function openPlay(): void {
  intro = null;
  view.introProgress = null;
  ui.hud(true);
}

/** Clear everything left over from the last match. */
function resetForMatch(): void {
  qSwipe = undefined; qBoast = undefined;
  acc = 0;
  qSwing = null; qTarget = null; qLet = false; qBox = false; qSkip = false; qLunge = false; qShuffle = false;
  aim.holding = false;
  before.valid = false;
  clearLock();
  lastHumanShot = null;
  view.landingPoint = null;
}

function startMatch(course: Tutorial | null = null, firstServer?: Idx): void {
  tutorial = course;
  view.resetEffects();
  view.selectCourt(settings.court);
  view.selectPlayers(settings.female, !settings.female);
  dropOnline();
  const cfg = DIFFICULTY[course ? 'easy' : settings.difficulty];
  const fx = statEffects(settings.stats);
  sim = new Sim({
    seed: seedCounter++ * 7919,
    bestOf: settings.bestOf,
    names: ['You', cfg.name],
    speeds: [fx.runSpeed, cfg.speed],
    sigmas: [fx.sigma, cfg.sigma],
    driveSpeeds: [fx.driveSpeed, 29],
    hitHeats: [fx.hitHeat, 0.008],
    endurances: [fx.enduranceMax, 1],
  });
  ai = new AIController(1, cfg, seedCounter * 31);
  if (autoplay) autoplay = new AIController(0, DIFFICULTY.medium, seedCounter * 17);
  assist = new AIController(0, { ...DIFFICULTY.hard, reaction: 0.2 }, seedCounter * 53);
  resetForMatch();
  mode = 'playing';
  ui.show(null);
  ui.hud(true);
  canvas.classList.add('playing');
  if (course) course.setup(sim);
  else sim.startMatch(firstServer);
  ui.coach(course, sim);
  ui.updateBoard(sim);
  if (!course) startIntro(settings.court, sim.bestOf);
  lockPointer();
}

function setPaused(p: boolean): void {
  if (!sim) return;
  if (online) {
    // online this only opens or closes the menu: the match carries on underneath
    aim.holding = false;
    ui.show(p ? 'pause' : sim.phase === 'interval' ? 'interval' : sim.phase === 'matchOver' ? 'over' : null);
    canvas.classList.toggle('playing', ui.screen === null);
    if (p) unlockPointer(); else if (ui.screen === null) lockPointer();
    return;
  }
  mode = p ? 'paused' : 'playing';
  aim.holding = false;
  ui.show(p ? 'pause' : sim.phase === 'interval' ? 'interval' : sim.phase === 'matchOver' ? 'over' : null);
  canvas.classList.toggle('playing', !p && ui.screen === null);
  if (p) { sound.hush(); unlockPointer(); }
  else if (ui.screen === null) lockPointer();
}

function toMenu(): void {
  tutorial = null;
  ui.coach(null);
  dropOnline();
  sim = null;
  mode = 'menu';
  aim.holding = false;
  sound.hush();
  unlockPointer();
  ui.hud(false);
  ui.qte(null);
  view.setPath(null);
  ui.show('menu');
  canvas.classList.remove('playing');
}

const flightPoints: V3[] = [];
function refreshLanding(): void {
  if (!sim) return;
  const tr = trace(sim.ball, sim.flags, 4, null, 1 / 120, 'bounce', false);
  view.landingPoint = tr.firstBounce;
}

/** While aiming a serve, show its whole flight and where it would land. Returns true if it drew one. */
function previewServe(prediction: boolean): boolean {
  if (!sim) return false;
  const serving = sim.phase === 'preServe' && sim.server === HUMAN && aim.holding;
  view.forceLanding = serving;
  if (!serving) {
    if (sim.phase === 'preServe') view.landingPoint = null;
    return false;
  }
  const a = currentAim();
  if (!a) return false;
  const pl = sim.players[HUMAN];
  const p = serveContact(pl.x, pl.z, sim.serveBox, shotMode() === 'lob');
  const v = serveVelocity(shotMode(), p, a.p, sim.ball.heat, qte.result === 'hit', sim.serveBox);
  const tr = trace({ p, v, heat: sim.ball.heat, resting: false }, newFlags(true, sim.serveBox), 4, null, DT, prediction ? null : 'bounce', prediction ? flightPoints : false);
  view.landingPoint = tr.firstBounce;
  view.setPath(prediction ? flightPoints : null, true);
  return true;
}

/** The faint line showing where the ball in play is going. */
function showFlight(): void {
  if (!sim) return;
  const prediction = online?.prediction ?? settings.prediction;
  if (previewServe(prediction)) return;
  if (tutorial && !tutorial.match && !sim.ballVisible) {
    view.setPath(null);
    view.forceLanding = tutorial.lesson.id === 'recover';
    view.landingPoint = view.forceLanding ? { ...T_SPOT, y: 0 } : null;
    return;
  }
  if (!prediction || sim.phase !== 'live' || timeScale > 4) { view.setPath(null); return; }
  trace(sim.ball, sim.flags, 3, null, DT, null, flightPoints);
  view.setPath(flightPoints);
}

/** Advance and draw the serve timing bar. */
function runQte(dt: number): void {
  if (!sim || !qte.active || !aim.holding || sim.phase !== 'preServe') { qte.active = false; ui.qte(null); return; }
  if (!qte.result) {
    qte.pos += qte.dir * QTE_SPEED * dt;
    if (qte.pos >= 1) { qte.pos = 2 - qte.pos; qte.dir = -1; }
    if (qte.pos <= 0) { qte.pos = -qte.pos; qte.dir = 1; }
  }
  ui.qte({ pos: qte.pos, zone: qte.zone, result: qte.result });
}

function showPoint(e: Extract<SimEvent, { type: 'rallyEnd' }>): void {
  if (!sim) return;
  const quiet = timeScale > 4;
  if (!replay.active && settings.celebrations && !quiet && !sim.soloPractice && e.winner !== null) {
    view.celebrate(sim, e.winner);
  }
  const why = e.rule && e.detail ? `Rule ${e.rule} · ${e.detail}` : e.detail;
  ui.call(e.calls, why, view.celebration ? 1.65 / pace() : 1.65, { winner: e.winner, name: e.winner === null ? '' : sim.players[e.winner].name });
  if (!quiet) sound.say(e.calls.join('. '));
  ui.updateBoard(sim, e.winner);
}

function finishReplay(): void {
  replay.clear();
  ui.replay(null);
  view.resetEffects();
  const point = pendingPoint;
  pendingPoint = null;
  if (!sim || sim.phase !== 'dead') return;
  if (point) {
    showPoint(point);
    if (!view.celebration) {
      sim.finishPointBreak();
      for (const event of sim.drainEvents()) handle(event);
    }
  } else if (online && !gameWon(sim.score[sim.server], sim.score[1 - sim.server])) {
    servicePreview = replay.servicePreview(sim);
  }
}

function handle(e: SimEvent): void {
  if (!sim) return;
  const quiet = timeScale > 4;
  switch (e.type) {
    case 'swing':
      if (!quiet) sound.swish();
      break;
    case 'brake':
      if (!quiet) { sound.squeak(e.player); view.effects.scuff(sim.players[e.player]); }
      break;
    case 'lunge':
      if (!quiet) sound.squeak(e.player);
      if (e.player === HUMAN) {
        if (aim.holding) railAim();
        lock.live = true; lock.aimed = aim.holding; lock.wantLunge = false; lock.t = 0;
      }
      break;
    case 'hit':
      if (settings.replay && !quiet && !sim.soloPractice) replay.record(sim, e);
      if (e.shot === 'serve') ui.clearCall();
      if (!quiet) sound.hit(e.speed);
      if (e.player === HUMAN) {
        lastHumanShot = e.shot; clearLock();
        // a short buzz, stronger for a harder hit (drops are about 8 m/s, the hardest drives about 40)
        const power = clamp((e.speed - 6) / 34, 0, 1);
        if (!quiet && !autoplay) { lastRumble = power; input.rumble(power, 50 + 70 * power); }
      }
      if (!quiet) {
        view.hitFx(e);
        if (settings.shotInfo && e.player === HUMAN) {
          const style = view.effects.shotLabel;
          const boast = sim.players[HUMAN].swingBoast;
          const name = style === 'serve' ? (e.delivery === 'lob' ? 'Lob serve' : e.delivery === 'short' ? 'Short serve' :
            e.delivery === 'power' ? 'Power serve' : 'Serve') :
            style === 'boast' && boast && boast !== 'standard' ? boast + ' boast' :
            style === 'smash' ? 'Power smash' : style === 'cross' ? 'Crosscourt' :
            style === 'drop' ? 'Drop shot' : style;
          ui.shotInfo(e.volley && style !== 'smash' ? 'Volley ' + name : name, e.speed * 3.6);
        }
        if (settings.comicLabels) ui.shotPop(e.quality, view.contactScreen(e.p), view.contactScreen(e.p, e.v), view.effects.minimal);
      }
      refreshLanding();
      break;
    case 'bounce':
      if (!quiet) {
        if (e.tin) sound.tin();
        else if (e.surface === 'floor') sound.floor(e.speed);
        else sound.wall(e.speed);
      }
      view.addMark(e.surface, e.p, e.speed, e.tin);
      if (e.surface !== 'floor') refreshLanding();
      break;
    case 'bodyHit':
      if (!quiet) sound.body();
      break;
    case 'announce':
      ui.call(e.calls, '', 3.2);
      if (!quiet) sound.say(e.calls.join('. '));
      ui.updateBoard(sim);
      break;
    case 'rallyEnd': {
      if (!quiet && settings.replay && !sim.soloPractice && e.winner !== null && replay.start(sim, !!online, pace())) {
        view.resetEffects();
        view.setPath(null);
        replayTime = 0;
        ui.celebration(false);
        pointFade.enter();
        if (!online) pendingPoint = e;
      }
      if (!pendingPoint) showPoint(e);
      if (view.celebration) pointFade.enter();
      view.landingPoint = null;
      aim.holding = false;
      clearLock();
      break;
    }
    case 'serveSetup':
      before.valid = false;
      servicePreview = null;
      replay.clear();
      ui.replay(null);
      view.resetEffects();
      ui.updateBoard(sim);
      break;
    case 'gameEnd':
      if (!quiet) sound.applause(2.5);
      ui.updateBoard(sim);
      ui.interval(sim);
      canvas.classList.remove('playing');
      unlockPointer();
      break;
    case 'matchEnd':
      if (!quiet) sound.applause(4.5);
      ui.updateBoard(sim);
      ui.over(sim, HUMAN);
      canvas.classList.remove('playing');
      unlockPointer();
      break;
  }
}

function hints(): void {
  if (!sim) return;
  if (tutorial) {
    ui.coach(tutorial, sim);
    if (!tutorial.match) return;
  }
  ui.servePrompts(sim.phase === 'preServe' && sim.server === HUMAN);
  if (aim.holding && aim.swipe) {
    const { shot, lane } = aim.swipe;
    if (boastSelected()) {
      ui.hint(`<b>${boastStyle(shot)} boast · ${boastSide(lane, sim.ball.p.x)} wall</b>`);
      return;
    }
    const side = lane === 0 ? 'Straight' : lane < 0 ? 'Left' : 'Right';
    const name = shot === 'drive' ? 'rail' : rallySwipeType(shot, sim.ball.p.y);
    ui.hint(`<b>${side} ${name}</b>`);
    return;
  }
  if (sim.phase === 'preServe') {
    if (sim.server === HUMAN) {
      if (input.usingPad) {
        const n = PAD_NAMES[input.padKind];
        const box = sim.boxChoice ? ` &nbsp;·&nbsp; <kbd>${n.lb}</kbd> / <kbd>${n.rb}</kbd> switch box` : '';
        ui.hint(`<b>Your serve.</b> &nbsp;Hold <kbd>${n.rt}</kbd>, aim and release the <kbd>Right stick</kbd> or release <kbd>${n.rt}</kbd> for centre &nbsp;·&nbsp; <kbd>${n.x}</kbd> short &nbsp;·&nbsp; <kbd>${n.b}</kbd> lob${box}`);
      } else {
        const box = sim.boxChoice ? ' &nbsp;·&nbsp; <kbd>Tab</kbd> switch box' : '';
        ui.hint(`<b>Your serve.</b> &nbsp;Hold <kbd>Left click</kbd>, aim above the service line, release &nbsp;·&nbsp; <kbd>Q</kbd> short &nbsp;·&nbsp; <kbd>E</kbd> lob${box}`);
      }
    } else {
      ui.hint(`${sim.players[HUMAN === 0 ? 1 : 0].name} to serve. Get ready to receive.`);
    }
  } else if (aim.holding) {
    const m = shotMode();
    ui.hint(m === 'drop' ? '<b>Drop</b>' : m === 'lob' ? '<b>Lob</b>' : '');
  } else {
    ui.hint('');
  }
}

// ------------------------------------------------------------------ smooth drawing
/**
 * The simulation moves in fixed steps (240 a second, fewer at a slower game speed), which never
 * line up exactly with the screen's refresh. Drawing the latest step as it is makes the ball and
 * players stand still on some frames and jump on others. Instead each frame draws a blend of the
 * last two steps, as far along as the time that has actually passed.
 */
const sides = [0, 1] as const;
const before = { ball: { x: 0, y: 0, z: 0 }, players: [{ x: 0, z: 0 }, { x: 0, z: 0 }], valid: false };
function rememberStep(s: Sim): void {
  before.ball.x = s.ball.p.x; before.ball.y = s.ball.p.y; before.ball.z = s.ball.p.z;
  for (const i of sides) { before.players[i].x = s.players[i].x; before.players[i].z = s.players[i].z; }
  before.valid = true;
}
const held = { ball: { x: 0, y: 0, z: 0 }, players: [{ x: 0, z: 0 }, { x: 0, z: 0 }] };
/** Draw the frame with positions blended between the previous step and the current one. */
function drawBlended(s: Sim, alpha: number, dt: number, av: AimView | null): void {
  const b = s.ball.p;
  held.ball.x = b.x; held.ball.y = b.y; held.ball.z = b.z;
  for (const i of sides) { held.players[i].x = s.players[i].x; held.players[i].z = s.players[i].z; }
  if (before.valid && alpha < 1) {
    // a jump (new rally, players sent to their boxes) is not something to glide through
    if (Math.hypot(b.x - before.ball.x, b.y - before.ball.y, b.z - before.ball.z) < 0.6) {
      b.x = before.ball.x + (b.x - before.ball.x) * alpha;
      b.y = before.ball.y + (b.y - before.ball.y) * alpha;
      b.z = before.ball.z + (b.z - before.ball.z) * alpha;
    }
    for (const i of sides) {
      const p = s.players[i], q = before.players[i];
      if (Math.hypot(p.x - q.x, p.z - q.z) < 0.3) { p.x = q.x + (p.x - q.x) * alpha; p.z = q.z + (p.z - q.z) * alpha; }
    }
  }
  try { view.update(s, dt, HUMAN, av, !autoplay && s.phase === 'live'); } finally {
    b.x = held.ball.x; b.y = held.ball.y; b.z = held.ball.z;
    for (const i of sides) { s.players[i].x = held.players[i].x; s.players[i].z = held.players[i].z; }
  }
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
let prevFrame = last;
let lastDraw = 0;
let previousScreen: typeof ui.screen = null;
let lastMatchFrame = false;

function frameTick(now: number): void { frame(now); }
function frame(now: number, background = false): void {
  // The first animation timestamp can predate initialization or a background tick.
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  const playing = mode === 'playing' && !intro;
  music.mix(dt, playing, replay.active || (playing && !!tutorial && !tutorial.match && pace() < 0.8),
    settings.voice && !!window.speechSynthesis?.speaking);
  if (rigPreview) {
    rigPreview.render(view.renderer, dt);
    requestAnimationFrame(frameTick);
    return;
  }
  ui.tick(dt);
  const matchFrame = loaderDone && !document.hidden && mode === 'playing' && !background;
  if (matchFrame && lastMatchFrame) {
    feedback.sample(now - prevFrame);
    view.adapt((now - prevFrame) / 1000);
  }
  lastMatchFrame = matchFrame;
  prevFrame = now;
  if (!loaderDone && view.modelStatus !== 'loading' && logo.ready) {
    if (logo.failed) zero.textContent = '0';
    loadFinished();
  }
  input.poll();
  handlePad(dt);

  // Keep controls, networking and DOM updates responsive even when the 3D
  // backdrop is static. Never throttle a live match behind an online menu.
  const screen = ui.screen;
  const drawInterval = mode === 'paused' ? Infinity : !sim ? 1000 / 30 - 1 : 0;
  if (!background && loaderDone && !view.dirty && lastDraw && previousScreen === screen
      && now - lastDraw < drawInterval) {
    onlineSend(now);
    requestAnimationFrame(frameTick);
    return;
  }
  const drawDt = lastDraw ? Math.min(0.1, (now - lastDraw) / 1000) : dt;
  if (!background) { view.dirty = false; lastDraw = now; previousScreen = screen; }
  if (sim && intro && mode === 'playing') {
    if (intro.elapsed < INTRO_SECONDS) {
      if (!settings.courtIntro || intro.elapsed + dt >= INTRO_SECONDS) finishIntro();
      else {
        intro.elapsed += dt;
        view.introProgress = intro.elapsed / INTRO_SECONDS;
        ui.introProgress(view.introProgress);
      }
    }
    if (intro) {
      if (!background) {
        view.update(sim, dt, HUMAN, null, false);
        view.render();
        requestAnimationFrame(frameTick);
      }
      return;
    }
  }
  if (sim && mode === 'playing') {
    if (!pendingPoint) acc += dt * timeScale * pace();
    const base = humanInput();
    let steps = 0;
    const maxSteps = Math.ceil(12 * timeScale) + 2;
    while (acc >= DT && steps < maxSteps) {
      acc -= DT;
      steps++;
      let h: Input;
      if (autoplay) {
        h = autoplay.think(sim);
        // even when autoplaying, the interval only ends early when asked to
        h.skip = qSkip;
        if (steps === 1) qSkip = false;
      } else {
        h = Object.assign(stepInput,base);
        h.swipe = h.boast = h.rail = undefined;
        if (settings.autoMove && assist && !online && !tutorial && sim.phase === 'live' && base.mx === 0 && base.mz === 0) {
          const a = assist.think(sim);
          h.mx = a.mx;
          h.mz = a.mz;
          h.shuffle = h.shuffle || a.shuffle;
        }
        if (steps === 1) {
          lock.t += dt;
          if (!input.lungeHeld()) lock.wantLunge = false;
          if (lock.wantLunge && !lock.live && sim.phase === 'live') qLunge = true;
          lockOnSwing();
          if (qSwing) { h.swing = qSwing; h.target = qTarget; h.power = qPower; h.rail = qRail; h.swipe = qSwipe; h.boast = qBoast; }
          qSwipe = undefined;
          qPower = false;
          h.let = qLet; h.skip = qSkip; h.lunge = qLunge;
          h.shuffle ||= qShuffle;
          qShuffle = false;
          if (qBox && sim.phase === 'preServe' && sim.server === HUMAN) h.box = sim.serveBox === 'R' ? 'L' : 'R';
          qSwipe = undefined; qBoast = undefined;
          qSwing = null; qTarget = null; qRail = false; qLet = false; qBox = false; qSkip = false; qLunge = false;
        }
      }
      const wasInterval = sim.phase === 'interval';
      const oldBox = sim.serveBox;
      rememberStep(sim);
      const drill = tutorial && !tutorial.match ? tutorial : null;
      if (drill) {
        h.let = false;
        for (const e of drill.step(sim, h)) {
          if (e.type !== 'rallyEnd') handle(e);
        }
        if (drill.next) { startMatch(drill); break; }
        continue;
      }
      if (!online) {
        offlineInputs[0] = h;
        offlineInputs[1] = (ai as AIController).think(sim);
        sim.step(offlineInputs);
      }
      else if (online.role === 'host') hostStep(sim, h);
      else guestStep(sim, h);
      if (sim.events.length) for (const e of sim.drainEvents()) {
        if (e.type === 'rallyEnd') tutorial?.recordPoint(e.winner);
        onlineEvent(e);
        handle(e);
      }
      if (settings.replay && timeScale <= 4 && (sim.phase === 'live' || (sim.phase === 'preServe' && sim.players[sim.server].toss >= 0))) replay.record(sim);
      if (pendingPoint) { acc = 0; break; }
      if (tutorial?.complete) {
        toMenu();
        sound.applause(3);
        ui.notice('Tutorial complete', 'You earned three points against Easy. You’re ready for a match!');
        requestAnimationFrame(frameTick);
        return;
      }
      if (tutorial?.match && sim.phase === 'matchOver') { startMatch(tutorial); break; }
      if (!sim) break; // the match ended under us
      if (sim.phase === 'preServe' && oldBox !== sim.serveBox) ui.updateBoard(sim);
      if (aim.holding && sim.phase === 'preServe' && sim.server === HUMAN && oldBox !== sim.serveBox) {
        const pl = sim.players[HUMAN];
        aim.yaw = yawTo(pl.x, pl.z, 0, 0);
        aim.h = SERVE_AIM_Y;
      }
      if (wasInterval && sim.phase !== 'interval') { ui.show(null); canvas.classList.add('playing'); lockPointer(); }
    }
    if (acc > DT * maxSteps) { acc = 0; before.valid = false; }
    if (steps > 0 && timeScale <= 4 && sim.phase === 'live') {
      sound.footwork(0, sim.players[0]);
      if (!sim.soloPractice) sound.footwork(1, sim.players[1]);
    }
    if (sim.phase === 'interval') ui.intervalClock(sim.intervalTimer);
    if (sim.phase !== 'live' && !(sim.phase === 'preServe' && sim.server === HUMAN)) aim.holding = false;
    hints();
    runQte(dt);
    // the flight line only changes when the simulation has moved on
    if (steps > 0 || aim.holding) showFlight();
    ui.ballHeat(sim.ball.heat);
    ui.endurance(sim);

    let av: AimView | null = null;
    const a = aim.holding && !autoplay ? currentAim() : null;
    if (a) {
      const pl = sim.players[HUMAN];
      av = { origin: { x: pl.x, y: 1.15, z: pl.z }, point: a.p, surface: a.surface, mode: shotMode() as AimView['mode'] };
    }
    view.charging = !!(sim.phase === 'live' && sim.toPlay === HUMAN && aim.holding && aim.swipe && !boastSelected()
      && rallySwipeType(aim.swipe.shot, sim.ball.p.y) === 'smash');
    const s = sim;
    if (s.phase !== 'dead') servicePreview = null;
    if (replay.active && s.phase !== 'dead') finishReplay();
    if (replay.active && replay.progress >= 1) pointFade.endReplay();
    const cut = pointFade.step(dt, s.phase === 'dead', !!view.celebration?.returning);
    ui.pointFade(pointFade.opacity);
    if (cut === 'hold') {
      // Keep simulation and room messages moving, but retain the last rendered frame.
      onlineSend(now);
      if (!background) requestAnimationFrame(frameTick);
      return;
    }
    if (cut === 'finishReplay') finishReplay();
    const picture = replay.active ? replay.sample(dt, hit => view.hitFx(hit)) : null;
    if (picture) {
      const elapsed = replayTime ? Math.max(0, picture.time - replayTime) : 0;
      replayTime = picture.time;
      view.charging = false;
      view.update(picture, elapsed, HUMAN, null, false);
      ui.replay(replay.progress);
    } else if (servicePreview) {
      view.update(servicePreview, dt * pace(), HUMAN, null, false);
    } else {
      drawBlended(s, clamp(acc / DT, 0, 1), dt * pace(), av);
    }
  } else if (sim) {
    view.update(sim, 0, HUMAN, null, false);
  } else if (ui.screen !== 'title') {
    view.updateMenuCamera(drawDt);
  }
  onlineSend(now);
  if (background) return;
  if (ui.screen === 'title') logo.render(view.renderer, zero, now);
  else view.render();
  const ballPos = sim ? view.ballScreen() : null;
  if (sim) ui.celebration(!!view.celebration);
  if (sim && !view.celebration) ui.playerTags(view.playerScreen(0), view.playerScreen(1), ballPos);
  const swipe = aim.holding && playable() && !autoplay ? aim.swipe : null;
  ui.swipeRing(swipe, ballPos, boastSelected(), !!swipe && !!sim && sim.canHit(HUMAN) && sim.inReach(HUMAN) && sim.players[HUMAN].swingT < 0, view.charging);
  requestAnimationFrame(frameTick);
}
requestAnimationFrame(frameTick);

// A hidden tab gets no animation frames, and its timers are slowed to a crawl, which would freeze
// an online match for the other player. A worker's timer is not slowed, so it keeps the match
// (not the drawing) going while the page is out of sight.
try {
  const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 16)'], { type: 'text/javascript' })));
  ticker.onmessage = () => { if (document.hidden && online && sim) frame(performance.now(), true); };
} catch { /* no workers: the match simply waits while the tab is hidden */ }

// an invite link (…?room=ABCD) goes straight to the room
{
  const here = new URL(location.href);
  const invite = here.searchParams.get('room');
  if (invite && SERVER_URL) {
    // so that reloading, or coming back to the menu, does not walk into the old room again
    here.searchParams.delete('room');
    history.replaceState(null, '', here.pathname + here.search);
    void joinRoom(invite);
  }
}

// ------------------------------------------------------------------ hooks for automated tests
window.__squash = {
  ready: true,
  start: (difficulty?: 'easy' | 'medium' | 'hard', bestOf?: 3 | 5, firstServer?: Idx) => {
    if (difficulty) settings.difficulty = difficulty;
    if (bestOf) settings.bestOf = bestOf;
    startMatch(null, firstServer);
  },
  setAutoplay: (on: boolean) => { autoplay = on ? new AIController(HUMAN, DIFFICULTY.medium, 4242) : null; },
  /** Online rooms, as the lobby buttons do. */
  createRoom: () => createRoom(),
  joinRoom: (code: string) => joinRoom(code),
  startOnline: () => startOnline(),
  online: () => (online ? { role: online.role, code: online.net.code, peer: !!online.peer, rtt: Math.round(online.rtt), claims: online.claims, accepted: online.accepted, pending: !!online.pending, me: HUMAN } : null),
  setTimeScale: (n: number) => { timeScale = n; },
  /** Where the ball was drawn in the last frame. */
  ballDrawn: () => view.ballDrawn(),
  /** What the last frame cost to draw. */
  renderInfo: () => ({ court: view.activeArenas[0], arenas: view.activeArenas, ...view.renderer.info.render, geometries: view.renderer.info.memory.geometries, textures: view.renderer.info.memory.textures, dpr: view.renderer.getPixelRatio(), resScale: view.resScale, size: [canvas.width, canvas.height] }),
  /** Inspection camera (null restores the match camera). */
  camera: (c: { pos: [number, number, number]; look: [number, number, number] } | null) => { view.debugCamera = c; },
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => { settings[key] = value; ui.syncSettings(); applySettings(); },
  /** Ready the racket for scripted aimAt calls. */
  hold: () => beginAim('precision'),
  /** Point the aim at a wall point. */
  aimAt: (x: number, y: number, z: number) => {
    if (!sim) return;
    const pl = sim.players[HUMAN];
    aim.centred = false;
    aim.yaw = yawTo(pl.x, pl.z, x, z);
    aim.h = y;
  },
  /** Swing, as releasing the left mouse button does. */
  release: (type?: ShotType) => releaseAim(type),
  /** Press the serve timing bar, as Space does. With orce, make it a hit or a miss regardless of timing. */
  qtePress: (force?: 'hit' | 'miss') => { if (force && qte.active && !qte.result) qte.result = force; else qtePress(); },
  input: (o: { let?: boolean; box?: boolean; skip?: boolean; lunge?: boolean }) => {
    if (o.let) qLet = true;
    if (o.box) qBox = true;
    if (o.skip) qSkip = true;
    if (o.lunge) qLunge = true;
  },
  state: () => {
    if (!sim) return { mode, screen: ui.screen, phase: 'none', settings, soundRunning: sound.running(), padMode: input.usingPad, padType: input.padKind, model: view.modelStatus, modelInfo: view.modelInfo };
    const a = aim.holding ? currentAim() : null;
    return {
      mode, screen: ui.screen, replay: replay.active, intro: view.introProgress, phase: sim.phase, score: sim.score, games: sim.games, history: sim.gameHistory, server: sim.server,
      serveBox: sim.serveBox, boxChoice: sim.boxChoice, winner: sim.winner, time: sim.time, stats: sim.stats, toPlay: sim.toPlay,
      ball: sim.ball.p, ballHeat: sim.ball.heat, canHit: sim.canHit(HUMAN), inReach: sim.inReach(HUMAN),
      players: sim.players.map((p, i) => ({
        female: view.isFemale(i), cut: p.cut, stride: p.stride, split: p.split, brake: p.brake,
        toss: p.toss, delivery: p.delivery,
        x: p.x, z: p.z, face: p.face, endurance: p.endurance, enduranceMax: p.enduranceMax, speed: Math.hypot(p.vx, p.vz), topSpeed: p.speed, sigma: p.sigma,
        driveSpeed: p.driveSpeed, ready: p.ready, swingT: p.swingT, lunging: !!p.lunge, lungeBonus: p.lungeBonus, shuffling: p.shuffling,
      })),
      lastDecision: sim.lastDecision, flags: sim.flags, lastHitter: sim.lastHitter, shots: sim.rallyShots,
      qte: { ...qte }, lock: { ...lock }, path: view.pathCount(), trail: view.trailCount(), model: view.modelStatus, modelInfo: view.modelInfo,
      aim: { holding: aim.holding, centred: aim.centred, yaw: aim.yaw, h: aim.h, point: a ? a.p : null, surface: a ? a.surface : null },
      tutorial: tutorial && { lesson: tutorial.lesson.id, points: tutorial.points, feedback: tutorial.feedback },
      lastHumanShot, lastRumble, soundRunning: sound.running(), pauseReasons, pointerLocked: document.pointerLockElement === canvas, settings, padMode: input.usingPad, padType: input.padKind,
    };
  },
};
