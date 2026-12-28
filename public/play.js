/* Brainwaves — phone controller */
(() => {
  const socket = io();
  const app = document.getElementById('app');

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());
  const avatar = (p, cls = '') => `<span class="avatar ${cls}" style="background:${esc(p.color)}">${initial(p.name)}</span>`;
  // Player identity is per-tab (sessionStorage) so several tabs on one computer can be
  // separate players while testing. It still survives refreshes and phones locking.
  const store = (area) => ({
    get(k) { try { return area().getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? area().removeItem(k) : area().setItem(k, v); } catch { /* private mode */ } },
  });
  const ss = store(() => sessionStorage);
  const ls = store(() => localStorage); // only remembers the last name typed

  let token = ss.get('bw-token');
  if (!token) {
    token = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    ss.set('bw-token', token);
  }

  const urlCode = (new URLSearchParams(location.search).get('code') || '').toUpperCase();
  let session = null;
  try { session = JSON.parse(ss.get('bw-session') || 'null'); } catch { session = null; }
  if (session && urlCode && session.code !== urlCode) session = null;

  let state = null;
  let clockOffset = 0;
  let screenKey = null;
  let joinError = '';
  let judgeSelection = new Set();

  // ---------------------------------------------------------------- connection
  function join(code, name, silent) {
    socket.emit('player:join', { code, name, token }, (res) => {
      if (res && res.ok) {
        session = { code: res.code, name: res.name };
        ss.set('bw-session', JSON.stringify(session));
        joinError = '';
        return;
      }
      if (silent) { session = null; ss.set('bw-session', null); }
      joinError = (res && res.error) || 'Could not join.';
      showJoin(code, name);
    });
  }

  socket.on('connect', () => {
    document.querySelector('.offline')?.remove();
    if (session) join(session.code, session.name, true);
    else if (!state) showJoin(urlCode, ls.get('bw-name') || '');
  });
  socket.on('disconnect', () => {
    if (!document.querySelector('.offline')) document.body.insertAdjacentHTML('afterbegin', '<div class="offline">Reconnecting…</div>');
  });
  socket.on('state', (s) => {
    clockOffset = s.now - Date.now();
    const prev = state;
    state = s;
    render(prev, s);
  });

  // ---------------------------------------------------------------- join screen
  function showJoin(code, name) {
    screenKey = 'join';
    app.innerHTML = `
      <form class="screen" id="joinForm" autocomplete="off">
        <div class="ball" style="width:110px;height:110px"></div>
        <h1 class="logo">Brainwaves</h1>
        <div><label for="code">Room code</label>
          <input id="code" maxlength="4" inputmode="text" autocapitalize="characters" spellcheck="false" value="${esc(code)}" placeholder="ABCD"></div>
        <div><label for="name">Your name</label>
          <input id="name" maxlength="12" autocapitalize="words" spellcheck="false" value="${esc(name)}" placeholder="Name"></div>
        <div class="error">${esc(joinError)}</div>
        <button class="big-btn" type="submit">Join game</button>
      </form>`;
    const codeEl = document.getElementById('code');
    const nameEl = document.getElementById('name');
    (code ? nameEl : codeEl).focus();
    document.getElementById('joinForm').onsubmit = (e) => {
      e.preventDefault();
      const c = codeEl.value.trim().toUpperCase();
      const n = nameEl.value.trim();
      if (c.length !== 4) { joinError = 'The room code is 4 letters (it’s on the TV).'; return showJoin(c, n); }
      if (!n) { joinError = 'Type your name.'; return showJoin(c, n); }
      ls.set('bw-name', n);
      join(c, n, false);
    };
  }

  // ---------------------------------------------------------------- rendering
  function header(s) {
    return `<div class="bar">
      <div class="me">${avatar(s.me)}<span class="nm">${esc(s.me.name)}</span>${s.me.vip ? '👑' : ''}</div>
      ${s.endsAt && (s.phase === 'answering' || s.phase === 'judging') ? '<div class="timer" data-timer></div>' : ''}
      <div class="pts">${s.me.score} pts</div>
    </div>`;
  }

  function keyFor(s) {
    const c = s.current;
    let k = `${s.code}:${s.phase}:${s.round}`;
    if (s.phase === 'lobby') k += `:${s.playerCount}:${s.me.vip}:${s.me.name}`;
    if (s.phase === 'answering') k += `:${c.myAnswer != null}`;
    if (s.phase === 'scores' || s.phase === 'reveal') k += `:${s.me.vip}`;
    return k;
  }

  function render(prev, s) {
    const key = keyFor(s);
    if (key === screenKey) {
      app.querySelector('.pts') && (app.querySelector('.pts').textContent = `${s.me.score} pts`);
      return;
    }
    const newRound = !prev || prev.phase !== s.phase || prev.round !== s.round;
    screenKey = key;
    if (s.phase === 'judging') judgeSelection = new Set((s.judging?.guesses || []).filter((g) => g.suggested).map((g) => g.id));
    app.innerHTML = header(s) + (screens[s.phase] ? screens[s.phase](s) : '');
    wire(s);
    if (newRound && (s.phase === 'answering' || (s.phase === 'judging' && s.judging)) && navigator.vibrate) navigator.vibrate(60);
    tickTimer();
  }

  const vipTools = (s, label) => (s.me.vip
    ? `<div class="vip-tools"><button class="ghost" id="skipBtn">${label} ▶</button></div>` : '');

  const screens = {
    lobby: (s) => `
      <div class="screen">
        ${avatar(s.me, 'hero-avatar')}
        <h2>You're in, ${esc(s.me.name)}!</h2>
        <p class="muted">${s.playerCount} player${s.playerCount === 1 ? '' : 's'} in room <b>${esc(s.code)}</b>. Look at the TV.</p>
        ${s.me.vip
          ? `<div class="card"><p style="margin-bottom:12px">👑 You're the VIP. Start when everyone's in.</p>
              <button class="big-btn" id="startBtn" ${s.playerCount < s.minPlayers ? 'disabled' : ''}>Everybody's in!</button>
              ${s.playerCount < s.minPlayers ? `<p class="muted" style="margin-top:10px;font-size:15px">Need ${s.minPlayers}+ players</p>` : ''}</div>`
          : '<p class="muted">Waiting for the VIP 👑 to start…</p>'}
        <button class="ghost" id="leaveBtn" style="padding:10px;font-size:15px">Not you? Change name</button>
      </div>`,

    answering: (s) => {
      const c = s.current;
      let role;
      let ask;
      if (c.type === 'hive') {
        role = '<span class="role hive">🐝 Hive Mind</span>';
        ask = 'What will <b>most people</b> say?';
      } else if (c.isReader) {
        role = '<span class="role reader">🔮 You are the Mind Reader</span>';
        ask = 'Write your answer. Everyone will try to guess it. You score for every match!';
      } else {
        role = '<span class="role guess">Read their mind</span>';
        ask = `What will <b style="color:${esc(c.reader.color)}">${esc(c.reader.name)}</b> write?`;
      }
      const finale = c.finale ? '<p style="color:var(--gold);font-weight:700">⭐ Final round: double points!</p>' : '';
      if (c.myAnswer != null) {
        return `<div class="screen">${role}<div class="prompt">${esc(c.prompt)}</div>
          <div class="card"><p class="muted">Locked in</p><p class="locked">✓ ${esc(c.myAnswer)}</p></div>
          <p class="muted">Waiting for everyone else…</p></div>`;
      }
      return `<form class="screen" id="answerForm" autocomplete="off">
        ${role}${finale}
        <div class="prompt">${esc(c.prompt)}</div>
        <p>${ask}</p>
        <input id="answer" maxlength="40" autocapitalize="sentences" placeholder="Type your answer" enterkeyhint="send">
        <button class="big-btn" type="submit">Lock it in</button>
      </form>`;
    },

    judging: (s) => {
      const c = s.current;
      if (!s.judging) {
        return `<div class="screen"><div class="ball"></div>
          <h2>${esc(c.reader.name)} is judging…</h2>
          ${c.myAnswer != null ? `<p class="muted">Your guess: <b style="color:var(--ink)">${esc(c.myAnswer)}</b></p>` : ''}</div>`;
      }
      const items = s.judging.guesses.map((g) => `
        <button type="button" class="judge ${judgeSelection.has(g.id) ? 'on' : ''}" data-id="${esc(g.id)}">
          <span class="t">${esc(g.text)}</span><span class="mark">${judgeSelection.has(g.id) ? '✓' : ''}</span></button>`).join('');
      return `<div class="screen" style="justify-content:flex-start">
        <p class="muted">Your answer was</p>
        <p class="locked" style="color:var(--pink)">${esc(s.judging.answer)}</p>
        <p>Tap every guess that <b>matches</b> your answer. Be honest! 😇</p>
        <div class="judge-list">${items}</div>
        <button class="big-btn" id="judgeBtn">Done</button>
      </div>`;
    },

    reveal: (s) => `<div class="screen"><div class="ball"></div><h2>👀 Eyes on the TV!</h2>${vipTools(s, 'Skip')}</div>`,

    scores: (s) => {
      const pts = s.roundPoints;
      const c = s.current;
      let msg;
      if (c.type === 'hive') msg = pts ? 'You were in sync with the hive!' : 'A lone thinker this time.';
      else if (c.isReader) msg = pts ? 'They read your mind!' : 'Nobody could read your mind!';
      else msg = pts ? 'You read their mind!' : 'Your brainwaves missed.';
      return `<div class="screen">
        <div class="result-pts ${pts ? 'win' : 'zero'}">+${pts}</div>
        <h2>${msg}</h2>
        <div class="card"><p>Total: <b style="color:var(--gold)">${s.me.score}</b> pts · You're <b>#${s.rank}</b></p></div>
        ${vipTools(s, s.round >= s.totalRounds ? 'See the winner' : 'Next round')}
      </div>`;
    },

    final: (s) => {
      const medal = ['🥇', '🥈', '🥉'][s.rank - 1] || '🎉';
      return `<div class="screen">
        <div style="font-size:84px">${medal}</div>
        <h2>You finished #${s.rank} of ${s.ranking.length}</h2>
        <p class="muted">${s.me.score} points</p>
        ${s.me.vip ? '<button class="big-btn" id="againBtn">Play again</button>' : '<p class="muted">The VIP can start a new game.</p>'}
      </div>`;
    },
  };

  function wire(s) {
    const $ = (id) => document.getElementById(id);
    $('startBtn')?.addEventListener('click', () => socket.emit('player:start'));
    $('skipBtn')?.addEventListener('click', () => socket.emit('player:skip'));
    $('againBtn')?.addEventListener('click', () => socket.emit('player:again'));
    $('leaveBtn')?.addEventListener('click', () => {
      session = null;
      ss.set('bw-session', null);
      ss.set('bw-token', null);
      location.href = `/play?code=${encodeURIComponent(s.code)}`;
    });

    const form = $('answerForm');
    if (form) {
      const input = $('answer');
      setTimeout(() => input.focus(), 50);
      form.onsubmit = (e) => {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        form.querySelector('button').disabled = true;
        socket.emit('player:answer', { text });
      };
    }

    app.querySelectorAll('.judge').forEach((btn) => {
      btn.onclick = () => {
        const id = btn.dataset.id;
        if (judgeSelection.has(id)) judgeSelection.delete(id); else judgeSelection.add(id);
        btn.classList.toggle('on', judgeSelection.has(id));
        btn.querySelector('.mark').textContent = judgeSelection.has(id) ? '✓' : '';
      };
    });
    $('judgeBtn')?.addEventListener('click', (e) => {
      e.target.disabled = true;
      socket.emit('player:judge', { matches: [...judgeSelection] });
    });
  }

  function tickTimer() {
    const el = document.querySelector('[data-timer]');
    if (!el || !state || !state.endsAt) return;
    const secs = Math.max(0, Math.ceil((state.endsAt - (Date.now() + clockOffset)) / 1000));
    el.textContent = `${secs}s`;
    el.classList.toggle('low', secs <= 5);
  }
  setInterval(tickTimer, 250);
})();
