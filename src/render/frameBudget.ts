// Measure groups of real gameplay frames. A lone shader compile or tab switch
// should not soften a whole match. Recover slowly to avoid oscillating.
export class FrameBudget {
  minimum = .5;
  scale = 1;
  private average = 0;
  private elapsed = 0;
  private frames = 0;
  private slow = 0;
  private stable = 0;
  private cooldown = 0;
  private recoveryDelay = 5;

  sample(dt: number): boolean {
    if (dt <= 0 || dt > 0.25) return false;
    if (this.cooldown > 0) { this.cooldown -= dt; return false; }
    // Exponential rolling average, with an independent majority check below.
    this.average += (dt - this.average) * (this.average ? .15 : 1);
    this.frames++;
    this.elapsed += dt;
    if (dt > 0.0185) this.slow++;
    if (this.frames < 5 || this.elapsed < 0.28) return false;
    const sustained = this.average > .0185 && this.slow >= this.frames * 0.55;
    const average = this.average;
    this.stable = average < 0.0178 && this.slow <= 1 ? this.stable + this.elapsed : 0;
    this.elapsed = this.frames = this.slow = 0;
    if (sustained && this.scale > this.minimum) {
      this.scale = Math.max(this.minimum, this.scale * (average > 0.036 ? 0.75 : 0.88));
      this.cooldown = 0.3;
    } else if (this.scale < 1 && this.stable >= this.recoveryDelay) {
      this.scale = Math.min(1, this.scale + 0.08);
      this.cooldown = 0.6;
      this.recoveryDelay = Math.min(20, this.recoveryDelay + 3);
    } else return false;
    this.stable = 0;
    return true;
  }
}
