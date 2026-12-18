import { Socket, io } from 'socket.io-client';

/**
 * Where the multiplayer server is. Set VITE_SERVER_URL when building if the game's pages are
 * hosted somewhere other than the server (a static host, or the desktop app). Otherwise the
 * server is whatever served this page.
 */
const configured = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_SERVER_URL;
export const SERVER_URL: string = (configured && configured.trim()) || (/^https?:$/.test(location.protocol) ? location.origin : '');

export type Role = 'host' | 'guest';

export interface NetEvents {
  /** The other player arrived in the room (host only). */
  peerJoined(): void;
  /** The other player left or lost their connection: the room is over. */
  peerLeft(): void;
  /** Our own connection to the server dropped. */
  down(): void;
  /** A message from the other player's game. */
  message(type: string, data: unknown): void;
}

/** A connection to the room server: one room, one other player, messages both ways. */
export class Net {
  role: Role | null = null;
  code = '';
  private socket: Socket | null = null;
  /** Testing aid: ?lag=80 in the address delays everything this side sends by that many milliseconds. */
  private lag = Math.max(0, Math.min(500, Number(new URLSearchParams(location.search).get('lag')) || 0));

  constructor(private on: NetEvents) {}

  get connected(): boolean { return !!this.socket && this.socket.connected; }

  private connect(): Promise<Socket> {
    if (this.socket && this.socket.connected) return Promise.resolve(this.socket);
    if (!SERVER_URL) return Promise.reject(new Error('Online play is not set up in this copy of the game.'));
    this.socket?.close();
    const s = io(SERVER_URL, { transports: ['websocket', 'polling'], reconnection: false, timeout: 8000 });
    this.socket = s;
    s.on('peer', (p: { joined?: boolean; left?: boolean }) => {
      if (p.joined) this.on.peerJoined();
      if (p.left) { this.role = null; this.code = ''; this.on.peerLeft(); }
    });
    s.on('m', (type: string, data: unknown) => this.on.message(type, data));
    s.on('disconnect', () => {
      if (this.socket !== s) return;
      const was = this.role;
      this.role = null; this.code = '';
      if (was) this.on.down();
    });
    return new Promise((resolve, reject) => {
      const fail = (): void => { s.close(); reject(new Error('Could not reach the multiplayer server. It may be starting up: try again in a moment.')); };
      const timer = window.setTimeout(fail, 9000);
      s.once('connect', () => { window.clearTimeout(timer); resolve(s); });
      s.once('connect_error', () => { window.clearTimeout(timer); fail(); });
    });
  }

  private ask<T extends { ok: boolean; error?: string }>(s: Socket, ...args: unknown[]): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('The multiplayer server did not answer.')), 8000);
      s.emit(args[0] as string, ...args.slice(1), (r: T) => {
        window.clearTimeout(timer);
        if (r && r.ok) resolve(r); else reject(new Error((r && r.error) || 'That did not work.'));
      });
    });
  }

  /** Open a room and become its host. Resolves with the 4-letter code. */
  async create(): Promise<string> {
    const s = await this.connect();
    const r = await this.ask<{ ok: boolean; code: string; error?: string }>(s, 'create');
    this.role = 'host';
    this.code = r.code;
    return r.code;
  }

  /** Join a friend's room as the guest. */
  async join(code: string): Promise<void> {
    const s = await this.connect();
    const r = await this.ask<{ ok: boolean; code: string; error?: string }>(s, 'join', code);
    this.role = 'guest';
    this.code = r.code;
  }

  send(type: string, data: unknown): void {
    const s = this.socket;
    if (!s || !this.role) return;
    if (this.lag > 0) window.setTimeout(() => { if (s.connected) s.emit('m', type, data); }, this.lag);
    else s.emit('m', type, data);
  }

  /** Leave the room (the other player is told) and drop the connection. */
  leave(): void {
    const s = this.socket;
    this.role = null;
    this.code = '';
    this.socket = null;
    if (s) { try { s.emit('leave'); } catch { /* already gone */ } s.close(); }
  }
}
