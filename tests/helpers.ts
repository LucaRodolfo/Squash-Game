import { AIController, DIFFICULTY, Difficulty } from '../src/sim/ai';
import { Sim, SimEvent } from '../src/sim/sim';

export interface MatchResult {
  sim: Sim;
  steps: number;
  finished: boolean;
  events: SimEvent[];
  ends: Record<string, number>;
}

/** Play a whole match, AI against AI, as fast as the CPU allows. */
export function playMatch(seed: number, a: Difficulty, b: Difficulty, bestOf: 3 | 5 = 5, maxSteps = 240 * 60 * 90): MatchResult {
  const ca = DIFFICULTY[a];
  const cb = DIFFICULTY[b];
  const sim = new Sim({ seed, bestOf, names: ['A-' + a, 'B-' + b], speeds: [ca.speed, cb.speed], sigmas: [ca.sigma, cb.sigma], interval: 1 });
  const ai0 = new AIController(0, ca, seed * 7 + 1);
  const ai1 = new AIController(1, cb, seed * 13 + 5);
  sim.startMatch();
  const events: SimEvent[] = [];
  const ends: Record<string, number> = {};
  let steps = 0;
  while (sim.phase !== 'matchOver' && steps < maxSteps) {
    sim.step([ai0.think(sim), ai1.think(sim)]);
    steps++;
    for (const e of sim.drainEvents()) {
      if (e.type === 'rallyEnd') {
        const c0 = e.calls[0] ?? ''; const word = /^(Down|Out|Fault|Not up|Let|Yes, let|No let|Stroke)/.exec(c0)?.[1] ?? '-'; const key = `${word} | ${e.rule} | ${e.detail}`;
        ends[key] = (ends[key] ?? 0) + 1;
        events.push(e);
      } else if (e.type !== 'bounce' && e.type !== 'swing') events.push(e);
    }
  }
  return { sim, steps, finished: sim.phase === 'matchOver', events, ends };
}
