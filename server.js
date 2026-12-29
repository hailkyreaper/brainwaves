'use strict';

const path = require('path');
const http = require('http');
const os = require('os');
const dgram = require('dgram');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const CARDS = require('./cards');
const { botAnswer, botBet, BOT_SKILLS } = require('./bot-brains');
const { aiEnabled, aiAnswers, aiJudge, AI_MODEL } = require('./ai-bots');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const PORT = Number(process.env.PORT) || 3000;
const SECONDS = {
  choose: 40, // active player picks a card or a partner
  spin: 7, // spinner animation on the TV
  vote: 30, // Audience votes on the card
  judge: 30, // Audience rules on close calls
  appeal: 20, // Audience rules on a "we meant the same thing" appeal
  intro: 21, // how-to-play intro (3 steps of 7s)
  scores: 9,
};
const MIN_PLAYERS = 2; // the boxed game says 3+, but 2 (or 2 + bots) is handy for testing
const MAX_PLAYERS = 13;
const DIFFICULTIES = ['easy', 'medium', 'hard', 'telepathic'];
// Points for 0 / 1 / 2 / 3 matches, awarded to BOTH partners.
const SCORING = {
  easy: [0, 1, 2, 4],
  medium: [0, 1, 3, 6],
  hard: [0, 2, 5, 9],
  telepathic: [0, 3, 7, 12],
};
const STREAK_BONUS = 2; // extra points per consecutive Mind Meld after the first
const BET_POINTS = 1; // audience member who bets the exact number of matches
const TARGET_CHOICES = [7, 13, 21, 30];
const ANSWER_CHOICES = [30, 50, 75]; // seconds the pair gets to answer
const REVEAL_STEP = 2.6; // seconds between question reveals on the TV (keep in sync with host.js)
// Player colours (frames, answer tints, wheel). Bright enough to read on the navy background.
const COLORS = [
  '#5AB8F0', '#F2B34C', '#E77B9A', '#6FCF97', '#A58BEA', '#4FC3D9', '#F2A05C',
  '#A0D468', '#F08BC1', '#7FA7F5', '#E8C547', '#5ED3B8', '#D99BF0',
];
const FACE_IDS = ['cat', 'frog', 'potato', 'owl', 'fox', 'bear', 'panda']; // drawn profile faces (bots are robots)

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

// When the TV page was opened from a real address (e.g. an online host), phones should use
// that same address. When it was opened as localhost, fall back to this PC's Wi-Fi address.
function joinBaseFor(origin) {
  try {
    const u = new URL(String(origin || ''));
    if (/^https?:$/.test(u.protocol) && !/^(localhost|127\.|\[::1\])/.test(u.hostname)) return u.origin;
  } catch { /* not a URL */ }
  return JOIN_BASE;
}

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
  if (!a || !b) return false;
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
const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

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

function createRoom(origin) {
  const code = newCode();
  const joinBase = joinBaseFor(origin);
  const room = {
    code,
    hostSocketId: null,
    players: [],
    settings: {
      target: 13,
      difficulties: { easy: true, medium: true, hard: true, telepathic: true },
      freshOnly: true,
      audienceBets: true,
      answerSeconds: 50,
      intro: true,
      botSkill: 'normal',
    },
    history: new Set(), // card ids played before (remembered by the TV's browser)
    usedThisGame: new Set(),
    deckRecycled: false,
    pairStats: {},
    phase: 'lobby',
    turn: 0,
    turnPointer: -1,
    current: null,
    awards: [],
    timer: null,
    phaseEndsAt: null,
    phaseSeconds: null,
    lastPoints: {},
    touched: Date.now(),
    joinBase,
    joinUrl: `${joinBase}/play?code=${code}`,
    qr: null,
    botTimers: [],
  };
  rooms.set(code, room);
  QRCode.toDataURL(room.joinUrl, { margin: 1, width: 360, color: { dark: '#1a0b2e', light: '#ffffff' } })
    .then((url) => { room.qr = url; sync(room); })
    .catch((err) => console.error('QR generation failed:', err));
  return room;
}

const connected = (room) => room.players.filter((p) => p.connected);
const vipOf = (room) => connected(room).find((p) => !p.bot) || null;
const humans = (room) => room.players.filter((p) => p.connected && !p.bot);
const playerById = (room, id) => room.players.find((p) => p.id === id);
const enabledDifficulties = (room) => DIFFICULTIES.filter((d) => room.settings.difficulties[d]);
const freshLeft = (room) => CARDS.filter((c) => room.settings.difficulties[c.difficulty] && !room.history.has(c.id)).length;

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
  scheduleBots(room);
}

// ---------------------------------------------------------------------------
// Bots: fill out the room for testing. They act on their own after a short "thinking" delay.
// ---------------------------------------------------------------------------
const BOT_NAMES = ['Robo Rita', 'Chip', 'Gizmo', 'Sparky', 'Byte', 'Bleep', 'Widget', 'Nova', 'Pixel', 'Cog'];

function addBot(room) {
  if (room.phase !== 'lobby' || room.players.length >= MAX_PLAYERS) return;
  const taken = new Set(room.players.map((p) => p.name));
  const name = BOT_NAMES.find((n) => !taken.has(n)) || `Bot ${room.players.length + 1}`;
  const used = new Set(room.players.map((x) => x.color));
  room.players.push({
    id: crypto.randomUUID().slice(0, 8),
    token: null,
    bot: true,
    face: 'robot',
    name,
    color: COLORS.find((col) => !used.has(col)) || COLORS[room.players.length % COLORS.length],
    score: 0,
    stats: freshStats(),
    meldStreak: 0,
    connected: true,
    socketId: null,
    removeTimer: null,
  });
  sync(room);
}

function removeBot(room, id) {
  if (room.phase !== 'lobby') return;
  room.players = room.players.filter((p) => !(p.bot && p.id === id));
  sync(room);
}

function botLater(room, ms, fn) {
  const phase = room.phase;
  const turn = room.turn;
  const t = setTimeout(() => {
    room.botTimers = room.botTimers.filter((x) => x !== t);
    if (room.phase === phase && room.turn === turn) fn();
  }, ms);
  room.botTimers.push(t);
}

const think = () => 1500 + Math.random() * 2500;

function scheduleBots(room) {
  (room.botTimers || []).forEach(clearTimeout);
  room.botTimers = [];
  const c = room.current;
  const bots = room.players.filter((p) => p.bot && p.connected);
  if (!c || !bots.length) return;

  if (room.phase === 'choosing') {
    const active = playerById(room, c.activeId);
    if (active && active.bot) {
      botLater(room, think(), () => {
        if (c.onlyPartnerId || Math.random() < 0.5) return chooseCard(room, Math.floor(Math.random() * 3));
        const others = connected(room).filter((p) => p.id !== active.id);
        choosePartner(room, pickRandom(others).id);
      });
    }
  }

  if (room.phase === 'voting') {
    bots.filter((b) => !isPair(c, b.id)).forEach((b) => botLater(room, think(), () => {
      if (c.votes[b.id] !== undefined) return;
      c.votes[b.id] = Math.floor(Math.random() * 3);
      sync(room);
      maybeAllVoted(room);
    }));
  }

  if (room.phase === 'answering') {
    bots.forEach((b) => {
      if (isPair(c, b.id)) {
        // Wait for a human partner to answer (up to ~20s) so the bot can sometimes "read their mind".
        const started = Date.now();
        const tryAnswer = () => {
          if (c.answers[b.id]) return;
          const partner = playerById(room, b.id === c.activeId ? c.partnerId : c.activeId);
          const partnerAnswers = partner && c.answers[partner.id];
          const waitForHuman = partner && !partner.bot && partner.connected && !partnerAnswers;
          if (waitForHuman && Date.now() - started < 20000) return botLater(room, 1000, tryAnswer);
          const questions = c.hand[c.cardIndex].questions;
          c.answers[b.id] = questions.map((question, q) => botAnswer(question, room.settings.botSkill, partnerAnswers && partnerAnswers[q]));
          sync(room);
          maybeAllAnswered(room);
        };
        if (!aiEnabled()) return botLater(room, think(), tryAnswer);
        // AI bot: ask Claude straight away, then answer after a natural pause.
        // Any failure falls back to the word-list answer above.
        const card = c.hand[c.cardIndex];
        const phase = room.phase;
        const turn = room.turn;
        aiAnswers(card, room.settings.botSkill)
          .then((answers) => {
            if (room.phase !== phase || room.turn !== turn) return;
            const wait = Math.max(0, think() - (Date.now() - started));
            botLater(room, wait, () => {
              if (c.answers[b.id]) return;
              c.answers[b.id] = answers;
              sync(room);
              maybeAllAnswered(room);
            });
          })
          .catch((err) => {
            console.warn(`AI bot answer failed (${err.message}); using word lists`);
            if (room.phase === phase && room.turn === turn) tryAnswer();
          });
      } else if (room.settings.audienceBets) {
        botLater(room, think(), () => {
          if (c.bets[b.id] !== undefined) return;
          c.bets[b.id] = botBet(room.settings.botSkill);
          sync(room);
          maybeAllAnswered(room);
        });
      }
    });
  }

  if (room.phase === 'judging') {
    // Word-list judge: only say "match" when the answers really are similar; otherwise stay out of it.
    const heuristicVote = () => {
      const yes = [];
      const abstain = [];
      c.closeCalls.forEach((q) => {
        const close = closeness(c.answers[c.activeId][q], c.answers[c.partnerId][q]) >= BOT_YES_CLOSENESS;
        (close ? yes : abstain).push(q);
      });
      return { yes, abstain };
    };
    const card = c.hand[c.cardIndex];
    const phase = room.phase;
    const turn = room.turn;
    const calls = c.closeCalls.slice();
    // One AI ruling per close call, shared by every bot judge this round.
    const aiVerdicts = aiEnabled()
      ? Promise.all(calls.map((q) => aiJudge(card.questions[q], c.answers[c.activeId][q], c.answers[c.partnerId][q])))
        .catch((err) => { console.warn(`AI bot judging failed (${err.message}); using word lists`); return null; })
      : Promise.resolve(null);
    bots.filter((b) => !isPair(c, b.id)).forEach((b) => botLater(room, think(), () => {
      aiVerdicts.then((verdicts) => {
        if (room.phase !== phase || room.turn !== turn || c.judgeVotes[b.id]) return;
        c.judgeVotes[b.id] = verdicts
          ? { yes: calls.filter((q, i) => verdicts[i]), abstain: [] }
          : heuristicVote();
        sync(room);
        maybeAllJudged(room);
      });
    }));
  }
}

// Deal 3 cards, trying to give a mix of difficulties so the choice is a real gamble.
function dealHand(room) {
  const enabled = enabledDifficulties(room);
  const available = (respectHistory) => CARDS.filter((c) => enabled.includes(c.difficulty)
    && !room.usedThisGame.has(c.id)
    && (!respectHistory || !room.history.has(c.id)));

  let pool = available(room.settings.freshOnly);
  if (pool.length < 3 && room.settings.freshOnly) {
    room.deckRecycled = true; // every fresh card has been played; start reusing old ones
    pool = available(false);
  }
  if (pool.length < 3) {
    room.usedThisGame.clear();
    pool = available(false);
  }

  const hand = [];
  const order = shuffle(enabled);
  for (let i = 0; i < 3; i++) {
    const want = order[i % order.length];
    let options = pool.filter((c) => c.difficulty === want && !hand.includes(c));
    if (!options.length) options = pool.filter((c) => !hand.includes(c));
    hand.push(pickRandom(options));
  }
  hand.forEach((c) => room.usedThisGame.add(c.id));
  return hand.sort((a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty));
}

function addPoints(room, points) {
  room.lastPoints = points;
  for (const [id, pts] of Object.entries(points)) {
    const p = playerById(room, id);
    if (p) p.score += pts;
  }
}

function freshStats() {
  return { matches: 0, misses: 0, bigPoints: 0, betsRight: 0, melds: 0, bestStreak: 0 };
}

// ---------------------------------------------------------------------------
// Close calls: only answers that are plausibly the same go to the Audience.
// ---------------------------------------------------------------------------
function closeness(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  let score = Math.min(x.length, y.length) >= 4 ? 1 - levenshtein(x, y) / Math.max(x.length, y.length) : 0;
  const shorter = x.length <= y.length ? x : y;
  const longer = shorter === x ? y : x;
  if (shorter.length >= 3 && longer.includes(shorter)) score = Math.max(score, 0.8); // "sun" / "Sunday"
  const words = (t) => new Set(String(t).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)).map(singular));
  const wa = words(a);
  const wb = words(b);
  if ([...wa].some((w) => wb.has(w))) score = Math.max(score, 0.7); // "ice cream" / "ice cream cone"
  return score;
}
const plausiblyClose = (a, b) => !!a && !!b && !similar(a, b) && closeness(a, b) >= 0.6;
const BOT_YES_CLOSENESS = 0.75; // bots only vote "match" when answers are really similar; otherwise they abstain

// A close call counts as a match when more Audience members say yes than no (abstentions don't count).
function tallyMatch(c, q) {
  let yes = 0;
  let no = 0;
  for (const ballot of Object.values(c.judgeVotes)) {
    if (ballot.abstain.includes(q)) continue;
    if (ballot.yes.includes(q)) yes++; else no++;
  }
  return yes > no;
}

// ---------------------------------------------------------------------------
// Game flow (one turn):
//   [intro, first game only]
//   choosing --(picked a card)--> spinning --> answering      (2 players: no spinner)
//            \-(picked a partner)-> voting --> answering
//   answering -> (close call, only for close answers) -> reveal <-> (appeal close call) -> scores -> next turn | final
// ---------------------------------------------------------------------------
function startGame(room) {
  if (connected(room).length < MIN_PLAYERS) return;
  room.players.forEach((p) => { p.score = 0; p.stats = freshStats(); p.meldStreak = 0; });
  room.lastPoints = {};
  room.pairStats = {};
  room.usedThisGame = new Set();
  room.deckRecycled = false;
  room.awards = [];
  room.turn = 0;
  room.turnPointer = Math.floor(Math.random() * room.players.length) - 1;
  room.current = null;
  if (room.settings.intro) return setPhase(room, 'intro', SECONDS.intro, () => finishIntro(room));
  nextTurn(room);
}

function finishIntro(room) {
  if (room.phase !== 'intro') return;
  room.settings.intro = false; // shown once per room; the host can switch it back on in setup
  nextTurn(room);
}

function nextTurn(room) {
  const here = connected(room);
  if (here.length < 2 || !humans(room).length) return backToLobby(room);
  // Rotate through players in join order, skipping anyone who has dropped out.
  let active = null;
  for (let i = 0; i < room.players.length && !active; i++) {
    room.turnPointer = (room.turnPointer + 1) % room.players.length;
    const p = room.players[room.turnPointer];
    if (p.connected) active = p;
  }
  const others = here.filter((p) => p !== active);
  room.turn++;
  room.lastPoints = {};
  room.current = {
    activeId: active.id,
    partnerId: null,
    onlyPartnerId: others.length === 1 ? others[0].id : null, // 2 players: no choice to make
    mode: null, // 'card' | 'partner'
    hand: dealHand(room),
    cardIndex: null,
    spinCandidates: [],
    votes: {},
    voteTally: null,
    answers: {}, // pair: playerId -> [a, b, c]
    bets: {}, // Audience: playerId -> 0..3
    autoMatch: [false, false, false],
    closeCalls: [], // question indexes the Audience is judging
    judgeVotes: {}, // playerId -> { yes: [q], abstain: [q] }
    inAppeal: false,
    appealedQs: [],
    lastAppeal: null,
    questions: null,
    revision: 0,
    results: null,
  };
  setPhase(room, 'choosing', SECONDS.choose, () => chooseCard(room, Math.floor(Math.random() * 3)));
}

function chooseCard(room, cardIndex) {
  const c = room.current;
  if (room.phase !== 'choosing' || ![0, 1, 2].includes(cardIndex)) return;
  c.mode = 'card';
  c.cardIndex = cardIndex;
  const candidates = connected(room).filter((p) => p.id !== c.activeId);
  c.partnerId = pickRandom(candidates).id;
  if (candidates.length === 1) return startAnswering(room); // nothing to spin for
  c.spinCandidates = candidates.map((p) => p.id);
  setPhase(room, 'spinning', SECONDS.spin, () => startAnswering(room));
}

function choosePartner(room, partnerId) {
  const c = room.current;
  const partner = playerById(room, partnerId);
  if (room.phase !== 'choosing' || c.onlyPartnerId || !partner || !partner.connected || partnerId === c.activeId) return;
  c.mode = 'partner';
  c.partnerId = partnerId;
  if (!audience(room).length) {
    c.cardIndex = Math.floor(Math.random() * 3);
    return startAnswering(room);
  }
  setPhase(room, 'voting', SECONDS.vote, () => finishVoting(room));
}

const isPair = (c, id) => id === c.activeId || id === c.partnerId;
const audience = (room) => connected(room).filter((p) => !isPair(room.current, p.id));
const pairHasHuman = (room) => [room.current.activeId, room.current.partnerId].some((id) => {
  const p = playerById(room, id);
  return p && !p.bot && p.connected;
});

function maybeAllVoted(room) {
  if (room.phase !== 'voting') return;
  const v = audience(room);
  if (!v.length || v.every((p) => room.current.votes[p.id] !== undefined)) finishVoting(room);
}

function finishVoting(room) {
  if (room.phase !== 'voting') return;
  const c = room.current;
  const tally = [0, 0, 0];
  Object.values(c.votes).forEach((i) => { tally[i]++; });
  const best = Math.max(...tally);
  const tied = [0, 1, 2].filter((i) => tally[i] === best);
  c.voteTally = tally;
  c.cardIndex = pickRandom(tied);
  startAnswering(room);
}

function startAnswering(room) {
  const card = room.current.hand[room.current.cardIndex];
  room.history.add(card.id);
  if (room.hostSocketId) io.to(room.hostSocketId).emit('card:played', { id: card.id });
  setPhase(room, 'answering', room.settings.answerSeconds, () => endAnswering(room));
}

function maybeAllAnswered(room) {
  if (room.phase !== 'answering') return;
  const c = room.current;
  const pairDone = [c.activeId, c.partnerId].every((id) => {
    const p = playerById(room, id);
    return c.answers[id] || !p || !p.connected;
  });
  const audienceDone = !room.settings.audienceBets || audience(room).every((p) => c.bets[p.id] !== undefined);
  if (pairDone && audienceDone) endAnswering(room);
}

function endAnswering(room) {
  if (room.phase !== 'answering') return;
  const c = room.current;
  const a = c.answers[c.activeId] || [];
  const b = c.answers[c.partnerId] || [];
  c.autoMatch = [0, 1, 2].map((q) => similar(a[q], b[q]));
  c.closeCalls = [0, 1, 2].filter((q) => !c.autoMatch[q] && plausiblyClose(a[q], b[q]));
  if (c.closeCalls.length && audience(room).length) {
    return setPhase(room, 'judging', SECONDS.judge, () => finishTurn(room));
  }
  finishTurn(room);
}

function maybeAllJudged(room) {
  if (room.phase !== 'judging') return;
  const v = audience(room);
  if (v.length && !v.every((p) => room.current.judgeVotes[p.id])) return;
  if (room.current.inAppeal) resolveAppeal(room);
  else finishTurn(room);
}

function finishTurn(room) {
  const c = room.current;
  if (!(room.phase === 'answering' || (room.phase === 'judging' && !c.inAppeal))) return;
  const card = c.hand[c.cardIndex];
  const a = c.answers[c.activeId] || [];
  const b = c.answers[c.partnerId] || [];
  c.questions = card.questions.map((question, q) => {
    const judged = c.closeCalls.includes(q);
    return { question, a: a[q] || null, b: b[q] || null, match: c.autoMatch[q] || (judged && tallyMatch(c, q)), judged, appealed: false };
  });
  c.snapshot = snapshotFor(room, c);
  applyTurn(room);
  openReveal(room, true);
}

// Scores can be re-done after an appeal, so remember everyone's numbers from before this turn.
function snapshotFor(room, c) {
  const players = {};
  room.players.forEach((p) => { players[p.id] = { score: p.score, meldStreak: p.meldStreak, stats: { ...p.stats } }; });
  const pairKey = [c.activeId, c.partnerId].sort().join('+');
  return { players, pairKey, pair: room.pairStats[pairKey] ? { ...room.pairStats[pairKey] } : null };
}

function restoreSnapshot(room, c) {
  const s = c.snapshot;
  room.players.forEach((p) => {
    const x = s.players[p.id];
    if (x) { p.score = x.score; p.meldStreak = x.meldStreak; p.stats = { ...x.stats }; }
  });
  if (s.pair) room.pairStats[s.pairKey] = { ...s.pair };
  else delete room.pairStats[s.pairKey];
}

function applyTurn(room) {
  const c = room.current;
  const card = c.hand[c.cardIndex];
  const questions = c.questions;
  const matchCount = questions.filter((x) => x.match).length;
  const pairPoints = SCORING[card.difficulty][matchCount];
  const meld = matchCount === 3;

  const points = {};
  const streaks = [];
  for (const id of [c.activeId, c.partnerId]) {
    const p = playerById(room, id);
    if (!p) continue;
    p.stats.matches += matchCount;
    p.stats.misses += 3 - matchCount;
    if (card.difficulty === 'hard' || card.difficulty === 'telepathic') p.stats.bigPoints += pairPoints;
    let bonus = 0;
    if (meld) {
      p.meldStreak += 1;
      p.stats.melds += 1;
      p.stats.bestStreak = Math.max(p.stats.bestStreak, p.meldStreak);
      bonus = (p.meldStreak - 1) * STREAK_BONUS;
      if (p.meldStreak > 1) streaks.push({ playerId: id, streak: p.meldStreak, bonus });
    } else {
      p.meldStreak = 0;
    }
    if (pairPoints + bonus) points[id] = pairPoints + bonus;
  }

  const pairKey = [c.activeId, c.partnerId].sort().join('+');
  room.pairStats[pairKey] = room.pairStats[pairKey] || { ids: [c.activeId, c.partnerId], matches: 0, turns: 0 };
  room.pairStats[pairKey].matches += matchCount;
  room.pairStats[pairKey].turns += 1;

  const bets = [];
  if (room.settings.audienceBets) {
    for (const [playerId, bet] of Object.entries(c.bets)) {
      const right = bet === matchCount;
      const p = playerById(room, playerId);
      if (right) {
        points[playerId] = (points[playerId] || 0) + BET_POINTS;
        if (p) p.stats.betsRight += 1;
      }
      bets.push({ playerId, bet, right, points: right ? BET_POINTS : 0 });
    }
  }

  addPoints(room, points);
  c.results = {
    questions: questions.map((x) => ({ ...x })),
    matchCount, pairPoints, meld, streaks, bets,
    difficulty: card.difficulty,
    revision: c.revision,
    appeal: c.lastAppeal,
  };
}

function appealableQs(room) {
  const c = room.current;
  if (!c || !c.questions) return [];
  return c.questions.map((x, q) => ({ x, q }))
    .filter(({ x, q }) => !x.match && x.a && x.b && !c.appealedQs.includes(q))
    .map(({ q }) => q);
}

function openReveal(room, first) {
  const c = room.current;
  const animation = first ? 1 + c.questions.length * REVEAL_STEP + 1.5 : 2;
  const appealWindow = pairHasHuman(room) && appealableQs(room).length ? 10 : 3;
  const bets = c.results.bets.length ? 1.5 : 0;
  setPhase(room, 'reveal', Math.ceil(animation + appealWindow + bets), () => showScores(room));
}

// "We meant the same thing": the pair asks the Audience to rule on one mismatch.
function appeal(room, p, q) {
  const c = room.current;
  if (room.phase !== 'reveal' || !isPair(c, p.id) || !appealableQs(room).includes(q)) return;
  c.appealedQs.push(q);
  c.closeCalls = [q];
  c.judgeVotes = {};
  c.inAppeal = true;
  c.appealBy = p.id;
  if (!audience(room).length) return resolveAppeal(room, true); // 2 players: you're a team, so it counts
  setPhase(room, 'judging', SECONDS.appeal, () => resolveAppeal(room));
}

function resolveAppeal(room, force) {
  const c = room.current;
  if (!c || !c.inAppeal || (room.phase !== 'judging' && room.phase !== 'reveal')) return;
  const q = c.closeCalls[0];
  const upheld = force === true || tallyMatch(c, q);
  c.inAppeal = false;
  c.lastAppeal = { q, upheld };
  c.questions[q].judged = true;
  if (upheld) { c.questions[q].match = true; c.questions[q].appealed = true; }
  c.revision += 1;
  restoreSnapshot(room, c);
  applyTurn(room);
  openReveal(room, false);
}

function leader(room) {
  const top = Math.max(...room.players.map((p) => p.score));
  return top >= room.settings.target ? top : null;
}

function endGame(room) {
  room.awards = computeAwards(room);
  setPhase(room, 'final');
}

function showScores(room) {
  setPhase(room, 'scores', SECONDS.scores, () => (leader(room) !== null ? endGame(room) : nextTurn(room)));
}

function advance(room) {
  if (room.phase === 'intro') finishIntro(room);
  else if (room.phase === 'reveal') showScores(room);
  else if (room.phase === 'scores') {
    if (leader(room) !== null) endGame(room);
    else nextTurn(room);
  }
}

function leaveRoom(room, p) {
  p.connected = false;
  p.socketId = null;
  p.token = null; // a fresh join is needed to come back
  if (room.phase === 'lobby') room.players = room.players.filter((x) => x !== p);
  sync(room);
  maybeAllVoted(room);
  maybeAllAnswered(room);
  maybeAllJudged(room);
}

// ---------------------------------------------------------------------------
// End-of-game awards
// ---------------------------------------------------------------------------
function computeAwards(room) {
  const awards = [];
  const best = (statFn, min = 1) => {
    const scored = room.players.filter((p) => p.stats).map((p) => ({ p, v: statFn(p) }));
    const top = Math.max(0, ...scored.map((x) => x.v));
    if (top < min) return null;
    return { players: scored.filter((x) => x.v === top).map((x) => x.p), value: top };
  };
  const names = (list) => list.map((p) => ({ name: p.name, color: p.color }));
  const solo = (list) => list.map((p) => names([p]));

  const pairs = Object.values(room.pairStats);
  const topPair = Math.max(0, ...pairs.map((x) => x.matches));
  if (topPair > 0) {
    const winners = pairs.filter((x) => x.matches === topPair);
    awards.push({
      icon: '💞',
      title: 'Soulmates',
      blurb: `Most matches as a pair (${topPair})`,
      groups: winners.map((x) => names(x.ids.map((id) => playerById(room, id)).filter(Boolean))),
    });
  }
  const melder = best((p) => p.stats.melds);
  if (melder) awards.push({ icon: '🧠', title: 'Mind Melder', blurb: `Most perfect 3/3 rounds (${melder.value})`, groups: solo(melder.players) });
  const master = best((p) => p.stats.bigPoints);
  if (master) awards.push({ icon: '🔮', title: 'Telepathy Master', blurb: `Most points from Hard & Telepathic cards (${master.value})`, groups: solo(master.players) });
  const teller = best((p) => p.stats.betsRight);
  if (teller) awards.push({ icon: '🎱', title: 'Fortune Teller', blurb: `Most correct audience bets (${teller.value})`, groups: solo(teller.players) });
  const wolf = best((p) => p.stats.misses, 2);
  if (wolf) awards.push({ icon: '🐺', title: 'Lone Wolf', blurb: `Most answers nobody matched (${wolf.value})`, groups: solo(wolf.players) });
  return awards;
}

function backToLobby(room) {
  room.players = room.players.filter((p) => p.connected);
  room.players.forEach((p) => { p.score = 0; });
  room.current = null;
  room.lastPoints = {};
  room.turn = 0;
  setPhase(room, 'lobby');
}

function changeSetting(room, key, value) {
  if (room.phase !== 'lobby') return;
  const s = room.settings;
  if (key === 'target' && TARGET_CHOICES.includes(Number(value))) s.target = Number(value);
  if (key === 'audienceBets') s.audienceBets = !!value;
  if (key === 'freshOnly') s.freshOnly = !!value;
  if (key === 'intro') s.intro = !!value;
  if (key === 'botSkill' && BOT_SKILLS.includes(value)) s.botSkill = value;
  if (key === 'answerSeconds' && ANSWER_CHOICES.includes(Number(value))) s.answerSeconds = Number(value);
  if (key === 'difficulty' && value && DIFFICULTIES.includes(value.name)) {
    const next = { ...s.difficulties, [value.name]: !!value.on };
    if (DIFFICULTIES.some((d) => next[d])) s.difficulties = next; // keep at least one on
  }
  sync(room);
}

// ---------------------------------------------------------------------------
// Views (what each screen is allowed to know)
// ---------------------------------------------------------------------------
const pub = (p) => (p ? { id: p.id, name: p.name, color: p.color, face: p.face, score: p.score, connected: p.connected, bot: !!p.bot } : null);

function ranking(room) {
  return room.players.slice().sort((a, b) => b.score - a.score).map(pub);
}

function decorate(room, id) {
  const p = playerById(room, id);
  return p ? { name: p.name, color: p.color } : { name: '?', color: '#888' };
}

// Shared turn info. Questions stay hidden until the card is locked in.
function turnView(room) {
  const c = room.current;
  if (!c || room.phase === 'lobby' || room.phase === 'final') return null;
  const cardRevealed = ['answering', 'judging', 'reveal', 'scores'].includes(room.phase);
  return {
    active: pub(playerById(room, c.activeId)),
    partner: pub(playerById(room, c.partnerId)),
    mode: c.mode,
    hand: c.hand.map((card) => ({ hint: card.hint, difficulty: card.difficulty })),
    cardIndex: c.cardIndex,
    card: cardRevealed && c.cardIndex !== null ? c.hand[c.cardIndex] : null,
    voteTally: c.voteTally,
    onlyPartner: c.onlyPartnerId ? pub(playerById(room, c.onlyPartnerId)) : null,
    inAppeal: c.inAppeal,
  };
}

function baseView(room) {
  const host = vipOf(room);
  return {
    hostName: host ? host.name : null,
    answerChoices: ANSWER_CHOICES,
    botSkills: BOT_SKILLS,
    aiBots: aiEnabled(),
    revealStep: REVEAL_STEP,
    code: room.code,
    phase: room.phase,
    endsAt: room.phaseEndsAt,
    duration: room.phaseSeconds,
    now: Date.now(),
    turn: room.turn,
    settings: room.settings,
    scoring: SCORING,
    betPoints: BET_POINTS,
    targetChoices: TARGET_CHOICES,
    minPlayers: MIN_PLAYERS,
    playerCount: connected(room).length,
    freshLeft: freshLeft(room),
    deckRecycled: room.deckRecycled,
    current: turnView(room),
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
  v.totalCards = CARDS.length;
  v.historyCount = room.history.size;
  v.players = room.players.map((p) => ({
    ...pub(p),
    vip: !!(vip && vip.id === p.id),
    roundPoints: room.lastPoints[p.id] || 0,
    streak: p.meldStreak || 0,
    answered: !!(c && (c.answers[p.id] || c.bets[p.id] !== undefined)),
    voted: !!(c && c.votes[p.id] !== undefined),
    judged: !!(c && c.judgeVotes[p.id]),
  }));
  if (v.current) {
    if (room.phase === 'spinning') {
      v.current.spin = { candidates: c.spinCandidates.map((id) => pub(playerById(room, id))), partnerId: c.partnerId };
    }
    if (room.phase === 'voting' || room.phase === 'answering' || room.phase === 'judging') {
      v.current.audience = audience(room).map((p) => p.id);
    }
    if (room.phase === 'judging') {
      v.current.closeCalls = c.closeCalls.map((q) => ({
        question: c.hand[c.cardIndex].questions[q],
        a: c.answers[c.activeId][q],
        b: c.answers[c.partnerId][q],
      }));
    }
    if (room.phase === 'reveal') v.current.canAppeal = pairHasHuman(room) && appealableQs(room).length > 0;
    if ((room.phase === 'reveal' || room.phase === 'scores') && c.results) {
      v.current.results = {
        ...c.results,
        bets: c.results.bets.map((x) => ({ ...x, ...decorate(room, x.playerId) })),
        streaks: c.results.streaks.map((x) => ({ ...x, ...decorate(room, x.playerId) })),
      };
    }
  }
  if (room.phase === 'final') {
    v.ranking = ranking(room);
    v.awards = room.awards;
  }
  return v;
}

function playerView(room, p) {
  const c = room.current;
  const vip = vipOf(room);
  const v = baseView(room);
  v.role = 'player';
  v.me = { ...pub(p), vip: !!(vip && vip.id === p.id), streak: p.meldStreak || 0 };
  const order = ranking(room);
  v.rank = order.findIndex((x) => x.id === p.id) + 1;
  v.roundPoints = room.lastPoints[p.id] || 0;
  if (room.phase === 'lobby') {
    v.bots = room.players.filter((x) => x.bot).map(pub);
    v.lobbyPlayers = connected(room).map((x) => ({ ...pub(x), vip: !!(vip && vip.id === x.id) }));
  }
  if (v.current) {
    const t = v.current;
    t.role = p.id === c.activeId ? 'active' : p.id === c.partnerId ? 'partner' : 'audience';
    if (room.phase === 'choosing' && t.role === 'active') {
      t.partnerOptions = connected(room).filter((x) => x.id !== p.id).map(pub);
    }
    if (room.phase === 'voting') t.myVote = c.votes[p.id] !== undefined ? c.votes[p.id] : null;
    if (room.phase === 'answering' || room.phase === 'judging') {
      t.myAnswers = c.answers[p.id] || null;
      t.myBet = c.bets[p.id] !== undefined ? c.bets[p.id] : null;
    }
    if (room.phase === 'judging' && t.role === 'audience') {
      t.closeCalls = c.closeCalls.map((q) => ({
        q,
        question: c.hand[c.cardIndex].questions[q],
        a: c.answers[c.activeId][q],
        b: c.answers[c.partnerId][q],
      }));
      t.myJudged = !!c.judgeVotes[p.id];
    }
    if (room.phase === 'reveal' && t.role !== 'audience' && c.questions) {
      const mine = p.id === c.activeId ? 'a' : 'b';
      const theirs = mine === 'a' ? 'b' : 'a';
      t.appealable = appealableQs(room).map((q) => ({ q, question: c.questions[q].question, mine: c.questions[q][mine], theirs: c.questions[q][theirs] }));
      t.revision = c.revision;
      t.lastAppeal = c.lastAppeal;
    }
    if (room.phase === 'scores' && c.results) {
      t.matchCount = c.results.matchCount;
      t.meld = c.results.meld;
      const myBet = c.results.bets.find((x) => x.playerId === p.id);
      t.myBetResult = myBet || null;
    }
  }
  if (room.phase === 'final') {
    v.ranking = order;
    v.myAwards = room.awards.filter((a) => a.groups.some((g) => g.some((w) => w.name === p.name))).map((a) => `${a.icon} ${a.title}`);
  }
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
function attachHost(room, socket, played) {
  if (room.hostSocketId && room.hostSocketId !== socket.id) {
    io.to(room.hostSocketId).emit('host:replaced');
  }
  if (Array.isArray(played)) {
    const known = new Set(CARDS.map((c) => c.id));
    played.forEach((id) => { if (known.has(id)) room.history.add(id); });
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

function cleanAnswers(list) {
  if (!Array.isArray(list)) return null;
  const out = [0, 1, 2].map((i) => cleanText(list[i], 40));
  return out.some(Boolean) ? out : null;
}

io.on('connection', (socket) => {
  // ----- Host (TV) -----
  socket.on('host:create', (payload, cb) => {
    payload = payload || {};
    const room = createRoom(payload.origin);
    attachHost(room, socket, payload.played);
    console.log(`Room ${room.code} created`);
    ack(cb, { ok: true, code: room.code });
  });

  socket.on('host:resume', (payload, cb) => {
    payload = payload || {};
    const room = rooms.get(String(payload.code || '').toUpperCase());
    if (!room) return ack(cb, { ok: false });
    attachHost(room, socket, payload.played);
    ack(cb, { ok: true, code: room.code });
  });

  socket.on('host:resetHistory', () => {
    const room = hostRoom(socket);
    if (!room) return;
    room.history.clear();
    room.deckRecycled = false;
    sync(room);
  });

  socket.on('host:start', () => {
    const room = hostRoom(socket);
    if (room && room.phase === 'lobby') startGame(room);
  });

  socket.on('host:setting', (payload) => {
    const room = hostRoom(socket);
    if (room && payload) changeSetting(room, payload.key, payload.value);
  });

  socket.on('host:skip', () => {
    const room = hostRoom(socket);
    if (room) advance(room);
  });

  socket.on('host:addBot', () => {
    const room = hostRoom(socket);
    if (room) addBot(room);
  });

  socket.on('host:removeBot', (payload) => {
    const room = hostRoom(socket);
    if (room && payload) removeBot(room, String(payload.id || ''));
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
          stats: freshStats(),
          meldStreak: 0,
          connected: false,
          socketId: null,
          removeTimer: null,
          face: FACE_IDS.find((f) => !room.players.some((x) => x.face === f)) || pickRandom(FACE_IDS),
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
    if (FACE_IDS.includes(payload.face)) p.face = payload.face;
    socket.data.room = room.code;
    socket.data.playerId = p.id;
    sync(room);
    ack(cb, { ok: true, code: room.code, name: p.name });
  });

  socket.on('player:start', () => {
    const { room, p } = playerCtx(socket);
    if (room && room.phase === 'lobby' && vipOf(room) === p) startGame(room);
  });

  socket.on('player:setting', (payload) => {
    const { room, p } = playerCtx(socket);
    if (room && payload && vipOf(room) === p) changeSetting(room, payload.key, payload.value);
  });

  socket.on('player:choose', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'choosing' || room.current.activeId !== p.id || !payload) return;
    if (payload.mode === 'card') chooseCard(room, Number(payload.cardIndex));
    if (payload.mode === 'partner') choosePartner(room, String(payload.partnerId || ''));
  });

  socket.on('player:vote', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'voting' || isPair(room.current, p.id)) return;
    const idx = Number(payload && payload.cardIndex);
    if (![0, 1, 2].includes(idx) || room.current.votes[p.id] !== undefined) return;
    room.current.votes[p.id] = idx;
    sync(room);
    maybeAllVoted(room);
  });

  socket.on('player:answers', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'answering' || !isPair(room.current, p.id) || room.current.answers[p.id]) return;
    const answers = cleanAnswers(payload && payload.answers);
    if (!answers) return;
    room.current.answers[p.id] = answers;
    sync(room);
    maybeAllAnswered(room);
  });

  socket.on('player:bet', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'answering' || !room.settings.audienceBets || isPair(room.current, p.id)) return;
    const bet = Number(payload && payload.bet);
    if (![0, 1, 2, 3].includes(bet) || room.current.bets[p.id] !== undefined) return;
    room.current.bets[p.id] = bet;
    sync(room);
    maybeAllAnswered(room);
  });

  socket.on('player:judge', (payload) => {
    const { room, p } = playerCtx(socket);
    if (!room || room.phase !== 'judging' || isPair(room.current, p.id) || room.current.judgeVotes[p.id]) return;
    const c = room.current;
    const yes = Array.isArray(payload && payload.matches)
      ? payload.matches.map(Number).filter((q) => c.closeCalls.includes(q)) : [];
    c.judgeVotes[p.id] = { yes, abstain: [] };
    sync(room);
    maybeAllJudged(room);
  });

  socket.on('player:appeal', (payload) => {
    const { room, p } = playerCtx(socket);
    if (room && payload) appeal(room, p, Number(payload.q));
  });

  socket.on('player:rename', (payload, cb) => {
    const { room, p } = playerCtx(socket);
    if (!room) return ack(cb, { ok: false, error: 'Not in a room.' });
    const name = cleanText(payload && payload.name, 12);
    if (!name) return ack(cb, { ok: false, error: 'Type a name.' });
    if (room.players.some((x) => x !== p && x.name.toLowerCase() === name.toLowerCase())) return ack(cb, { ok: false, error: 'Someone already has that name.' });
    p.name = name;
    sync(room);
    ack(cb, { ok: true, name });
  });

  socket.on('player:face', (payload) => {
    const { room, p } = playerCtx(socket);
    const face = payload && payload.face;
    if (!room || !FACE_IDS.includes(face)) return;
    p.face = face;
    sync(room);
  });

  socket.on('player:leave', (payload, cb) => {
    const { room, p } = playerCtx(socket);
    if (room) leaveRoom(room, p);
    socket.data.playerId = null;
    socket.data.room = null;
    ack(cb, { ok: true });
  });

  socket.on('player:skip', () => {
    const { room, p } = playerCtx(socket);
    if (room && vipOf(room) === p) advance(room);
  });

  socket.on('player:addBot', () => {
    const { room, p } = playerCtx(socket);
    if (room && vipOf(room) === p) addBot(room);
  });

  socket.on('player:removeBot', (payload) => {
    const { room, p } = playerCtx(socket);
    if (room && payload && vipOf(room) === p) removeBot(room, String(payload.id || ''));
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
    // Don't let one dropped phone stall the whole room.
    maybeAllVoted(room);
    maybeAllAnswered(room);
    maybeAllJudged(room);
  });
});

// Forget rooms nobody has touched in 30 minutes.
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (room.hostSocketId || humans(room).length) room.touched = now;
    else if (now - room.touched > 30 * 60 * 1000) {
      clearTimeout(room.timer);
      (room.botTimers || []).forEach(clearTimeout);
      rooms.delete(code);
    }
  }
}, 60 * 1000).unref();

if (require.main === module) {
  (async () => {
    JOIN_BASE = (process.env.PUBLIC_URL || `http://${await lanAddress()}:${PORT}`).replace(/\/$/, '');
    server.listen(PORT, () => {
      console.log('');
      console.log('  Brainwaves is running!');
      console.log(`  TV screen:   http://localhost:${PORT}`);
      console.log(`  Phones join: ${JOIN_BASE}/play`);
      console.log(aiEnabled() ? `  AI bots: on (${AI_MODEL})` : '  AI bots: off (set ANTHROPIC_API_KEY to turn them on)');
      const others = lanCandidates().map((c) => c.address).filter((ip) => !JOIN_BASE.includes(ip));
      if (others.length) console.log(`  (If phones can't connect, try: ${others.map((ip) => `http://${ip}:${PORT}/play`).join('  ')})`);
      console.log('');
    });
  })();
}

module.exports = { normalize, similar, closeness, plausiblyClose };
