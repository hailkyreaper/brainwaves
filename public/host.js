/* Brainwaves — TV / host screen */
(() => {
  const socket = io();
  const app = document.getElementById('app');
  const STORE_KEY = 'bw-host-code';
  const PLAYED_KEY = 'bw-played-cards'; // card ids already played on this TV, across game nights
  const SPIN_MS = 4600;
  const STEP = 3; // seconds between question reveals

  const DIFF = {
    easy: { label: 'Easy', icon: '🟢' },
    medium: { label: 'Medium', icon: '🔵' },
    hard: { label: 'Hard', icon: '🟣' },
    telepathic: { label: 'Telepathic', icon: '🔮' },
  };

  let state = null;
  let clockOffset = 0;
  let screenKey = null;
  let roomCode = null;
  let pending = []; // timeouts belonging to the current screen
  let lastTick = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());
  const avatar = (p, cls = '') => `<span class="avatar ${cls}" style="background:${esc(p.color)};color:#1a0b2e">${initial(p.name)}</span>`;
  const named = (p) => `<b style="color:${esc(p.color)}">${esc(p.name)}</b>`;
  const later = (ms, fn) => pending.push(setTimeout(fn, ms));
  const diffBadge = (d, s) => `<span class="diff diff-${d}">${DIFF[d].icon} ${DIFF[d].label}${s ? ` · up to ${s.scoring[d][3]}` : ''}</span>`;

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } },
  };
  const played = {
    list() { try { return JSON.parse(store.get(PLAYED_KEY) || '[]'); } catch { return []; } },
    add(id) { const l = played.list(); if (!l.includes(id)) { l.push(id); store.set(PLAYED_KEY, JSON.stringify(l)); } },
    clear() { store.set(PLAYED_KEY, null); },
  };

  // ---------------------------------------------------------------- sound
  let ac = null;
  function initAudio() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; } }
    if (ac.state === 'suspended') ac.resume();
  }
  document.addEventListener('pointerdown', initAudio);
  document.addEventListener('keydown', initAudio);

  function tone(freq, dur = 0.15, type = 'sine', vol = 0.15, when = 0, slideTo = null) {
    if (!ac || ac.state !== 'running') return;
    const t = ac.currentTime + when;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  const sfx = {
    join: () => { tone(660, 0.12, 'triangle'); tone(990, 0.2, 'triangle', 0.12, 0.08); },
    leave: () => tone(400, 0.2, 'triangle', 0.08, 0, 250),
    submit: () => tone(880, 0.08, 'sine', 0.1),
    tick: () => tone(1250, 0.05, 'square', 0.04),
    click: () => tone(1800, 0.03, 'square', 0.05),
    deal: () => [0, 0.15, 0.3].forEach((w) => tone(300, 0.12, 'triangle', 0.08, w, 600)),
    whoosh: () => tone(200, 0.6, 'sawtooth', 0.05, 0, 1400),
    mystic: () => [392, 466, 587, 698].forEach((f, i) => tone(f, 0.6, 'sine', 0.08, i * 0.12)),
    match: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.13, i * 0.06)),
    miss: () => tone(220, 0.3, 'sawtooth', 0.06, 0, 140),
    fanfare: () => [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'triangle', 0.13, i * 0.14)),
    meld: () => {
      [262, 330, 392, 523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.5, 'triangle', 0.12, i * 0.08));
      tone(80, 1.2, 'sine', 0.2, 0, 40);
    },
  };

  // ---------------------------------------------------------------- connection
  function createRoom() {
    initAudio();
    socket.emit('host:create', { origin: location.origin, played: played.list() }, (res) => {
      if (res && res.ok) { roomCode = res.code; store.set(STORE_KEY, res.code); }
    });
  }

  socket.on('connect', () => {
    const code = roomCode || store.get(STORE_KEY);
    if (!code) return showTitle();
    socket.emit('host:resume', { code, played: played.list() }, (res) => {
      if (res && res.ok) { roomCode = res.code; return; }
      roomCode = null;
      store.set(STORE_KEY, null);
      showTitle();
    });
  });

  socket.on('card:played', ({ id }) => played.add(id));

  socket.on('host:replaced', () => {
    roomCode = null;
    screenKey = 'replaced';
    app.innerHTML = `<div class="center"><h1 class="logo" style="font-size:5vw">Brainwaves</h1>
      <p class="tagline">This game was opened on another screen.</p></div>`;
  });

  socket.on('disconnect', () => {
    if (!document.querySelector('.toast')) document.body.insertAdjacentHTML('beforeend', '<div class="toast">Reconnecting…</div>');
  });

  socket.on('state', (s) => {
    document.querySelector('.toast')?.remove();
    clockOffset = s.now - Date.now();
    const prev = state;
    state = s;
    render(prev, s);
  });

  function showTitle() {
    screenKey = 'title';
    clearPending();
    app.innerHTML = `
      <div class="center title">
        <div class="ball"></div>
        <h1 class="logo">Brainwaves</h1>
        <p class="tagline">The party game where you read each other's minds</p>
        <button id="create">Start a party</button>
      </div>`;
    document.getElementById('create').onclick = createRoom;
  }

  // ---------------------------------------------------------------- rendering
  function clearPending() {
    pending.forEach(clearTimeout);
    pending = [];
  }

  function render(prev, s) {
    const key = `${s.code}:${s.phase}:${s.turn}`;
    if (key !== screenKey) {
      screenKey = key;
      clearPending();
      app.innerHTML = (screens[s.phase] || (() => ''))(s);
      enter[s.phase]?.(s, prev);
      wireButtons();
    }
    update[s.phase]?.(s, prev);
    playDiffSounds(prev, s);
  }

  function playDiffSounds(prev, s) {
    if (!prev || prev.code !== s.code || prev.phase !== s.phase) return;
    const count = (st, f) => (st.players || []).filter(f).length;
    if (s.phase === 'lobby') {
      const here = (p) => p.connected;
      if (count(s, here) > count(prev, here)) sfx.join();
      else if (count(s, here) < count(prev, here)) sfx.leave();
    }
    const flags = { answering: 'answered', voting: 'voted', judging: 'judged' };
    const f = flags[s.phase];
    if (f && count(s, (p) => p[f]) > count(prev, (p) => p[f])) sfx.submit();
  }

  function wireButtons() {
    app.querySelector('#startBtn')?.addEventListener('click', () => { initAudio(); socket.emit('host:start'); });
    app.querySelector('#skipBtn')?.addEventListener('click', () => socket.emit('host:skip'));
    app.querySelector('#againBtn')?.addEventListener('click', () => socket.emit('host:again'));
    app.querySelector('#newRoomBtn')?.addEventListener('click', () => { store.set(STORE_KEY, null); roomCode = null; createRoom(); });
  }

  // Settings buttons are re-rendered on every update, so delegate.
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-set]');
    if (!el) return;
    const [key, raw] = el.dataset.set.split(':');
    if (key === 'target') socket.emit('host:setting', { key, value: Number(raw) });
    if (key === 'audienceBets' || key === 'freshOnly') socket.emit('host:setting', { key, value: raw === 'on' });
    if (key === 'difficulty') socket.emit('host:setting', { key, value: { name: raw, on: !state.settings.difficulties[raw] } });
    if (key === 'reset') { played.clear(); socket.emit('host:resetHistory'); }
    if (key === 'addBot') socket.emit('host:addBot');
    if (key === 'removeBot') socket.emit('host:removeBot', { id: raw });
  });

  document.addEventListener('keydown', (e) => {
    if (!state || (e.key !== 'Enter' && e.key !== ' ')) return;
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
    if (state.phase === 'lobby') socket.emit('host:start');
    else if (state.phase === 'reveal' || state.phase === 'scores') socket.emit('host:skip');
    else if (state.phase === 'final') socket.emit('host:again');
  });

  function topbar(s, withTimer) {
    const a = s.current && s.current.active;
    return `<div class="topbar">
      <h1 class="logo">Brainwaves</h1>
      <div style="display:flex;flex-direction:column;align-items:center;gap:0.6vh">
        ${a ? `<span class="big-line" style="font-size:2vw">${avatar(a)} ${named(a)}'s turn</span>` : ''}
        <span class="round-label">Turn ${s.turn} · First to ${s.settings.target} wins</span></div>
      ${withTimer ? '<div class="timer" data-timer><span></span></div>' : '<div class="spacer"></div>'}
    </div>`;
  }

  const handView = (s, opts = {}) => {
    const t = s.current;
    return `<div class="hand">${t.hand.map((c, i) => {
      let cls = `d-${c.difficulty}`;
      if (t.cardIndex !== null && t.cardIndex !== undefined) cls += i === t.cardIndex ? ' picked' : ' dim';
      const votes = opts.tally ? `<div class="votes">${opts.tally[i]} vote${opts.tally[i] === 1 ? '' : 's'}</div>` : '';
      return `<div class="hcard ${cls}">
        ${diffBadge(c.difficulty)}
        <div class="eye">${DIFF[c.difficulty].icon}</div><div class="hint">${esc(c.hint)}</div>
        <div class="pts-line">${s.scoring[c.difficulty].slice(1).join(' · ')} pts</div>${votes}</div>`;
    }).join('')}</div>`;
  };

  const cardFace = (s, card) => `
    <div class="face face-${card.difficulty}">
      <div class="face-top">${diffBadge(card.difficulty)}<span class="hint">${esc(card.hint)}</span>
        <span class="face-pts">1 · 2 · 3 matches = ${s.scoring[card.difficulty].slice(1).join(' · ')} pts</span></div>
      <ol>${card.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol></div>`;

  const pairLine = (t, doneIds = []) => `
    <div class="pair">
      <span class="person ${doneIds.includes(t.active.id) ? 'done' : ''}">${avatar(t.active)} ${named(t.active)}</span>
      <span class="vs">back to back</span>
      <span class="person ${doneIds.includes(t.partner.id) ? 'done' : ''}">${named(t.partner)} ${avatar(t.partner)}</span>
    </div>`;

  const segBtn = (on, set, label) => `<button class="seg ${on ? 'on' : ''}" data-set="${set}">${label}</button>`;

  const screens = {
    lobby: (s) => `
      <div class="topbar"><h1 class="logo">Brainwaves</h1>
        <button class="ghost" id="newRoomBtn" style="font-size:1vw;padding:0.6vh 1.2vw">New room</button></div>
      <div class="lobby-grid">
        <section class="panel join-card">
          <div class="step">Grab your phone and scan</div>
          <div class="qr" id="qr"></div>
          <div class="step">or go to</div>
          <div class="url">${esc(s.joinBase.replace(/^https?:\/\//, ''))}</div>
          <div class="step">Room code</div>
          <div class="code">${esc(s.code)}</div>
        </section>
        <section class="panel roster">
          <h2>Players <span class="muted" id="count"></span></h2>
          <div class="player-grid" id="players"></div>
          <div class="settings" id="settings"></div>
          <div class="lobby-foot">
            <span class="muted" id="lobbyHint"></span>
            <button id="startBtn">Start game</button>
          </div>
        </section>
      </div>
      <div class="how">
        <div><b>1 · Your turn</b>Three cards are dealt face down. Pick a card <i>or</i> pick your partner, but not both.</div>
        <div><b>2 · Fate decides the rest</b>Picked a card? The spinner picks your partner. Picked a partner? Everyone else votes on your card.</div>
        <div><b>3 · Read each other's minds</b>Answer 3 questions back to back. Harder cards are worth more. 3/3 is a <b style="display:inline;color:var(--pink)">Mind Meld</b>!</div>
      </div>`,

    choosing: (s) => {
      const t = s.current;
      return `${topbar(s, true)}
        <div class="center">
          <p class="big-line">${avatar(t.active)} ${named(t.active)}, pick a card… or pick a partner!</p>
          ${handView(s)}
          <p class="sub-line">Only the hint is showing. The questions are on the back.</p>
          ${s.deckRecycled ? '<p class="sub-line" style="color:var(--gold)">♻️ You\'ve played every fresh card! Old cards are back in the deck.</p>' : ''}
        </div>`;
    },

    spinning: (s) => {
      const t = s.current;
      const cands = t.spin.candidates;
      const seg = 360 / cands.length;
      const grad = cands.map((p, i) => `${p.color} ${i * seg}deg ${(i + 1) * seg}deg`).join(',');
      const labels = cands.map((p, i) => `<div class="wlabel" style="transform:rotate(${(i + 0.5) * seg}deg)"><span>${esc(p.name)}</span></div>`).join('');
      const card = t.hand[t.cardIndex];
      return `${topbar(s, false)}
        <div class="center">
          <p class="big-line">${named(t.active)} picked “${esc(card.hint)}” ${diffBadge(card.difficulty)}</p>
          <div class="wheel-wrap"><div class="pointer"></div><div class="wheel" id="wheel" style="background:conic-gradient(${grad})">${labels}</div></div>
          <div id="landed" style="min-height:5vw"></div>
        </div>`;
    },

    voting: (s) => {
      const t = s.current;
      return `${topbar(s, true)}
        <div class="center">
          <p class="big-line">${avatar(t.active)} ${named(t.active)} picked ${named(t.partner)} ${avatar(t.partner)}</p>
          <p class="sub-line" style="color:var(--ink);font-size:1.9vw">Everyone else: vote on their card. Hard cards are harder to match… but worth more points 😈</p>
          ${handView(s)}
          <div class="chips" id="voters" style="margin-top:2vh"></div>
        </div>`;
    },

    answering: (s) => {
      const t = s.current;
      const how = t.mode === 'partner' && t.voteTally
        ? `The group chose this card (${t.voteTally[t.cardIndex]} vote${t.voteTally[t.cardIndex] === 1 ? '' : 's'})`
        : `${esc(t.active.name)} chose this card`;
      return `${topbar(s, true)}
        <div class="center">
          <div id="pair"></div>
          ${cardFace(s, t.card)}
          <p class="sub-line">${how}. No talking, no peeking!</p>
          ${s.settings.audienceBets ? `<p class="sub-line">Audience: bet on your phone how many they'll match (+${s.betPoints} if you're right)</p>` : ''}
          <div class="chips" id="audience"></div>
        </div>`;
    },

    judging: (s) => {
      const t = s.current;
      const rows = t.closeCalls.map((cc) => `
        <div class="qrow"><div class="q">${esc(cc.question)}</div>
          <div class="bubble left">${esc(cc.a)} ${avatar(t.active)}</div>
          <div class="verdict" style="background:rgba(255,209,102,0.2);color:var(--gold)">?</div>
          <div class="bubble">${avatar(t.partner)} ${esc(cc.b)}</div></div>`).join('');
      return `${topbar(s, true)}
        <div class="center">
          <p class="big-line">🤔 Close calls! The audience decides</p>
          <p class="sub-line">Vote on your phone: do these count as a match?</p>
          <div class="rows">${rows}</div>
          <div class="chips" id="judges"></div>
        </div>`;
    },

    reveal: (s) => {
      const t = s.current;
      const r = t.results;
      const rows = r.questions.map((x, i) => {
        const d = 1.5 + i * STEP;
        const bubble = (txt, p, side) => {
          const delay = d + (side === 'left' ? 0.4 : 1);
          if (!txt) return `<div class="bubble ${side} empty" style="animation-delay:${delay}s">no answer</div>`;
          return `<div class="bubble ${side}" style="animation-delay:${delay}s">${side === 'left' ? `${esc(txt)} ${avatar(p)}` : `${avatar(p)} ${esc(txt)}`}</div>`;
        };
        return `<div class="qrow ${x.match ? 'match' : 'miss'}" style="animation-delay:${d}s">
          <div class="q">${i + 1}. ${esc(x.question)}</div>
          ${bubble(x.a, t.active, 'left')}
          <div><div class="verdict" style="animation-delay:${d + 1.8}s">${x.match ? '✓' : '✗'}</div>
            ${x.judged ? `<span class="judged-tag" style="animation:fade-up .4s ${d + 1.8}s both">audience ruled</span>` : ''}</div>
          ${bubble(x.b, t.partner, 'right')}
        </div>`;
      }).join('');
      const sumDelay = 1.5 + r.questions.length * STEP;
      const summary = r.matchCount
        ? `${r.matchCount} match${r.matchCount > 1 ? 'es' : ''} on ${DIFF[r.difficulty].label}! +${r.pairPoints} for ${esc(t.active.name)} & ${esc(t.partner.name)}`
        : 'No matches. Their brainwaves are out of tune!';
      const streaks = r.streaks.map((x) => `<div class="streak" style="animation-delay:${sumDelay + 2.2}s">🔥 ${named(x)} is on a ${x.streak}-Mind-Meld streak! +${x.bonus} bonus</div>`).join('');
      const betsDelay = sumDelay + (r.meld ? 3 : 1);
      const bets = r.bets.length
        ? `<div class="spec-row" style="animation-delay:${betsDelay}s"><span class="muted">Audience bets:</span>
            ${r.bets.map((x) => `<span class="chip ${x.right ? 'done' : ''}" style="opacity:1">${avatar(x)} ${esc(x.name)} bet ${x.bet}${x.right ? ` · +${fmt(x.points)}` : ''}</span>`).join('')}</div>`
        : '';
      return `${topbar(s, false)}
        <div class="center">
          <div class="round-label" style="font-size:1.8vw;color:var(--gold)">${diffBadge(r.difficulty)} ${esc(t.card.hint)}</div>
          <div class="rows">${rows}</div>
          <div class="summary" style="animation-delay:${sumDelay}s">${summary}</div>
          ${streaks}
          ${bets}
        </div>
        ${r.meld ? `<div class="meld" style="animation-delay:${sumDelay + 0.3}s"><div class="meld-text">🧠 MIND MELD!</div><div class="meld-sub">3 for 3. Pure telepathy.</div>${confetti(60)}</div>` : ''}
        <button class="ghost corner" id="skipBtn">Skip ▶</button>`;
    },

    scores: (s) => {
      const players = s.players.slice().sort((a, b) => b.score - a.score);
      const max = Math.max(s.settings.target, ...players.map((p) => p.score));
      const rows = players.map((p, i) => `
        <div class="row" style="animation-delay:${i * 0.08}s">
          <span class="rank">${i + 1}</span>${avatar(p)}
          <span class="nm">${esc(p.name)}${p.streak > 1 ? ` <span title="Mind Meld streak">🔥${p.streak}</span>` : ''}</span>
          <span class="bar"><i data-w="${(p.score / max) * 100}" style="background:${esc(p.color)}"></i></span>
          <span>${fmt(p.score)}</span>
          <span class="delta">${p.roundPoints ? `+${fmt(p.roundPoints)}` : ''}</span>
        </div>`).join('');
      const over = players.length && players[0].score >= s.settings.target;
      return `${topbar(s, false)}
        <div class="center"><h2 class="big-line">${over ? '🏁 We have a winner…' : `Scores · first to ${s.settings.target}`}</h2><div class="board">${rows}</div></div>
        <button class="ghost corner" id="skipBtn">${over ? 'See the winner' : 'Next turn'} ▶</button>`;
    },

    final: (s) => {
      const r = s.ranking;
      const col = (p, place) => (p ? `
        <div class="step-col p${place}">
          ${place === 1 ? '<div style="font-size:4vw;animation:float 2s infinite">👑</div>' : ''}
          ${avatar(p)}<div class="nm">${esc(p.name)}</div><div class="muted">${fmt(p.score)} pts</div>
          <div class="block">${place}</div></div>` : '');
      const rest = r.slice(3).map((p, i) => `${i + 4}. ${esc(p.name)} (${fmt(p.score)})`).join(' · ');
      const awards = (s.awards || []).map((a, i) => `
        <div class="award" style="animation-delay:${3 + i * 0.6}s">
          <div class="award-icon">${a.icon}</div>
          <div><div class="award-title">${esc(a.title)}</div>
            <div class="award-who">${a.groups.map((g) => g.map((w) => named(w)).join(' & ')).join(', ')}</div>
            <div class="award-blurb">${esc(a.blurb)}</div></div></div>`).join('');
      return `
        <div class="center" style="gap:2vh">
          <h1 class="logo" style="font-size:3.4vw">The Greatest Mind Reader is…</h1>
          <div class="podium">${col(r[1], 2)}${col(r[0], 1)}${col(r[2], 3)}</div>
          ${rest ? `<div class="others">${rest}</div>` : ''}
          ${awards ? `<div class="awards">${awards}</div>` : ''}
          <button id="againBtn" style="font-size:1.6vw;padding:1vh 3vw">Play again</button>
        </div>${confetti(80)}`;
    },
  };

  function confetti(n) {
    const colors = ['#ff4fd8', '#4de8ff', '#ffd166', '#3dffa2', '#c77dff'];
    let out = '<div class="confetti">';
    for (let i = 0; i < n; i++) {
      out += `<i style="left:${Math.random() * 100}%;background:${colors[i % colors.length]};animation-delay:${(Math.random() * 1.5).toFixed(2)}s;animation-duration:${(2.5 + Math.random() * 2).toFixed(2)}s;transform:rotate(${Math.random() * 360}deg)"></i>`;
    }
    return `${out}</div>`;
  }

  const enter = {
    choosing: () => { sfx.deal(); lastTick = null; },
    spinning: (s) => {
      const t = s.current;
      const cands = t.spin.candidates;
      const seg = 360 / cands.length;
      const k = Math.max(0, cands.findIndex((p) => p.id === t.spin.partnerId));
      const jitter = (Math.random() - 0.5) * seg * 0.6;
      const target = 360 * 6 + (360 - (k + 0.5) * seg) + jitter;
      const wheel = document.getElementById('wheel');
      requestAnimationFrame(() => requestAnimationFrame(() => { wheel.style.transform = `rotate(${target}deg)`; }));
      const TICKS = 28;
      for (let i = 0; i < TICKS; i++) later(SPIN_MS * Math.pow(i / TICKS, 2.2), sfx.click);
      later(SPIN_MS + 150, () => {
        const p = cands[k];
        document.getElementById('landed').innerHTML = `<div class="landed">${avatar(p)} ${named(p)} is the partner!</div>`;
        sfx.match();
      });
    },
    voting: () => { sfx.mystic(); lastTick = null; },
    answering: () => { sfx.whoosh(); lastTick = null; },
    judging: () => { sfx.mystic(); lastTick = null; },
    reveal: (s) => {
      const r = s.current.results;
      r.questions.forEach((x, i) => later((1.5 + i * STEP + 1.8) * 1000, () => (x.match ? sfx.match() : sfx.miss())));
      const sumAt = (1.5 + r.questions.length * STEP) * 1000;
      if (r.meld) later(sumAt + 300, sfx.meld);
      else if (r.matchCount) later(sumAt, sfx.fanfare);
    },
    scores: () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        app.querySelectorAll('.bar i').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
      }));
    },
    final: () => later(1500, sfx.fanfare),
  };

  const chips = (players, flag) => players.map((p) => `<span class="chip ${p[flag] ? 'done' : ''}">${avatar(p)} ${esc(p.name)}</span>`).join('');

  const update = {
    lobby: (s) => {
      const qr = document.getElementById('qr');
      if (qr && s.qr && !qr.firstChild) qr.innerHTML = `<img alt="QR code to join" src="${s.qr}">`;
      const list = s.players.map((p) => `
        <div class="pchip ${p.connected ? '' : 'away'}">${avatar(p)}<span class="nm">${p.bot ? '🤖 ' : ''}${esc(p.name)}</span>${p.vip ? '<span title="VIP">👑</span>' : ''}${p.bot ? `<button class="bot-x" data-set="removeBot:${esc(p.id)}" title="Remove bot">✕</button>` : ''}</div>`);
      list.push('<button class="add-bot" data-set="addBot:1">＋ Add bot</button>');
      for (let i = s.players.length + 1; i < 6; i++) list.push('<div class="empty-slot"></div>');
      document.getElementById('players').innerHTML = list.join('');
      document.getElementById('count').textContent = `(${s.playerCount})`;
      const st = s.settings;
      document.getElementById('settings').innerHTML = `
        <div class="opt"><span class="opt-label">First to</span>${s.targetChoices.map((n) => segBtn(st.target === n, `target:${n}`, n)).join('')}</div>
        <div class="opt"><span class="opt-label">Cards</span>${Object.keys(DIFF).map((d) => segBtn(st.difficulties[d], `difficulty:${d}`, `${DIFF[d].icon} ${DIFF[d].label}`)).join('')}</div>
        <div class="opt"><span class="opt-label">Audience bets</span>${segBtn(st.audienceBets, 'audienceBets:on', 'On')}${segBtn(!st.audienceBets, 'audienceBets:off', 'Off')}</div>
        <div class="opt"><span class="opt-label">Fresh cards only</span>${segBtn(st.freshOnly, 'freshOnly:on', 'On')}${segBtn(!st.freshOnly, 'freshOnly:off', 'Off')}
          <span class="muted" style="font-size:1.1vw">${s.freshLeft} unplayed</span>
          ${s.historyCount ? '<button class="seg" data-set="reset:1" title="Forget which cards you\'ve played">↺ Reset</button>' : ''}</div>`;
      const enough = s.playerCount >= s.minPlayers;
      const vip = s.players.find((p) => p.vip);
      document.getElementById('lobbyHint').textContent = !enough
        ? `Need at least ${s.minPlayers} players to start`
        : vip ? `👑 ${vip.name} can start from their phone, or press Start` : '';
      document.getElementById('startBtn').disabled = !enough;
    },
    voting: (s) => {
      const el = document.getElementById('voters');
      if (el) el.innerHTML = chips(s.players.filter((p) => s.current.audience.includes(p.id)), 'voted');
    },
    answering: (s) => {
      const t = s.current;
      const done = s.players.filter((p) => p.answered).map((p) => p.id);
      document.getElementById('pair').innerHTML = pairLine(t, done);
      if (s.settings.audienceBets) {
        document.getElementById('audience').innerHTML = chips(s.players.filter((p) => t.audience.includes(p.id)), 'answered');
      }
    },
    judging: (s) => {
      document.getElementById('judges').innerHTML = chips(s.players.filter((p) => s.current.audience.includes(p.id)), 'judged');
    },
  };

  // ---------------------------------------------------------------- timers
  setInterval(() => {
    const el = document.querySelector('[data-timer]');
    if (!el || !state || !state.endsAt) return;
    const total = state.duration || 45;
    const left = Math.max(0, (state.endsAt - (Date.now() + clockOffset)) / 1000);
    const secs = Math.ceil(left);
    el.querySelector('span').textContent = secs;
    el.style.setProperty('--p', Math.min(1, left / total));
    el.classList.toggle('low', secs <= 5);
    if (secs <= 5 && secs > 0 && secs !== lastTick) { lastTick = secs; sfx.tick(); }
  }, 100);
})();
