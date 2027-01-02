// Duo Vanguard relay server: room codes + message relay + static file hosting.
// The room creator's browser runs the game; this server only pairs players
// and forwards inputs, state snapshots, quick chat and (later) voice signaling.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary' };

const srv = http.createServer((req, res) => {
  let u = decodeURIComponent((req.url || '/').split('?')[0]);
  if (u.endsWith('/')) u += 'index.html';
  const f = path.normalize(path.join(PUB, u));
  if (!f.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server: srv });
const rooms = new Map(); // code -> { host, guest, hero }  (hero = the host's character)
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const RELAY = new Set(['in', 'snap', 'chat', 'rs', 'sig']);

function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => LETTERS[Math.random() * LETTERS.length | 0]).join(''); }
  while (rooms.has(c));
  return c;
}
const send = (w, o) => { if (w && w.readyState === 1) w.send(JSON.stringify(o)); };
function other(ws) { const r = rooms.get(ws.room); return r && (r.host === ws ? r.guest : r.host); }

function leave(ws) {
  const r = rooms.get(ws.room);
  if (!r) return;
  const o = r.host === ws ? r.guest : r.host;
  send(o, { t: 'left' });
  if (r.host === ws) { rooms.delete(ws.room); if (o) o.room = null; }
  else r.guest = null;
  ws.room = null;
}

wss.on('connection', ws => {
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.t === 'create') {
      leave(ws);
      const code = newCode(), hero = m.hero === 'C' ? 'C' : 'L';
      rooms.set(code, { host: ws, guest: null, hero });
      ws.room = code;
      send(ws, { t: 'created', code, hero });
    } else if (m.t === 'join') {
      leave(ws);
      const code = String(m.code || '').toUpperCase().slice(0, 4), r = rooms.get(code);
      if (!r) return send(ws, { t: 'err', m: 'Room not found.' });
      if (r.guest) return send(ws, { t: 'err', m: 'Room is full.' });
      r.guest = ws; ws.room = code;
      send(ws, { t: 'joined', code, hero: r.hero === 'L' ? 'C' : 'L' });
      send(ws, { t: 'ready' });
      send(r.host, { t: 'ready' });
    } else if (RELAY.has(m.t)) {
      send(other(ws), m);
    }
  });
  ws.on('close', () => leave(ws));
});

// keep connections alive on hosts that close idle sockets
setInterval(() => wss.clients.forEach(w => {
  if (!w.alive) return w.terminate();
  w.alive = false; w.ping();
}), 25000);

srv.listen(PORT, () => console.log('Duo Vanguard running on http://localhost:' + PORT));
