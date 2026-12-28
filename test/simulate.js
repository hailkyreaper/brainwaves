// Plays a full game with bot players against a running server.
//   PowerShell:  $env:PORT=3999; node server.js     then     $env:PORT=3999; node test/simulate.js
const { io } = require('socket.io-client');
const CARDS = require('../cards');

const URL = `http://localhost:${process.env.PORT || 3000}`;
const opts = { transports: ['websocket'], forceNew: true };
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
setTimeout(() => fail('timed out'), 90000);

// Pretend this TV has already played every medium card on a previous night.
const alreadyPlayed = CARDS.filter((c) => c.difficulty === 'medium').map((c) => c.id);

const host = io(URL, opts);
const phasesSeen = new Set();
const modesSeen = new Set();
const difficultiesSeen = new Set();
const playedThisGame = [];
let melds = 0;
let cyPaired = false;
let appealSeen = false;
let hostState = null;
host.on('card:played', ({ id }) => playedThisGame.push(id));
host.on('state', (s) => {
  if (process.env.TRACE && (!hostState || hostState.phase !== s.phase)) console.log(`${(Date.now() % 100000) / 1000}s ${s.phase} turn ${s.turn}${s.current && s.current.inAppeal ? ' (appeal)' : ''}`);
  if (s.phase === 'reveal' && (!hostState || hostState.phase !== 'reveal') && s.current.results.meld) melds++;
  hostState = s;
  phasesSeen.add(s.phase);
  if (s.phase === 'judging' && s.current.inAppeal) appealSeen = true;
  if (s.current && s.current.mode) modesSeen.add(s.current.mode);
  if (s.current && s.current.card) difficultiesSeen.add(s.current.card.difficulty);
  if (s.phase === 'answering' && [s.current.active, s.current.partner].some((p) => p && p.name === 'Cy')) cyPaired = true;
});

// Everyone thinks alike except Cy. "pizza pie" vs "Pizza" is close (goes to a close call);
// "cat" vs "dogs" is an obvious miss (never voted on, but can be appealed after the reveal).
const ANSWERS = { default: ['Pizza', 'dogs', 'red'], Cy: ['pizza pie', 'cat', 'blue'] };

function makePlayer(name, code) {
  const sock = io(URL, opts);
  const bot = { name, sock, token: `tok-${name}` };
  const acted = new Set();
  const once = (key, fn) => { if (!acted.has(key)) { acted.add(key); fn(); } };
  sock.on('state', (s) => {
    const t = s.current;
    const k = `${s.turn}:${s.phase}`;
    if (s.phase === 'choosing' && t.role === 'active') {
      once(k, () => (s.turn % 2
        ? sock.emit('player:choose', { mode: 'card', cardIndex: 2 })
        : sock.emit('player:choose', { mode: 'partner', partnerId: t.partnerOptions[0].id })));
    }
    if (s.phase === 'voting' && t.role === 'audience') once(k, () => sock.emit('player:vote', { cardIndex: 0 }));
    if (s.phase === 'answering') {
      if (t.role !== 'audience' && !t.myAnswers) once(k, () => sock.emit('player:answers', { answers: ANSWERS[name] || ANSWERS.default }));
      if (t.role === 'audience' && s.settings.audienceBets && t.myBet == null) once(k, () => sock.emit('player:bet', { bet: 3 }));
    }
    if (s.phase === 'judging' && t.role === 'audience' && !t.myJudged) {
      once(`${k}:${t.inAppeal}`, () => sock.emit('player:judge', { matches: [t.closeCalls[0].q] }));
    }
    if (s.phase === 'intro' && s.me.vip) once('intro', () => setTimeout(() => sock.emit('player:skip'), 200));
    if (s.phase === 'reveal' && t.appealable && t.appealable.length) once(`appeal:${s.turn}`, () => sock.emit('player:appeal', { q: t.appealable[0].q }));
    if (s.phase === 'reveal' && s.me.vip && (t.revision || !(t.appealable && t.appealable.length))) once(`${k}:${t.revision || 0}:skip`, () => setTimeout(() => sock.emit('player:skip'), 400));
    if (s.phase === 'scores' && s.me.vip) once(k, () => setTimeout(() => sock.emit('player:skip'), 150));
  });
  bot.join = () => new Promise((res) => sock.emit('player:join', { code, name, token: bot.token }, res));
  return bot;
}

host.emit('host:create', { played: alreadyPlayed }, async ({ ok, code }) => {
  if (!ok) fail('could not create room');
  console.log('room', code);

  const bots = ['Ana', 'Ben', 'Cy', 'Dee'].map((n) => makePlayer(n, code));
  for (const b of bots) {
    const r = await b.join();
    if (!r.ok) fail(`join ${b.name}: ${r.error}`);
  }
  const dupe = await new Promise((res) => io(URL, opts).emit('player:join', { code, name: 'ana', token: 'x' }, res));
  if (dupe.ok) fail('duplicate name was allowed');

  // Settings: can't switch every difficulty off.
  for (const d of ['easy', 'medium', 'hard', 'telepathic']) bots[0].sock.emit('player:setting', { key: 'difficulty', value: { name: d, on: false } });
  await new Promise((r) => setTimeout(r, 200));
  const onCount = Object.values(hostState.settings.difficulties).filter(Boolean).length;
  if (onCount !== 1) fail(`expected exactly one difficulty left on, got ${onCount}`);
  for (const d of ['easy', 'medium', 'hard', 'telepathic']) bots[0].sock.emit('player:setting', { key: 'difficulty', value: { name: d, on: true } });
  bots[0].sock.emit('player:setting', { key: 'target', value: 21 });
  await new Promise((r) => setTimeout(r, 200));
  if (hostState.settings.target !== 21) fail('VIP could not change target');
  if (hostState.freshLeft !== CARDS.length - alreadyPlayed.length) fail(`freshLeft ${hostState.freshLeft} is wrong`);
  bots[0].sock.emit('player:start');

  // Mid-game: Dee's phone drops and reconnects.
  setTimeout(async () => {
    bots[3].sock.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    bots[3].sock.connect();
    const r = await bots[3].join();
    if (!r.ok) fail('rejoin failed');
    console.log('Dee reconnected during', hostState.phase);
  }, 1500);

  const poll = setInterval(() => {
    if (hostState.phase !== 'final') return;
    clearInterval(poll);
    console.log('phases seen:', [...phasesSeen].join(', '));
    console.log('modes seen:', [...modesSeen].join(', '));
    console.log('difficulties played:', [...difficultiesSeen].join(', '));
    console.log('turns:', hostState.turn, '· mind melds:', melds);
    console.log('final ranking:', hostState.ranking.map((p) => `${p.name}=${p.score}`).join(' '));
    console.log('awards:', hostState.awards.map((a) => `${a.icon} ${a.title}: ${a.groups.map((g) => g.map((w) => w.name).join(' & ')).join(', ')}`).join(' | '));
    const expected = ['lobby', 'intro', 'choosing', 'spinning', 'voting', 'answering', 'reveal', 'scores', 'final'];
    if (cyPaired) expected.push('judging'); // close calls only happen when Cy answers differently
    for (const ph of expected) {
      if (!phasesSeen.has(ph)) fail(`never saw phase ${ph}`);
    }
    if (hostState.ranking.length !== 4) fail('player duplicated on reconnect');
    if (hostState.ranking[0].score < 21) fail('game ended before anyone reached the target');
    if (new Set(playedThisGame).size !== playedThisGame.length) fail('a card repeated within one game');
    if (playedThisGame.some((id) => alreadyPlayed.includes(id))) fail('an already-played card came back while fresh cards remain');
    if (difficultiesSeen.has('medium')) fail('medium card dealt even though all were already played');
    if (!melds) fail('expected at least one Mind Meld');
    if (cyPaired && !appealSeen) fail('expected at least one appeal to reach the Audience');
    console.log('appeal reached the Audience: yes');
    if (!hostState.awards.length) fail('no awards');
    console.log('PASS');
    process.exit(0);
  }, 100);
});
