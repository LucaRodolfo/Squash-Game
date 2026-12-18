import { PAD_NAMES, PadKind } from './gamepad';
import { DIFFICULTY, Difficulty } from './sim/ai';
import { Sim } from './sim/sim';

/** Two trade-offs, each a slider from 0 to 1. */
export interface Stats2 {
  /** 0 = all accuracy, 1 = all strength. */
  power: number;
  /** 0 = all endurance, 1 = all speed. */
  legs: number;
}

/** What the stats mean in the simulation. */
export function statEffects(s: Stats2): { driveSpeed: number; hitHeat: number; sigma: number; runSpeed: number; enduranceMax: number } {
  return {
    driveSpeed: 23 + 15 * s.power, // m/s off the racket for a rail
    hitHeat: 0.003 + 0.02 * s.power, // how much each hit warms the ball
    sigma: 0.036 * Math.pow(s.power, 1.3), // aim error; zero at maximum accuracy
    runSpeed: 4.0 + 2.4 * s.legs, // sprint speed, m/s
    enduranceMax: 1.4 - 0.8 * s.legs, // size of the endurance bar
  };
}
/** The largest endurance bar there is, for drawing bars to scale. */
export const ENDURANCE_FULL = 1.4;

export interface Settings {
  volume: number;
  voice: boolean;
  landing: boolean;
  shake: boolean;
  /** Controller vibration when the racket meets the ball. */
  rumble: boolean;
  /** The player runs to the ball automatically unless a movement key is held. */
  autoMove: boolean;
  fullscreen: boolean;
  /** Game speed: 1 = real time. */
  pace: number;
  /** Mouse sensitivity multiplier for aiming. */
  sensitivity: number;
  difficulty: Difficulty;
  bestOf: 3 | 5;
  stats: Stats2;
  /** Name shown to the other player online. */
  name: string;
}

export const defaultSettings: Settings = {
  volume: 0.8, voice: true, landing: true, shake: true, rumble: true, autoMove: false, fullscreen: true, pace: 0.85, sensitivity: 1,
  difficulty: 'medium', bestOf: 5, stats: { power: 0.5, legs: 0.5 }, name: '',
};

const KEY = 'squash-settings-v3';

const LEGEND_KEYS = '<kbd>W A S D</kbd> sprint &nbsp; <kbd>Shift</kbd> shuffle &nbsp; <kbd>Space</kbd> lunge, release to hit &nbsp; <kbd>Hold left click</kbd> aim, release to hit &nbsp; <kbd>Q</kbd> drop &nbsp; <kbd>E</kbd> lob &nbsp; <kbd>R</kbd> let &nbsp; <kbd>Esc</kbd> pause';
const legendPad = (kind: PadKind): string => {
  const n = PAD_NAMES[kind];
  return `<kbd>Left stick</kbd> sprint &nbsp; <kbd>${n.lt}</kbd> shuffle &nbsp; <kbd>${n.a}</kbd> lunge, release to hit &nbsp; <kbd>Hold ${n.rt}</kbd> + <kbd>Right stick</kbd> aim, release to hit &nbsp; <kbd>${n.x}</kbd> drop &nbsp; <kbd>${n.b}</kbd> lob &nbsp; <kbd>${n.y}</kbd> let &nbsp; <kbd>${n.menu}</kbd> pause`;
};
/** The controller section of How to play, with the buttons named as they are on that pad. */
const howtoPad = (kind: PadKind): string => {
  const n = PAD_NAMES[kind];
  const other = kind === 'xbox'
    ? `PlayStation controllers work the same way: <kbd>✕</kbd> lunge, <kbd>☐</kbd> drop, <kbd>○</kbd> lob, <kbd>R2</kbd> hit, <kbd>L2</kbd> shuffle. Press a button on one and these prompts switch to its names.`
    : `Xbox controllers work the same way: <kbd>A</kbd> lunge, <kbd>X</kbd> drop, <kbd>B</kbd> lob, <kbd>RT</kbd> hit, <kbd>LT</kbd> shuffle.`;
  return `
  <h3>${kind === 'ps' ? 'PlayStation controller' : 'Xbox controller'}</h3>
  <div class="grid">
    <span><kbd>Left stick</kbd></span><span>Sprint (push gently to run slower)</span>
    <span>hold <kbd>${n.lt}</kbd></span><span>Shuffle</span>
    <span><kbd>${n.a}</kbd></span><span>Lunge, let go to hit. On a serve: stop the timing bar</span>
    <span>hold <kbd>${n.rt}</kbd></span><span>Ready the racket; steer the aimpoint with the <kbd>Right stick</kbd>; release <kbd>${n.rt}</kbd> to swing</span>
    <span>hold <kbd>${n.x}</kbd> &nbsp; <kbd>${n.b}</kbd></span><span>Drop &nbsp;/&nbsp; lob, held as you release <kbd>${n.rt}</kbd></span>
    <span><kbd>${n.y}</kbd></span><span>"Let, please"</span>
    <span><kbd>${n.lb}</kbd> &nbsp; <kbd>${n.rb}</kbd></span><span>Switch service box</span>
    <span><kbd>${n.menu}</kbd> &nbsp; <kbd>${n.view}</kbd></span><span>Pause &nbsp;/&nbsp; fullscreen</span>
    <span>Connecting</span><span>Plug it in or pair it, then press any button: a browser cannot see a controller until then</span>
    <span>In menus</span><span><kbd>D-pad</kbd> or left stick to move, <kbd>${n.a}</kbd> select, <kbd>${n.b}</kbd> back, <kbd>Right stick</kbd> scroll</span>
  </div>
  <small class="note">${other}</small>`;
};

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...defaultSettings, ...saved, stats: { ...defaultSettings.stats, ...(saved.stats ?? {}) } };
  } catch {
    return { ...defaultSettings, stats: { ...defaultSettings.stats } };
  }
}

export interface UIHandlers {
  start(): void;
  resume(): void;
  restart(): void;
  menu(): void;
  quit(): void;
  skipInterval(): void;
  settingsChanged(): void;
  click(): void;
  /** Online: open a room, join one by code, start the match (host), leave. */
  createRoom(): void;
  joinRoom(code: string): void;
  startOnline(): void;
  leaveRoom(): void;
}

/** What the room screen shows. */
export interface RoomView {
  code: string;
  link: string;
  host: boolean;
  status: string;
  /** Host: the other player is here, so the match can start. */
  canStart: boolean;
}

type ScreenName = 'menu' | 'setup' | 'howto' | 'settings' | 'pause' | 'interval' | 'over' | 'join' | 'room' | 'notice';
const SCREENS: ScreenName[] = ['menu', 'setup', 'howto', 'settings', 'pause', 'interval', 'over', 'join', 'room', 'notice'];

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export class UI {
  screen: ScreenName | null = 'menu';
  private bannerTimer = 0;
  private toastTimer = 0;
  private enduranceShown = ['', ''];
  private settingsReturn: ScreenName = 'menu';
  /** A controller is the device in use, so prompts name its buttons. */
  private pad = false;
  private padKind: PadKind = 'xbox';

  constructor(private root: HTMLElement, public settings: Settings, private h: UIHandlers) {
    root.innerHTML = `
<div id="toast"></div>
<div id="hud" class="hidden">
  <div id="board">
    <div class="p p0"><span class="dot"></span><span class="name" id="n0"></span><span class="games" id="g0"></span><span class="pts" id="s0">0</span></div>
    <div class="p p1"><span class="dot"></span><span class="name" id="n1"></span><span class="games" id="g1"></span><span class="pts" id="s1">0</span></div>
    <div class="meta" id="meta"></div>
  </div>
  <div id="speed" class="hidden">Last shot<br><b id="kmh">0</b> km/h</div>
  <div id="banner" style="opacity:0"></div>
  <div id="hint"></div>
  <div id="qte" class="hidden"><span id="qte-label"></span><div class="qbar"><i id="qte-zone"></i><b id="qte-mark"></b></div></div>
  <div id="stamina"><span>Endurance</span><div class="track" id="et0"><i id="e0"></i></div></div>
  <div id="stamina-opp"><span id="en1">Opponent</span><div class="track" id="et1"><i id="e1"></i></div></div>
  <div id="legend">${LEGEND_KEYS}</div>
</div>

<div class="screen" id="scr-menu"><div class="panel">
  <h1 class="title">BAG<span>E</span>LED</h1>
  <p class="tag">Singles, played to the World Squash rules</p>
  <div class="menu">
    <button class="primary" data-go="setup">Play vs AI</button>
    <button data-act="create-room" class="online-only">Create room <small>play a friend online</small></button>
    <button data-go="join" class="online-only">Join room <small>enter a friend's code</small></button>
    <button data-go="howto">How to play</button>
    <button data-go="settings">Settings</button>
    <button data-act="fullscreen">Toggle fullscreen</button>
    <button data-act="quit">Quit</button>
  </div>
</div></div>

<div class="screen hidden" id="scr-setup"><div class="panel wide">
  <h2>New match</h2>
  <div class="cols">
    <div>
      <h3>Your player</h3>
      <div class="duel">
        <div class="ends"><b>Accuracy</b><b>Strength</b></div>
        <input type="range" id="stat-power" min="0" max="1" step="0.01">
        <div class="ends"><small id="sv-a"></small><small id="sv-s"></small></div>
      </div>
      <div class="duel">
        <div class="ends"><b>Endurance</b><b>Speed</b></div>
        <input type="range" id="stat-legs" min="0" max="1" step="0.01">
        <div class="ends"><small id="sv-e"></small><small id="sv-v"></small></div>
      </div>
      <small class="note">Each slider is a trade: harder hitting costs accuracy (full accuracy never misses the aimpoint), and faster legs mean a smaller endurance bar.</small>
    </div>
    <div>
      <h3>Opponent</h3>
      <div class="row" id="diffs"></div>
      <h3>Match length</h3>
      <div class="row" id="lens">
        <button class="card" data-len="3"><b>Best of 3</b><small>First to 2 games</small></button>
        <button class="card" data-len="5"><b>Best of 5</b><small>First to 3 games</small></button>
      </div>
    </div>
  </div>
  <div class="row end"><button data-go="menu">Back</button><button class="primary" data-act="start">Start match</button></div>
</div></div>

<div class="screen hidden" id="scr-howto"><div class="panel wide">
  <div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">How to play</h2><button class="primary" data-go="menu">Back</button></div>
  <div class="cols"><div>
  <h3>Moving</h3>
  <div class="grid">
    <span><kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd></span><span>Sprint. Sprinting drains your endurance bar, which is only refilled at the start of a game</span>
    <span>hold <kbd>Shift</kbd></span><span>Shuffle: slower, costs no endurance. You turn to the front wall at once and your aimpoint lines up a rail: straight ahead of you, at the ball's height</span>
    <span><kbd>Space</kbd></span><span>Lunge: if the ball is coming inside the faint outer ring, dash into the perfect hitting position. Let go of Space and you hit a rail, more accurately than usual, with no click needed. Press the left button during the lunge if you would rather aim the shot yourself</span>
    <span>Stand on the T</span><span>The only place endurance comes back, and only during a rally. A tired player runs slower</span>
  </div>
  <h3>Hitting</h3>
  <div class="grid">
    <span>hold <kbd>Left click</kbd></span><span>Ready the racket. The aimpoint appears where your player is facing</span>
    <span>move <kbd>Mouse</kbd></span><span>While holding, steer the aimpoint: anywhere on any wall, including the tin and above the lines</span>
    <span>release</span><span>Swing. Release when the ring around you is green (ball in reach)</span>
    <span>hold <kbd>Q</kbd></span><span>Make it a drop: soft, to the same aimpoint</span>
    <span>hold <kbd>E</kbd></span><span>Make it a lob: high and deep, to the same aimpoint</span>
    <span>neither</span><span>A rail: hit at your full strength</span>
  </div>
  <h3>Other keys</h3>
  <div class="grid">
    <span><kbd>R</kbd></span><span>Stop and ask "Let, please" when your opponent is in the way</span>
    <span><kbd>Tab</kbd></span><span>Switch service box (when you are allowed to choose)</span>
    <span><kbd>Enter</kbd></span><span>Start the next game during the interval</span>
    <span><kbd>Esc</kbd> &nbsp; <kbd>F</kbd></span><span>Pause &nbsp;/&nbsp; fullscreen</span>
  </div>
  <div id="howto-pad">${howtoPad('xbox')}</div>
  </div><div>
  <h3>Aiming</h3>
  <ul class="rules">
    <li>The ball goes where the aimpoint is, plus an error set by your accuracy stat, how well placed you are, and how fast you are moving.</li>
    <li>Aim at a side wall to play a boast. Nothing stops you aiming at the tin or out of court.</li>
    <li>When serving, a line shows the whole flight of the serve and the yellow ring where it will land. While you hold left click a marker runs back and forth along a bar: press <kbd>Space</kbd> while it is in the green and the serve becomes a power serve. You get one try per serve.</li>
    <li>During a rally a faint blue line shows where the ball is going.</li>
  </ul>
  <h3>The rules in brief</h3>
  <ul class="rules">
    <li>Point-a-rally to 11, win by 2 from 10-all. The rally winner serves.</li>
    <li>Serve with a foot inside the service box. The ball must hit the front wall above the service line and land in the opposite back quarter. One serve only; the lines are out.</li>
    <li>Returns must reach the front wall above the tin, before the ball bounces twice. Side and back walls are in play below the red out-line.</li>
    <li>After your shot you must clear. If your opponent blocks you, press <kbd>R</kbd>: the referee awards a let, a stroke, or no let.</li>
    <li>If your shot hits your opponent on its way straight to the front wall, you win a stroke. If the ball hits you on its way back, you lose the rally.</li>
  </ul>
  </div></div>
</div></div>

<div class="screen hidden" id="scr-settings"><div class="panel">
  <h2>Settings</h2>
  <div class="setting"><span>Fullscreen</span><input type="checkbox" id="set-fullscreen"></div>
  <div class="setting"><span>Game speed<br><small style="opacity:.6">Slower gives you more time to aim and move</small></span>
    <select id="set-pace"><option value="1">100% (real time)</option><option value="0.85">85%</option><option value="0.7">70%</option><option value="0.55">55%</option></select></div>
  <div class="setting"><span>Aim sensitivity</span><input type="range" id="set-sens" min="0.3" max="2.5" step="0.1"></div>
  <div class="setting"><span>Volume</span><input type="range" id="set-volume" min="0" max="1" step="0.05"></div>
  <div class="setting"><span>Spoken marker calls</span><input type="checkbox" id="set-voice"></div>
  <div class="setting"><span>Show where the ball will bounce</span><input type="checkbox" id="set-landing"></div>
  <div class="setting"><span>Camera shake on hard shots</span><input type="checkbox" id="set-shake"></div>
  <div class="setting"><span>Controller vibration</span><input type="checkbox" id="set-rumble"></div>
  <div class="setting"><span>Auto-positioning<br><small style="opacity:.6">Your player runs to the ball by itself. Movement keys override.</small></span><input type="checkbox" id="set-automove"></div>
  <div class="row end"><button class="primary" data-act="settings-back">Back</button></div>
</div></div>

<div class="screen hidden" id="scr-join"><div class="panel">
  <h2>Join a room</h2>
  <p class="sub">Type the 4-letter code your friend gave you.</p>
  <div class="setting"><span>Room code</span><input type="text" id="join-code" class="code" maxlength="4" autocomplete="off" spellcheck="false" placeholder="ABCD"></div>
  <div class="setting"><span>Your name</span><input type="text" id="join-name" class="name" maxlength="14" autocomplete="off" spellcheck="false" placeholder="Player"></div>
  <p class="status" id="join-status"></p>
  <div class="row end"><button data-go="menu">Back</button><button class="primary" data-act="join-room">Join</button></div>
</div></div>

<div class="screen hidden" id="scr-room"><div class="panel wide">
  <h2>Room <span class="roomcode" id="room-code"></span></h2>
  <p class="status" id="room-status"></p>
  <div id="room-invite">
    <div class="setting"><span>Invite link<br><small style="opacity:.6">Send this to your friend, or tell them the code</small></span>
      <span class="copyrow"><input type="text" id="room-link" readonly><button data-act="copy-link">Copy</button></span></div>
  </div>
  <div class="cols">
    <div>
      <h3>Your player</h3>
      <div class="setting"><span>Your name</span><input type="text" id="room-name" class="name" maxlength="14" autocomplete="off" spellcheck="false" placeholder="Player"></div>
      <div class="duel">
        <div class="ends"><b>Accuracy</b><b>Strength</b></div>
        <input type="range" id="ostat-power" min="0" max="1" step="0.01">
      </div>
      <div class="duel">
        <div class="ends"><b>Endurance</b><b>Speed</b></div>
        <input type="range" id="ostat-legs" min="0" max="1" step="0.01">
      </div>
    </div>
    <div id="room-hostonly">
      <h3>Match length</h3>
      <div class="row">
        <button class="card" data-len="3"><b>Best of 3</b><small>First to 2 games</small></button>
        <button class="card" data-len="5"><b>Best of 5</b><small>First to 3 games</small></button>
      </div>
      <small class="note">The host's game is the referee and sets the match length and game speed for both players.</small>
    </div>
  </div>
  <div class="row end"><button data-act="leave-room">Leave room</button><button class="primary" data-act="start-online" id="room-start">Start match</button></div>
</div></div>

<div class="screen hidden" id="scr-notice"><div class="panel" style="text-align:center">
  <p class="big" id="notice-title"></p>
  <p class="sub" id="notice-text"></p>
  <div class="row end" style="justify-content:center"><button class="primary" data-act="menu">Back to the menu</button></div>
</div></div>

<div class="screen hidden" id="scr-pause"><div class="panel">
  <h2 id="pause-title">Paused</h2>
  <p class="sub hidden" id="pause-note">The match keeps running while this is open.</p>
  <div class="menu">
    <button class="primary" data-act="resume">Resume</button>
    <button data-act="pause-settings">Settings</button>
    <button data-act="restart">Restart match</button>
    <button data-act="menu">Main menu</button>
  </div>
</div></div>

<div class="screen hidden" id="scr-interval"><div class="panel" style="text-align:center">
  <p class="big" id="int-title"></p>
  <p class="sub" id="int-sub"></p>
  <h3>Interval</h3>
  <div class="count" id="int-count">2:00</div>
  <button class="primary" data-act="skip">Start next game &nbsp;<kbd id="skip-key">Enter</kbd></button>
</div></div>

<div class="screen hidden" id="scr-over"><div class="panel" style="text-align:center">
  <p class="big" id="over-title"></p>
  <p class="sub" id="over-sub"></p>
  <table class="stats" id="over-stats"></table>
  <div class="row end" style="justify-content:center"><button data-act="menu">Main menu</button><button class="primary" data-act="newmatch">New match</button></div>
</div></div>`;

    // a web page cannot close itself, so the Quit button only exists in the desktop app
    if (!(window as { desktop?: unknown }).desktop) root.querySelector('[data-act="quit"]')?.remove();

    const diffs = el('diffs');
    for (const d of ['easy', 'medium', 'hard'] as Difficulty[]) {
      const c = DIFFICULTY[d];
      const b = document.createElement('button');
      b.className = 'card';
      b.dataset.diff = d;
      b.innerHTML = `<b>${c.name}</b><small>${c.label}</small>`;
      diffs.appendChild(b);
    }

    root.addEventListener('click', (ev) => {
      const t = (ev.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!t) return;
      this.h.click();
      const go = t.dataset.go as ScreenName | undefined;
      if (go) {
        if (go === 'settings') this.settingsReturn = 'menu';
        this.show(go);
      }
      if (t.dataset.diff) { this.settings.difficulty = t.dataset.diff as Difficulty; this.save(); this.syncSetup(); }
      if (t.dataset.len) { this.settings.bestOf = Number(t.dataset.len) as 3 | 5; this.save(); this.syncSetup(); }
      switch (t.dataset.act) {
        case 'start': this.h.start(); break;
        case 'resume': this.h.resume(); break;
        case 'restart': this.h.restart(); break;
        case 'menu': this.h.menu(); break;
        case 'newmatch': this.h.menu(); this.show('setup'); break; // stats are chosen before every match
        case 'quit': this.h.quit(); break;
        case 'skip': this.h.skipInterval(); break;
        case 'fullscreen': this.settings.fullscreen = !this.settings.fullscreen; this.save(); this.syncSettings(); break;
        case 'pause-settings': this.settingsReturn = 'pause'; this.show('settings'); break;
        case 'settings-back': this.show(this.settingsReturn); break;
        case 'create-room': this.h.createRoom(); break;
        case 'join-room': this.h.joinRoom(el<HTMLInputElement>('join-code').value); break;
        case 'start-online': this.h.startOnline(); break;
        case 'leave-room': this.h.leaveRoom(); break;
        case 'copy-link': this.copyLink(); break;
      }
    });

    // the room code: letters only, capitals, and Enter joins
    const code = el<HTMLInputElement>('join-code');
    code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); });
    code.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') this.h.joinRoom(code.value); });
    for (const id of ['join-name', 'room-name']) {
      const n = el<HTMLInputElement>(id);
      n.value = this.settings.name;
      n.addEventListener('input', () => {
        this.settings.name = n.value.replace(/[<>&"']/g, '').slice(0, 14);
        for (const o of ['join-name', 'room-name']) if (o !== id) el<HTMLInputElement>(o).value = this.settings.name;
        this.save();
      });
    }

    const bind = (id: string, key: 'voice' | 'landing' | 'shake' | 'rumble' | 'autoMove' | 'fullscreen'): void => {
      const c = el<HTMLInputElement>(id);
      c.addEventListener('change', () => { this.settings[key] = c.checked; this.save(); });
    };
    const num = (id: string, key: 'volume' | 'sensitivity' | 'pace'): void => {
      const c = el<HTMLInputElement>(id);
      c.addEventListener('input', () => { this.settings[key] = Number(c.value); this.save(); });
      c.addEventListener('change', () => { this.settings[key] = Number(c.value); this.save(); });
    };
    bind('set-voice', 'voice');
    bind('set-landing', 'landing');
    bind('set-shake', 'shake');
    bind('set-rumble', 'rumble');
    bind('set-automove', 'autoMove');
    bind('set-fullscreen', 'fullscreen');
    num('set-volume', 'volume');
    num('set-sens', 'sensitivity');
    num('set-pace', 'pace');
    this.syncSettings();
    this.syncSetup();
    this.initStats();
  }

  private save(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.settings)); } catch { /* ignore */ }
    this.h.settingsChanged();
  }

  syncSettings(): void {
    const s = this.settings;
    el<HTMLInputElement>('set-voice').checked = s.voice;
    el<HTMLInputElement>('set-landing').checked = s.landing;
    el<HTMLInputElement>('set-shake').checked = s.shake;
    el<HTMLInputElement>('set-rumble').checked = s.rumble;
    el<HTMLInputElement>('set-automove').checked = s.autoMove;
    el<HTMLInputElement>('set-fullscreen').checked = s.fullscreen;
    el<HTMLInputElement>('set-volume').value = String(s.volume);
    el<HTMLInputElement>('set-sens').value = String(s.sensitivity);
    el<HTMLSelectElement>('set-pace').value = String(s.pace);
  }

  private syncSetup(): void {
    this.root.querySelectorAll<HTMLElement>('[data-diff]').forEach((b) => b.classList.toggle('sel', b.dataset.diff === this.settings.difficulty));
    this.root.querySelectorAll<HTMLElement>('[data-len]').forEach((b) => b.classList.toggle('sel', Number(b.dataset.len) === this.settings.bestOf));
  }

  // ------------------------------------------------------------------ stat sliders

  private initStats(): void {
    // the same two sliders appear on the vs-AI screen and in the online room
    for (const key of ['power', 'legs'] as const) for (const prefix of ['stat-', 'ostat-']) {
      const c = el<HTMLInputElement>(prefix + key);
      c.value = String(this.settings.stats[key]);
      c.addEventListener('input', () => this.setStats({ ...this.settings.stats, [key]: Number(c.value) }));
    }
    this.drawStats();
  }

  setStats(st: Stats2): void {
    this.settings.stats = st;
    this.save();
    this.drawStats();
  }

  private drawStats(): void {
    const st = this.settings.stats;
    for (const prefix of ['stat-', 'ostat-']) {
      el<HTMLInputElement>(prefix + 'power').value = String(st.power);
      el<HTMLInputElement>(prefix + 'legs').value = String(st.legs);
    }
    const fx = statEffects(st);
    const spread = Math.round(fx.sigma * 700);
    el('sv-a').textContent = spread === 0 ? 'perfect aim' : `about ±${spread} cm at 7 m`;
    el('sv-s').textContent = `${Math.round(fx.driveSpeed * 3.6)} km/h drives`;
    el('sv-e').textContent = `${Math.round((fx.enduranceMax / ENDURANCE_FULL) * 100)}% size bar`;
    el('sv-v').textContent = `${fx.runSpeed.toFixed(1)} m/s sprint`;
  }

  // ------------------------------------------------------------------ screens and HUD

  show(name: ScreenName | null): void {
    this.screen = name;
    for (const n of SCREENS) {
      el('scr-' + n).classList.toggle('hidden', n !== name);
    }
    if (name === 'settings') this.syncSettings();
  }

  /** Switch the on-screen prompts between keyboard/mouse and controller. */
  setDevice(pad: boolean, kind: PadKind = this.padKind): void {
    this.pad = pad;
    el('legend').innerHTML = pad ? legendPad(kind) : LEGEND_KEYS;
    el('skip-key').textContent = pad ? PAD_NAMES[kind].a : 'Enter';
    if (kind !== this.padKind) {
      this.padKind = kind;
      el('howto-pad').innerHTML = howtoPad(kind);
    }
  }

  // ------------------------------------------------------------------ online

  /** Which player this screen belongs to: 0 offline and for the host, 1 for the guest. */
  me: 0 | 1 = 0;

  /** Online play needs a server; without one the room buttons are not offered. */
  setOnlineAvailable(on: boolean): void {
    this.root.classList.toggle('no-online', !on);
  }

  /** An online match is in progress: it cannot be paused or restarted from one side. */
  setOnline(on: boolean): void {
    this.root.classList.toggle('online', on);
    el('pause-title').textContent = on ? 'Menu' : 'Paused';
    el('pause-note').classList.toggle('hidden', !on);
  }

  room(v: RoomView): void {
    el('room-code').textContent = v.code;
    el('room-status').textContent = v.status;
    el<HTMLInputElement>('room-link').value = v.link;
    el('room-invite').classList.toggle('hidden', !v.host);
    el('room-hostonly').classList.toggle('hidden', !v.host);
    const start = el<HTMLButtonElement>('room-start');
    start.classList.toggle('hidden', !v.host);
    start.disabled = !v.canStart;
    this.show('room');
  }

  /** Show the join screen, optionally with a code already filled in and a message. */
  join(code = '', status = ''): void {
    if (code) el<HTMLInputElement>('join-code').value = code;
    el('join-status').textContent = status;
    this.show('join');
    if (!code) el<HTMLInputElement>('join-code').focus();
  }

  /** A full-screen message with one way out: back to the menu. */
  notice(title: string, text: string): void {
    el('notice-title').textContent = title;
    el('notice-text').textContent = text;
    this.show('notice');
  }

  private copyLink(): void {
    const box = el<HTMLInputElement>('room-link');
    const done = (): void => this.toast('Invite link copied');
    box.select();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(box.value).then(done, () => { document.execCommand('copy'); done(); }); return; }
      document.execCommand('copy');
      done();
    } catch { this.toast('Select the link and copy it by hand'); }
  }

  hud(on: boolean): void {
    el('hud').classList.toggle('hidden', !on);
  }

  updateBoard(sim: Sim): void {
    for (const i of [0, 1] as const) {
      el('n' + i).textContent = sim.players[i].name;
      el('s' + i).textContent = String(sim.score[i]);
      el('g' + i).textContent = `${sim.games[i]} ${sim.games[i] === 1 ? 'game' : 'games'}`;
      this.root.querySelector('.p' + i)!.classList.toggle('serving', sim.server === i && sim.phase !== 'matchOver');
    }
    el('en1').textContent = sim.players[this.me === 0 ? 1 : 0].name;
    this.enduranceShown = ['', ''];
    const hist = sim.gameHistory.map((g) => `${g[0]}–${g[1]}`).join('  ');
    const box = sim.serveBox === 'R' ? 'right' : 'left';
    el('meta').textContent = `Best of ${sim.bestOf} · serving from the ${box} box${hist ? ' · ' + hist : ''}`;
  }

  endurance(sim: Sim): void {
    for (const i of [0, 1] as const) {
      const p = sim.players[i];
      // the track is drawn to scale, so a bigger bar really is longer
      // only touch the page when the picture would change: this runs every frame
      const key = `${p.enduranceMax}|${Math.round((p.endurance / p.enduranceMax) * 500)}`;
      if (this.enduranceShown[i] === key) continue;
      this.enduranceShown[i] = key;
      // bar 0 is always this player's own, bar 1 the opponent's
      const slot = i === this.me ? 0 : 1;
      el('et' + slot).style.width = `${(p.enduranceMax / ENDURANCE_FULL) * 100}%`;
      const bar = el('e' + slot);
      bar.style.width = `${(p.endurance / p.enduranceMax) * 100}%`;
      bar.className = p.endurance < 0.25 ? 'low' : '';
    }
  }

  /** The serve timing bar. pos and zone run 0..1 along the bar; null hides it. */
  qte(q: { pos: number; zone: [number, number]; result: 'hit' | 'miss' | null } | null): void {
    const box = el('qte');
    box.classList.toggle('hidden', !q);
    if (!q) return;
    box.className = q.result ?? '';
    el('qte-zone').style.left = `${q.zone[0] * 100}%`;
    el('qte-zone').style.width = `${(q.zone[1] - q.zone[0]) * 100}%`;
    el('qte-mark').style.left = `${q.pos * 100}%`;
    el('qte-label').innerHTML = q.result === 'hit' ? 'Power serve!' : q.result === 'miss' ? 'Missed: normal serve' : `<kbd>${this.pad ? PAD_NAMES[this.padKind].a : 'Space'}</kbd> in the green for a power serve`;
  }

  /** Show the Marker's call, with the referee's reasoning underneath. */
  call(lines: string[], why = '', hold = 2.6): void {
    const b = el('banner');
    b.innerHTML = lines.map((l, i) => `<div class="${i === 0 ? (l.length > 16 ? 'l0 long' : 'l0') : 'l1'}">${l}</div>`).join('') + (why ? `<div class="why">${why}</div>` : '');
    b.style.opacity = '1';
    this.bannerTimer = hold;
  }

  /** A small note at the top of the screen that goes away by itself. Shows in menus and in play. */
  toast(text: string, seconds = 2.8): void {
    const t = el('toast');
    t.textContent = text;
    t.classList.add('on');
    this.toastTimer = seconds;
  }

  hint(html: string): void {
    const h = el('hint');
    if (h.innerHTML !== html) h.innerHTML = html;
  }

  speed(kmh: number): void {
    el('speed').classList.remove('hidden');
    el('kmh').textContent = String(Math.round(kmh));
  }

  tick(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) el('toast').classList.remove('on');
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) el('banner').style.opacity = '0';
    }
  }

  interval(sim: Sim): void {
    const last = sim.gameHistory[sim.gameHistory.length - 1];
    const w = sim.server;
    el('int-title').textContent = `Game to ${sim.players[w].name}`;
    el('int-sub').textContent = `${last[w]}–${last[1 - w]} · games ${sim.games[0]}–${sim.games[1]}`;
    this.show('interval');
  }

  intervalClock(seconds: number): void {
    const s = Math.max(0, Math.ceil(seconds));
    el('int-count').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  over(sim: Sim, human: 0 | 1): void {
    const w = sim.winner as 0 | 1;
    const st = sim.stats;
    el('over-title').textContent = w === human ? 'You win the match!' : `${sim.players[w].name} wins the match`;
    el('over-sub').textContent = `${sim.games[0]}–${sim.games[1]} · ${sim.gameHistory.map((g) => `${g[0]}–${g[1]}`).join(', ')}`;
    const row = (label: string, a: number | string, b: number | string): string => `<tr><td>${label}</td><td>${a}</td><td>${b}</td></tr>`;
    el('over-stats').innerHTML =
      `<tr><th></th><th>${sim.players[0].name}</th><th>${sim.players[1].name}</th></tr>` +
      row('Games', sim.games[0], sim.games[1]) +
      row('Winners', st.winners[0], st.winners[1]) +
      row('Errors (tin, out)', st.errors[0], st.errors[1]) +
      row('Service faults', st.faults[0], st.faults[1]) +
      row('Strokes awarded', st.strokes[0], st.strokes[1]) +
      `<tr><td>Rallies</td><td colspan="2">${st.rallies} (longest ${st.longestRally} shots, ${st.lets} ${st.lets === 1 ? 'let' : 'lets'})</td></tr>`;
    this.show('over');
  }
}
