// Vite emits hashed URLs for the desktop build and website. Only the
// selected track is requested by the media element.
export const playlist = [
  { title: 'Rue Royale', url: new URL('../Music/atlasaudio-house-518082.mp3', import.meta.url).href },
  { title: 'Night Swim', url: new URL('../Music/atlasaudio-house-593049.mp3', import.meta.url).href },
  { title: 'Velvet Filter', url: new URL('../Music/aurec-filter-house-590524.mp3', import.meta.url).href },
  { title: 'Club Privé', url: new URL('../Music/aurec-house-575916.mp3', import.meta.url).href },
  { title: 'Cala Blanca', url: new URL('../Music/aurec-ibiza-house-591481.mp3', import.meta.url).href },
  { title: 'Apricot Sky', url: new URL('../Music/aurec-sunset-house-598438.mp3', import.meta.url).href },
  { title: 'After Hours', url: new URL('../Music/danyvin-house-dance-641390.mp3', import.meta.url).href },
  { title: 'Silk & Soda', url: new URL('../Music/iepmusic-house-house-music-650962.mp3', import.meta.url).href },
  { title: 'Blue Hour', url: new URL('../Music/kulakovka-ambient-house-624653.mp3', import.meta.url).href },
  { title: 'Suite 909', url: new URL('../Music/monume-house-629802.mp3', import.meta.url).href },
  { title: 'Palm Shadows', url: new URL('../Music/sunset-house-grooves-deep-house-sunset-538759.mp3', import.meta.url).href },
  { title: 'Last Light', url: new URL('../Music/sunset-house-grooves-sunset-house-classic-538760.mp3', import.meta.url).href },
  { title: 'In Transit', url: new URL('../Music/tape-echo-house-flying-580004.mp3', import.meta.url).href },
];

export function shuffleTracks(previous: number): number[] {
  const order = playlist.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order[0] === previous && order.length > 1) {
    const j = 1 + Math.floor(Math.random() * (order.length - 1));
    [order[0], order[j]] = [order[j], order[0]];
  }
  return order;
}

export class Music {
  private audio = new Audio();
  private queue: number[] = [];
  private current = -1;
  private failed = new Set<number>();
  private volume = 0;
  private enabled = false;

  constructor(private display: (title: string) => void) {
    const a = this.audio;
    a.volume = 0;
    a.preload = 'none';
    a.addEventListener('playing', () => this.display(playlist[this.current].title));
    a.addEventListener('pause', () => this.display(''));
    a.addEventListener('ended', () => this.next());
    a.addEventListener('error', () => {
      this.failed.add(this.current);
      this.display('');
      this.next();
    });
  }

  private next(): void {
    if (!this.volume || this.failed.size >= playlist.length) return;
    if (!this.queue.length) this.queue = shuffleTracks(this.current).filter(i => !this.failed.has(i));
    this.current = this.queue.shift()!;
    this.audio.src = playlist[this.current].url;
    this.audio.volume = 0;
    this.play();
  }

  start(): void {
    this.enabled = true;
    const a = this.audio;
    if (!this.volume || !a.paused || this.failed.size >= playlist.length) return;
    if (this.current < 0 || a.ended || a.error) return this.next();
    this.play();
  }

  private play(): void {
    // A blocked autoplay attempt is retried on the next user gesture.
    // Media errors are handled once by the element's error event.
    void this.audio.play().catch(() => {});
  }

  setVolume(value: number): void {
    value = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
    if (this.volume === value) return;
    this.volume = value;
    if (value === 0) {
      this.audio.volume = 0;
      this.audio.pause();
    } else if (this.enabled) this.start();
  }

  mix(dt: number, playing: boolean, slow: boolean, speaking: boolean): void {
    const a = this.audio;
    if (a.paused) return;
    // Change gain only. The song keeps its position and tempo through cuts.
    const target = this.volume * (slow ? 0.18 : speaking ? 0.26 : playing ? 0.54 : 1);
    const gap = target - a.volume;
    if (gap === 0) return;
    a.volume = Math.abs(gap) < 0.0005 ? target : a.volume + gap * (1 - Math.exp(-dt * (gap < 0 ? 11 : 3.8)));
  }
}
