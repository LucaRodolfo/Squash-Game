import { it } from 'vitest';
import { playMatch } from './helpers';

// Balance report (skipped in the normal test run). In PowerShell:
//   $env:REPORT=1; npx vitest run tests/report.test.ts --disable-console-intercept
it.skipIf(!process.env.REPORT)('balance report', () => {
  for (const [a, b] of [['easy', 'easy'], ['medium', 'medium'], ['hard', 'hard'], ['easy', 'hard'], ['medium', 'hard']] as const) {
    const agg: Record<string, number> = {};
    let rallies = 0, shots = 0, longest = 0, mins = 0, wins = [0, 0];
    for (let seed = 1; seed <= 3; seed++) {
      const r = playMatch(seed * 101, a, b, 3);
      const s = r.sim.stats;
      rallies += s.rallies; shots += s.shots; longest = Math.max(longest, s.longestRally); mins += r.steps / 240 / 60;
      if (r.sim.winner !== null) wins[r.sim.winner]++;
      for (const [k, n] of Object.entries(r.ends)) { const kk = k.split(' | ').slice(0, 2).join(' '); agg[kk] = (agg[kk] ?? 0) + n; }
    }
    console.log(`\n${a} v ${b}: wins ${wins} | ${rallies} rallies, ${(shots / rallies).toFixed(1)} shots/rally, longest ${longest}, ${(mins / 3).toFixed(1)} min/match`);
    console.log('  ' + Object.entries(agg).sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k}: ${n}`).join(' | '));
  }
}, 900000);
