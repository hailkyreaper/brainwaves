/* Brainwaves — TV / host screen */
(() => {
  const socket = io();
  const app = document.getElementById('app');
  const STORE_KEY = 'bw-host-code';

  let state = null;
  let clockOffset = 0;
  let screenKey = null;
  let roomCode = null;
  let pending = []; // timeouts belonging to the current screen
  let lastTick = null;

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());
  const avatar = (p, cls = '') => `<span class="avatar ${cls}" style="background:${esc(p.color)};color:#1a0b2e">${initial(p.name)}</span>`;
  const later = (ms, fn) => pending.push(setTimeout(fn, ms));
  const store = {
    get: () => { try { return localStorage.getItem(STORE_KEY); } catch { return null; } },
    set: (v) => { try { v ? localStorage.setItem(STORE_KEY, v) : localStorage.removeItem(STORE_KEY); } catch { /* ignore */ } },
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
    whoosh: () => tone(200, 0.6, 'sawtooth', 0.05, 0, 1400),
    mystic: () => [392, 466, 587, 698].forEach((f, i) => tone(f, 0.6, 'sine', 0.08, i * 0.12)),
    match: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, 'triangle', 0.13, i * 0.06)),
    miss: () => tone(220, 0.3, 'sawtooth', 0.06, 0, 140),
    fanfare: () => [523, 523, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'triangle', 0.13, i * 0.14)),
  };

  // ---------------------------------------------------------------- connection
  function createRoom() {
    initAudio();
    socket.emit('host:create', { origin: location.origin }, (res) => {
      if (res && res.ok) { roomCode = res.code; store.set(res.code); }
    });
  }

  socket.on('connect', () => {
    const code = roomCode || store.get();
    if (!code) return showTitle();
    socket.emit('host:resume', { code }, (res) => {
      if (res && res.ok) { roomCode = res.code; return; }
      roomCode = null;
      store.set(null);
      showTitle();
    });
  });

  socket.on('host:replaced', () => {
    roomCode = null;
    screenKey = 'replaced';
    app.innerHTML = `<div class="center"><h1 class="logo" style="font-size:5vw">Brainwaves</h1>
      <p class="tagline">This game was opened on another screen.</p></div>`;
  });

  socket.on('disconnect', () => {
    if (!document.querySelector('.toast')) {
      document.body.insertAdjacentHTML('beforeend', '<div class="toast">Reconnecting…</div>');
    }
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
    const key = `${s.code}:${s.phase}:${s.round}`;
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
    if (!prev || prev.code !== s.code) return;
    const count = (st) => (st.players || []).filter((p) => p.connected).length;
    if (s.phase === 'lobby') {
      if (count(s) > count(prev)) sfx.join();
      else if (count(s) < count(prev)) sfx.leave();
    }
    if (s.phase === 'answering' && prev.phase === 'answering') {
      const subs = (st) => st.players.filter((p) => p.submitted).length;
      if (subs(s) > subs(prev)) sfx.submit();
    }
  }

  function wireButtons() {
    app.querySelector('#startBtn')?.addEventListener('click', () => { initAudio(); socket.emit('host:start'); });
    app.querySelector('#skipBtn')?.addEventListener('click', () => socket.emit('host:skip'));
    app.querySelector('#againBtn')?.addEventListener('click', () => socket.emit('host:again'));
    app.querySelector('#newRoomBtn')?.addEventListener('click', () => { store.set(null); roomCode = null; createRoom(); });
  }

  document.addEventListener('keydown', (e) => {
    if (!state || (e.key !== 'Enter' && e.key !== ' ')) return;
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') return; // button handles it
    if (state.phase === 'lobby') socket.emit('host:start');
    else if (state.phase === 'reveal' || state.phase === 'scores') socket.emit('host:skip');
    else if (state.phase === 'final') socket.emit('host:again');
  });

  function topbar(s, withTimer) {
    const c = s.current;
    let badge = '';
    if (c) {
      badge = c.finale
        ? '<span class="badge finale">Final round · double points</span>'
        : c.type === 'hive'
          ? '<span class="badge hive">Hive Mind</span>'
          : '<span class="badge reader">Mind Reader</span>';
    }
    return `<div class="topbar">
      <h1 class="logo">Brainwaves</h1>
      <div style="display:flex;flex-direction:column;align-items:center;gap:0.8vh">${badge}
        <span class="round-label">Round ${s.round} of ${s.totalRounds}</span></div>
      ${withTimer ? '<div class="timer" data-timer><span></span></div>' : '<div style="width:7vw"></div>'}
    </div>`;
  }

  const screens = {
    lobby: (s) => `
      <div class="topbar"><h1 class="logo">Brainwaves</h1>
        <button class="ghost" id="newRoomBtn" style="font-size:1vw;padding:0.6vh 1.2vw">New room</button></div>
      <div class="lobby-grid">
        <section class="panel join-card">
          <div class="step">Grab your phone (same Wi-Fi) and scan</div>
          <div class="qr" id="qr"></div>
          <div class="step">or go to</div>
          <div class="url">${esc(s.joinBase.replace(/^https?:\/\//, ''))}</div>
          <div class="step">Room code</div>
          <div class="code">${esc(s.code)}</div>
        </section>
        <section class="panel roster">
          <h2>Players <span class="muted" id="count"></span></h2>
          <div class="player-grid" id="players"></div>
          <div class="lobby-foot">
            <span class="muted" id="lobbyHint"></span>
            <button id="startBtn">Start game</button>
          </div>
        </section>
      </div>
      <div class="how">
        <div><b>1 · Mind Reader</b>Each round one player is the Mind Reader and secretly answers the prompt.</div>
        <div><b>2 · Read their mind</b>Everyone else guesses what they wrote. Match them for 3 points. The Reader gets 1 point per match.</div>
        <div><b>3 · Hive Mind</b>Sometimes everyone answers at once. Score a point for every player who matches you.</div>
      </div>`,

    answering: (s) => {
      const c = s.current;
      let body;
      if (c.type === 'hive') {
        body = `
          <div class="reader-tag">🐝 Everyone think alike!</div>
          <div class="prompt">${esc(c.prompt)}</div>
          <div class="instructions"><span>Write what you think <b>most people</b> will say</span>
            <span>+${c.multiplier} point for every player who matches you</span></div>`;
      } else {
        body = `
          <div class="reader-tag">${avatar(c.reader)} <span><b style="color:${esc(c.reader.color)}">${esc(c.reader.name)}</b> is the Mind Reader</span></div>
          <div class="prompt">${esc(c.prompt)}</div>
          <div class="instructions"><span><b>${esc(c.reader.name)}:</b> secretly write your answer</span>
            <span><b>Everyone else:</b> guess what ${esc(c.reader.name)} wrote!</span></div>`;
      }
      return `${topbar(s, true)}<div class="center">${body}</div><div class="submit-row" id="players"></div>`;
    },

    judging: (s) => {
      const c = s.current;
      return `${topbar(s, true)}
        <div class="center judging">
          <div class="ball"></div>
          <p class="big-line">${avatar(c.reader)} <span style="color:${esc(c.reader.color)}">${esc(c.reader.name)}</span> is reading your minds…</p>
          <p class="muted" style="font-size:1.6vw;margin:0">They're checking which guesses match their answer</p>
          <div class="prompt small">${esc(c.prompt)}</div>
        </div>`;
    },

    reveal: (s) => (s.current.type === 'hive' ? hiveReveal(s) : readerReveal(s)),

    scores: (s) => {
      const players = s.players.slice().sort((a, b) => b.score - a.score);
      const max = Math.max(1, ...players.map((p) => p.score));
      const rows = players.map((p, i) => `
        <div class="row" style="animation-delay:${i * 0.08}s">
          <span class="rank">${i + 1}</span>${avatar(p)}
          <span class="nm">${esc(p.name)}</span>
          <span class="bar"><i data-w="${(p.score / max) * 100}" style="background:${esc(p.color)}"></i></span>
          <span>${p.score}</span>
          <span class="delta">${p.roundPoints ? `+${p.roundPoints}` : ''}</span>
        </div>`).join('');
      const last = s.round >= s.totalRounds;
      return `${topbar(s, false)}
        <div class="center"><h2 class="big-line">${last ? 'Final scores…' : 'Scores'}</h2><div class="board">${rows}</div></div>
        <button class="ghost corner" id="skipBtn">${last ? 'See the winner' : 'Next round'} ▶</button>`;
    },

    final: (s) => {
      const r = s.ranking;
      const col = (p, place) => (p ? `
        <div class="step-col p${place}">
          ${place === 1 ? '<div style="font-size:5vw;animation:float 2s infinite">👑</div>' : ''}
          ${avatar(p)}<div class="nm">${esc(p.name)}</div><div class="muted">${p.score} pts</div>
          <div class="block">${place}</div></div>` : '');
      const rest = r.slice(3).map((p, i) => `${i + 4}. ${esc(p.name)} (${p.score})`).join(' · ');
      return `
        <div class="center">
          <h1 class="logo" style="font-size:4vw">The Greatest Mind Reader is…</h1>
          <div class="podium">${col(r[1], 2)}${col(r[0], 1)}${col(r[2], 3)}</div>
          ${rest ? `<div class="others">${rest}</div>` : ''}
          <button id="againBtn" style="font-size:1.8vw;padding:1.2vh 3vw">Play again</button>
        </div>`;
    },
  };

  function readerReveal(s) {
    const c = s.current;
    const r = c.results;
    const CARD_START = 3.2;
    const cards = r.guesses.map((g, i) => `
      <div class="gcard ${g.match ? 'match' : 'miss'}" style="animation-delay:${CARD_START + i * 1.4}s">
        <div class="who">${avatar(g)} ${esc(g.name)}</div>
        <div class="txt">${esc(g.text)}</div>
        <div class="res">${g.match ? `✓ Mind read! +${g.points}` : '✗ No match'}</div>
      </div>`).join('');
    let summary;
    if (!r.readerAnswer) summary = `${esc(c.reader.name)}'s mind was blank. No points this round!`;
    else if (!r.guesses.length) summary = 'Nobody made a guess!';
    else if (!r.matchCount) summary = `Nobody could read ${esc(c.reader.name)}'s mind!`;
    else summary = `${r.matchCount} mind${r.matchCount > 1 ? 's' : ''} read! ${esc(c.reader.name)} earns +${r.readerPoints}`;
    const summaryDelay = CARD_START + r.guesses.length * 1.4 + 0.3;
    return `${topbar(s, false)}
      <div class="center reveal">
        <div class="prompt small">${esc(c.prompt)}</div>
        <div class="reveal-head">${avatar(c.reader)} <b style="color:${esc(c.reader.color)}">${esc(c.reader.name)}</b> was thinking…</div>
        <div class="ball"><span class="ball-text">${r.readerAnswer ? esc(r.readerAnswer) : '…nothing!'}</span></div>
        <div class="cards">${cards}</div>
        <div class="summary" style="animation-delay:${summaryDelay}s">${summary}</div>
      </div>
      <button class="ghost corner" id="skipBtn">Skip ▶</button>`;
  }

  function hiveReveal(s) {
    const c = s.current;
    const groups = c.results.groups;
    const biggest = Math.max(...groups.map((g) => g.items.length));
    const cards = groups.map((g, i) => {
      const solo = g.items.length === 1;
      const spelled = [...new Set(g.items.map((it) => it.text))].slice(1, 3);
      return `
        <div class="group ${solo ? 'solo' : ''} ${!solo && g.items.length === biggest ? 'big' : ''}" style="animation-delay:${1.5 + i * 1.4}s">
          <div class="label">${esc(g.label)}</div>
          ${spelled.length ? `<div class="muted" style="font-size:1.1vw;margin:-0.6vh 0 1vh">also: ${spelled.map(esc).join(', ')}</div>` : ''}
          <div class="members">${g.items.map((it) => avatar(it)).join('')}</div>
          <div class="pts">${solo ? 'Lone thinker · 0' : `+${g.points} each`}</div>
        </div>`;
    }).join('');
    return `${topbar(s, false)}
      <div class="center reveal">
        <div class="prompt small">${esc(c.prompt)}</div>
        <div class="reveal-head">🐝 How in sync is the hive?</div>
        <div class="groups">${cards}</div>
      </div>
      <button class="ghost corner" id="skipBtn">Skip ▶</button>`;
  }

  const enter = {
    answering: () => { sfx.whoosh(); lastTick = null; },
    judging: () => sfx.mystic(),
    reveal: (s) => {
      const c = s.current;
      if (c.type === 'hive') {
        c.results.groups.forEach((g, i) => later(1500 + i * 1400, () => (g.items.length > 1 ? sfx.match() : sfx.miss())));
      } else {
        later(800, sfx.mystic);
        c.results.guesses.forEach((g, i) => later(3200 + i * 1400, () => (g.match ? sfx.match() : sfx.miss())));
      }
    },
    scores: () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        app.querySelectorAll('.bar i').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
      }));
    },
    final: () => later(1500, sfx.fanfare),
  };

  const update = {
    lobby: (s) => {
      const qr = document.getElementById('qr');
      if (qr && s.qr && !qr.firstChild) qr.innerHTML = `<img alt="QR code to join" src="${s.qr}">`;
      const list = s.players.map((p) => `
        <div class="pchip ${p.connected ? '' : 'away'}">${avatar(p)}<span class="nm">${esc(p.name)}</span>${p.vip ? '<span class="crown" title="VIP">👑</span>' : ''}</div>`);
      const empties = Math.max(0, 6 - s.players.length);
      for (let i = 0; i < empties; i++) list.push('<div class="empty-slot"></div>');
      document.getElementById('players').innerHTML = list.join('');
      document.getElementById('count').textContent = `(${s.playerCount})`;
      const enough = s.playerCount >= s.minPlayers;
      const vip = s.players.find((p) => p.vip);
      document.getElementById('lobbyHint').textContent = !enough
        ? `Need at least ${s.minPlayers} players to start`
        : vip ? `👑 ${vip.name} can start from their phone, or press Start` : '';
      document.getElementById('startBtn').disabled = !enough;
    },
    answering: (s) => {
      const el = document.getElementById('players');
      if (!el) return;
      el.innerHTML = s.players.filter((p) => p.connected).map((p) => `
        <div class="sub ${p.submitted ? 'done' : 'waiting'}">${avatar(p)}<span class="nm">${esc(p.name)}</span></div>`).join('');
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
    if (secs <= 5 && secs > 0 && secs !== lastTick && state.phase === 'answering') { lastTick = secs; sfx.tick(); }
  }, 100);
})();
