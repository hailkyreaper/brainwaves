'use strict';

const path = require('path');
const http = require('http');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const PROMPTS = require('./prompts');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const ANSWER_SECONDS = 45;
const JUDGE_SECONDS = 40;
const SCORES_SECONDS = 9;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;
const GUESS_POINTS = 3; // a guesser who reads the Mind Reader's mind
const READER_POINTS = 1; // the Mind Reader, per player who matched them
const COLORS = [
  '#ff5d8f', '#ffb84d', '#4dd6ff', '#7cff6b', '#c77dff', '#ff7b54',
  '#2ee6a6', '#ffd93d', '#6c8cff', '#ff9de2', '#a0e426', '#00c2c7',
];

// ---------------------------------------------------------------------------
// HTTP + sockets
// ---------------------------------------------------------------------------
const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));
app.get('/play', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'play.html')));

function lanCandidates() {
  const list = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && !a.address.startsWith('169.254.')) {
        list.push({ name, address: a.address });
      }
    }
  }
  return list;
}

// Ask the OS which adapter it would use to reach the internet (no packets are sent).
function routeAddress() {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const done = (addr) => { try { sock.close(); } catch { /* already closed */ } resolve(addr); };
    sock.on('error', () => done(null));
    sock.connect(53, '1.1.1.1', () => {
      try { done(sock.address().address); } catch { done(null); }
    });
    setTimeout(() => done(null), 1000);
  });
}

async function lanAddress() {
  const candidates = lanCandidates();
  const isPrivate = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
  const routed = await routeAddress();
  const routedCand = candidates.find((c) => c.address === routed);
  if (routedCand && isPrivate(routed) && !/vpn|tun|tap|virtual/i.test(routedCand.name)) return routed;

  const rank = (c) => {
    let s = 0;
    if (/^192\.168\./.test(c.address)) s += 3;
    else if (/^10\./.test(c.address)) s += 2;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(c.address)) s += 1;
    if (/wi-?fi|wlan|wireless|^en\d|^eth\d|^ethernet$/i.test(c.name)) s += 2;
    if (/^192\.168\.56\./.test(c.address)) s -= 10; // VirtualBox host-only default
    if (/virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|tailscale|zerotier|vpn|tun|tap/i.test(c.name)) s -= 10;
    return s;
  };
  candidates.sort((a, b) => rank(b) - rank(a));
  return candidates[0] ? candidates[0].address : 'localhost';
}
let JOIN_BASE = `http://localhost:${PORT}`;

// ---------------------------------------------------------------------------
// Fuzzy answer matching ("Pizzas" == "pizza", "the moon" == "Moon", "icecream" == "ice cream")
// ---------------------------------------------------------------------------
const STOP_WORDS = new Set(['a', 'an', 'the', 'my', 'your', 'some', 'of']);

function singular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && /(ches|shes|xes|sses|zes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function normalize(text) {
  const words = String(text)
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const kept = words.filter((w) => !STOP_WORDS.has(w));
  return (kept.length ? kept : words).map(singular).join('');
}

function levenshtein(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

function similar(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const shortest = Math.min(x.length, y.length);
  const d = levenshtein(x, y);
  return (shortest >= 5 && d <= 1) || (shortest >= 9 && d <= 2);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function ack(cb, payload) {
  if (typeof cb === 'function') cb(payload);
}

function cleanText(text, max) {
  return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, max);
}

// ---------------------------------------------------------------------------
// Rooms
// ---------------------------------------------------------------------------
const rooms = new Map();
const CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels = no accidental words

function newCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

// When the TV page was opened from a real address (e.g. an online host), phones should use
// that same address. When it was opened as localhost, fall back to this PC's Wi-Fi address.
function joinBaseFor(origin) {
  try {
    const u = new URL(String(origin || ''));
    if (/^https?:$/.test(u.protocol) && !/^(localhost|127\.|\[::1\])/.test(u.hostname)) return u.origin;
  } catch { /* not a URL */ }
  return JOIN_BASE;
}

function createRoom(origin) {
  const code = newCode();
  const joinBase = joinBaseFor(origin);
  const room = {
    code,
    hostSocketId: null,
    players: [],
    phase: 'lobby',
    rounds: [],
    roundIndex: -1,
    current: null,
    usedPrompts: new Set(),
    timer: null,
    phaseEndsAt: null,
    lastPoints: {},
    touched: Date.now(),
    joinBase,
    joinUrl: `${joinBase}/play?code=${code}`,
    qr: null,
  };
  rooms.set(code, room);
  QRCode.toDataURL(room.joinUrl, { margin: 1, width: 360, color: { dark: '#1a0b2e', light: '#ffffff' } })
    .then((url) => { room.qr = url; sync(room); })
    .catch((err) => console.error('QR generation failed:', err));
  return room;
}

const connected = (room) => room.players.filter((p) => p.connected);
const vipOf = (room) => connected(room)[0] || null;
const playerById = (room, id) => room.players.find((p) => p.id === id);

function setPhase(room, phase, seconds, onEnd) {
  clearTimeout(room.timer);
  room.timer = null;
  room.phase = phase;
  room.phaseEndsAt = seconds ? Date.now() + seconds * 1000 : null;
  room.phaseSeconds = seconds || null;
  if (seconds && onEnd) {
    room.timer = setTimeout(() => { room.timer = null; onEnd(); }, seconds * 1000);
  }
  sync(room);
}

function pickPrompt(room) {
  let pool = PROMPTS.filter((p) => !room.usedPrompts.has(p));
  if (!pool.length) { room.usedPrompts.clear(); pool = PROMPTS; }
  const prompt = pool[Math.floor(Math.random() * pool.length)];
  room.usedPrompts.add(prompt);
  return prompt;
}

function applyPoints(room, points) {
  room.lastPoints = points;
  for (const [id, pts] of Object.entries(points)) {
    const p = playerById(room, id);
    if (p) p.score += pts;
  }
}

// ---------------------------------------------------------------------------
// Game flow
//   lobby -> [answering -> (judging) -> reveal -> scores] x rounds -> final
// ---------------------------------------------------------------------------
function startGame(room) {
  const ids = shuffle(connected(room).map((p) => p.id));
  if (ids.length < MIN_PLAYERS) return;
  room.players.forEach((p) => { p.score = 0; });
  room.lastPoints = {};

  // Small groups get more turns as Mind Reader so the game isn't over in 3 minutes.
  const passes = ids.length <= 2 ? 3 : ids.length <= 5 ? 2 : 1;
  const sequence = [];
  for (let k = 0; k < passes; k++) sequence.push(...ids);

  const rounds = [];
  sequence.forEach((id, i) => {
    rounds.push({ type: 'reader', readerId: id });
    if ((i + 1) % 3 === 0 && i < sequence.length - 1) rounds.push({ type: 'hive' });
  });
  rounds.push({ type: 'hive', finale: true }); // double-points finale

  room.rounds = rounds;
  room.roundIndex = -1;
  nextRound(room);
}

function nextRound(room) {
  room.roundIndex++;
  if (room.roundIndex >= room.rounds.length) {
    room.current = null;
    return setPhase(room, 'final');
  }
  const plan = room.rounds[room.roundIndex];
  if (plan.type === 'reader') {
    const reader = playerById(room, plan.readerId);
    if (!reader || !reader.connected) return nextRound(room); // they left; skip their turn
  }
  room.current = {
    type: plan.type,
    readerId: plan.type === 'reader' ? plan.readerId : null,
    finale: !!plan.finale,
    multiplier: plan.finale ? 2 : 1,
    prompt: pickPrompt(room),
    answers: {},
    judgeList: [],
    suggested: [],
    results: null,
  };
  room.lastPoints = {};
  setPhase(room, 'answering', ANSWER_SECONDS, () => endAnswering(room));
}

function maybeAllAnswered(room) {
  if (room.phase !== 'answering') return;
  const here = connected(room);
  if (here.length && here.every((p) => room.current.answers[p.id] !== undefined)) endAnswering(room);
}

function endAnswering(room) {
  if (room.phase !== 'answering') return;
  const c = room.current;
  if (c.type === 'hive') return revealHive(room);

  const readerAnswer = c.answers[c.readerId];
  const guesses = Object.entries(c.answers).filter(([id]) => id !== c.readerId);
  if (!readerAnswer || !guesses.length) return finishJudging(room, []);

  c.suggested = guesses.filter(([, text]) => similar(readerAnswer, text)).map(([id]) => id);
  c.judgeList = shuffle(guesses.map(([id, text]) => ({ id, text, suggested: c.suggested.includes(id) })));
  setPhase(room, 'judging', JUDGE_SECONDS, () => finishJudging(room, c.suggested));
}

function finishJudging(room, matchIds) {
  if (room.phase !== 'answering' && room.phase !== 'judging') return;
  const c = room.current;
  const m = c.multiplier;
  const matches = new Set(matchIds);
  const points = {};

  const guesses = Object.entries(c.answers)
    .filter(([id]) => id !== c.readerId)
    .map(([playerId, text]) => {
      const match = matches.has(playerId);
      const pts = match ? GUESS_POINTS * m : 0;
      if (pts) points[playerId] = pts;
      return { playerId, text, match, points: pts };
    });
  const matchCount = guesses.filter((g) => g.match).length;
  const readerPoints = matchCount * READER_POINTS * m;
  if (readerPoints) points[c.readerId] = readerPoints;

  // Misses first, matches last: saves the good stuff for the end of the reveal.
  const ordered = [...shuffle(guesses.filter((g) => !g.match)), ...shuffle(guesses.filter((g) => g.match))];
  applyPoints(room, points);
  c.results = { readerAnswer: c.answers[c.readerId] || null, guesses: ordered, readerPoints, matchCount };
  setPhase(room, 'reveal', 5 + ordered.length * 1.4 + 3, () => showScores(room));
}

function revealHive(room) {
  const c = room.current;
  const m = c.multiplier;
  const groups = [];
  for (const [playerId, text] of Object.entries(c.answers)) {
    const g = groups.find((grp) => grp.items.some((it) => similar(it.text, text)));
    if (g) g.items.push({ playerId, text });
    else groups.push({ items: [{ playerId, text }] });
  }
  const points = {};
  for (const g of groups) {
    g.label = g.items[0].text;
    g.points = (g.items.length - 1) * m;
    if (g.points) g.items.forEach((it) => { points[it.playerId] = g.points; });
  }
  groups.sort((a, b) => a.items.length - b.items.length); // biggest group revealed last
  applyPoints(room, points);
  c.results = { groups };
  setPhase(room, 'reveal', 4 + groups.length * 1.4 + 3, () => showScores(room));
}

function showScores(room) {
  setPhase(room, 'scores', SCORES_SECONDS, () => nextRound(room));
}

function advance(room) {
  if (room.phase === 'reveal') showScores(room);
  else if (room.phase === 'scores') nextRound(room);
}

function backToLobby(room) {
  room.players = room.players.filter((p) => p.connected);
  room.players.forEach((p) => { p.score = 0; });
  room.rounds = [];
  room.roundIndex = -1;
  room.current = null;
  room.lastPoints = {};
  setPhase(room, 'lobby');
}

// ---------------------------------------------------------------------------
// Views (what each screen is allowed to know)
// ---------------------------------------------------------------------------
const pub = (p) => ({ id: p.id, name: p.name, color: p.color, score: p.score, connected: p.connected });

function decoratedResults(room) {
  const c = room.current;
  if (!c || !c.results) return null;
  const who = (id) => {
    const p = playerById(room, id);
    return p ? { name: p.name, color: p.color } : { name: '?', color: '#888' };
  };
  if (c.type === 'hive') {
    return { groups: c.results.groups.map((g) => ({ ...g, items: g.items.map((it) => ({ ...it, ...who(it.playerId) })) })) };
  }
  return { ...c.results, guesses: c.results.guesses.map((g) => ({ ...g, ...who(g.playerId) })) };
}

function ranking(room) {
  return room.players.slice().sort((a, b) => b.score - a.score).map(pub);
}

function baseView(room) {
  const c = room.current;
  const reader = c && c.readerId ? playerById(room, c.readerId) : null;
  return {
    code: room.code,
    phase: room.phase,
    endsAt: room.phaseEndsAt,
    duration: room.phaseSeconds,
    now: Date.now(),
    round: room.roundIndex + 1,
    totalRounds: room.rounds.length,
    minPlayers: MIN_PLAYERS,
    playerCount: connected(room).length,
    current: c && room.phase !== 'lobby' && room.phase !== 'final'
      ? {
        type: c.type,
        finale: c.finale,
        multiplier: c.multiplier,
        prompt: c.prompt,
        reader: reader ? pub(reader) : null,
      }
      : null,
  };
}

function hostView(room) {
  const c = room.current;
  const vip = vipOf(room);
  const v = baseView(room);
  v.role = 'host';
  v.joinUrl = room.joinUrl;
  v.joinBase = `${room.joinBase}/play`;
  v.qr = room.qr;
  v.players = room.players.map((p) => ({
    ...pub(p),
    vip: vip && vip.id === p.id,
    submitted: !!(c && room.phase === 'answering' && c.answers[p.id] !== undefined),
    roundPoints: room.lastPoints[p.id] || 0,
  }));
  if (v.current && (room.phase === 'reveal' || room.phase === 'scores')) v.current.results = decoratedResults(room);
  if (room.phase === 'final') v.ranking = ranking(room);
  return v;
}

function playerView(room, p) {
  const c = room.current;
  const vip = vipOf(room);
  const v = baseView(room);
  v.role = 'player';
  v.me = { ...pub(p), vip: !!(vip && vip.id === p.id) };
  const order = ranking(room);
  v.rank = order.findIndex((x) => x.id === p.id) + 1;
  v.roundPoints = room.lastPoints[p.id] || 0;
  if (v.current) {
    v.current.isReader = c.readerId === p.id;
    v.current.myAnswer = c.answers[p.id] !== undefined ? c.answers[p.id] : null;
    if (room.phase === 'judging' && v.current.isReader) {
      v.judging = { answer: c.answers[p.id], guesses: c.judgeList };
    }
  }
  if (room.phase === 'final') v.ranking = order;
  return v;
}

function sync(room) {
  room.touched = Date.now();
  if (room.hostSocketId) io.to(room.hostSocketId).emit('state', hostView(room));
  for (const p of room.players) {
    if (p.socketId) io.to(p.socketId).emit('state', playerView(room, p));
  }
}

// ---------------------------------------------------------------------------
// Socket handlers
// ---------------------------------------------------------------------------
function attachHost(room, socket) {
  if (room.hostSocketId && room.hostSocketId !== socket.id) {
    io.to(room.hostSocketId).emit('host:replaced');
  }
  room.hostSocketId = socket.id;
  socket.data.hostOf = room.code;
  sync(room);
}

function hostRoom(socket) {
  const room = rooms.get(socket.data.hostOf);
  return room && room.hostSocketId === socket.id ? room : null;
}

function playerCtx(socket) {
  const room = rooms.get(socket.data.room);
  if (!room) return {};
  const p = playerById(room, socket.data.playerId);
  if (!p || p.socketId !== socket.id) return {};
  return { room, p };
}

io.on('connection', (socket) => {
  // ----- Host (TV) -----
  socket.on('host:create', (payload, cb) => {
    const room = createRoom(payload && payload.origin);
    attachHost(room, socket);
    console.log(`Room ${room.code} created`);
    ack(cb, { ok: true, code: room.code });
  });

  socket.on('host:resume', (payload, cb) => {
    const room = rooms.get(String((payload && payload.code) || '').toUpperCase());
    if (!room) return ack(cb, { ok: false });
    attachHost(room, socket);
    ack(cb, { ok: true, code: room.code });
  });

  socket.on('host:start', () => {
    const room = hostRoom(socket);
    if (room && room.phase === 'lobby') startGame(room);
  });

  socket.on('host:skip', () => {
    const room = hostRoom(socket);
    if (room) advance(room);
  });

  socket.on('host:again', () => {
    const room = hostRoom(socket);
    if (room && room.phase === 'final') backToLobby(room);
  });

  // ----- Players (phones) -----
  socket.on('player:join', (payload, cb) => {
    payload = payload || {};
    const room = rooms.get(cleanText(payload.code, 8).toUpperCase());
    if (!room) return ack(cb, { ok: false, error: 'Room not found. Check the code on the TV.' });
    const name = cleanText(payload.name, 12);
    if (!name) return ack(cb, { ok: false, error: 'Type a name first.' });
    const token = cleanText(payload.token, 64) || crypto.randomUUID();

    let p = room.players.find((x) => x.token === token);
    if (!p) {
      const sameName = room.players.find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (sameName && sameName.connected) return ack(cb, { ok: false, error: 'Someone already has that name.' });
      if (sameName) {
        p = sameName; // came back on a different device
        p.token = token;
      } else {
        if (room.players.length >= MAX_PLAYERS) return ack(cb, { ok: false, error: 'This room is full.' });
        const used = new Set(room.players.map((x) => x.color));
        p = {
          id: crypto.randomUUID().slice(0, 8),
          token,
          name,
          color: COLORS.find((col) => !used.has(col)) || COLORS[room.players.length % COLORS.length],
          score: 0,
          connected: false,
          socketId: null,
          removeTimer: null,
        };
        room.players.push(p);
      }
    } else if (name !== p.name && !room.players.some((x) => x !== p && x.name.toLowerCase() === name.toLowerCase())) {
      p.name = name;
    }

    if (p.socketId && p.socketId !== socket.id) {
      const old = io.sockets.sockets.get(p.socketId);
      if (old) old.data.playerId = null;
    }
    clearTimeout(p.removeTimer);
    p.socketId = socket.id;
    p.connected = true;
    socket.data.room = room.code;
    socket.data.playerId = p.id;
    sync(room);
    ack(cb, { ok: true, code: room.code, name: p.name });
  });

  socket.on('player:start', () => {
    const { room, p } = playerCtx(socket);
    if (room && room.phase === 'lobby' && vipOf(room) === p) startGame(room);
  });

  socket.on('player:answer', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'answering') return;
    const text = cleanText(payload && payload.text, 40);
    if (!text || room.current.answers[p.id] !== undefined) return;
    room.current.answers[p.id] = text;
    sync(room);
    maybeAllAnswered(room);
  });

  socket.on('player:judge', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'judging' || room.current.readerId !== p.id) return;
    const valid = new Set(room.current.judgeList.map((g) => g.id));
    const ids = Array.isArray(payload && payload.matches) ? payload.matches.filter((id) => valid.has(id)) : [];
    finishJudging(room, ids);
  });

  socket.on('player:skip', () => {
    const { room, p } = playerCtx(socket);
    if (room && vipOf(room) === p) advance(room);
  });

  socket.on('player:again', () => {
    const { room, p } = playerCtx(socket);
    if (room && room.phase === 'final' && vipOf(room) === p) backToLobby(room);
  });

  socket.on('disconnect', () => {
    const hosted = rooms.get(socket.data.hostOf);
    if (hosted && hosted.hostSocketId === socket.id) hosted.hostSocketId = null;

    const { room, p } = playerCtx(socket);
    if (!room) return;
    p.connected = false;
    p.socketId = null;
    if (room.phase === 'lobby') {
      // Phones sleep and reconnect; only drop them from the lobby if they stay gone.
      p.removeTimer = setTimeout(() => {
        if (!p.connected && room.phase === 'lobby') {
          room.players = room.players.filter((x) => x !== p);
          sync(room);
        }
      }, 30000);
    }
    sync(room);
    if (room.phase === 'answering') maybeAllAnswered(room);
    if (room.phase === 'judging' && room.current.readerId === p.id) finishJudging(room, room.current.suggested);
  });
});

// Forget rooms nobody has touched in 30 minutes.
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.hostSocketId || connected(room).length) room.touched = now;
    else if (now - room.touched > 30 * 60 * 1000) {
      clearTimeout(room.timer);
      rooms.delete(code);
    }
  }
}, 60 * 1000);

(async () => {
  JOIN_BASE = (process.env.PUBLIC_URL || `http://${await lanAddress()}:${PORT}`).replace(/\/$/, '');
  server.listen(PORT, () => {
    console.log('');
    console.log('  Brainwaves is running!');
    console.log(`  TV screen:   http://localhost:${PORT}`);
    console.log(`  Phones join: ${JOIN_BASE}/play`);
    const others = lanCandidates().map((c) => c.address).filter((ip) => !JOIN_BASE.includes(ip));
    if (others.length) console.log(`  (If phones can't connect, try: ${others.map((ip) => `http://${ip}:${PORT}/play`).join('  ')})`);
    console.log('');
  });
})();

module.exports = { normalize, similar };
