// Checks small games: 1 human + 2 server bots, and 2 humans with no bots.
//   PowerShell:  $env:PORT=3999; node server.js     then     $env:PORT=3999; node test/bots.js
const { io } = require('socket.io-client');

const URL = `http://localhost:${process.env.PORT || 3000}`;
const opts = { transports: ['websocket'], forceNew: true };
const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
setTimeout(() => fail('timed out'), 240000);

function human(name, code) {
  const sock = io(URL, opts);
  const acted = new Set();
  const once = (key, fn) => { if (!acted.has(key)) { acted.add(key); fn(); } };
  sock.on('state', (s) => {
    const t = s.current;
    const k = `${s.turn}:${s.phase}`;
    if (s.phase === 'choosing' && t.role === 'active') {
      once(k, () => (s.turn % 2
        ? sock.emit('player:choose', { mode: 'card', cardIndex: 0 })
        : sock.emit('player:choose', { mode: 'partner', partnerId: t.partnerOptions[0].id })));
    }
    if (s.phase === 'voting' && t.role === 'audience') once(k, () => sock.emit('player:vote', { cardIndex: 1 }));
    if (s.phase === 'answering') {
      if (t.role !== 'audience' && !t.myAnswers) once(k, () => sock.emit('player:answers', { answers: ['pizza', 'dog', 'blue'] }));
      if (t.role === 'audience' && s.settings.audienceBets && t.myBet == null) once(k, () => sock.emit('player:bet', { bet: 1 }));
    }
    if (s.phase === 'judging' && t.role === 'audience' && !t.myJudged) once(k, () => sock.emit('player:judge', { matches: [] }));
    if (s.phase === 'intro' && s.me.vip) once('intro', () => setTimeout(() => sock.emit('player:skip'), 100));
    if ((s.phase === 'reveal' || s.phase === 'scores') && s.me.vip) once(k, () => setTimeout(() => sock.emit('player:skip'), 100));
  });
  return { sock, join: () => new Promise((res) => sock.emit('player:join', { code, name, token: `t-${name}-${code}` }, res)) };
}

function playGame(label, setup) {
  return new Promise((resolve) => {
    const host = io(URL, opts);
    const phases = new Set();
    let last = null;
    host.on('state', (s) => {
      last = s;
      phases.add(s.phase);
      if (s.phase === 'final') {
        console.log(`${label}: ${s.turn} turns, phases: ${[...phases].join(', ')}`);
        console.log(`  ranking: ${s.ranking.map((p) => `${p.bot ? '🤖' : ''}${p.name}=${p.score}`).join(' ')}`);
        host.disconnect();
        resolve({ ...s, phasesSeen: phases });
      }
    });
    host.emit('host:create', {}, async ({ code }) => {
      const vip = await setup(code, host);
      await new Promise((r) => setTimeout(r, 300));
      vip.sock.emit('player:setting', { key: 'target', value: 7 });
      await new Promise((r) => setTimeout(r, 200));
      if (last.playerCount < 2) fail(`${label}: only ${last.playerCount} players`);
      vip.sock.emit('player:start');
    });
  });
}

(async () => {
  // 1 human + 3 bots, bots added from the TV and the VIP's phone.
  const s1 = await playGame('1 human + 3 bots', async (code, host) => {
    const kai = human('Kai', code);
    if (!(await kai.join()).ok) fail('join');
    host.emit('host:addBot');
    kai.sock.emit('player:addBot');
    host.emit('host:addBot');
    await new Promise((r) => setTimeout(r, 300));
    return kai;
  });
  if (s1.ranking.filter((p) => p.bot).length !== 3) fail('expected 3 bots after adding 3');

  // 2 humans, no bots: no spinner, no vote, no Audience.
  const s2 = await playGame('2 humans', async (code) => {
    const a = human('Kai', code);
    const b = human('Wife', code);
    if (!(await a.join()).ok || !(await b.join()).ok) fail('join');
    return a;
  });
  if (s2.phasesSeen.has('spinning') || s2.phasesSeen.has('voting')) fail('2-player game showed a spinner or a vote');
  console.log('PASS');
  process.exit(0);
})();
