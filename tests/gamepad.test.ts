import { describe, expect, it } from 'vitest';
import { PAD_NAMES, PadSnapshot, STICK_DEADZONE, emptyPad, padKind, pickPad, readPad, stick } from '../src/gamepad';

/** A made-up controller: named buttons with values, and the four stick axes. */
const snap = (buttons: Record<number, number> = {}, axes: number[] = [0, 0, 0, 0]): PadSnapshot => ({
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (buttons[i] ?? 0) > 0.5, value: buttons[i] ?? 0 })),
  axes,
});
const A = 0, B = 1, X = 2, LT = 6, RT = 7;

describe('controller reading', () => {
  it('reports nothing for a resting pad', () => {
    const s = readPad(snap(), emptyPad());
    expect(s.connected).toBe(true);
    expect(s.active).toBe(false);
    expect(s.pressed.size).toBe(0);
    expect([s.lx, s.ly, s.rx, s.ry]).toEqual([0, 0, 0, 0]);
  });

  it('gives press and release edges once each', () => {
    let s = readPad(snap({ [A]: 1 }), emptyPad());
    expect(s.pressed.has('a')).toBe(true);
    expect(s.held.a).toBe(true);
    s = readPad(snap({ [A]: 1 }), s);
    expect(s.pressed.has('a')).toBe(false);
    expect(s.held.a).toBe(true);
    s = readPad(snap(), s);
    expect(s.released.has('a')).toBe(true);
    expect(s.held.a).toBe(false);
  });

  it('maps X and B separately', () => {
    const s = readPad(snap({ [X]: 1 }), emptyPad());
    expect(s.held.x).toBe(true);
    expect(s.held.b).toBe(false);
    expect(readPad(snap({ [B]: 1 }), emptyPad()).held.b).toBe(true);
  });

  it('triggers pull past half way and hold until nearly let go', () => {
    let s = readPad(snap({ [RT]: 0.4 }), emptyPad());
    expect(s.held.rt).toBe(false);
    s = readPad(snap({ [RT]: 0.6 }), s);
    expect(s.pressed.has('rt')).toBe(true);
    s = readPad(snap({ [RT]: 0.4 }), s); // eased off a little: still held
    expect(s.held.rt).toBe(true);
    expect(s.released.has('rt')).toBe(false);
    s = readPad(snap({ [RT]: 0.2 }), s);
    expect(s.released.has('rt')).toBe(true);
    expect(readPad(snap({ [LT]: 1 }), emptyPad()).held.lt).toBe(true);
  });

  it('treats a trigger that only reports pressed as fully pulled', () => {
    const p = snap();
    (p.buttons as { pressed: boolean; value: number }[])[RT] = { pressed: true, value: 0 };
    expect(readPad(p, emptyPad()).held.rt).toBe(true);
  });

  it('ignores stick drift inside the deadzone and ramps smoothly outside it', () => {
    expect(stick(STICK_DEADZONE * 0.9, 0)).toEqual({ x: 0, y: 0 });
    expect(stick(1, 0).x).toBeCloseTo(1);
    const just = stick(STICK_DEADZONE + 0.01, 0).x;
    expect(just).toBeGreaterThan(0);
    expect(just).toBeLessThan(0.05);
    // a corner push is not faster than a straight one
    const d = stick(1, 1);
    expect(Math.hypot(d.x, d.y)).toBeCloseTo(1);
    const s = readPad(snap({}, [0.05, -0.05, -0.8, 0]), emptyPad());
    expect(s.lx).toBe(0);
    expect(s.rx).toBeLessThan(-0.6);
    expect(s.active).toBe(true);
  });

  it('releases everything when the pad disappears', () => {
    const held = readPad(snap({ [RT]: 1, [A]: 1 }), emptyPad());
    const gone = readPad(null, held);
    expect(gone.connected).toBe(false);
    expect(gone.released.has('rt')).toBe(true);
    expect(gone.released.has('a')).toBe(true);
    expect(gone.held.rt).toBe(false);
  });

  it('tells PlayStation pads from Xbox ones by their id', () => {
    expect(padKind('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox');
    expect(padKind('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBe('xbox');
    expect(padKind('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)')).toBe('ps');
    expect(padKind('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('ps');
    expect(padKind('Wireless Controller')).toBe('ps');
    expect(padKind('')).toBe('xbox');
    expect(PAD_NAMES.ps.a).toBe('✕');
    expect(PAD_NAMES.ps.rt).toBe('R2');
  });

  it('picks a connected pad with the standard layout only', () => {
    const odd = { connected: true, mapping: '' };
    const std = { connected: true, mapping: 'standard' };
    expect(pickPad([null, odd, std])).toBe(std);
    expect(pickPad([null, odd])).toBe(null);
    expect(pickPad([null, { connected: false, mapping: 'standard' }])).toBe(null);
  });
});
