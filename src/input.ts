import { PadKind, PadState, emptyPad, padKind, pickPad, readPad } from './gamepad';

export type Device = 'keys' | 'pad';

export interface InputEvents {
  /** The device in use changed (keyboard/mouse or controller), or the controller's family did. */
  device(device: Device, kind: PadKind): void;
  /** A controller appeared or went away. wasInUse: it was the device being played with. */
  padConnection(connected: boolean, kind: PadKind, wasInUse: boolean): void;
}

/**
 * One place for every input device. Holds which keys are down, reads the controller once a frame,
 * and remembers which device was used last so the on-screen prompts can follow it. What the
 * inputs *do* in the game is decided by the caller.
 */
export class InputManager {
  /** Codes of the keyboard keys that are down right now. */
  readonly keys = new Set<string>();
  /** The controller as of the last poll(): held buttons, this frame's presses and releases, sticks. */
  pad: PadState = emptyPad();
  /** Whichever was touched last. */
  device: Device = 'keys';
  padKind: PadKind = 'xbox';
  /** Set false to turn vibration off. */
  rumbleEnabled = true;
  /** True only on the frame the controller took over from the keyboard and mouse. */
  padJustTookOver = false;
  private raw: Gamepad | null = null;

  constructor(private on: InputEvents) {
    window.addEventListener('keydown', (e) => { if (e.target instanceof Element && e.target.closest('dialog')) return; if (!e.repeat) { this.keys.add(e.code); this.useKeys(); } });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('mousedown', () => this.useKeys());
    document.addEventListener('mousemove', e => {
      if (Math.hypot(e.movementX, e.movementY) >= 3) this.useKeys();
    });
  }

  get usingPad(): boolean { return this.device === 'pad'; }

  private useKeys(): void {
    if (this.device === 'keys') return;
    this.device = 'keys';
    this.on.device('keys', this.padKind);
  }

  /**
   * Read the controller. Call once at the top of every frame. Browsers only reveal a controller
   * after a button on it has been pressed, so "connected" here means "woken up".
   */
  poll(): void {
    let snap: Gamepad | null = null;
    try { snap = pickPad(navigator.getGamepads()); } catch { /* no controller support in this browser */ }
    this.raw = snap;
    this.padJustTookOver = false;
    const was = this.pad.connected;
    const kindBefore = this.padKind;
    if (snap) this.padKind = padKind(snap.id);
    const prev = this.pad;
    this.pad = readPad(snap, prev);

    if (!this.pad.connected) {
      if (was) {
        const inUse = this.device === 'pad';
        this.device = 'keys';
        this.on.padConnection(false, this.padKind, inUse);
        if (inUse) this.on.device('keys', this.padKind);
      }
      return;
    }
    if (!was) this.on.padConnection(true, this.padKind, false);
    // A held trigger or a drifting stick must not reclaim the prompts after a mouse click.
    const { lx, ly, rx, ry, pressed } = this.pad;
    const moved = (Math.hypot(lx, ly) > 0.08 && Math.hypot(lx - prev.lx, ly - prev.ly) > 0.025)
      || (Math.hypot(rx, ry) > 0.08 && Math.hypot(rx - prev.rx, ry - prev.ry) > 0.025);
    if ((pressed.size || moved) && this.device !== 'pad') {
      this.device = 'pad';
      this.padJustTookOver = true;
      this.on.device('pad', this.padKind);
    } else if (this.device === 'pad' && this.padKind !== kindBefore) {
      this.on.device('pad', this.padKind);
    }
  }

  // ---- what is held, whichever device it is held on
  /** Shift, or the left trigger. */
  shuffleHeld(): boolean { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.pad.held.lt; }
  /** Space, or A / Cross. */
  lungeHeld(): boolean { return this.keys.has('Space') || this.pad.held.a; }
  /** Q, or X / Square. */
  dropHeld(): boolean { return this.keys.has('KeyQ') || this.pad.held.x; }
  /** E, or B / Circle. */
  lobHeld(): boolean { return this.keys.has('KeyE') || this.pad.held.b; }

  /** Movement, x right and z towards the back wall. WASD, plus the left stick (analogue) and D-pad. */
  move(): { x: number; z: number } {
    const k = this.keys, p = this.pad;
    return {
      x: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + p.lx + (p.held.right ? 1 : 0) - (p.held.left ? 1 : 0),
      z: (k.has('KeyS') ? 1 : 0) - (k.has('KeyW') ? 1 : 0) + p.ly + (p.held.down ? 1 : 0) - (p.held.up ? 1 : 0),
    };
  }

  /**
   * A short buzz. strength 0..1. Does nothing where the browser or the pad has no vibration
   * (Firefox, Safari, many third-party pads), and never throws.
   */
  rumble(strength: number, ms: number): void {
    if (!this.rumbleEnabled || this.device !== 'pad' || !this.raw) return;
    const s = Math.min(1, Math.max(0, strength));
    try {
      const act = (this.raw as Gamepad & { vibrationActuator?: { playEffect?: (type: string, params: object) => Promise<unknown> | void } }).vibrationActuator;
      if (!act || typeof act.playEffect !== 'function') return;
      const r = act.playEffect('dual-rumble', { startDelay: 0, duration: ms, weakMagnitude: 0.15 + 0.45 * s, strongMagnitude: 0.5 * s * s });
      if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
    } catch { /* vibration is optional */ }
  }
}
