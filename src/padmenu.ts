import { PadState } from './gamepad';

/**
 * Lets a controller work the menus: D-pad or left stick steps through the buttons and sliders of
 * whichever screen is showing, A presses, left/right changes a slider or a drop-down.
 */
export class PadMenu {
  private cur: HTMLElement | null = null;
  private dir = '';
  private wait = 0;

  constructor(private root: HTMLElement) {}

  private items(): HTMLElement[] {
    return Array.from(this.root.querySelectorAll<HTMLElement>('.screen:not(.hidden) button, .screen:not(.hidden) input, .screen:not(.hidden) select'))
      // not the ones that are hidden (online play where there is no server) or switched off
      .filter((e) => e.getClientRects().length > 0 && !(e as HTMLButtonElement).disabled);
  }

  /** The highlighted control, falling back to the screen's main button when the screen changed. */
  private current(items: HTMLElement[]): HTMLElement | null {
    if (this.cur && items.includes(this.cur)) return this.cur;
    return items.find((i) => i.classList.contains('primary')) ?? items[0] ?? null;
  }

  private mark(e: HTMLElement | null): void {
    const changed = this.cur !== e;
    if (this.cur && changed) this.cur.classList.remove('padfocus');
    this.cur = e;
    if (e) {
      e.classList.add('padfocus');
      // only when the highlight moves, or it would fight the scrolling
      if (changed) e.scrollIntoView({ block: 'nearest' });
    }
  }

  /** Show the highlight without acting on anything. */
  highlight(): void {
    this.mark(this.current(this.items()));
  }

  /** Remove the highlight (the mouse or keyboard has taken over). */
  clear(): void {
    if (this.cur) this.cur.classList.remove('padfocus');
    this.cur = null;
    this.dir = '';
  }

  private step(items: HTMLElement[], by: number): void {
    const c = this.current(items);
    if (!c) return;
    const i = items.indexOf(c);
    this.mark(items[(i + by + items.length) % items.length]);
  }

  private adjust(e: HTMLElement, by: number): boolean {
    if (e instanceof HTMLInputElement && e.type === 'range') {
      const min = Number(e.min || 0), max = Number(e.max || 100);
      const stepSize = Math.max(Number(e.step) || 0, (max - min) / 20);
      e.value = String(Math.min(max, Math.max(min, Number(e.value) + by * stepSize)));
    } else if (e instanceof HTMLSelectElement) {
      const n = Math.min(e.options.length - 1, Math.max(0, e.selectedIndex + by));
      if (n === e.selectedIndex) return true;
      e.selectedIndex = n;
    } else {
      return false;
    }
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  private move(dir: string): void {
    const items = this.items();
    if (!items.length) return;
    // a screen with a single button (How to play): up and down scroll the text instead
    if (items.length === 1 && (dir === 'up' || dir === 'down')) { this.scroll(dir === 'up' ? -90 : 90); return; }
    if (dir === 'up') this.step(items, -1);
    else if (dir === 'down') this.step(items, 1);
    else {
      const by = dir === 'left' ? -1 : 1;
      const c = this.current(items);
      if (c && this.adjust(c, by)) this.mark(c);
      else this.step(items, by);
    }
  }

  private scroll(px: number): void {
    const panel = this.root.querySelector<HTMLElement>('.screen:not(.hidden) .panel');
    if (panel) panel.scrollTop += px;
  }

  /** Call every frame while a menu screen is showing. */
  update(p: PadState, dt: number): void {
    const items = this.items();
    this.mark(this.current(items));

    let dir = '';
    if (p.held.up || p.ly < -0.5) dir = 'up';
    else if (p.held.down || p.ly > 0.5) dir = 'down';
    else if (p.held.left || p.lx < -0.5) dir = 'left';
    else if (p.held.right || p.lx > 0.5) dir = 'right';
    if (dir !== this.dir) {
      this.dir = dir;
      this.wait = 0.4; // pause before a held direction starts repeating
      if (dir) this.move(dir);
    } else if (dir) {
      this.wait -= dt;
      if (this.wait <= 0) { this.wait = 0.11; this.move(dir); }
    }

    // the right stick scrolls a screen that is taller than the window
    if (p.ry !== 0) this.scroll(p.ry * 900 * dt);

    if (p.pressed.has('a') && this.cur) this.cur.click();
  }
}
