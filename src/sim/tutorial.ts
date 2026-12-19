import { DT } from './constants';
import { newFlags } from './rules';
import { emptyInput, Input, Sim, SimEvent, T_SPOT } from './sim';
import type { ShotType } from './shots';
import type { Boast, Lane } from './swipe';

interface Lesson {
  id: string;
  title: string;
  tip: string;
  padTip?: string;
  shot?: ShotType;
  lane?: Lane;
  boast?: Boast;
  serve?: boolean;
}

export const lessons: Lesson[] = [
  { id: 'run', title: 'Find your feet', tip: 'You are P1. Move with {move}. {forward} to sprint. Watch the stamina bar under your name. It refills at the start of each game.' },
  { id: 'shuffle', title: 'Save stamina', tip: 'Hold {shuffle} and {left} to shuffle left. Shuffling saves stamina. Keep holding {shuffle} through contact for better accuracy.' },
  { id: 'cut', title: 'Push off', tip: 'Shuffle with {shuffle} + {left}. Release both and quickly {right}. Gold sparks at your feet mean you got the speed boost.' },
  { id: 'recover', title: 'Recover on the T', tip: 'Move into the gold circle and stop for a second. Rest or shuffle here to regain stamina. A perfect rally shot without a lunge restores a quarter segment.' },
  { id: 'straight', title: 'Straight volley', padTip: 'Hold {aim} for a feed. Leave the right stick centred. Release {aim} on green to volley straight. Pull {aim} again for each shot.', tip: 'Hold {aim} for a feed. Keep the {pointer} still. Release when the ring turns green to hit before the bounce. That’s a volley.', shot: 'drive', lane: 0 },
  { id: 'bounce', title: 'Move to the ball', padTip: 'Hold {aim} and step right with the left stick. Keep the right stick centred and release {aim} on green after one bounce.', tip: 'Hold {aim}. As the feed starts, take a step right using {stepRight}. Release on green after one bounce. A second bounce loses the point.', shot: 'drive', lane: 0 },
  { id: 'left', title: 'Left rail', padTip: 'Hold {aim} and tilt the right stick left. Keep it tilted until the ring turns green, then let the stick spring back to swing.', tip: 'Hold {aim} and {swipe} left. The green arrow picks your lane. Release on green to send the ball down the left wall.', shot: 'drive', lane: -1 },
  { id: 'right', title: 'Right rail', padTip: 'Hold {aim} and tilt the right stick right. Release the stick on green for a right rail. Releasing {aim} first cancels the shot.', tip: 'Hold {aim} and {swipe} right. Keep it level. Release on green to drive down the right wall.', shot: 'drive', lane: 1 },
  { id: 'drop', title: 'Drop shot', padTip: 'Hold {aim} and tilt the right stick down. Release the stick on green to land short near the front wall.', tip: 'Hold {aim} and {swipe} down. Release on green to land short near the front wall. Use this when your opponent is deep.', shot: 'drop', lane: 0 },
  { id: 'lob', title: 'Lob', padTip: 'Hold {aim} and tilt the right stick up. Release the stick on green to send the ball high and deep.', tip: 'Hold {aim} and {swipe} up. Release on green to send the ball high and deep, buying time to recover.', shot: 'lob', lane: 0 },
  { id: 'corner', title: 'Left corner drop', padTip: 'Hold {aim} and tilt the right stick down-left. Release the stick on green. Down-right targets the other corner.', tip: 'Hold {aim} and {swipe} diagonally down-left. Release on green. Down-right targets the other corner.', shot: 'drop', lane: -1 },
  { id: 'deep', title: 'Right corner lob', padTip: 'Hold {aim} and tilt the right stick up-right. Release the stick on green for a deep right lob.', tip: 'Hold {aim} and {swipe} diagonally up-right. Release on green. Up-left sends it deep on the other side.', shot: 'lob', lane: 1 },
  { id: 'smash', title: 'Overhead smash', padTip: 'Hold {aim} and tilt the right stick down. Release the stick on green while the ball is above your head. Below 1.9 m this becomes a drop.', tip: 'Hold {aim} and {swipe} down. Release on green while the ball is above your head. Below 1.9 m this becomes a drop.', shot: 'smash' },
  { id: 'bank', title: 'Standard boast', padTip: 'Hold {aim}, tap {boast} for orange arrows, then tilt the right stick left. Release the stick on green to hit the left wall first.', tip: 'Hold right click to ready a boast. Swipe left and release right click on green to hit the left wall first. No swipe picks the nearer wall.', shot: 'boast', lane: -1, boast: 'standard' },
  { id: 'defend', title: 'Defensive boast', padTip: 'Hold {aim}, tap {boast} and tilt the right stick up. Release the stick on green for a high boast off the nearer wall.', tip: 'Hold right click and swipe up. Release right click on green for a high boast off the nearer wall. Use the extra time to recover.', shot: 'boast', lane: 0, boast: 'defensive' },
  { id: 'attack', title: 'Attacking boast', padTip: 'Hold {aim}, tap {boast} and tilt the right stick down-right. Release the stick on green for a low boast off the right wall.', tip: 'Hold right click and swipe down-right. Release right click on green to bank low off the right wall. Time it carefully to clear the tin.', shot: 'boast', lane: 1, boast: 'attacking' },
  { id: 'lunge', title: 'Reach a wide ball', tip: 'Tap {action} to lunge. Let go to hit automatically. A lunge costs one full segment and avoids the shuffle penalty. Your accuracy still matters.' },
  { id: 'precision', title: 'Precision drive', padTip: 'Hold {aim}. Tilt the right stick to steer above the tin. Ease the stick back to slow the target. Release the stick on green to hit.', tip: 'Hold {aim} and move the {pointer} to steer the target. Aim above the low red tin and below the top line. Release on green.', shot: 'drive' },
  { id: 'soft', title: 'Precision drop', padTip: 'Hold {aim}, tap {drop} and steer the right stick just above the tin. Release the stick on green for a soft return.', tip: 'Hold {aim} and aim a little above the lowest red line. Hold {drop} as you release on green for a soft return.', shot: 'drop' },
  { id: 'lift', title: 'Precision lob', padTip: 'Hold {aim}, tap {lob} and tilt the right stick up to aim below the top line. Release the stick on green.', tip: 'Hold {aim} and aim high on the front wall, below the top line. Hold {lob} as you release on green.', shot: 'lob' },
  { id: 'boast', title: 'Precision boast', padTip: 'Hold {aim}. Tilt the right stick right until the dot reaches the side wall near the front corner. Release the stick on green.', tip: 'Hold {aim}. Move the {pointer} right until the dot reaches the right wall near the front corner. Release on green to bank it onto the front wall.', shot: 'boast' },
  { id: 'serve', title: 'Precision serve', padTip: 'Keep a foot in the blue box. Hold {aim} and release it without tilting for a centred serve. To aim, tilt and release the right stick.', tip: 'Keep a foot in the blue box. Hold {aim} and release at centre. Clear the service line and land in the opposite back quarter.', serve: true, shot: 'drive' },
  { id: 'short', title: 'Short serve', padTip: 'Hold {aim}, tap {drop} and release {aim} without moving the right stick for a short serve.', tip: 'Hold {aim}. Keep the target centred and hold {drop} as you release for a shorter serve.', serve: true, shot: 'drop' },
  { id: 'high', title: 'Lob serve', padTip: 'Hold {aim}, tap {lob} and release {aim} without moving the right stick to serve underarm.', tip: 'Hold {aim} and keep the target centred. Hold {lob} as you release to serve underarm.', serve: true, shot: 'lob' },
  { id: 'power', title: 'Power serve', tip: 'Hold {aim}. Tap {action} as the marker crosses green, then release {aim}. Keep the target centred.', serve: true, shot: 'drive' },
  { id: 'settings', title: 'Match settings', tip: 'Press {pause} and choose Settings to change these before you face Easy.' },
  { id: 'match', title: 'Earn three points', tip: 'Win three rallies against Easy. A lost rally won’t reset your progress.' },
];

export class Tutorial {
  index = 0;
  private earned = 0;
  get points(): number { return this.earned; }

  recordPoint(winner: 0 | 1 | null): void {
    if (this.match && winner === 0 && !this.complete) this.earned++;
  }
  get lesson(): Lesson { return lessons[this.index]; }
  get match(): boolean { return this.lesson.id === 'match'; }
  get settings(): boolean { return this.lesson.id === 'settings'; }
  get movement(): boolean { return !this.match && !this.lesson.shot && this.lesson.id !== 'lunge'; }
  get swipe(): boolean { return this.lesson.lane !== undefined || this.lesson.id === 'smash'; }
  get complete(): boolean { return this.points >= 3; }
  feedback = '';
  passed = false;
  next = false;
  private timer = 0;
  private fed = false;
  private hit = false;
  private lunged = false;
  private sideWall = false;
  private correct = false;
  private recovery = 0;
  private bounced = false;

  /** Each attempt starts with a fresh simulation. Only lesson progress survives. */
  setup(s: Sim): void {
    if (this.passed) this.index++;
    this.passed = this.next = this.fed = this.hit = this.lunged = this.sideWall = this.correct = false;
    this.feedback = '';
    this.bounced = false;
    this.recovery = this.timer = 0;
    s.startMatch(0);
    if (this.match) return;
    s.soloPractice = true;
    const p = s.players[0];
    p.sigma = 0;
    s.drainEvents();
    if (this.lesson.serve) return;
    s.phase = 'live';
    s.flags = { ...newFlags(), reachedFront: true };
    s.lastHitter = 1;
    p.face = 0;
    p.x = this.lesson.id === 'recover' ? -1.9 : 0;
    p.z = this.lesson.id === 'run' ? 8 : T_SPOT.z;
    if (this.movement) p.endurance = p.enduranceMax * 0.55;
    const high = this.lesson.id === 'smash';
    const wide = this.lesson.id === 'bounce';
    s.ball.p = { x: wide ? 1.95 : this.lesson.id === 'lunge' ? 1.65 : 0.72, y: wide ? 1 : high ? 1.25 : 1.65, z: 1 };
    s.ball.v = { x: 0, y: wide ? 0 : high ? 4.45 : 1.7, z: high ? 9 : 7.6 };
    s.ball.resting = false;
  }

  pace(s: Sim): number {
    if (this.feedback || this.movement || this.lesson.serve || !this.fed || this.hit) return 1;
    return s.ball.p.z > 4.5 ? 0.24 : 0.52;
  }

  private result(ok: boolean, message: string): void {
    this.passed = ok;
    this.feedback = message;
    this.timer = ok ? 1.25 : 1.8;
  }

  step(s: Sim, h: Input): SimEvent[] {
    if (this.settings) {
      if (h.skip) this.passed = this.next = true;
      return [];
    }
    if (this.feedback) {
      if (this.movement) s.practiceMovement(h);
      if ((this.timer -= DT) <= 0) this.next = true;
      return [];
    }
    const p = s.players[0], id = this.lesson.id;
    if (this.movement) {
      s.practiceMovement(h);
      if (id === 'run' && p.z < 6.6 && !h.shuffle && p.vz < -1) this.result(true, 'Sprint complete. Running spends stamina.');
      if (id === 'shuffle' && h.shuffle && p.vx < -0.8 && p.x < -0.7) this.result(true, 'Good shuffle. Your stamina is safe.');
      if (id === 'cut' && p.cut > 0) this.result(true, 'Timed boost! Give it a moment before the next one.');
      if (id === 'recover') {
        if (p.endurance > p.enduranceMax * 0.55 + 0.025) this.result(true, 'Stamina restored. Return to the T between shots.');
        this.recovery = Math.max(0, (p.endurance - p.enduranceMax * 0.55) / 0.025);
      }
      return [];
    }

    if (!this.lesson.serve && !this.fed) {
      p.ready = h.ready;
      p.aimTarget = h.target;
      if (id === 'lunge' ? !h.lunge : !h.ready) {
        if (this.timer > 0 && h.swing) this.result(false, 'Keep holding until the ball arrives and the ring turns green.');
        else this.timer = 0;
        return [];
      }
      // Leave time to choose a direction before the ball starts moving.
      this.timer += DT;
      if (id !== 'lunge' && this.timer < (this.swipe ? 0.35 : 0.9)) return [];
      this.fed = s.ballVisible = true;
    }
    if (!this.hit && s.flags.bounces === 1) this.bounced = true;
    s.step([h, emptyInput()]);
    const events = s.drainEvents();
    for (const e of events) {
      if (e.type === 'lunge') this.lunged = true;
      if (e.type === 'hit' && e.player === 0) {
        this.hit = true;
        if (this.lesson.serve) this.correct = id === 'power' ? e.delivery === 'power'
          : id === 'short' ? e.delivery === 'short' : id === 'high' ? e.delivery === 'lob'
          : e.delivery === 'standard' || e.delivery === 'power';
        else if (id === 'lunge') this.correct = this.lunged;
        else if (id === 'boast') this.correct = true;
        else this.correct = p.swingBoast === this.lesson.boast && e.shot === this.lesson.shot && (!this.swipe ||
          (p.swingSwipe !== undefined && (this.lesson.lane === undefined || p.swingSwipe === this.lesson.lane)));
      }
      if (e.type === 'bounce' && this.hit && !s.flags.reachedFront && (e.surface === 'left' || e.surface === 'right')) this.sideWall = true;
      if (e.type === 'rallyEnd') {
        this.result(false, !this.hit ? 'Missed the feed. Try releasing a little earlier.' : e.detail || 'Try again. Keep the return in play.');
      }
    }
    if (!this.feedback && this.hit && s.flags.reachedFront && s.flags.bounces === 1) {
      if (id === 'straight' && this.bounced) this.result(false, 'Volley before the first bounce. Release as soon as the ring turns green.');
      else if (id === 'bounce' && !this.bounced) this.result(false, 'Wait for the first bounce before you hit.');
      else if (this.lesson.boast && !this.correct) this.result(false, 'Look for orange arrows and check your swipe direction.');
      else if (this.lesson.shot === 'boast' && !this.sideWall) this.result(false, 'Aim farther across. Hit the side wall first.');
      else if (id === 'precision' && this.sideWall) this.result(false, 'Aim at the front wall first.');
      else if (!this.correct) this.result(false, id === 'power' ? 'Stop the marker inside green before releasing.' :
        id === 'smash' ? 'Swipe down and hit before the ball drops.' : 'Try again. Check the direction and controls above.');
      else this.result(true, this.lesson.title + ' complete!');
    }
    return events;
  }

  status(s: Sim): string {
    if (this.feedback) return this.feedback;
    if (this.match) return '';
    if (this.movement) {
      if (this.lesson.id === 'recover') return 'Recovery ' + Math.min(100, Math.floor(this.recovery * 100)) + '%';
      if (this.lesson.id === 'cut') return s.players[0].shuffling ? 'Release and reverse now!' : 'Shuffle first • Either direction works';
      return this.lesson.id === 'shuffle' ? 'Shuffle left' : 'Sprint forward';
    }
    if (this.hit) return 'Watch the bounce';
    if (this.lesson.serve) return 'Precision aiming  •  Land in the opposite back quarter';
    if (this.lesson.id === 'lunge') return this.fed ? 'Release to hit' : 'Tap to reach the ball';
    if (!this.fed) return (this.swipe ? 'Swipe' : 'Precision') + (this.timer ? ' aiming  •  Keep holding' : ' aiming  •  Hold to start the feed');
    if (s.players[0].swingT >= 0) return 'Swing in progress';
    if (s.inReach(0)) return 'Release now!';
    if (this.lesson.id === 'bounce') return 'Step right to get within reach';
    return 'Get ready  •  Return before the second bounce';
  }
}
