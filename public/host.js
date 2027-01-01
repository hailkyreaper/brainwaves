/* Brainwaves — TV screen ("Tabletop" look)
 *
 * Glossary (use these words everywhere, TV and phone):
 *   your turn / partner / Audience / points (ladder "1 · 3 · 6") / match / close call /
 *   bet / Lock in · Locked in / mind meld / host
 */
(() => {
  const socket = io();
  const app = document.getElementById('app');
  const STORE_KEY = 'bw-host-code';
  const PLAYED_KEY = 'bw-played-cards'; // card ids played on this TV, across game nights
  const SPIN_MS = 4600;
  const RING = 2 * Math.PI * 38; // ring-timer circumference
  const LOGO = (size) => `<span class="logo" style="font-size:${size}"><span class="logo-word">Brainwaves</span><svg viewBox="0 0 240 22" style="width:4.4em;height:0.4em" aria-hidden="true"><path d="M6 12 C 26 2, 40 2, 60 12 S 94 22, 114 12 S 148 2, 168 12 S 202 22, 234 10" stroke="#F2B34C" stroke-width="5" fill="none" stroke-linecap="round"/></svg></span>`;

  const LV = {
    easy: { name: 'Easy', n: 1 },
    medium: { name: 'Medium', n: 2 },
    hard: { name: 'Hard', n: 3 },
    telepathic: { name: 'Telepathic', n: 4 },
  };

  const IS_TV_APP = /BrainwavesTV/.test(navigator.userAgent); // the Fire TV app (firetv/)

  let state = null;
  let clockOffset = 0;
  let screenKey = null;
  let roomCode = null;
  let pending = [];
  let lastTick = null;
  let confirmNewRoom = 0; // timestamp of the first "New room" press

  // ---------------------------------------------------------------- helpers
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  const later = (ms, fn) => pending.push(setTimeout(fn, ms));
  const pips = (lv) => `<span class="pips" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<span class="pip ${i <= LV[lv].n ? 'on' : ''}"></span>`).join('')}</span>`;
  const ladder = (s, lv) => s.scoring[lv].slice(1).join(' · ');
  const names = (a, b) => `${esc(a.name)} and ${esc(b.name)}`;

  const ICON = {
    crown: '<svg viewBox="0 0 24 24" fill="#B8862B" role="img" aria-label="Host"><path d="M3 18h18l-1.5-10-4.5 4-3-7-3 7-4.5-4z"/></svg>',
    bot: '<svg viewBox="0 0 24 24" fill="none" stroke="#6B675E" stroke-width="2" stroke-linecap="round" role="img" aria-label="Bot"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9.5 13h.01M14.5 13h.01"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="#F2EEE4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    cross: '<svg viewBox="0 0 24 24" fill="none" stroke="#C3CEC4" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="#A23E6E" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="#B8862B" aria-hidden="true"><path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z"/></svg>',
    eye: '<svg viewBox="0 0 24 24" fill="none" stroke="#67468F" stroke-width="2" aria-hidden="true"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3" fill="#67468F"/></svg>',
    target: '<svg viewBox="0 0 24 24" fill="none" stroke="#2D5E8A" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="#2D5E8A"/></svg>',
    moon: '<svg viewBox="0 0 24 24" fill="#6B675E" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg>',
  };
  const AWARD_ICON = { '💞': ICON.heart, '🧠': ICON.star, '🔮': ICON.eye, '🎱': ICON.target, '🐺': ICON.moon };

  const tag = (p, opts = {}) => {
    const cls = ['tag', p.bot ? 'bot' : '', opts.cls || '', p.connected === false ? 'away' : ''].join(' ');
    const num = opts.num !== undefined ? `<span class="num">${opts.num}</span>` : '';
    return `<span class="${cls}" style="--pc:${esc(p.color)}">${window.BW.avatar(p)}<span class="hand">${esc(p.name)}</span>${num}</span>`;
  };
  // Lobby seat: big framed face, name, and Host / Bot / Ready.
  const seat = (p) => `<div class="seat-card ${p.connected === false ? 'away' : ''}" style="--pc:${esc(p.color)}">
      ${window.BW.avatar(p, 'big')}
      <div class="seat-info"><span class="hand">${esc(p.name)}</span>
        ${p.vip ? '<span class="badge host">Host</span>'
    : p.bot ? `<span class="badge">Bot · ${({ easy: 'Easy', normal: 'Normal', smart: 'Smart' })[state && state.settings.botSkill] || 'Normal'}</span>`
      : '<span class="badge plain">Ready</span>'}</div></div>`;

  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* ignore */ } },
  };
  const played = {
    list() { try { return JSON.parse(store.get(PLAYED_KEY) || '[]'); } catch { return []; } },
    add(id) { const l = played.list(); if (!l.includes(id)) { l.push(id); store.set(PLAYED_KEY, JSON.stringify(l)); } },
    clear() { store.set(PLAYED_KEY, null); },
  };

  // ---------------------------------------------------------------- sound (soft)
  let ac = null;
  function initAudio() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; } }
    if (ac.state === 'suspended') ac.resume();
  }
  document.addEventListener('pointerdown', initAudio);
  document.addEventListener('keydown', initAudio);
  function tone(freq, dur = 0.15, type = 'sine', vol = 0.08, when = 0) {
    if (!ac || ac.state !== 'running') return;
    const t = ac.currentTime + when;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ac.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  const sfx = {
    join: () => { tone(660, 0.15); tone(880, 0.2, 'sine', 0.07, 0.1); },
    submit: () => tone(740, 0.1, 'sine', 0.05),
    tick: () => tone(1000, 0.05, 'triangle', 0.035),
    click: () => tone(1500, 0.025, 'triangle', 0.03),
    deal: () => [0, 0.1, 0.2].forEach((w) => tone(420, 0.08, 'triangle', 0.04, w)),
    match: () => { tone(523, 0.25, 'sine', 0.08); tone(784, 0.35, 'sine', 0.07, 0.12); },
    miss: () => tone(294, 0.25, 'sine', 0.05),
    chime: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.5, 'sine', 0.06, i * 0.12)),
  };

  // ---------------------------------------------------------------- connection
  function createRoom() {
    initAudio();
    socket.emit('host:create', { origin: location.origin, played: played.list() }, (res) => {
      if (res && res.ok) { roomCode = res.code; store.set(STORE_KEY, res.code); }
    });
  }

  socket.on('connect', () => {
    document.querySelector('.toast')?.remove();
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
    app.innerHTML = `<div class="stage title-screen">${LOGO('6rem')}<p class="lead">This game is now open on another screen.</p></div>`;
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
      <div class="stage title-screen">
        ${LOGO('7rem')}
        <p class="lead">The party game where you read each other's minds</p>
        <button class="btn-paper" data-act="create">Start a party</button>
      </div>`;
    app.querySelector('[data-act="create"]').focus({ focusVisible: IS_TV_APP }); // so OK on a remote starts right away
  }

  // ---------------------------------------------------------------- input
  app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (act === 'create') createRoom();
    if (act === 'start') { initAudio(); socket.emit('host:start'); }
    if (act === 'skip') socket.emit('host:skip');
    if (act === 'again') socket.emit('host:again');
    if (act === 'addBot') socket.emit('host:addBot');
    if (act === 'removeBot') socket.emit('host:removeBot', { id: el.dataset.id });
    if (act === 'reset') { played.clear(); socket.emit('host:resetHistory'); }
    if (act === 'newRoom') {
      // Two steps, so nobody wipes a live lobby by accident.
      if (Date.now() - confirmNewRoom < 4000) {
        confirmNewRoom = 0;
        store.set(STORE_KEY, null);
        roomCode = null;
        createRoom();
      } else {
        confirmNewRoom = Date.now();
        el.textContent = 'Press again to close this room';
        el.classList.add('warn');
        setTimeout(() => { if (el.isConnected) { el.textContent = 'New room'; el.classList.remove('warn'); } }, 4000);
      }
    }
  });
  // TV remotes: arrows move between the buttons on screen, OK (Enter) presses one.
  document.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    const buttons = [...app.querySelectorAll('button:not(:disabled)')];
    if (!buttons.length) return;
    e.preventDefault();
    const at = buttons.indexOf(document.activeElement);
    const main = app.querySelector('.btn-paper:not(:disabled)') || buttons[0];
    (at < 0 ? main : buttons[Math.min(buttons.length - 1, Math.max(0, at + step))]).focus();
  });
  document.addEventListener('keydown', (e) => {
    if (!state || (e.key !== 'Enter' && e.key !== ' ')) return;
    if (document.activeElement && document.activeElement.tagName === 'BUTTON') return;
    if (state.phase === 'lobby') socket.emit('host:start');
    else if (['intro', 'reveal', 'scores'].includes(state.phase)) socket.emit('host:skip');
    else if (state.phase === 'final') socket.emit('host:again');
  });

  // ---------------------------------------------------------------- rendering
  function clearPending() { pending.forEach(clearTimeout); pending = []; }

  function render(prev, s) {
    const rev = s.current && s.current.results ? s.current.results.revision : 0;
    const key = `${s.code}:${s.phase}:${s.turn}:${rev}`;
    if (key !== screenKey) {
      screenKey = key;
      clearPending();
      lastTick = null;
      app.innerHTML = (screens[s.phase] || (() => ''))(s);
      enter[s.phase]?.(s);
    }
    update[s.phase]?.(s);
    sounds(prev, s);
    tickTimer();
  }

  function sounds(prev, s) {
    if (!prev || prev.code !== s.code || prev.phase !== s.phase) return;
    const count = (st, f) => (st.players || []).filter(f).length;
    if (s.phase === 'lobby' && count(s, (p) => p.connected) > count(prev, (p) => p.connected)) sfx.join();
    const flag = { answering: 'answered', voting: 'voted', judging: 'judged' }[s.phase];
    if (flag && count(s, (p) => p[flag]) > count(prev, (p) => p[flag])) sfx.submit();
  }

  const timer = () => `<div class="timer" data-timer role="timer" aria-label="Time left">
      <svg viewBox="0 0 86 86" aria-hidden="true"><circle cx="43" cy="43" r="38" class="t-track"/><circle cx="43" cy="43" r="38" class="t-ring" transform="rotate(-90 43 43)" stroke-dasharray="${RING} ${RING}"/></svg>
      <span class="secs"></span>
    </div>`;

  const top = (s, timed) => `<div class="top">${LOGO('2rem')}${timed ? timer() : ''}</div>`;

  const strip = (s) => {
    const ps = s.players.filter((p) => p.connected || p.score);
    return `<div class="strip">${ps.map((p) => tag(p, { num: fmt(p.score) })).join('')}
      <span class="target"><b>${s.settings.target}</b><span>to win</span></span></div>`;
  };

  const cardBack = (s, c, i) => {
    const t = s.current;
    let cls = `pcard lvl-${c.difficulty}`;
    if (t.cardIndex !== null && t.cardIndex !== undefined) cls += i === t.cardIndex ? ' picked' : ' dim';
    const votes = t.voteTally ? `<span class="votes">${t.voteTally[i]} vote${t.voteTally[i] === 1 ? '' : 's'}</span>` : '';
    return `<div class="${cls}">
      <div class="band"><span class="lvl-name">${LV[c.difficulty].name}</span>${pips(c.difficulty)}</div>
      <div class="hint">${esc(c.hint)}</div>
      <div class="ladder"><b>${ladder(s, c.difficulty)}</b><span>points for 1 · 2 · 3 matches</span></div>${votes}</div>`;
  };
  const hand = (s) => `<div class="cards">${s.current.hand.map((c, i) => cardBack(s, c, i)).join('')}</div>`;
  const audienceOf = (s) => s.players.filter((p) => (s.current.audience || []).includes(p.id));

  // How-to-play intro: three numbered steps, shown before the first turn.
  function introSteps(s) {
    const solo = s.playerCount <= 2;
    const miniCard = (lv, hint) => `<div class="mini lvl-${lv}"><div class="mband">${pips(lv)}</div><span>${hint}</span></div>`;
    const step1 = solo
      ? { title: 'Pick a card', body: 'On your turn, choose one of three cards. You two play every card together.', art: `<div class="minis">${miniCard('easy', 'Snack Time')}${miniCard('medium', 'Hit the Road')}${miniCard('hard', 'Odd Jobs')}</div>` }
      : { title: 'Pick a card or a partner', body: 'Pick a card and the spinner picks your partner. Pick a partner and the Audience picks your card.', art: `<div class="minis">${miniCard('easy', 'Snack Time')}<span class="or-chip">or</span><span class="tag"><span class="hand">Sam</span></span></div>` };
    const step2 = {
      title: 'Match your partner',
      body: 'You both answer 3 questions in secret. Every match scores for both of you.',
      art: `<div class="art-notes"><span class="note">pizza</span><span class="verdict yes">${ICON.check}</span><span class="note">Pizza</span></div><div class="art-ladder">${ladder(s, 'medium')} <small>points</small></div>`,
    };
    const step3 = solo
      ? { title: 'Close call?', body: 'If you meant the same thing, tap "We meant the same thing" after the reveal.', art: '<div class="art-notes"><span class="note">sun</span><span class="verdict maybe">?</span><span class="note">Sunday</span></div>' }
      : { title: 'Everyone plays', body: 'The Audience bets on each round. Guess how many they\'ll match. Right = +1.', art: `<div class="art-bets">${[0, 1, 2, 3].map((n) => `<span class="${n === 2 ? 'on' : ''}">${n}</span>`).join('')}</div>` };
    return [step1, step2, step3];
  }

  const screens = {
    lobby: (s) => `
      <div class="top">${LOGO('2rem')}<button class="link-btn" data-act="newRoom">New room</button></div>
      <div class="lobby">
        <div class="joincard">
          <span class="join-title">Join on your phone</span>
          <div class="qr" id="qr"></div>
          <div class="code-block"><span class="code">${esc(s.code)}</span><span class="lbl">room code</span></div>
          <span class="url">${esc(s.joinBase.replace(/^https?:\/\//, ''))}</span>
        </div>
        <div class="roster">
          <div class="table" id="table"></div>
          <div class="tiles" id="tiles"></div>
          <div class="start-row"><button class="btn-paper" id="startBtn" data-act="start">Start game</button><span id="hint"></span></div>
        </div>
      </div>`,

    intro: (s) => `${top(s, false)}
      <div class="stage" style="gap:2rem">
        <h1 class="title">How to play</h1>
        <div class="steps">${introSteps(s).map((st, i) => `
          <div class="step" style="animation-delay:${i * 0.5}s">
            <span class="step-num">${i + 1}</span>
            <div class="step-art">${st.art}</div>
            <h3>${st.title}</h3>
            <p>${st.body}</p>
          </div>`).join('')}</div>
        <div class="intro-foot"><div class="intro-bar"><i data-introbar></i></div><button class="btn-outline" data-act="skip">Skip</button></div>
      </div>`,

    choosing: (s) => {
      const t = s.current;
      const sub = t.onlyPartner ? `picks a card to play with ${esc(t.onlyPartner.name)}` : 'picks a card or a partner';
      return `${top(s, true)}
        <div class="stage">
          <div class="who"><span class="hand big">${esc(t.active.name)}</span><span class="sub">${sub}</span></div>
          ${hand(s)}
          ${s.deckRecycled ? '<p class="lead small">You\'ve played every new card, so older cards are back in the deck.</p>' : ''}
        </div>
        ${strip(s)}`;
    },

    spinning: (s) => {
      const t = s.current;
      const cands = t.spin.candidates;
      const seg = 360 / cands.length;
      const grad = cands.map((p, i) => `${p.color} ${i * seg}deg ${(i + 1) * seg}deg`).join(',');
      const labels = cands.map((p, i) => `<div class="wlabel" style="transform:rotate(${(i + 0.5) * seg}deg)"><span>${esc(p.name)}</span></div>`).join('');
      const card = t.hand[t.cardIndex];
      return `${top(s, false)}
        <div class="stage">
          <div class="who"><span class="hand big">${esc(t.active.name)}</span>
            <span class="sub">picked <span class="lvl-badge lvl-${card.difficulty}">${pips(card.difficulty)} ${esc(card.hint)}</span></span></div>
          <div class="wheel-wrap"><div class="pointer"></div><div class="wheel" id="wheel" style="background:conic-gradient(${grad})">${labels}</div></div>
          <div class="landed" id="landed">Spinning for a partner…</div>
        </div>`;
    },

    voting: (s) => {
      const t = s.current;
      return `${top(s, true)}
        <div class="stage">
          <div class="pairline">${tag(t.active, { cls: 'big-tag' })}<span class="vs">picked</span>${tag(t.partner, { cls: 'big-tag' })}</div>
          <p class="lead">Audience, vote for their card</p>
          ${hand(s)}
          <div class="tags" id="voters"></div>
        </div>`;
    },

    answering: (s) => {
      const t = s.current;
      const c = t.card;
      return `${top(s, true)}
        <div class="stage" style="gap:1.75rem">
          <div class="pairline" id="pair"></div>
          <div class="face lvl-${c.difficulty}">
            <div class="band"><span class="lvl-name">${LV[c.difficulty].name}</span>${pips(c.difficulty)}<span class="hint-name">${esc(c.hint)}</span><span class="pts">${ladder(s, c.difficulty)} points</span></div>
            <ol>${c.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>
          </div>
          ${s.settings.audienceBets && audienceOf(s).length ? `<div class="sub-block"><span class="lead small">Audience, lock in your bet: how many will they match?</span><div class="tags" id="bettors"></div></div>` : ''}
        </div>`;
    },

    judging: (s) => {
      const t = s.current;
      const rows = t.closeCalls.map((cc) => `
        <div class="rv-item"><div class="rv-q">${esc(cc.question)}</div>
          <div class="rv"><div class="note left" style="--pc:${esc(t.active.color)}">${esc(cc.a)}</div><div class="verdict maybe">?</div><div class="note" style="--pc:${esc(t.partner.color)}">${esc(cc.b)}</div></div></div>`).join('');
      const sub = t.inAppeal
        ? `${names(t.active, t.partner)} say they meant the same thing. Audience, does it count?`
        : 'These are close. Audience, do they count as a match?';
      return `${top(s, true)}
        <div class="stage" style="gap:1.5rem">
          <div class="who"><span class="title">Close call</span><span class="sub">${sub}</span></div>
          <div class="rv"><span>${tag(t.active, { cls: 'big-tag' })}</span><span></span><span>${tag(t.partner, { cls: 'big-tag' })}</span></div>
          <div class="rv-rows" style="flex:none">${rows}</div>
          <div class="tags" id="judges"></div>
        </div>`;
    },

    reveal: (s) => {
      const t = s.current;
      const r = t.results;
      const step = s.revealStep;
      const replay = r.revision > 0; // after an appeal: show the result straight away
      const delay = (sec) => (replay ? 0 : sec);
      const rows = r.questions.map((x, i) => {
        const d = delay(0.8 + i * step);
        const fresh = replay && r.appeal && r.appeal.q === i;
        const note = (txt, side) => (txt
          ? `<div class="note ${side} ${x.match ? '' : 'dim'}" style="--pc:${esc(side === 'left' ? t.active.color : t.partner.color)}">${esc(txt)}</div>`
          : `<div class="note ${side} dim empty">no answer</div>`);
        return `<div class="rv-item ${fresh ? 'fresh' : ''}" style="animation-delay:${d}s">
          <div class="rv-q">${esc(x.question)}</div>
          <div class="rv">${note(x.a, 'left')}
            <div style="display:flex;flex-direction:column;align-items:center">
              <div class="verdict ${x.match ? 'yes' : 'no'}" style="animation-delay:${replay ? 0 : d + 1.3}s" role="img" aria-label="${x.match ? 'Match' : 'No match'}">${x.match ? ICON.check : ICON.cross}</div>
              ${x.judged ? `<span class="judged">close call</span>` : ''}
            </div>
            ${note(x.b, 'right')}</div>
        </div>`;
      }).join('');
      const sumDelay = delay(0.8 + r.questions.length * step);
      const gainFor = (p) => {
        const streak = r.streaks.find((x) => x.playerId === p.id);
        const total = r.pairPoints + (streak ? streak.bonus : 0);
        return `<span class="gain ${total ? '' : 'zero'}" style="--pc:${esc(p.color)}">+${total}</span>`;
      };
      const streakLine = r.streaks.length
        ? `<div class="streak-line" style="animation-delay:${sumDelay + 0.6}s">Mind meld streak: ${r.streaks.map((x) => `${esc(x.name)} has ${x.streak} in a row, +${x.bonus} bonus`).join(' · ')}</div>`
        : '';
      const appealNote = r.appeal
        ? `<div class="appeal-note ${r.appeal.upheld ? 'yes' : ''}">Close call: ${r.appeal.upheld ? 'it counts as a match' : 'it doesn\'t count'}</div>`
        : (t.canAppeal ? `<div class="appeal-note" style="animation-delay:${sumDelay + 1.4}s">Meant the same thing? ${names(t.active, t.partner)} can appeal on their phones.</div>` : '');
      const bets = r.bets.length
        ? `<div class="bets" style="animation-delay:${sumDelay + 1}s"><span>Bets</span>${r.bets.map((b) => `<span class="tag ${b.right ? 'won' : ''}"><span class="hand">${esc(b.name)}</span><span class="num">${b.right ? `+${fmt(b.points)}` : b.bet}</span></span>`).join('')}</div>`
        : '';
      return `
        <div class="top">
          ${LOGO('2rem')}
          <span class="lvl-badge lvl-${r.difficulty}" style="font-size:0.95rem">${pips(r.difficulty)} ${esc(t.card.hint)}</span>
        </div>
        <div class="rv"><span>${tag(t.active, { cls: 'big-tag' })}</span><span></span><span>${tag(t.partner, { cls: 'big-tag' })}</span></div>
        <div class="rv-rows ${replay ? 'replay' : ''}">${rows}</div>
        <div class="rv-sum ${replay ? 'replay' : ''}" style="animation-delay:${sumDelay}s">
          ${gainFor(t.active)}
          <span class="count ${r.meld ? 'meld' : ''}"><b>${r.meld ? 'Mind meld' : `${r.matchCount} of 3`}</b><span>${r.meld ? '3 of 3 matched' : 'matched'}</span></span>
          ${gainFor(t.partner)}
        </div>
        <div class="rv-foot">${streakLine}${appealNote}${bets}</div>
        <button class="btn-outline corner" data-act="skip">Skip</button>`;
    },

    scores: (s) => {
      const ps = s.players.filter((p) => p.connected || p.score).slice().sort((a, b) => b.score - a.score);
      const max = Math.max(s.settings.target, ...ps.map((p) => p.score));
      const over = ps.length && ps[0].score >= s.settings.target;
      return `${top(s, false)}
        <div class="stage">
          <div class="who"><span class="title">${over ? 'We have a winner' : 'Scores'}</span><span class="sub">First to ${s.settings.target} wins</span></div>
          <div class="board">${ps.map((p, i) => `
            <div class="brow" style="animation-delay:${i * 0.06}s">
              <span class="rank">${i + 1}</span>${tag(p)}
              <span class="bar"><i data-w="${Math.min(100, (p.score / max) * 100)}"></i></span>
              <span class="pts">${fmt(p.score)}</span>
              <span class="delta">${p.roundPoints ? `+${fmt(p.roundPoints)}` : ''}</span>
            </div>`).join('')}</div>
        </div>
        <button class="btn-outline corner" data-act="skip">${over ? 'See the winner' : 'Next turn'}</button>`;
    },

    final: (s) => {
      const r = s.ranking;
      const w = r[0];
      const awards = (s.awards || []).map((a, i) => `
        <div class="award" style="animation-delay:${1 + i * 0.3}s">${AWARD_ICON[a.icon] || ICON.star}
          <div><div class="t">${esc(a.title)}</div><div class="w">${a.groups.map((g) => g.map((x) => esc(x.name)).join(' & ')).join(', ')}</div><div class="b">${esc(a.blurb)}</div></div></div>`).join('');
      return `${top(s, false)}
        <div class="stage" style="gap:1.75rem">
          <div class="winner"><span class="crown">${ICON.crown}</span>${window.BW.avatar(w, 'huge')}<span class="hand big">${esc(w.name)}</span><span class="sub">wins with ${fmt(w.score)} points</span></div>
          <div class="runners">${r.slice(1).map((p, i) => `<span class="tag"><span class="place">${i + 2}</span><span class="hand">${esc(p.name)}</span><span class="num">${fmt(p.score)}</span></span>`).join('')}</div>
          ${awards ? `<div class="awards">${awards}</div>` : ''}
          <div class="final-actions"><button class="btn-paper" data-act="again">Play again</button></div>
        </div>`;
    },
  };

  const enter = {
    intro: (s) => {
      const bar = document.querySelector('[data-introbar]');
      if (bar) requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transitionDuration = `${s.duration || 21}s`; bar.style.width = '100%'; }));
    },
    choosing: () => sfx.deal(),
    spinning: (s) => {
      const t = s.current;
      const cands = t.spin.candidates;
      const seg = 360 / cands.length;
      const k = Math.max(0, cands.findIndex((p) => p.id === t.spin.partnerId));
      const target = 360 * 6 + (360 - (k + 0.5) * seg) + (Math.random() - 0.5) * seg * 0.5;
      const wheel = document.getElementById('wheel');
      requestAnimationFrame(() => requestAnimationFrame(() => { wheel.style.transform = `rotate(${target}deg)`; }));
      for (let i = 0; i < 24; i++) later(SPIN_MS * Math.pow(i / 24, 2.2), sfx.click);
      later(SPIN_MS + 150, () => {
        document.getElementById('landed').innerHTML = `${tag(cands[k], { cls: 'big-tag' })}<span>is the partner</span>`;
        sfx.match();
      });
    },
    reveal: (s) => {
      const r = s.current.results;
      if (r.revision > 0) { if (r.appeal) (r.appeal.upheld ? sfx.match : sfx.miss)(); return; }
      r.questions.forEach((x, i) => later((0.8 + i * s.revealStep + 1.3) * 1000, () => (x.match ? sfx.match() : sfx.miss())));
      if (r.meld) later((0.8 + r.questions.length * s.revealStep) * 1000, sfx.chime);
    },
    scores: () => requestAnimationFrame(() => requestAnimationFrame(() => {
      app.querySelectorAll('.bar i').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
    })),
    final: () => later(600, sfx.chime),
  };

  const statusTags = (list, flag) => list.map((p) => tag(p, { cls: p[flag] ? 'done' : 'waiting' })).join('');

  const update = {
    lobby: (s) => {
      const qr = document.getElementById('qr');
      if (qr && s.qr && !qr.firstChild) qr.innerHTML = `<img alt="QR code to join" src="${s.qr}">`;
      const here = s.players.filter((p) => p.connected);
      const humans = here.filter((p) => !p.bot).length;
      const bots = here.length - humans;
      const slots = Math.max(0, 6 - s.players.length); // fill 3 rows of seats
      document.getElementById('table').innerHTML = `
        <div class="table-head"><h2>Players</h2><span>${humans} player${humans === 1 ? '' : 's'}${bots ? ` · ${bots} bot${bots === 1 ? '' : 's'}` : ''}</span></div>
        <div class="seats">
          ${s.players.map(seat).join('')}
          ${Array.from({ length: slots }, () => '<span class="seat">Open seat</span>').join('')}
        </div>`;
      const st = s.settings;
      document.getElementById('tiles').innerHTML = `
        <div class="tile"><b>${st.target}</b><span>points to win</span></div>
        <div class="tile"><b>${st.answerSeconds}s</b><span>to answer</span></div>
        <div class="tile wide"><div class="lvl-chips">${Object.keys(LV).map((d) => `<span class="lvl-chip lvl-${d} ${st.difficulties[d] ? 'on' : 'off'}">${pips(d)}${LV[d].name}</span>`).join('')}</div><span>card levels</span></div>
        <div class="tile"><b>${st.audienceBets ? 'On' : 'Off'}</b><span>audience bets</span></div>
        <div class="tile"><b>${st.freshOnly ? s.freshLeft : 'All'}</b><span>${st.freshOnly ? 'new cards left' : 'cards (repeats on)'}</span>
          ${s.historyCount ? '<button class="reset" data-act="reset">Reset</button>' : ''}</div>`;
      const enough = s.playerCount >= s.minPlayers;
      document.getElementById('startBtn').disabled = !enough;
      document.getElementById('hint').textContent = !enough
        ? `You need ${s.minPlayers} players. The host can add bots from their phone.`
        : s.hostName ? `${s.hostName} is the host and can change settings on their phone` : '';
    },
    voting: (s) => {
      const el = document.getElementById('voters');
      if (el) el.innerHTML = statusTags(audienceOf(s), 'voted');
    },
    answering: (s) => {
      const t = s.current;
      const by = (id) => s.players.find((p) => p.id === id) || {};
      const who = (p) => `<span class="who-tag">${tag(p, { cls: 'big-tag' })}${by(p.id).answered ? `<span class="check" title="Locked in">${ICON.check}</span>` : ''}</span>`;
      document.getElementById('pair').innerHTML = `${who(t.active)}<span class="vs">back to back</span>${who(t.partner)}`;
      const el = document.getElementById('bettors');
      if (el) el.innerHTML = statusTags(audienceOf(s), 'answered');
    },
    judging: (s) => {
      document.getElementById('judges').innerHTML = statusTags(audienceOf(s), 'judged');
    },
  };

  // ---------------------------------------------------------------- kitchen timer
  function tickTimer() {
    const el = document.querySelector('[data-timer]');
    if (!el || !state || !state.endsAt) return;
    const total = state.duration || 45;
    const left = Math.max(0, (state.endsAt - (Date.now() + clockOffset)) / 1000);
    const secs = Math.ceil(left);
    el.querySelector('.secs').textContent = secs;
    el.querySelector('.t-ring').setAttribute('stroke-dasharray', `${RING * Math.min(1, left / total)} ${RING}`);
    el.classList.toggle('low', secs <= 10);
    el.setAttribute('aria-label', `${secs} seconds left`);
    if (secs <= 5 && secs > 0 && secs !== lastTick) { lastTick = secs; sfx.tick(); }
  }
  setInterval(tickTimer, 200);
})();
