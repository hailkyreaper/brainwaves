/* Brainwaves — phone controller ("Tabletop" look) */
(() => {
  const socket = io();
  const app = document.getElementById('app');

  const LV = {
    easy: { name: 'Easy', n: 1 },
    medium: { name: 'Medium', n: 2 },
    hard: { name: 'Hard', n: 3 },
    telepathic: { name: 'Telepathic', n: 4 },
  };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const pips = (lv, col) => `<span class="pips ${col ? 'col' : ''}" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<span class="pip ${i <= LV[lv].n ? 'on' : ''}"></span>`).join('')}</span>`;
  const ICON = {
    crown: '<svg viewBox="0 0 24 24" fill="#B8862B" role="img" aria-label="Host"><path d="M3 18h18l-1.5-10-4.5 4-3-7-3 7-4.5-4z"/></svg>',
    bot: '<svg viewBox="0 0 24 24" fill="none" stroke="#6B675E" stroke-width="2" stroke-linecap="round" role="img" aria-label="Bot"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9.5 13h.01M14.5 13h.01"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="#F2EEE4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    tv: '<svg viewBox="0 0 24 24" fill="none" stroke="#F2EEE4" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    hourglass: '<svg viewBox="0 0 24 24" fill="none" stroke="#F2EEE4" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="#6B675E" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  };
  const tag = (p, opts = {}) => {
    const icon = opts.icons && p.vip ? ICON.crown : opts.icons && p.bot ? ICON.bot : '';
    const x = opts.remove && p.bot ? `<button class="x" data-act="removeBot" data-id="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">✕</button>` : '';
    return `<span class="tag ${p.bot ? 'bot' : ''}">${icon}<span class="hand">${esc(p.name)}</span>${x}</span>`;
  };

  // Player identity is per-tab (sessionStorage) so several tabs on one computer can be
  // separate players while testing. It still survives refreshes and phones locking.
  const store = (area) => ({
    get(k) { try { return area().getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? area().removeItem(k) : area().setItem(k, v); } catch { /* private mode */ } },
  });
  const ss = store(() => sessionStorage);
  const ls = store(() => localStorage);

  let token = ss.get('bw-token');
  if (!token) {
    token = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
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
  let partnerMode = false; // active player opened the partner list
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
    document.querySelector('.offline-banner')?.remove();
    if (session) join(session.code, session.name, true);
    else if (!state) showJoin(urlCode, ls.get('bw-name') || '');
  });
  socket.on('disconnect', () => {
    if (!document.querySelector('.offline-banner')) document.body.insertAdjacentHTML('afterbegin', '<div class="offline-banner">Reconnecting…</div>');
  });
  socket.on('state', (s) => {
    clockOffset = s.now - Date.now();
    const prev = state;
    state = s;
    render(prev, s);
  });

  function showJoin(code, name) {
    screenKey = 'join';
    app.innerHTML = `
      <form class="screen" id="joinForm" autocomplete="off" style="justify-content:center;gap:18px">
        <span class="hand" style="font-size:52px;color:var(--paper);text-align:center;line-height:1">Brainwaves</span>
        <div class="field"><label for="code">Room code</label>
          <input id="code" class="code" maxlength="4" autocapitalize="characters" spellcheck="false" value="${esc(code)}" placeholder="ABCD"></div>
        <div class="field"><label for="name">Your name</label>
          <input id="name" maxlength="12" autocapitalize="words" spellcheck="false" value="${esc(name)}" placeholder="Name"></div>
        <div class="error" role="alert">${esc(joinError)}</div>
        <button class="btn-paper primary" type="submit">Join</button>
      </form>`;
    const codeEl = document.getElementById('code');
    const nameEl = document.getElementById('name');
    (code ? nameEl : codeEl).focus();
    document.getElementById('joinForm').onsubmit = (e) => {
      e.preventDefault();
      const c = codeEl.value.trim().toUpperCase();
      const n = nameEl.value.trim();
      if (c.length !== 4) { joinError = 'The room code is the 4 letters on the TV.'; return showJoin(c, n); }
      if (!n) { joinError = 'Type your name.'; return showJoin(c, n); }
      ls.set('bw-name', n);
      join(c, n, false);
    };
  }

  // ---------------------------------------------------------------- rendering
  const TIMED = ['choosing', 'voting', 'answering', 'judging'];

  function header(s) {
    const timed = s.endsAt && TIMED.includes(s.phase);
    return `<div class="bar">
        <span class="tag me">${s.me.vip ? ICON.crown : ''}<span class="hand">${esc(s.me.name)}</span></span>
        <span class="score"><b>${fmt(s.me.score)}</b><span>/ ${s.settings.target}</span></span>
      </div>
      ${timed ? '<div class="tbar" data-timer role="timer"><div class="track"><div class="fill"></div></div><span class="secs"></span></div>' : ''}`;
  }

  function keyFor(s) {
    const t = s.current;
    let k = `${s.code}:${s.phase}:${s.turn}:${s.me.vip}`;
    if (s.phase === 'lobby') k += `:${s.playerCount}:${(s.bots || []).length}:${s.me.name}:${JSON.stringify(s.settings)}:${s.freshLeft}`;
    if (s.phase === 'choosing') k += `:${partnerMode}:${(t.partnerOptions || []).length}`;
    if (s.phase === 'voting') k += `:${t.myVote}`;
    if (s.phase === 'answering') k += `:${t.myAnswers != null}:${t.myBet}`;
    if (s.phase === 'judging') k += `:${t.myJudged}`;
    return k;
  }

  function render(prev, s, force) {
    const newPhase = !prev || prev.phase !== s.phase || prev.turn !== s.turn;
    if (newPhase) { partnerMode = false; answersSent = false; judgeSelection = new Set(); }
    const key = keyFor(s);
    if (key === screenKey && !force) {
      const sc = app.querySelector('.score b');
      if (sc) sc.textContent = fmt(s.me.score);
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
    if (newPhase && myMove && navigator.vibrate) navigator.vibrate(50);
    tickTimer();
  }
  const rerender = () => state && render(state, state, true);

  const wait = (icon, title, sub = '') => `<div class="wait">${icon}<h2>${title}</h2>${sub ? `<p class="lead">${sub}</p>` : ''}</div>`;
  const handName = (p) => `<span class="hand" style="font-size:1.25em">${esc(p.name)}</span>`;
  const skipBtn = (s, label) => (s.me.vip ? `<button class="btn-outline primary push-down" data-act="skip" style="font-size:16px;padding:12px">${label}</button>` : '');

  const cardBtn = (s, c, i, attr) => `
    <button class="cardbtn lvl-${c.difficulty}" ${attr}="${i}">
      <span class="lvl-tile">${pips(c.difficulty, true)}</span>
      <span class="mid"><b>${esc(c.hint)}</b><small>${LV[c.difficulty].name}</small></span>
      <span class="maxbox"><b>${s.scoring[c.difficulty][3]}</b><small>max</small></span>
    </button>`;

  const faceCard = (card, answers) => `
    <div class="facecard lvl-${card.difficulty}">
      <div class="band">${pips(card.difficulty)}<b>${esc(card.hint)}</b><span>${LV[card.difficulty].name}</span></div>
      <ol>${card.questions.map((q, i) => `<li>${esc(q)}${answers ? `<span class="ans">${answers[i] ? esc(answers[i]) : '—'}</span>` : ''}</li>`).join('')}</ol>
    </div>`;

  const seg = (on, act, val, label, cls = 'opt') => `<button class="${cls} ${on ? 'on' : ''}" data-act="${act}" data-val="${val}" aria-pressed="${on}">${label}</button>`;

  const screens = {
    lobby: (s) => {
      if (!s.me.vip) {
        return `<div class="wait" style="gap:16px">
          <span class="hand" style="font-size:44px;color:var(--paper)">You're in</span>
          <p class="lead">Waiting for the host to start</p>
          <div class="pill"><b>${s.settings.target}</b> points to win</div>
        </div>`;
      }
      const st = s.settings;
      return `<div class="screen">
        <h1>Game setup</h1>
        <div class="setup">
          <div class="row"><span>Points to win</span>
            <div class="seg4">${s.targetChoices.map((n) => seg(st.target === n, 'target', n, n)).join('')}</div></div>
          <div class="row"><span>Card levels</span>
            <div class="seg2">${Object.keys(LV).map((d) => seg(st.difficulties[d], 'level', d, `${LV[d].name} ${pips(d)}`, `lvlopt lvl-${d}`)).join('')}</div></div>
          <div class="row switch-row"><span><b>Audience bets</b><small>Guess the pair's score</small></span>
            <button class="switch" role="switch" aria-checked="${st.audienceBets}" aria-label="Audience bets" data-act="bets"></button></div>
          <div class="row switch-row"><span><b>New cards only</b><small>${s.freshLeft} left</small></span>
            <button class="switch" role="switch" aria-checked="${st.freshOnly}" aria-label="New cards only" data-act="fresh"></button></div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px">
          <span class="label-sm">Players · ${s.playerCount}</span>
          <div class="tags" id="roster"></div>
        </div>
        <button class="btn-paper primary push-down" data-act="start" ${s.playerCount < s.minPlayers ? 'disabled' : ''}>Start game</button>
        ${s.playerCount < s.minPlayers ? `<p class="lead" style="text-align:center;margin-top:-6px">Need ${s.minPlayers} players. Add a bot to test.</p>` : ''}
      </div>`;
    },

    choosing: (s) => {
      const t = s.current;
      if (t.role !== 'active') return wait(ICON.hourglass, `${handName(t.active)} is choosing`, 'A card or a partner');
      if (partnerMode) {
        return `<div class="screen">
          <h1>Pick a partner</h1>
          <p class="lead">Everyone else picks your card</p>
          <div class="stack">${t.partnerOptions.map((p) => `<button class="pbtn" data-partner="${esc(p.id)}"><span class="hand">${esc(p.name)}</span>${ICON.chevron}</button>`).join('')}</div>
          <button class="text-btn" data-act="back">Back to cards</button>
        </div>`;
      }
      return `<div class="screen">
        <h1>Your turn</h1>
        <div class="sec-head"><b>Pick a card</b><span>spinner picks partner</span></div>
        <div class="stack">${t.hand.map((c, i) => cardBtn(s, c, i, 'data-card')).join('')}</div>
        <div class="or">or</div>
        <button class="btn-outline big" data-act="partners"><b>Pick a partner</b><span>group picks card</span></button>
      </div>`;
    },

    spinning: (s) => wait(ICON.tv, 'Spinning for a partner', 'Watch the TV'),

    voting: (s) => {
      const t = s.current;
      if (t.role !== 'audience') return wait(ICON.hourglass, 'The group is picking your card', `${esc(t.active.name)} and ${esc(t.partner.name)}, get ready`);
      if (t.myVote != null) return wait(ICON.hourglass, 'Vote in', `You picked ${esc(t.hand[t.myVote].hint)}`);
      return `<div class="screen">
        <h1>Pick their card</h1>
        <p class="lead">${handName(t.active)} and ${handName(t.partner)}</p>
        <div class="stack">${t.hand.map((c, i) => cardBtn(s, c, i, 'data-vote')).join('')}</div>
        <p class="lead" style="font-size:13px;text-align:center">Harder cards are harder to match, but worth more</p>
      </div>`;
    },

    answering: (s) => {
      const t = s.current;
      const card = t.card;
      if (t.role === 'audience') {
        if (!s.settings.audienceBets) return `<div class="screen"><h2>${handName(t.active)} and ${handName(t.partner)} are answering</h2>${faceCard(card)}</div>`;
        if (t.myBet != null) return wait(ICON.hourglass, `You bet ${t.myBet}`, 'Waiting for the pair');
        return `<div class="screen">
          <h1>How many will they match?</h1>
          ${faceCard(card)}
          <div class="bet-grid">${[0, 1, 2, 3].map((n) => `<button class="bet" data-bet="${n}"><b>${n}</b><span>${n === 3 ? 'all' : n === 0 ? 'none' : 'of 3'}</span></button>`).join('')}</div>
          <p class="lead" style="text-align:center;font-size:13px">Exactly right: +${s.betPoints}</p>
        </div>`;
      }
      if (t.myAnswers) return `<div class="screen"><h1>Locked in</h1>${faceCard(card, t.myAnswers)}<p class="lead" style="text-align:center">Waiting for your partner</p></div>`;
      const partner = t.role === 'active' ? t.partner : t.active;
      return `<form class="screen" id="answerForm" autocomplete="off">
        <div class="sec-head"><h1>Match ${handName(partner)}</h1></div>
        <div class="facecard lvl-${card.difficulty}"><div class="band">${pips(card.difficulty)}<b>${esc(card.hint)}</b><span>${LV[card.difficulty].name}</span></div></div>
        ${card.questions.map((q, i) => `
          <div class="field"><label for="a${i}">${i + 1}. ${esc(q)}</label>
            <input id="a${i}" data-i="${i}" class="answer" maxlength="40" autocapitalize="sentences" enterkeyhint="${i < 2 ? 'next' : 'done'}"></div>`).join('')}
        <div class="error" id="answerErr" role="alert"></div>
        <button class="btn-paper primary push-down" type="submit">Lock in</button>
      </form>`;
    },

    judging: (s) => {
      const t = s.current;
      if (t.role !== 'audience') return wait(ICON.hourglass, 'The audience is judging', 'Close calls');
      if (t.myJudged) return wait(ICON.hourglass, 'Thanks', 'Waiting for other votes');
      return `<div class="screen">
        <h1>Close enough?</h1>
        <p class="lead">Tick the ones that should count</p>
        <div class="stack">${t.closeCalls.map((cc) => `
          <button class="judge ${judgeSelection.has(cc.q) ? 'on' : ''}" data-q="${cc.q}" aria-pressed="${judgeSelection.has(cc.q)}">
            <span><span class="q">${esc(cc.question)}</span><span class="pair">${esc(cc.a)}<i>vs</i>${esc(cc.b)}</span></span>
            <span class="box">${ICON.check}</span></button>`).join('')}</div>
        <button class="btn-paper primary push-down" data-act="judge">Done</button>
      </div>`;
    },

    reveal: (s) => `${wait(ICON.tv, 'Watch the TV')}${skipBtn(s, 'Skip')}`,

    scores: (s) => {
      const t = s.current;
      const pts = s.roundPoints;
      let label;
      if (t.role !== 'audience') label = t.meld ? 'Mind meld' : `${t.matchCount} of 3 matched`;
      else if (t.myBetResult) label = t.myBetResult.right ? 'Good bet' : `They got ${t.matchCount}`;
      else label = 'Watching';
      return `<div class="wait">
          <span class="result ${pts ? '' : 'zero'}">+${fmt(pts)}</span>
          <h2>${label}</h2>
          ${s.me.streak > 1 ? `<p class="lead" style="color:var(--amber)">Streak ×${s.me.streak}</p>` : ''}
          <div class="pill"><b>${fmt(s.me.score)}</b> of ${s.settings.target} · <b>#${s.rank}</b></div>
        </div>${skipBtn(s, 'Next')}`;
    },

    final: (s) => `<div class="wait">
        <span class="result">#${s.rank}</span>
        <h2>${s.rank === 1 ? 'You win' : `of ${s.ranking.length}`}</h2>
        <div class="pill"><b>${fmt(s.me.score)}</b> points</div>
        ${s.myAwards && s.myAwards.length ? `<div class="stack" style="width:100%;margin-top:6px">${s.myAwards.map((a) => `<div class="pill" style="text-align:center"><b>${esc(a.replace(/^\S+\s/, ''))}</b></div>`).join('')}</div>` : ''}
      </div>
      ${s.me.vip ? '<button class="btn-paper primary" data-act="again">Play again</button>' : ''}`,
  };

  // ---------------------------------------------------------------- actions
  function sendAnswers(force) {
    if (answersSent) return;
    const inputs = [0, 1, 2].map((i) => document.getElementById(`a${i}`));
    if (inputs.some((x) => !x)) return;
    const answers = inputs.map((x) => x.value.trim());
    if (!force && answers.some((a) => !a)) {
      document.getElementById('answerErr').textContent = 'Fill in all 3';
      inputs.find((x) => !x.value.trim()).focus();
      return;
    }
    if (!answers.some(Boolean)) return;
    answersSent = true;
    socket.emit('player:answers', { answers });
  }

  function wire(s) {
    const roster = document.getElementById('roster');
    if (roster) {
      const list = (s.lobbyPlayers || []);
      roster.innerHTML = list.map((p) => tag(p, { icons: true, remove: true })).join('') + '<button class="btn-dashed" data-act="addBot">+ Bot</button>';
    }
    const form = document.getElementById('answerForm');
    if (form) {
      setTimeout(() => document.getElementById('a0')?.focus(), 50);
      form.querySelectorAll('input').forEach((input) => input.addEventListener('keydown', (e) => {
        const i = Number(input.dataset.i);
        if (e.key === 'Enter' && i < 2) { e.preventDefault(); document.getElementById(`a${i + 1}`).focus(); }
      }));
      form.onsubmit = (e) => { e.preventDefault(); sendAnswers(false); };
    }
  }

  app.addEventListener('click', (e) => {
    const s = state;
    if (!s) return;
    const el = e.target.closest('button');
    if (!el) return;
    const d = el.dataset;
    if (d.card !== undefined) return socket.emit('player:choose', { mode: 'card', cardIndex: Number(d.card) });
    if (d.partner !== undefined) return socket.emit('player:choose', { mode: 'partner', partnerId: d.partner });
    if (d.vote !== undefined) return socket.emit('player:vote', { cardIndex: Number(d.vote) });
    if (d.bet !== undefined) return socket.emit('player:bet', { bet: Number(d.bet) });
    if (d.q !== undefined) {
      const q = Number(d.q);
      if (judgeSelection.has(q)) judgeSelection.delete(q); else judgeSelection.add(q);
      el.classList.toggle('on', judgeSelection.has(q));
      el.setAttribute('aria-pressed', judgeSelection.has(q));
      return;
    }
    switch (d.act) {
      case 'start': socket.emit('player:start'); break;
      case 'skip': socket.emit('player:skip'); break;
      case 'again': socket.emit('player:again'); break;
      case 'addBot': socket.emit('player:addBot'); break;
      case 'removeBot': socket.emit('player:removeBot', { id: d.id }); break;
      case 'partners': partnerMode = true; rerender(); break;
      case 'back': partnerMode = false; rerender(); break;
      case 'judge': el.disabled = true; socket.emit('player:judge', { matches: [...judgeSelection] }); break;
      case 'target': socket.emit('player:setting', { key: 'target', value: Number(d.val) }); break;
      case 'level': socket.emit('player:setting', { key: 'difficulty', value: { name: d.val, on: !s.settings.difficulties[d.val] } }); break;
      case 'bets': socket.emit('player:setting', { key: 'audienceBets', value: !s.settings.audienceBets }); break;
      case 'fresh': socket.emit('player:setting', { key: 'freshOnly', value: !s.settings.freshOnly }); break;
      default: break;
    }
  });

  // ---------------------------------------------------------------- timer bar
  function tickTimer() {
    const el = document.querySelector('[data-timer]');
    if (!el || !state || !state.endsAt) return;
    const total = state.duration || 45;
    const left = Math.max(0, (state.endsAt - (Date.now() + clockOffset)) / 1000);
    const secs = Math.ceil(left);
    el.querySelector('.secs').textContent = secs;
    el.querySelector('.fill').style.width = `${Math.min(100, (left / total) * 100)}%`;
    el.classList.toggle('low', secs <= 10);
    el.setAttribute('aria-label', `${secs} seconds left`);
    // Out of time: send whatever has been typed rather than losing it.
    if (state.phase === 'answering' && secs <= 1) sendAnswers(true);
  }
  setInterval(tickTimer, 250);
})();
