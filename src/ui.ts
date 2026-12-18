import { BOAST_BUTTON, PAD_NAMES, PadKind } from './gamepad';
import { version } from '../package.json';
import { DIFFICULTY, Difficulty } from './sim/ai';
import { Sim } from './sim/sim';
import type { Swipe } from './sim/swipe';
import { lessons, Tutorial } from './sim/tutorial';

type ScreenPoint = { x: number; y: number };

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
  aimMode: 'swipe' | 'precision';
  female: boolean;
  volume: number;
  voice: boolean;
  landing: boolean;
  prediction: boolean;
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
  aimMode: 'swipe',
  female: false,
  volume: 0.8, voice: true, landing: true, prediction: true, shake: true, rumble: true, autoMove: false, fullscreen: true, pace: 0.85, sensitivity: 1,
  difficulty: 'medium', bestOf: 5, stats: { power: 0.5, legs: 0.5 }, name: '',
};

const KEY = 'squash-settings-v3';

const LEGEND_KEYS = '<kbd>W A S D</kbd> sprint &nbsp; <kbd>Shift</kbd> shuffle &nbsp; <kbd>Space</kbd> lunge, release to hit &nbsp; <kbd>Hold left click</kbd> aim, release to hit &nbsp; <kbd>Q</kbd> drop &nbsp; <kbd>E</kbd> lob &nbsp; <kbd>R</kbd> let &nbsp; <kbd>Esc</kbd> pause';
const legendPad = (kind: PadKind, swipe: boolean): string => {
  const n = PAD_NAMES[kind];
  return `<kbd>Left stick</kbd> sprint &nbsp; <kbd>${n.lt}</kbd> shuffle &nbsp; <kbd>${n.a}</kbd> lunge, release to hit &nbsp; <kbd>Hold ${n.rt}</kbd> + tilt <kbd>Right stick</kbd>, release stick to hit &nbsp; ${swipe ? `<kbd>${n[BOAST_BUTTON[kind]]}</kbd> boast` : `<kbd>${n.x}</kbd> drop &nbsp; <kbd>${n.b}</kbd> lob`} &nbsp; <kbd>${n.y}</kbd> let &nbsp; <kbd>${n.menu}</kbd> pause`;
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
    <span>release <kbd>${n.lt}</kbd></span><span>While shuffling, release the trigger and quickly turn the stick to boost out of the turn.</span>
    <span><kbd>${n.a}</kbd></span><span>Lunge, let go to hit. On a serve: stop the timing bar</span>
    <span>hold <kbd>${n.rt}</kbd></span><span>Ready your racket. Tilt the right stick and let it spring back to swing. Release <kbd>${n.rt}</kbd> before tilting for a straight drive or centred serve. Release it while tilted to cancel.</span>
    <span>Right stick</span><span>Pick one of eight swipe directions. In precision mode and on serves, steer the target and release the stick to hit. Pull the trigger again for each shot.</span>
    <span>tap <kbd>${n[BOAST_BUTTON[kind]]}</kbd></span><span>While ready in swipe mode, select a boast. Tap again to cancel.</span>
    <span>tap <kbd>${n.x}</kbd></span><span>Select a precision drop or short serve.</span>
    <span>tap <kbd>${n.b}</kbd></span><span>While ready in precision mode or on serve, select a lob.</span>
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
  feedback(): void;
  tutorial(): void;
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
  roomPrediction(enabled: boolean): void;
  startOnline(): void;
  leaveRoom(): void;
}

/** What the room screen shows. */
export interface RoomView {
  prediction: boolean;
  code: string;
  link: string;
  host: boolean;
  status: string;
  /** Host: the other player is here, so the match can start. */
  canStart: boolean;
}

const SCREENS = ['title', 'menu', 'setup', 'howto', 'devlog', 'settings', 'pause', 'interval', 'over', 'join', 'room', 'notice'] as const;
type ScreenName = typeof SCREENS[number];

// Newest first. Keep past version labels intact when adding a release.
const devLog = [
  {
    title: 'Version 0.1.3', date: '18 Dec 2026',
    changes: [
      ['Browser performance', 'Smaller player downloads and fewer court draw calls. Menus use less GPU time and paused offline matches stop redrawing.'],
      ['Adaptive resolution', 'The game responds sooner to slow frames and gradually sharpens the image again when performance recovers.'],
    ],
  },
  {
    title: 'Version 0.1.2', date: '18 Dec 2026',
    changes: [
      ['Feedback', 'Report bugs, suggest features or share feedback from the main menu or pause menu. You can send a report without a name or email.'],
      ['Game details', 'Review optional details like your controls, aiming mode and frame rate before including them in a report.'],
    ],
  },
  {
    title: 'Version 0.1.1', date: '18 Dec 2026',
    changes: [
      ['Controller timing', 'Hold RT/R2, tilt the right stick and let it spring back to swing. Release the trigger first to cancel, or release it without tilting for a straight shot or centred serve. Shuffle with LT/L2.'],
      ['Swipe boasts', 'Hold right click, swipe and release to boast. With the racket ready on controller, tap RB on Xbox or Square on PlayStation. Tap again to cancel the boast.'],
      ['Choosing a wall', 'Swipe left or right for a standard boast, up to defend or down to attack. Diagonals pick both height and wall. Without sideways input, the ball banks off the nearer wall.'],
      ['Shot feedback', 'An orange ring marks a boast. The green arrow shows your swipe, and the hint names the first wall.'],
      ['Training', 'Three new boast drills bring the tutorial to 27 lessons. Prompts switch between mouse and keyboard, Xbox and PlayStation as you play.'],
      ['Dev Log', 'Open this screen from the main menu to follow each update.'],
    ],
  },
  {
    title: 'Version 0.1.0', date: '18 Dec 2026',
    changes: [
      ['Controller aiming', 'Hold LT/L2, flick the right stick in one of eight directions, then release the trigger to swing. Shuffle moved to RT/R2.'],
      ['Guided practice', 'Learn movement, stamina and shot selection in 24 lessons. Finish by winning three points against the easy bot.'],
      ['Shot accuracy', 'Rails now clear the tin more consistently near the front wall. Shuffling helps steady your shots, and lunges keep their own accuracy rules.'],
      ['Ball prediction', 'You can hide the prediction line and keep the ball trail. In online matches, one lobby setting applies to both players.'],
      ['On court', 'Sparks at your feet show when you nail a shuffle boost. Players also have a new white racket.'],
    ],
  },
  {
    title: 'Early builds', date: '17–18 Dec 2026',
    changes: [
      ['First matches', 'Added singles matches against the AI and private rooms with four-letter codes.'],
      ['Swipe aiming', 'Added mouse swipes for rails, lobs, drops and overhead smashes. Serves start with the precision target centred on the front wall.'],
      ['Footwork', 'Added timed direction changes for a speed boost, updated swing animations and moved stamina bars under player names.'],
      ['New look', 'Introduced character selection, cel shading and the 11–0 bagel title screen.'],
    ],
  },
];

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const aimingChoice = `<label class="setting">Rally aiming
  <select class="aim-mode"><option value="swipe">Swipe aiming</option><option value="precision">Precision aiming</option></select>
</label>`;
const characterChoice = `<div class="row character" role="group" aria-label="Player gender">
  <button class="card" data-character="male">Male</button>
  <button class="card" data-character="female">Female</button>
</div>`;

const icons = {
  play: 'M6 3l14 9-14 9z',
  create: 'M10 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8M3 21v-2c0-5 13-5 13 0v2M20 8v6m-3-3h6',
  join: 'M12 4h8v16h-8M2 12h13m-5-5 5 5-5 5',
  guide: 'M3 4h6l3 2 3-2h6v15h-6l-3 2-3-2H3zM12 6v15',
  feedback: 'M3 4h18v13H9l-6 4zM7 9h10m-10 4h6',
  log: 'M3 12a9 9 0 1 0 2-6L3 8M3 3v5h5M12 7v5l4 2',
  settings: 'M3 6h5m4 0h9M3 12h12m4 0h2M3 18h4m4 0h10M8 4h4v4H8zM15 10h4v4h-4zM7 16h4v4H7z',
  full: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  quit: 'M12 2v10M6 6a9 9 0 1 0 12 0',
};
const icon = (name: keyof typeof icons) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;

export class UI {
  screen: ScreenName | null = 'title';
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
  <section id="coach" class="hidden">
    <div><span id="coach-step"></span><strong id="coach-title"></strong></div>
    <p id="coach-tip"></p>
    <dl id="coach-options">
      <dt>Game speed <b id="coach-pace"></b></dt>
      <dd>100% is real time. Lower it to give yourself more time to move and aim.</dd>
      <dt>Ball prediction line <b id="coach-line"></b></dt>
      <dd>See where the ball will go. Turn it off to keep just the tracer behind the ball. Online, the host sets the line for both players.</dd>
      <dt>Bounce marker <b id="coach-bounce"></b></dt>
      <dd>The yellow ring shows where the ball will bounce. You can keep it on even with the line off.</dd>
    </dl>
    <i id="coach-progress"></i>
  </section>
  ${[0, 1].map(i => `<div class="player-tag" id="tag${i}">
    <span id="en${i}"></span><div class="track" id="et${i}"><i id="e${i}"></i></div>
  </div>`).join('')}
  <svg id="swipe-ring" class="hidden" viewBox="0 0 100 100" aria-hidden="true">
    <text x="50" y="118" text-anchor="middle">BOAST</text>
    <circle cx="50" cy="50" r="26" fill="none" stroke-width="3"/>
    ${['up', 'up-right', 'right', 'down-right', 'down', 'down-left', 'left', 'up-left'].map((dir, i) =>
      `<path data-direction="${dir}" transform="rotate(${45 * i} 50 50)" d="M39 21 50 2 61 21 50 17Z"/>`
    ).join('')}
  </svg>
  <div id="board">
    <div class="p p0"><span class="dot"></span><span class="name" id="n0"></span><span class="games" id="g0"></span><span class="pts" id="s0">0</span></div>
    <div class="p p1"><span class="dot"></span><span class="name" id="n1"></span><span class="games" id="g1"></span><span class="pts" id="s1">0</span></div>
    <div class="meta" id="meta"></div>
  </div>
  <div id="speed" class="hidden"><span>Last shot</span><b id="kmh">0</b> km/h</div>
  <div id="banner" style="opacity:0"></div>
  <div class="prompts">
    <div id="qte" class="hidden"><span id="qte-label"></span><div class="qbar"><i id="qte-zone"></i><b id="qte-mark"></b></div></div>
    <div id="hint"></div>
    <div id="legend">${LEGEND_KEYS}</div>
  </div>
</div>

<div class="screen" id="scr-title">
  <h1 aria-label="11-0 Bageled">
    <span class="score-logo" aria-hidden="true">
      <svg viewBox="0 0 310 214">
        <path fill="currentColor" d="M10 41L60 4H112L69 210H4L33 73L0 95ZM135 41L185 4H237L194 210H129L158 73L125 95Z"/>
        <path fill="var(--gold)" d="M230 88H310L300 133H220Z"/>
      </svg>
      <span id="bagel-zero"></span>
    </span>
    <span class="wordmark">Bageled</span>
  </h1>
  <div class="title-start">
    <small id="version">Version: ${version}</small>
    <button class="primary" data-go="menu">Press any key to start</button>
  </div>
</div>

<div class="screen hidden" id="scr-menu"><div class="panel">
  <div class="tag"><i aria-hidden="true"></i>Singles squash</div>
  <h1 class="title">BAG<span>E</span>LED</h1>
  <div class="menu">
    <button class="primary" data-go="setup">${icon('play')}Play vs AI</button>
    <button data-act="tutorial">${icon('guide')}Tutorial <small>Guided practice</small></button>
    <button data-act="create-room" class="online-only">${icon('create')}Create room <small>Online</small></button>
    <button data-go="join" class="online-only">${icon('join')}Join room <small>Online</small></button>
    <button data-go="howto">${icon('guide')}How to play</button>
    <button data-go="devlog">${icon('log')}Dev Log <small>v${version}</small></button>
  </div>
  <div class="tools">
    <button data-go="settings">${icon('settings')}Settings</button>
    <button data-act="fullscreen">${icon('full')}Fullscreen</button>
    <button data-act="feedback">${icon('feedback')}Feedback</button>
    <button data-act="quit">${icon('quit')}Quit</button>
  </div>
</div></div>

<div class="screen hidden" id="scr-devlog"><div class="panel">
  <header><h2>Dev Log</h2><button class="primary" data-go="menu">Back</button></header>
  ${devLog.map(entry => `<article>
    <h3>${entry.title}<small>${entry.date}</small></h3>
    <ul>${entry.changes.map(([label, detail]) => `<li><strong>${label}</strong> ${detail}</li>`).join('')}</ul>
  </article>`).join('')}
</div></div>

<div class="screen hidden" id="scr-setup"><div class="panel wide">
  <h2>New match</h2>
  <div class="cols">
    <div>
      <h3>Your player</h3>
      ${characterChoice}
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
      <small class="note">Harder hits cost accuracy. Faster legs reduce endurance. Even with full accuracy, timing matters when swiping.</small>
    </div>
    <div>
      <h3>Opponent</h3>
      <div class="row" id="diffs"></div>
      <h3>Match length</h3>
      <div class="row" id="lens">
        <button class="card" data-len="3"><b>Best of 3</b><small>First to 2 games</small></button>
        <button class="card" data-len="5"><b>Best of 5</b><small>First to 3 games</small></button>
      </div>
      ${aimingChoice}
      <small class="note swipe-guide">Hold left click and swipe, or hold RT/R2 and tilt the right stick. Release the mouse button or stick to hit. Left or right picks a rail. Swipe up to lob or down to drop. Down smashes overhead balls. For a boast, use right click instead of left click or tap RB on Xbox or Square on PlayStation while ready.</small>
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
    <span>hold <kbd>Shift</kbd></span><span>Shuffle to face the front wall, save stamina and line up a rail. Hold through contact for better accuracy. Lunge shots avoid the extra penalty.</span>
    <span>release <kbd>Shift</kbd></span><span>Shuffle in one direction, then release Shift and quickly change direction for a speed boost.</span>
    <span><kbd>Space</kbd></span><span>Lunge: if the ball is coming inside the faint outer ring, dash into the perfect hitting position. Let go of Space and you hit a rail, more accurately than usual, with no click needed. Press the left button during the lunge if you would rather aim the shot yourself</span>
    <span>Stand on the T</span><span>The only place endurance comes back, and only during a rally. A tired player runs slower</span>
  </div>
  <h3>Swipe aiming</h3>
  <p>Hold <kbd>Left click</kbd> to ready the racket. Swipe left or right for a rail, up for a lob or down for a drop. If you make contact overhead, a down swipe becomes a <b>powered smash</b>. Swipe diagonally to pick a side or straight down to stay in your lane.</p>
  <p>A green arrow shows your direction. No highlight means straight ahead. Release as the ring turns green, with the ball beside you and slightly ahead. Reaching, swinging early or letting it pass reduces accuracy.</p>
  <h3>Swipe boasts</h3>
  <p>To hit a side wall first, hold <kbd>Right click</kbd> to ready the racket, swipe and release right click to swing. On controller, hold RT/R2, tap Xbox <kbd>RB</kbd> or PlayStation <kbd>Square</kbd>, then tilt and release the right stick. The orange arrows and BOAST label confirm the modifier.</p>
  <div class="grid">
    <span>Left / right</span><span>Standard boast off that wall towards the opposite front corner.</span>
    <span>Up</span><span>High defensive boast to buy time to recover.</span>
    <span>Down</span><span>Low attacking boast towards the nick, even overhead. Mistiming it risks hitting the tin.</span>
    <span>Diagonal</span><span>Choose the first wall and height together. Up-left defends off the left wall.</span>
    <span>No sideways input</span><span>The nearer wall is selected at contact. No swipe gives a standard boast.</span>
  </div>
  <h3>Precision aiming</h3>
  <p>Every serve uses precision aiming. The target starts at the centre of the front wall. Aim above the service line and land in the opposite back quarter.</p>
  <div class="grid">
    <span>hold <kbd>Left click</kbd></span><span>Ready the racket. During rallies the aimpoint appears where your player is facing</span>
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
    <li>When serving, the yellow ring shows where the ball will land. Hold left click and press <kbd>Space</kbd> while the marker is in the green for a power serve. You get one try per serve.</li>
    <li>Ball prediction line previews serves and rallies. Toggle it in Settings or let the host set it for both players in the lobby. The tracer behind the ball stays on.</li>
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
  ${aimingChoice}
  <div class="setting"><span>Fullscreen</span><input type="checkbox" id="set-fullscreen"></div>
  <div class="setting"><span>Game speed<br><small style="opacity:.6">Slower gives you more time to aim and move</small></span>
    <select id="set-pace"><option value="1">100% (real time)</option><option value="0.85">85%</option><option value="0.7">70%</option><option value="0.55">55%</option></select></div>
  <div class="setting"><span>Aim sensitivity</span><input type="range" id="set-sens" min="0.3" max="2.5" step="0.1"></div>
  <div class="setting"><span>Volume</span><input type="range" id="set-volume" min="0" max="1" step="0.05"></div>
  <div class="setting"><span>Spoken marker calls</span><input type="checkbox" id="set-voice"></div>
  <label class="setting"><span>Ball prediction line<br><small id="prediction-note">Preview serves and rallies. The tracer stays on.</small></span><input type="checkbox" id="set-prediction"></label>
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
      ${characterChoice}
      <div class="setting"><span>Your name</span><input type="text" id="room-name" class="name" maxlength="14" autocomplete="off" spellcheck="false" placeholder="Player"></div>
      ${aimingChoice}
      <div class="duel">
        <div class="ends"><b>Accuracy</b><b>Strength</b></div>
        <input type="range" id="ostat-power" min="0" max="1" step="0.01">
      </div>
      <div class="duel">
        <div class="ends"><b>Endurance</b><b>Speed</b></div>
        <input type="range" id="ostat-legs" min="0" max="1" step="0.01">
      </div>
    </div>
    <div>
      <h3>Shared rules</h3>
      <label class="setting"><span>Ball prediction line<br><small id="room-prediction-note"></small></span><input type="checkbox" id="room-prediction"></label>
      <div id="room-hostonly">
      <h3>Match length</h3>
      <div class="row">
        <button class="card" data-len="3"><b>Best of 3</b><small>First to 2 games</small></button>
        <button class="card" data-len="5"><b>Best of 5</b><small>First to 3 games</small></button>
      </div>
      <small class="note">The host's game is the referee and sets the match length and game speed for both players.</small>
      </div>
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
    <button data-act="feedback">Feedback</button>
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
      if (t.dataset.character) {
        this.settings.female = t.dataset.character === 'female';
        this.save();
        this.syncSetup();
      }
      if (t.dataset.diff) { this.settings.difficulty = t.dataset.diff as Difficulty; this.save(); this.syncSetup(); }
      if (t.dataset.len) { this.settings.bestOf = Number(t.dataset.len) as 3 | 5; this.save(); this.syncSetup(); }
      switch (t.dataset.act) {
        case 'start': this.h.start(); break;
        case 'feedback': this.h.feedback(); break;
        case 'tutorial': this.h.tutorial(); break;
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

    const roomPrediction = el<HTMLInputElement>('room-prediction');
    roomPrediction.addEventListener('change', () => this.h.roomPrediction(roomPrediction.checked));
    const bind = (id: string, key: 'voice' | 'landing' | 'prediction' | 'shake' | 'rumble' | 'autoMove' | 'fullscreen'): void => {
      const c = el<HTMLInputElement>(id);
      c.addEventListener('change', () => { this.settings[key] = c.checked; this.save(); });
    };
    const num = (id: string, key: 'volume' | 'sensitivity' | 'pace'): void => {
      const c = el<HTMLInputElement>(id);
      c.addEventListener('input', () => { this.settings[key] = Number(c.value); this.save(); });
      c.addEventListener('change', () => { this.settings[key] = Number(c.value); this.save(); });
    };
    bind('set-voice', 'voice');
    bind('set-prediction', 'prediction');
    bind('set-landing', 'landing');
    bind('set-shake', 'shake');
    bind('set-rumble', 'rumble');
    bind('set-automove', 'autoMove');
    bind('set-fullscreen', 'fullscreen');
    num('set-volume', 'volume');
    num('set-sens', 'sensitivity');
    num('set-pace', 'pace');
    this.root.querySelectorAll<HTMLSelectElement>('.aim-mode').forEach(select => {
      select.addEventListener('change', () => {
        this.settings.aimMode = select.value === 'precision' ? 'precision' : 'swipe';
        this.syncSettings();
        this.save();
      });
    });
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
    this.root.querySelectorAll<HTMLSelectElement>('.aim-mode').forEach(select => { select.value = s.aimMode; });
    this.updateLegend(this.pad, this.padKind);
    el<HTMLInputElement>('set-voice').checked = s.voice;
    el<HTMLInputElement>('set-landing').checked = s.landing;
    const prediction = el<HTMLInputElement>('set-prediction');
    if (!prediction.disabled) prediction.checked = s.prediction;
    el<HTMLInputElement>('set-shake').checked = s.shake;
    el<HTMLInputElement>('set-rumble').checked = s.rumble;
    el<HTMLInputElement>('set-automove').checked = s.autoMove;
    el<HTMLInputElement>('set-fullscreen').checked = s.fullscreen;
    el<HTMLInputElement>('set-volume').value = String(s.volume);
    el<HTMLInputElement>('set-sens').value = String(s.sensitivity);
    el<HTMLSelectElement>('set-pace').value = String(s.pace);
  }

  private syncSetup(): void {
    this.root.querySelectorAll<HTMLElement>('[data-character]').forEach(b => {
      const selected = (b.dataset.character === 'female') === this.settings.female;
      b.classList.toggle('sel', selected);
      b.setAttribute('aria-pressed', String(selected));
    });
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
    if (name === 'devlog') el('scr-devlog').querySelector('.panel')!.scrollTop = 0;
  }

  servePrompts(serving: boolean): void {
    el('legend').classList.toggle('hidden', serving);
  }

  private lastCoach = '';

  coach(t: Tutorial | null, s?: Sim): void {
    const drill = !!t && !t.match;
    if (drill && s) this.hint(t.settings
      ? `<kbd>${this.pad ? PAD_NAMES[this.padKind].a : 'Enter'}</kbd> Start the Easy challenge`
      : t.status(s));
    const { pace, prediction, landing } = this.settings;
    const key = t && s ? [t.index, t.passed, t.points, s.phase, s.toPlay, this.pad, this.padKind, pace, prediction, landing].join('/') : '';
    if (key === this.lastCoach) return;
    this.lastCoach = key;
    el('hud').classList.toggle('drill', drill);
    el('coach').classList.toggle('hidden', !t);
    el('coach').classList.toggle('challenge', !!t?.match);
    el('coach').classList.toggle('options', !!t?.settings);
    el('coach').classList.toggle('success', drill && !!t?.passed);
    const restart = this.root.querySelector<HTMLElement>('[data-act="restart"]')!;
    const label = t ? 'Restart tutorial' : 'Restart match';
    if (restart.textContent !== label) restart.textContent = label;
    if (!t || !s) return;
    const write = (id: string, text: string) => {
      if (el(id).textContent !== text) el(id).textContent = text;
    };
    write('coach-step', t.match ? 'FINAL DRILL' : 'LESSON ' + (t.index + 1) + ' / ' + lessons.length);
    write('coach-title', t.match ? 'Easy  ·  ' + t.points + ' / 3 points' : t.lesson.title);
    if (t.settings) {
      write('coach-pace', Math.round(pace * 100) + '%');
      write('coach-line', prediction ? 'On' : 'Off');
      write('coach-bounce', landing ? 'On' : 'Off');
    }
    let tip = this.pad && t.lesson.padTip ? t.lesson.padTip : t.lesson.tip;
    if (t.match && s.phase === 'live') {
      tip = s.toPlay === 0
        ? 'Return before the second bounce. Press {let} to request a let if blocked.'
        : 'Clear your opponent’s path and move back to the T. Each rally is worth one point.';
    }
    const n = PAD_NAMES[this.padKind];
    const controls: Record<string, string> = this.pad ? {
      pause: n.menu, move: 'the left stick', forward: 'Push forward', left: 'left', right: 'push right',
      stepRight: 'the left stick', shuffle: n.lt, aim: n.rt, pointer: 'right stick',
      swipe: 'tilt the right stick', action: n.a, boast: n[BOAST_BUTTON[this.padKind]], drop: n.x, lob: n.b, let: n.y,
    } : {
      pause: 'Esc', move: 'WASD', forward: 'Hold W', left: 'A', right: 'press D', stepRight: 'D',
      shuffle: 'Shift', aim: 'left click', pointer: 'mouse', swipe: 'swipe',
      action: 'Space', drop: 'Q', lob: 'E', let: 'R',
    };
    write('coach-tip', tip.replace(/\{(\w+)\}/g, (_, key) => controls[key]));
    el('coach-progress').style.width = 100 * (t.index + (t.match ? t.points / 3 : +t.passed)) / lessons.length + '%';
  }

  /** Switch the on-screen prompts between keyboard/mouse and controller. */
  private updateLegend(pad: boolean, kind: PadKind): void {
    const swipe = '<kbd>W A S D</kbd> sprint &nbsp; <kbd>Shift</kbd> shuffle &nbsp; <kbd>Space</kbd> lunge &nbsp; <kbd>Hold left click</kbd> swipe, release to hit &nbsp; <kbd>← →</kbd> rail &nbsp; <kbd>↑</kbd> lob &nbsp; <kbd>↓</kbd> drop / smash &nbsp; <kbd>Right click</kbd> boast &nbsp; <kbd>R</kbd> let &nbsp; <kbd>Esc</kbd> pause';
    el('legend').innerHTML = pad ? legendPad(kind, this.settings.aimMode === 'swipe') : this.settings.aimMode === 'swipe' ? swipe : LEGEND_KEYS;
  }

  setDevice(pad: boolean, kind: PadKind = this.padKind): void {
    this.pad = pad;
    this.updateLegend(pad, kind);
    el('skip-key').textContent = pad ? PAD_NAMES[kind].a : 'Enter';
    if (kind !== this.padKind) {
      this.padKind = kind;
      el('howto-pad').innerHTML = howtoPad(kind);
    }
  }

  // ------------------------------------------------------------------ online

  /** Online play needs a server; without one the room buttons are not offered. */
  setOnlineAvailable(on: boolean): void {
    this.root.classList.toggle('no-online', !on);
  }

  /** An online match is in progress: it cannot be paused or restarted from one side. */
  setOnline(on: boolean, prediction = this.settings.prediction): void {
    this.root.classList.toggle('online', on);
    const toggle = el<HTMLInputElement>('set-prediction');
    toggle.disabled = on;
    toggle.checked = prediction;
    el('prediction-note').textContent = on ? 'Set by the host for both players in the lobby.' : 'Preview serves and rallies. The tracer stays on.';
    el('pause-title').textContent = on ? 'Menu' : 'Paused';
    el('pause-note').classList.toggle('hidden', !on);
  }

  room(v: RoomView): void {
    const prediction = el<HTMLInputElement>('room-prediction');
    prediction.disabled = !v.host;
    prediction.checked = v.prediction;
    el('room-prediction-note').textContent = v.host ? 'Applies to both players.' : 'Set by the host for both players.';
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

  syncRoomPrediction(enabled: boolean): void {
    el<HTMLInputElement>('room-prediction').checked = enabled;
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
    if (on) el('speed').classList.add('hidden');
  }

  playerTags(a: ScreenPoint, b: ScreenPoint, ball: ScreenPoint | null): void {
    const width = this.root.classList.contains('online') ? 104 : 86;
    let x0 = (1 + a.x) * innerWidth / 2, x1 = (1 + b.x) * innerWidth / 2;
    let y0 = (1 - a.y) * innerHeight / 2, y1 = (1 - b.y) * innerHeight / 2;
    // Stack the labels when players line up along the camera axis.
    if (Math.abs(x0 - x1) < width) {
      // Ease the lower tag away from the other player's head.
      const gap = Math.abs(x0 - x1);
      const shift = Math.sign(x0 - x1) * Math.max(0, Math.min(20, gap, width / 2 + 14 - gap,
        Math.abs(y0 - y1), 78 - Math.abs(y0 - y1)));
      if (y0 > y1) x0 += shift;
      else x1 -= shift;
      if (y0 < y1) y0 = Math.min(y0, y1 - 27);
      else y1 = Math.min(y1, y0 - 27);
    }
    const place = (tag: HTMLElement, x: number, y: number) => {
      tag.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%,-100%)`;
      // Keep the ball visible even when it passes right through a name.
      const overlaps = ball && Math.abs((1 + ball.x) * innerWidth / 2 - x) < width / 2 + 6
        && Math.abs((1 - ball.y) * innerHeight / 2 - (y - 12)) < 20;
      tag.style.opacity = overlaps ? '0.18' : '1';
    };
    place(el('tag0'), x0, y0);
    place(el('tag1'), x1, y1);
  }

  swipeRing(swipe: Swipe | null, pos: ScreenPoint | null, boast: boolean, ready: boolean): void {
    const ring = el('swipe-ring');
    ring.classList.toggle('hidden', !swipe || !pos);
    if (!swipe || !pos) return;
    ring.style.transform = `translate3d(${(1 + pos.x) * 50}vw,${(1 - pos.y) * 50}vh,0) translate(-50%,-50%)`;
    ring.classList.toggle('ready', ready);
    ring.classList.toggle('boast', boast);

    const vertical = swipe.shot === 'lob' ? 'up' : swipe.shot === 'drop' ? 'down' : '';
    const horizontal = swipe.lane < 0 ? 'left' : swipe.lane > 0 ? 'right' : '';
    const direction = [vertical, horizontal].filter(Boolean).join('-');
    if (ring.dataset.direction !== direction) {
      ring.dataset.direction = direction;
      ring.dataset.lane = String(swipe.lane);
      ring.dataset.shot = swipe.shot;
      ring.querySelectorAll('path').forEach(path => path.classList.toggle('selected', path.dataset.direction === direction));
    }
  }

  updateBoard(sim: Sim): void {
    for (const i of [0, 1] as const) {
      el('n' + i).textContent = sim.players[i].name;
      el('en' + i).textContent = this.root.classList.contains('online') ? sim.players[i].name : 'P' + (i + 1);
      el('s' + i).textContent = String(sim.score[i]);
      el('g' + i).textContent = `${sim.games[i]} ${sim.games[i] === 1 ? 'game' : 'games'}`;
      this.root.querySelector('.p' + i)!.classList.toggle('serving', sim.server === i && sim.phase !== 'matchOver');
    }
    this.enduranceShown = ['', ''];
    const hist = sim.gameHistory.map((g) => `${g[0]}–${g[1]}`).join('  ');
    const box = sim.serveBox === 'R' ? 'right' : 'left';
    el('meta').textContent = `Best of ${sim.bestOf} · ${box} box${hist ? ' · ' + hist : ''}`;
  }

  endurance(sim: Sim): void {
    for (const i of [0, 1] as const) {
      const p = sim.players[i];
      // the track is drawn to scale, so a bigger bar really is longer
      // only touch the page when the picture would change: this runs every frame
      const key = `${p.enduranceMax}|${Math.round((p.endurance / p.enduranceMax) * 500)}`;
      if (this.enduranceShown[i] === key) continue;
      this.enduranceShown[i] = key;
      el('et' + i).style.width = `${(p.enduranceMax / ENDURANCE_FULL) * 100}%`;
      const bar = el('e' + i);
      bar.style.width = `${(p.endurance / p.enduranceMax) * 100}%`;
      bar.className = p.endurance < 0.25 ? 'low' : '';
    }
  }

  /** The serve timing bar. pos and zone run 0..1 along the bar; null hides it. */
  private lastQteLabel = '';
  qte(q: { pos: number; zone: [number, number]; result: 'hit' | 'miss' | null } | null): void {
    const box = el('qte');
    box.classList.toggle('hidden', !q);
    if (!q) return;
    box.className = q.result ?? '';
    el('qte-zone').style.left = `${q.zone[0] * 100}%`;
    el('qte-zone').style.width = `${(q.zone[1] - q.zone[0]) * 100}%`;
    el('qte-mark').style.left = `${q.pos * 100}%`;
    const label = q.result === 'hit' ? 'Power serve!' : q.result === 'miss' ? 'Missed: normal serve' : `<kbd>${this.pad ? PAD_NAMES[this.padKind].a : 'Space'}</kbd> in the green for a power serve`;
    if (this.lastQteLabel !== label) {
      this.lastQteLabel = label;
      el('qte-label').innerHTML = label;
    }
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

  private lastHint = '';
  hint(html: string): void {
    if (this.lastHint === html) return;
    this.lastHint = html;
    el('hint').innerHTML = html;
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
    el('over-sub').textContent = sim.gameHistory.map((g) => `${g[0]}–${g[1]}`).join('   /   ');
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
