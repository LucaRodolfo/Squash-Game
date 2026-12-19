/** Keep the outgoing frame on screen until a camera cut is completely covered. */
export class PointFade {
  private level = 0;
  private cut: 'enter' | 'endReplay' | null = null;

  get opacity(): number { return this.level ** 2 * (3 - 2 * this.level); }

  enter(): void { this.cut = 'enter'; }
  endReplay(): void { this.cut = 'endReplay'; }

  reset(): void {
    this.cut = null;
    this.level = 0;
  }

  step(dt: number, inBreak: boolean, returning: boolean): 'hold' | 'draw' | 'finishReplay' {
    // An online serve always takes priority over an unfinished transition.
    if (!inBreak) this.cut = null;
    if (this.cut || returning) {
      this.level = Math.min(1, this.level + dt / 0.14);
      if (this.cut && this.level < 1) return 'hold';
      const finish = this.cut === 'endReplay';
      this.cut = null;
      return finish ? 'finishReplay' : 'draw';
    }
    this.level = Math.max(0, this.level - dt / 0.16);
    return 'draw';
  }
}
