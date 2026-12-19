// Multiplayer room server: pairs two players under a 4-letter code and passes their messages
// to each other. It knows nothing about squash; the host player's game is the referee.
// Also serves the built game from dist/, so one process is a complete website.
//
//   npm run build && node server/index.mjs        then open http://localhost:3000 in two windows
//
// Environment:
//   PORT             port to listen on (hosts such as Render set this)          default 3000
//   ALLOWED_ORIGINS  comma-separated sites allowed to connect, e.g.
//                    https://bageled.bageled.workers.dev   (default: any site)
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';

const PORT = Number(process.env.PORT) || 3000;
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const ALLOWED = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};

const http = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
      return;
    }
    // only files inside dist/, whatever the address asks for
    const rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
    let info = await stat(file).catch(() => null);
    if (info && info.isDirectory()) { file = path.join(file, 'index.html'); info = await stat(file).catch(() => null); }
    if (!info) { file = path.join(DIST, 'index.html'); info = await stat(file).catch(() => null); }
    if (!info) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('The game has not been built yet: run "npm run build".'); return; }
    const ext = path.extname(file).toLowerCase();
    const hashed = file.includes(`${path.sep}assets${path.sep}`);
    if (ext === '.mp3') {
      // Support browser media requests without buffering the whole track per listener.
      const size = info.size;
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end) {
        res.writeHead(416, { 'content-range': `bytes */${size}` });
        res.end();
        return;
      }
      res.writeHead(range ? 206 : 200, {
        'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'content-length': end - start + 1,
        'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
        ...(range && { 'content-range': `bytes ${start}-${end}/${size}` }),
      });
      if (req.method === 'HEAD') { res.end(); return; }
      const stream = createReadStream(file, { start, end });
      res.on('close', () => stream.destroy());
      stream.on('error', () => res.destroy()).pipe(res);
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[ext] ?? 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(await readFile(file));
  } catch {
    res.writeHead(500); res.end();
  }
});

const io = new Server(http, {
  cors: { origin: ALLOWED.length ? ALLOWED : true },
  maxHttpBufferSize: 64 * 1024, // game messages are tiny
});

/** code -> { host: socket id, guest: socket id or null } */
const rooms = new Map();
// no vowels (so no accidental words) and none of the letters people mix up
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
function newCode() {
  for (let tries = 0; tries < 200; tries++) {
    let c = '';
    for (let i = 0; i < 4; i++) c += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
const other = (room, id) => (room.host === id ? room.guest : room.host);

function leave(socket) {
  const code = socket.data.room;
  if (!code) return;
  socket.data.room = null;
  socket.leave(code);
  const room = rooms.get(code);
  if (!room) return;
  const peer = other(room, socket.id);
  // the room ends when either player goes: the host's game was the match
  rooms.delete(code);
  if (peer) {
    const p = io.sockets.sockets.get(peer);
    if (p) { p.data.room = null; p.leave(code); p.emit('peer', { left: true }); }
  }
}

io.on('connection', (socket) => {
  socket.data.room = null;

  socket.on('create', (ack) => {
    if (typeof ack !== 'function') return;
    leave(socket);
    const code = newCode();
    if (!code) { ack({ ok: false, error: 'The server is full. Try again in a minute.' }); return; }
    rooms.set(code, { host: socket.id, guest: null });
    socket.data.room = code;
    socket.join(code);
    ack({ ok: true, code });
  });

  socket.on('join', (raw, ack) => {
    if (typeof ack !== 'function') return;
    const code = String(raw ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const room = rooms.get(code);
    if (!room) { ack({ ok: false, error: `There is no room ${code || 'with that code'}. Check the code with your friend.` }); return; }
    if (room.guest) { ack({ ok: false, error: 'That room already has two players.' }); return; }
    if (room.host === socket.id) { ack({ ok: false, error: 'That is your own room.' }); return; }
    leave(socket);
    room.guest = socket.id;
    socket.data.room = code;
    socket.join(code);
    ack({ ok: true, code });
    io.sockets.sockets.get(room.host)?.emit('peer', { joined: true });
  });

  // everything else is the two games talking to each other
  socket.on('m', (type, data) => {
    const room = rooms.get(socket.data.room);
    if (!room || typeof type !== 'string') return;
    const peer = other(room, socket.id);
    if (peer) io.to(peer).emit('m', type, data);
  });

  socket.on('leave', () => leave(socket));
  socket.on('disconnect', () => leave(socket));
});

http.listen(PORT, () => {
  console.log(`Bageled is running:  http://localhost:${PORT}`);
  console.log('Open that address in two browser windows to play online against yourself.');
});
