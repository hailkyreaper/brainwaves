// Plays a full game with bot players against a running server.
//   PORT=3999 node server.js   then   PORT=3999 node test/simulate.js
const { io } = require('socket.io-client');

const URL = `http://localhost:${process.env.PORT || 3000}`;
const opts = { transports: ['websocket'], forceNew: true };
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
setTimeout(() => fail('timed out'), 60000);

const host = io(URL, opts);
const phasesSeen = new Set();
let hostState = null;
host.on('state', (s) => { hostState = s; phasesSeen.add(s.phase); });

function makePlayer(name, code, answerFor) {
  const sock = io(URL, opts);
  const bot = { name, sock, state: null, token: `tok-${name}` };
  sock.on('state', (s) => {
    bot.state = s;
    const c = s.current;
    if (s.phase === 'answering' && c.myAnswer == null) sock.emit('player:answer', { text: answerFor(c) });
    if (s.phase === 'judging' && s.judging) sock.emit('player:judge', { matches: s.judging.guesses.filter((g) => g.suggested).map((g) => g.id) });
    if ((s.phase === 'reveal' || s.phase === 'scores') && s.me.vip) setTimeout(() => sock.emit('player:skip'), 250);
  });
  bot.join = () => new Promise((res) => sock.emit('player:join', { code, name, token: bot.token }, res));
  return bot;
}

host.emit('host:create', {}, async ({ ok, code }) => {
  if (!ok) fail('could not create room');
  console.log('room', code);

  const bots = [
    makePlayer('Ana', code, (c) => (c.isReader ? 'Pizza' : 'pizzas')),
    makePlayer('Ben', code, () => 'pizza'),
    makePlayer('Cy', code, () => 'tacos'),
  ];
  for (const b of bots) {
    const r = await b.join();
    if (!r.ok) fail(`join ${b.name}: ${r.error}`);
  }
  const dupe = await new Promise((res) => io(URL, opts).emit('player:join', { code, name: 'ana', token: 'x' }, res));
  if (dupe.ok) fail('duplicate name was allowed');

  const bad = await new Promise((res) => io(URL, opts).emit('player:join', { code: 'ZZZZ', name: 'Q', token: 'y' }, res));
  if (bad.ok) fail('joined a room that does not exist');

  await new Promise((r) => setTimeout(r, 200));
  if (hostState.players.length !== 3) fail(`host sees ${hostState.players.length} players`);
  bots[0].sock.emit('player:start');

  // Mid-game: Cy's phone drops and reconnects.
  setTimeout(async () => {
    bots[2].sock.disconnect();
    await new Promise((r) => setTimeout(r, 300));
    bots[2].sock.connect();
    const r = await bots[2].join();
    if (!r.ok) fail('rejoin failed');
    console.log('Cy reconnected during', hostState.phase);
  }, 400);

  const poll = setInterval(() => {
    if (hostState.phase !== 'final') return;
    clearInterval(poll);
    console.log('phases seen:', [...phasesSeen].join(', '));
    console.log('final ranking:', hostState.ranking.map((p) => `${p.name}=${p.score}`).join(' '));
    for (const ph of ['lobby', 'answering', 'judging', 'reveal', 'scores', 'final']) {
      if (!phasesSeen.has(ph)) fail(`never saw phase ${ph}`);
    }
    const cy = hostState.ranking.find((p) => p.name === 'Cy');
    if (hostState.ranking.length !== 3) fail('player duplicated on reconnect');
    if (cy.score !== 0) fail('Cy should never match anyone');
    if (hostState.ranking[0].score <= 0) fail('nobody scored');
    console.log('PASS');
    process.exit(0);
  }, 100);
});
