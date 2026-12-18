/**
 * Xbox-style controller reading. Pure: takes a snapshot of the pad and the previous state,
 * returns sticks with the deadzone removed, which buttons are held, and which went down or up
 * since last time. No DOM in here, so it can be tested with made-up snapshots.
 */

export type PadButton = 'a' | 'b' | 'x' | 'y' | 'lb' | 'rb' | 'lt' | 'rt' | 'view' | 'menu' | 'up' | 'down' | 'left' | 'right';

/** Button numbers in the browser's "standard" gamepad layout. */
const INDEX: Record<PadButton, number> = {
  a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, view: 8, menu: 9, up: 12, down: 13, left: 14, right: 15,
};
export const PAD_BUTTONS = Object.keys(INDEX) as PadButton[];

export interface PadSnapshot {
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
  axes: ReadonlyArray<number>;
}

export interface PadState {
  connected: boolean;
  held: Record<PadButton, boolean>;
  pressed: Set<PadButton>;
  released: Set<PadButton>;
  /** Left stick, -1..1, exactly 0 inside the deadzone. x: right is positive. y: down is positive. */
  lx: number; ly: number;
  /** Right stick, same convention. */
  rx: number; ry: number;
  /** Anything is being pressed or pushed right now. */
  active: boolean;
}

export const STICK_DEADZONE = 0.15;
/** A trigger counts as pulled above this... */
export const TRIGGER_ON = 0.5;
/** ...and stays pulled until it drops below this, so a half-held trigger cannot flutter. */
export const TRIGGER_OFF = 0.3;

export function emptyPad(): PadState {
  const held = {} as Record<PadButton, boolean>;
  for (const b of PAD_BUTTONS) held[b] = false;
  return { connected: false, held, pressed: new Set(), released: new Set(), lx: 0, ly: 0, rx: 0, ry: 0, active: false };
}

/** Round deadzone: nothing inside it, then a smooth ramp from 0 at its edge to 1 at full push. */
export function stick(x: number, y: number, dead = STICK_DEADZONE): { x: number; y: number } {
  const m = Math.hypot(x, y);
  if (!(m > dead)) return { x: 0, y: 0 };
  const k = Math.min(1, (m - dead) / (1 - dead)) / m;
  return { x: x * k, y: y * k };
}

export function readPad(snap: PadSnapshot | null | undefined, prev: PadState): PadState {
  const s = emptyPad();
  if (!snap) {
    // the pad has gone: everything that was held is let go
    for (const b of PAD_BUTTONS) if (prev.held[b]) s.released.add(b);
    return s;
  }
  s.connected = true;
  for (const b of PAD_BUTTONS) {
    const btn = snap.buttons[INDEX[b]];
    let down = false;
    if (btn) {
      if (b === 'lt' || b === 'rt') {
        // some pads only report pressed, not how far: treat that as a full pull
        const v = Math.max(btn.value || 0, btn.pressed && !(btn.value > 0) ? 1 : 0);
        down = prev.held[b] ? v > TRIGGER_OFF : v > TRIGGER_ON;
      } else {
        down = btn.pressed;
      }
    }
    s.held[b] = down;
    if (down && !prev.held[b]) s.pressed.add(b);
    if (!down && prev.held[b]) s.released.add(b);
    if (down) s.active = true;
  }
  const l = stick(snap.axes[0] ?? 0, snap.axes[1] ?? 0);
  const r = stick(snap.axes[2] ?? 0, snap.axes[3] ?? 0);
  s.lx = l.x; s.ly = l.y; s.rx = r.x; s.ry = r.y;
  if (l.x || l.y || r.x || r.y) s.active = true;
  return s;
}

export type PadKind = 'xbox' | 'ps';
export const BOAST_BUTTON = { xbox: 'rb', ps: 'x' } as const;

/** PlayStation pads (DualShock, DualSense) announce themselves as Sony (USB vendor 054c) or "Wireless Controller". */
export function padKind(id: string | null | undefined): PadKind {
  return /054c|sony|playstation|dualsense|dualshock|^wireless controller/i.test(id ?? '') ? 'ps' : 'xbox';
}

/** What each button is called on the pad itself. The positions, and so the binds, are the same on both. */
export const PAD_NAMES: Record<PadKind, { a: string; b: string; x: string; y: string; lb: string; rb: string; lt: string; rt: string; menu: string; view: string }> = {
  xbox: { a: 'A', b: 'B', x: 'X', y: 'Y', lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT', menu: 'Menu', view: 'View' },
  ps: { a: '✕', b: '○', x: '☐', y: '△', lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2', menu: 'Options', view: 'Share' },
};

/**
 * The controller to use: the first connected one with the standard layout. Anything else (a
 * steering wheel, a flight stick, a pad the browser does not recognise) is left alone: its buttons
 * would be in the wrong places and an axis resting off-centre would steer the player.
 */
export function pickPad<T extends { connected: boolean; mapping: string }>(pads: ReadonlyArray<T | null>): T | null {
  for (const p of pads) if (p && p.connected && p.mapping === 'standard') return p;
  return null;
}
