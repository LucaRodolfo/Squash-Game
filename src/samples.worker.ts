import { rubber, strike } from './courtSound';

const strikes = [1250, 1420, 930, 1710, 1840, 1990].map((hz, i) => strike(i >= 3, hz));
const shoes = [2260, 2550, 3130, 2850, 2540, 3320].map((hz, i) =>
  rubber(hz, [0.033, 0.048, 0.027, 0.084, 0.062, 0.043][i], i % 2 ? 0.13 : -0.095));
self.onmessage = ({data: rate}) => {
  const noise = Float32Array.from({ length: rate }, () => Math.random() * 2 - 1);
  self.postMessage({ strikes, shoes, noise });
};
