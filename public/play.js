/* Brainwaves — phone controller */
(() => {
  const socket = io();
  const app = document.getElementById('app');

  const DIFF = {
    easy: { label: 'Easy', icon: '🟢' },
    medium: { label: 'Medium', icon: '🔵' },
    hard: { label: 'Hard', icon: '🟣' },
    telepathic: { label: 'Telepathic', icon: '🔮' },
  };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());
  const avatar = (p, cls = '') => `<span class="avatar ${cls}" style="background:${esc(p.color)}">${initial(p.name)}</span>`;
  const named = (p) => `<b style="color:${esc(p.color)}">${esc(p.name)}</b>`;
  const diffTag = (d) => `<span class="diff diff-${d}">${DIFF[d].icon} ${DIFF[d].label}</span>`;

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
  let chooseStep = null; // null | 'card' | 'partner'
  let judgeSelection = new Set();
  let answersSent = false;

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
          <input id="code" maxlength="4" autocapitalize="characters" spellcheck="false" value="${esc(code)}" placeholder="ABCD"></div>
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
    const timed = s.endsAt && ['choosing', 'voting', 'answering', 'judging'].includes(s.phase);
    return `<div class="bar">
      <div class="me">${avatar(s.me)}<span class="nm">${esc(s.me.name)}</span>${s.me.vip ? '👑' : ''}${s.me.streak > 1 ? `🔥${s.me.streak}` : ''}</div>
      ${timed ? '<div class="timer" data-timer></div>' : ''}
      <div class="pts">${fmt(s.me.score)} / ${s.settings.target}</div>
    </div>`;
  }

  function keyFor(s) {
    const t = s.current;
    let k = `${s.code}:${s.phase}:${s.turn}`;
    if (s.phase === 'lobby') k += `:${(s.bots || []).length}:${s.playerCount}:${s.me.vip}:${s.me.name}:${JSON.stringify(s.settings)}:${s.freshLeft}`;
    if (s.phase === 'choosing') k += `:${chooseStep}:${(t.partnerOptions || []).length}`;
    if (s.phase === 'voting') k += `:${t.myVote}`;
    if (s.phase === 'answering') k += `:${t.myAnswers != null}:${t.myBet}`;
    if (s.phase === 'judging') k += `:${t.myJudged}`;
    if (s.phase === 'reveal' || s.phase === 'scores') k += `:${s.me.vip}`;
    return k;
  }

  function render(prev, s, force) {
    const newPhase = !prev || prev.phase !== s.phase || prev.turn !== s.turn;
    if (newPhase) {
      chooseStep = null;
      answersSent = false;
      if (s.phase === 'judging') judgeSelection = new Set();
    }
    const key = keyFor(s);
    if (key === screenKey && !force) {
      const pts = app.querySelector('.pts');
      if (pts) pts.textContent = `${fmt(s.me.score)} / ${s.settings.target}`;
      return;
    }
    screenKey = key;
    app.innerHTML = header(s) + (screens[s.phase] ? screens[s.phase](s) : '');
    wire(s);
    const t = s.current;
    const myMove = t && ((s.phase === 'choosing' && t.role === 'active')
      || (s.phase === 'voting' && t.role === 'audience')
      || (s.phase === 'answering' && (t.role !== 'audience' || s.settings.audienceBets))
      || (s.phase === 'judging' && t.role === 'audience'));
    if (newPhase && myMove && navigator.vibrate) navigator.vibrate(60);
    tickTimer();
  }

  const rerender = () => state && render(state, state, true);

  const vipTools = (s, label) => (s.me.vip
    ? `<div class="vip-tools"><button class="ghost" id="skipBtn">${label} ▶</button></div>` : '');

  const waitScreen = (title, sub = '') => `<div class="screen"><div class="ball"></div><h2>${title}</h2>${sub ? `<p class="muted">${sub}</p>` : ''}</div>`;

  const handButtons = (s, attr, selected = null) => `<div class="judge-list">${s.current.hand.map((c, i) => `
    <button type="button" class="judge hand-${c.difficulty} ${selected === i ? 'on' : ''}" ${attr}="${i}">
      <span class="t">${diffTag(c.difficulty)}<br><b>${esc(c.hint)}</b>
        <small class="muted" style="display:block;font-size:13px">${s.scoring[c.difficulty].slice(1).join(' / ')} pts for 1 / 2 / 3 matches</small></span>
      <span class="mark">${selected === i ? '✓' : ''}</span></button>`).join('')}</div>`;

  const seg = (on, set, label) => `<button class="seg ${on ? 'on' : ''}" data-set="${set}">${label}</button>`;

  const screens = {
    lobby: (s) => {
      const st = s.settings;
      return `
      <div class="screen">
        ${avatar(s.me, 'hero-avatar')}
        <h2>You're in, ${esc(s.me.name)}!</h2>
        <p class="muted">${s.playerCount} player${s.playerCount === 1 ? '' : 's'} in room <b>${esc(s.code)}</b>. Look at the TV.</p>
        ${s.me.vip
          ? `<div class="card" style="display:flex;flex-direction:column;gap:12px">
              <p>👑 You're the VIP. Set up the game:</p>
              <div class="seg-row"><span class="muted">First to</span> ${s.targetChoices.map((n) => seg(st.target === n, `target:${n}`, n)).join('')}</div>
              <div class="seg-row">${Object.keys(DIFF).map((d) => seg(st.difficulties[d], `difficulty:${d}`, `${DIFF[d].icon} ${DIFF[d].label}`)).join('')}</div>
              <div class="seg-row"><span class="muted">Audience bets</span> ${seg(st.audienceBets, 'audienceBets:on', 'On')}${seg(!st.audienceBets, 'audienceBets:off', 'Off')}</div>
              <div class="seg-row"><span class="muted">Fresh cards only</span> ${seg(st.freshOnly, 'freshOnly:on', 'On')}${seg(!st.freshOnly, 'freshOnly:off', 'Off')}</div>
              <p class="muted" style="font-size:14px">${s.freshLeft} unplayed cards with these settings</p>
              <div class="seg-row"><button class="seg" data-set="addBot:1">＋ Add bot</button>
                ${(s.bots || []).map((b) => `<button class="seg" data-set="removeBot:${esc(b.id)}">🤖 ${esc(b.name)} ✕</button>`).join('')}</div>
              <button class="big-btn" id="startBtn" ${s.playerCount < s.minPlayers ? 'disabled' : ''}>Everybody's in!</button>
              ${s.playerCount < s.minPlayers ? `<p class="muted" style="font-size:15px">Need ${s.minPlayers}+ players</p>` : ''}</div>`
          : `<p class="muted">First to ${st.target} points wins.</p>
             <p class="muted">Waiting for the VIP 👑 to start…</p>`}
        <button class="ghost" id="leaveBtn" style="padding:10px;font-size:15px">Not you? Change name</button>
      </div>`;
    },

    choosing: (s) => {
      const t = s.current;
      if (t.role !== 'active') return waitScreen(`${named(t.active)} is choosing…`, 'A card, or a partner? Could it be you? 👀');
      if (chooseStep === 'card') {
        return `<div class="screen" style="justify-content:flex-start">
          <span class="role reader">Pick a card</span>
          <p>The spinner will pick your partner. Harder cards = more points!</p>
          ${handButtons(s, 'data-card')}
          <button class="ghost" id="backBtn" style="padding:12px">← Back</button></div>`;
      }
      if (chooseStep === 'partner') {
        return `<div class="screen" style="justify-content:flex-start">
          <span class="role guess">Pick your partner</span>
          <p>Everyone else will vote on your card!</p>
          <div class="judge-list">${t.partnerOptions.map((p) => `
            <button type="button" class="judge" data-partner="${esc(p.id)}"><span class="t" style="display:flex;align-items:center;gap:10px">${avatar(p)} ${esc(p.name)}</span><span class="mark"></span></button>`).join('')}</div>
          <button class="ghost" id="backBtn" style="padding:12px">← Back</button></div>`;
      }
      return `<div class="screen">
        <span class="role reader">🔮 Your turn!</span>
        <h2>Pick one, but not both:</h2>
        <div class="choice-grid">
          <button class="choice" id="pickCard"><span class="ico">🃏</span><b>Pick the card</b><small>The spinner picks your partner</small></button>
          <button class="choice" id="pickPartner"><span class="ico">🤝</span><b>Pick the partner</b><small>The group picks your card</small></button>
        </div>
        <div class="card" style="text-align:left;font-size:15px">${t.hand.map((c) => `<div style="margin:4px 0">${diffTag(c.difficulty)} ${esc(c.hint)}</div>`).join('')}</div></div>`;
    },

    spinning: (s) => {
      const t = s.current;
      return waitScreen('🌀 Spinning for a partner…', `${named(t.active)} picked “${esc(t.hand[t.cardIndex].hint)}”. Watch the TV!`);
    },

    voting: (s) => {
      const t = s.current;
      if (t.role !== 'audience') {
        return waitScreen('😬 The group is picking your card…', `${named(t.active)} & ${named(t.partner)}: get ready to read each other's minds.`);
      }
      if (t.myVote != null) return waitScreen('Vote locked in 😈', `You voted for “${esc(t.hand[t.myVote].hint)}”`);
      return `<div class="screen" style="justify-content:flex-start">
        <span class="role guess">Vote</span>
        <h2>Which card should ${named(t.active)} & ${named(t.partner)} get?</h2>
        <p class="muted">Hard cards are tougher, but worth way more if they nail it…</p>
        ${handButtons(s, 'data-vote')}</div>`;
    },

    answering: (s) => {
      const t = s.current;
      const card = t.card;
      const questionsList = `<div class="card" style="text-align:left"><p style="margin-bottom:8px">${diffTag(card.difficulty)} <b>${esc(card.hint)}</b></p>
        ${card.questions.map((q, i) => `<p style="margin:6px 0">${i + 1}. ${esc(q)}</p>`).join('')}</div>`;

      if (t.role === 'audience') {
        if (!s.settings.audienceBets) {
          return `<div class="screen"><span class="role hive">Audience</span>
            <h2>${named(t.active)} & ${named(t.partner)} are answering</h2>${questionsList}
            <p class="muted">What would <i>you</i> say? Watch the TV for the reveal.</p></div>`;
        }
        if (t.myBet != null) {
          return `<div class="screen"><span class="role hive">🎱 Bet placed</span>
            <h2>You bet <span style="color:var(--gold)">${t.myBet}</span> match${t.myBet === 1 ? '' : 'es'}</h2>${questionsList}
            <p class="muted">Waiting for the pair…</p></div>`;
        }
        return `<div class="screen" style="justify-content:flex-start"><span class="role hive">🎱 Place your bet</span>
          <h2>How many will ${named(t.active)} & ${named(t.partner)} match?</h2>${questionsList}
          <div class="bet-grid">${[0, 1, 2, 3].map((n) => `<button class="bet" data-bet="${n}">${n}</button>`).join('')}</div>
          <p class="muted" style="font-size:14px">Guess exactly right for +${s.betPoints} point</p></div>`;
      }

      if (t.myAnswers) {
        return `<div class="screen"><span class="role reader">Locked in</span>
          <div class="card" style="text-align:left">${card.questions.map((q, i) => `
            <p class="muted" style="font-size:14px;margin-top:${i ? 12 : 0}px">${esc(q)}</p>
            <p class="locked" style="font-size:22px">${t.myAnswers[i] ? `✓ ${esc(t.myAnswers[i])}` : '—'}</p>`).join('')}</div>
          <p class="muted">Waiting for everyone else…</p></div>`;
      }
      const partner = t.role === 'active' ? t.partner : t.active;
      return `<form class="screen" id="answerForm" autocomplete="off" style="justify-content:flex-start">
        <span class="role reader">🤝 You & ${esc(partner.name)}</span>
        <p>Answer so you <b>match ${named(partner)}</b>. No talking, no peeking!</p>
        <p>${diffTag(card.difficulty)} <span class="muted" style="font-family:Righteous,sans-serif">${esc(card.hint)}</span></p>
        ${card.questions.map((q, i) => `
          <div style="text-align:left"><label for="a${i}">${i + 1}. ${esc(q)}</label>
            <input id="a${i}" data-i="${i}" maxlength="40" autocapitalize="sentences" placeholder="Your answer" enterkeyhint="${i < 2 ? 'next' : 'send'}"></div>`).join('')}
        <div class="error" id="answerErr"></div>
        <button class="big-btn" type="submit">Lock it in</button>
      </form>`;
    },

    judging: (s) => {
      const t = s.current;
      if (t.role !== 'audience') return waitScreen('🤔 The audience is judging close calls…', 'Fingers crossed!');
      if (t.myJudged) return waitScreen('Thanks, judge! ⚖️', 'Waiting for the other votes…');
      const items = t.closeCalls.map((cc) => `
        <button type="button" class="judge ${judgeSelection.has(cc.q) ? 'on' : ''}" data-q="${cc.q}">
          <span class="t"><small class="muted" style="display:block;font-size:13px">${esc(cc.question)}</small>
            ${esc(cc.a)} <span class="muted">vs</span> ${esc(cc.b)}</span>
          <span class="mark">${judgeSelection.has(cc.q) ? '✓' : ''}</span></button>`).join('');
      return `<div class="screen" style="justify-content:flex-start">
        <span class="role guess">⚖️ You're the judge</span>
        <h2>Close enough?</h2>
        <p class="muted">Tap the pairs that should <b>count as a match</b>. Leave the rest.</p>
        <div class="judge-list">${items}</div>
        <button class="big-btn" id="judgeBtn">Done</button></div>`;
    },

    reveal: (s) => `<div class="screen"><div class="ball"></div><h2>👀 Eyes on the TV!</h2>${vipTools(s, 'Skip')}</div>`,

    scores: (s) => {
      const t = s.current;
      const pts = s.roundPoints;
      let msg;
      if (t.role !== 'audience') {
        msg = t.meld ? '🧠 MIND MELD! 3 for 3!'
          : t.matchCount ? `You matched ${t.matchCount} of 3!` : 'No matches. Out of tune!';
      } else if (t.myBetResult) {
        msg = t.myBetResult.right ? '🎱 Your bet was spot on!' : `You bet ${t.myBetResult.bet}, they got ${t.matchCount}.`;
      } else {
        msg = 'Your turn is coming…';
      }
      return `<div class="screen">
        <div class="result-pts ${pts ? 'win' : 'zero'}">+${fmt(pts)}</div>
        <h2>${msg}</h2>
        ${s.me.streak > 1 ? `<p style="color:var(--gold);font-weight:700">🔥 ${s.me.streak} Mind Melds in a row!</p>` : ''}
        <div class="card"><p>Total: <b style="color:var(--gold)">${fmt(s.me.score)}</b> of ${s.settings.target} · You're <b>#${s.rank}</b></p></div>
        ${vipTools(s, 'Next')}
      </div>`;
    },

    final: (s) => {
      const medal = ['🥇', '🥈', '🥉'][s.rank - 1] || '🎉';
      return `<div class="screen">
        <div style="font-size:84px">${medal}</div>
        <h2>You finished #${s.rank} of ${s.ranking.length}</h2>
        <p class="muted">${fmt(s.me.score)} points</p>
        ${s.myAwards && s.myAwards.length ? `<div class="card"><p class="muted" style="margin-bottom:6px">Your awards</p>${s.myAwards.map((a) => `<p style="font-weight:700;color:var(--gold)">${esc(a)}</p>`).join('')}</div>` : ''}
        ${s.me.vip ? '<button class="big-btn" id="againBtn">Play again</button>' : '<p class="muted">The VIP can start a new game.</p>'}
      </div>`;
    },
  };

  function sendAnswers(force) {
    if (answersSent) return;
    const inputs = [0, 1, 2].map((i) => document.getElementById(`a${i}`));
    if (inputs.some((x) => !x)) return;
    const answers = inputs.map((x) => x.value.trim());
    if (!force && answers.some((a) => !a)) {
      document.getElementById('answerErr').textContent = 'Fill in all 3 answers.';
      inputs.find((x) => !x.value.trim()).focus();
      return;
    }
    if (!answers.some(Boolean)) return;
    answersSent = true;
    socket.emit('player:answers', { answers });
  }

  function wire(s) {
    const $ = (id) => document.getElementById(id);
    $('startBtn')?.addEventListener('click', () => socket.emit('player:start'));
    $('skipBtn')?.addEventListener('click', () => socket.emit('player:skip'));
    $('againBtn')?.addEventListener('click', () => socket.emit('player:again'));
    $('leaveBtn')?.addEventListener('click', () => {
      ss.set('bw-session', null);
      ss.set('bw-token', null);
      location.href = `/play?code=${encodeURIComponent(s.code)}`;
    });
    app.querySelectorAll('[data-set]').forEach((b) => {
      b.onclick = () => {
        const [key, raw] = b.dataset.set.split(':');
        if (key === 'target') socket.emit('player:setting', { key, value: Number(raw) });
        if (key === 'audienceBets' || key === 'freshOnly') socket.emit('player:setting', { key, value: raw === 'on' });
        if (key === 'difficulty') socket.emit('player:setting', { key, value: { name: raw, on: !s.settings.difficulties[raw] } });
        if (key === 'addBot') socket.emit('player:addBot');
        if (key === 'removeBot') socket.emit('player:removeBot', { id: raw });
      };
    });

    // Choosing
    $('pickCard')?.addEventListener('click', () => { chooseStep = 'card'; rerender(); });
    $('pickPartner')?.addEventListener('click', () => { chooseStep = 'partner'; rerender(); });
    $('backBtn')?.addEventListener('click', () => { chooseStep = null; rerender(); });
    app.querySelectorAll('[data-card]').forEach((b) => { b.onclick = () => socket.emit('player:choose', { mode: 'card', cardIndex: Number(b.dataset.card) }); });
    app.querySelectorAll('[data-partner]').forEach((b) => { b.onclick = () => socket.emit('player:choose', { mode: 'partner', partnerId: b.dataset.partner }); });

    // Voting and betting
    app.querySelectorAll('[data-vote]').forEach((b) => { b.onclick = () => socket.emit('player:vote', { cardIndex: Number(b.dataset.vote) }); });
    app.querySelectorAll('[data-bet]').forEach((b) => { b.onclick = () => socket.emit('player:bet', { bet: Number(b.dataset.bet) }); });

    // Answering
    const form = $('answerForm');
    if (form) {
      setTimeout(() => $('a0')?.focus(), 50);
      form.querySelectorAll('input').forEach((input) => {
        input.addEventListener('keydown', (e) => {
          const i = Number(input.dataset.i);
          if (e.key === 'Enter' && i < 2) { e.preventDefault(); $(`a${i + 1}`).focus(); }
        });
      });
      form.onsubmit = (e) => { e.preventDefault(); sendAnswers(false); };
    }

    // Judging
    app.querySelectorAll('[data-q]').forEach((btn) => {
      btn.onclick = () => {
        const q = Number(btn.dataset.q);
        if (judgeSelection.has(q)) judgeSelection.delete(q); else judgeSelection.add(q);
        btn.classList.toggle('on', judgeSelection.has(q));
        btn.querySelector('.mark').textContent = judgeSelection.has(q) ? '✓' : '';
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
    // Out of time: send whatever has been typed rather than losing it.
    if (state.phase === 'answering' && secs <= 1) sendAnswers(true);
  }
  setInterval(tickTimer, 250);
})();
