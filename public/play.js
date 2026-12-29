/* Brainwaves — phone controller ("Tabletop" look)
 *
 * Glossary (same words as the TV): your turn / partner / Audience / points (ladder "1 · 3 · 6") /
 * match / close call / bet / Lock in · Locked in / mind meld / host
 */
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
  const ladder = (s, lv) => s.scoring[lv].slice(1).join(' · ');
  const hn = (p) => `<span class="hand hn">${esc(p.name)}</span>`;

  const svg = (body, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="#F2EEE4" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
  const ICON = {
    crown: '<svg viewBox="0 0 24 24" fill="#B8862B" role="img" aria-label="Host"><path d="M3 18h18l-1.5-10-4.5 4-3-7-3 7-4.5-4z"/></svg>',
    bot: '<svg viewBox="0 0 24 24" fill="none" stroke="#6B675E" stroke-width="2" stroke-linecap="round" role="img" aria-label="Bot"><rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9.5 13h.01M14.5 13h.01"/></svg>',
    tick: '<svg viewBox="0 0 24 24" fill="none" stroke="#F2EEE4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="#6B675E" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
    dots: '<svg viewBox="0 0 24 24" fill="#F2EEE4" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    tv: svg('<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>'),
    cards: svg('<rect x="3" y="6" width="9" height="13" rx="1.5" transform="rotate(-8 7.5 12.5)"/><rect x="12" y="5" width="9" height="13" rx="1.5" transform="rotate(8 16.5 11.5)"/>'),
    wheel: svg('<circle cx="12" cy="12" r="9"/><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/>'),
    ballot: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12l3 3 5-6"/>'),
    dice: svg('<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1" fill="#F2EEE4"/><circle cx="15" cy="15" r="1" fill="#F2EEE4"/><circle cx="15" cy="9" r="1" fill="#F2EEE4"/><circle cx="9" cy="15" r="1" fill="#F2EEE4"/>'),
    scale: svg('<path d="M12 4v16M7 20h10M5 8h14M5 8l-2.5 6a3 3 0 0 0 5 0zM19 8l-2.5 6a3 3 0 0 0 5 0z"/>'),
    pencil: svg('<path d="M4 20l4-1 11-11-3-3L5 16z"/><path d="M14 6l3 3"/>'),
    book: svg('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>'),
    check: svg('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>'),
  };

  const tag = (p, opts = {}) => {
    const badge = opts.icons && p.vip ? '<span class="mini-badge">Host</span>' : '';
    const x = opts.remove && p.bot ? `<button class="x" data-act="removeBot" data-id="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">✕</button>` : '';
    return `<span class="tag ${p.bot ? 'bot' : ''}" style="--pc:${esc(p.color)}">${window.BW.avatar(p)}<span class="hand">${esc(p.name)}</span>${badge}${x}</span>`;
  };
  const LOGO = (size) => `<span class="logo" style="font-size:${size}"><span class="logo-word">Brainwaves</span><svg viewBox="0 0 240 22" style="width:4.4em;height:0.4em" aria-hidden="true"><path d="M6 12 C 26 2, 40 2, 60 12 S 94 22, 114 12 S 148 2, 168 12 S 202 22, 234 10" stroke="#F2B34C" stroke-width="5" fill="none" stroke-linecap="round"/></svg></span>`;
  const faceGrid = (selected) => `<div class="face-grid">${window.BW.FACE_IDS.map((f) => `
      <button type="button" class="face-pick ${f === selected ? 'on' : ''}" data-face="${f}" aria-pressed="${f === selected}" aria-label="${f}">${window.BW.faceSvg(f)}</button>`).join('')}</div>`;
  let chosenFace = null; // set from localStorage below

  // Player identity is per-tab (sessionStorage) so several tabs on one computer can be
  // separate players while testing. It still survives refreshes and phones locking.
  const store = (area) => ({
    get(k) { try { return area().getItem(k); } catch { return null; } },
    set(k, v) { try { v == null ? area().removeItem(k) : area().setItem(k, v); } catch { /* private mode */ } },
  });
  const ss = store(() => sessionStorage);
  const ls = store(() => localStorage);
  chosenFace = ls.get('bw-face');
  const newToken = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

  let token = ss.get('bw-token');
  if (!token) { token = newToken(); ss.set('bw-token', token); }
  const urlCode = (new URLSearchParams(location.search).get('code') || '').toUpperCase();
  let session = null;
  try { session = JSON.parse(ss.get('bw-session') || 'null'); } catch { session = null; }
  if (session && urlCode && session.code !== urlCode) session = null;

  let state = null;
  let clockOffset = 0;
  let screenKey = null;
  let joinError = '';
  let partnerMode = false;
  let judgeSelection = new Set();
  let answersSent = false;
  let menu = null; // null | 'open' | 'rename' | 'leave'
  let menuError = '';
  let appealReadyAt = 0;
  let appealTimer = null;
  let leftRoom = false;
  let spinLandAt = 0; // when the TV's spinner stops (so phones don't spoil it)
  const SKILL_LABEL = { easy: 'Easy', normal: 'Normal', smart: 'Smart' };
  const SKILL_HELP = { easy: 'Random answers, rarely in sync', normal: 'Common answers, sometimes in sync', smart: 'Top answers, often in sync' }; // ignore late updates right after tapping Leave room

  // ---------------------------------------------------------------- connection
  function join(code, name, silent) {
    leftRoom = false;
    socket.emit('player:join', { code, name, token, face: chosenFace }, (res) => {
      if (res && res.ok) {
        session = { code: res.code, name: res.name };
        ss.set('bw-session', JSON.stringify(session));
        joinError = '';
        return;
      }
      if (silent) { session = null; ss.set('bw-session', null); }
      joinError = (res && res.error) || 'Could not join. Check the room code.';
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
    if (leftRoom) return;
    clockOffset = s.now - Date.now();
    const prev = state;
    state = s;
    render(prev, s);
  });

  function showJoin(code, name) {
    screenKey = 'join';
    state = null;
    app.innerHTML = `
      <form class="screen" id="joinForm" autocomplete="off" style="justify-content:center;gap:18px">
        <div style="display:flex;justify-content:center">${LOGO('52px')}</div>
        <div class="field"><label>Pick your face</label>${faceGrid(chosenFace)}</div>
        <div class="field"><label for="code">Room code</label>
          <input id="code" class="code" maxlength="4" autocapitalize="characters" spellcheck="false" value="${esc(code)}" placeholder="ABCD"></div>
        <div class="field"><label for="name">Your name</label>
          <input id="name" maxlength="12" autocapitalize="words" spellcheck="false" value="${esc(name)}" placeholder="Name"></div>
        <div class="error" role="alert">${esc(joinError)}</div>
        <button class="btn-paper primary" type="submit">Join game</button>
      </form>`;
    const codeEl = document.getElementById('code');
    const nameEl = document.getElementById('name');
    (code ? nameEl : codeEl).focus();
    app.querySelectorAll('[data-face]').forEach((b) => {
      b.onclick = () => {
        chosenFace = b.dataset.face;
        ls.set('bw-face', chosenFace);
        app.querySelectorAll('[data-face]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
      };
    });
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
        <span class="tag me" style="--pc:${esc(s.me.color)}">${window.BW.avatar(s.me)}<span class="hand">${esc(s.me.name)}</span></span>
        <span class="bar-right">
          <span class="score"><b>${fmt(s.me.score)}</b><span>/ ${s.settings.target}</span></span>
          <button class="menu-btn" data-act="menu" aria-label="Menu">${ICON.dots}</button>
        </span>
      </div>
      ${timed ? '<div class="tbar" data-timer role="timer"><div class="track"><div class="fill"></div></div><span class="secs"></span></div>' : ''}`;
  }

  function keyFor(s) {
    const t = s.current;
    let k = `${s.code}:${s.phase}:${s.turn}:${s.me.vip}:${s.me.name}:${s.me.face}:${menu}:${menuError}`;
    if (s.phase === 'lobby') k += `:${JSON.stringify(s.lobbyPlayers || [])}:${JSON.stringify(s.settings)}:${s.freshLeft}`;
    if (s.phase === 'choosing') k += `:${partnerMode}:${(t.partnerOptions || []).length}`;
    if (s.phase === 'voting') k += `:${t.myVote}`;
    if (s.phase === 'answering') k += `:${t.myAnswers != null}:${t.myBet}`;
    if (s.phase === 'judging') k += `:${t.myJudged}`;
    if (s.phase === 'reveal') k += `:${t.revision}:${Date.now() >= appealReadyAt}`;
    if (s.phase === 'spinning') k += `:${Date.now() >= spinLandAt}`;
    return k;
  }

  function render(prev, s, force) {
    const newPhase = !prev || prev.phase !== s.phase || prev.turn !== s.turn;
    if (newPhase) { partnerMode = false; answersSent = false; judgeSelection = new Set(); }
    if (s.phase === 'reveal' && (newPhase || (prev && prev.current && prev.current.revision !== s.current.revision))) {
      // Hold the appeal buttons until the TV has finished revealing, so phones don't spoil it.
      const first = !s.current.revision;
      const card = s.current.card;
      appealReadyAt = Date.now() + (first ? (0.8 + card.questions.length * s.revealStep + 1.5) * 1000 : 0);
      clearTimeout(appealTimer);
      appealTimer = setTimeout(rerender, Math.max(0, appealReadyAt - Date.now()) + 50);
    }
    if (s.phase === 'spinning' && newPhase) {
      spinLandAt = Date.now() + 4800;
      setTimeout(() => {
        rerender();
        if (state && state.current && state.current.role === 'partner' && navigator.vibrate) navigator.vibrate([80, 60, 80]);
      }, 4850);
    }
    const key = keyFor(s);
    if (key === screenKey && !force) {
      const sc = app.querySelector('.score b');
      if (sc) sc.textContent = fmt(s.me.score);
      return;
    }
    screenKey = key;
    const typed = [0, 1, 2].map((i) => document.getElementById(`a${i}`)?.value); // keep half-typed answers
    app.innerHTML = header(s) + (screens[s.phase] ? screens[s.phase](s) : '') + (menu ? menuSheet(s) : '');
    if (!newPhase) typed.forEach((v, i) => { const el = document.getElementById(`a${i}`); if (el && v) el.value = v; });
    wire();
    const t = s.current;
    const myMove = t && ((s.phase === 'choosing' && t.role === 'active')
      || (s.phase === 'voting' && t.role === 'audience')
      || (s.phase === 'answering' && (t.role !== 'audience' || s.settings.audienceBets))
      || (s.phase === 'judging' && t.role === 'audience'));
    if (newPhase && myMove && navigator.vibrate) navigator.vibrate(50);
    if (newPhase && s.phase === 'voting' && t && t.role === 'partner' && navigator.vibrate) navigator.vibrate([80, 60, 80]);
    tickTimer();
  }
  const rerender = () => state && render(state, state, true);

  const wait = (icon, title, sub = '') => `<div class="wait">${icon}<h2>${title}</h2>${sub ? `<p class="lead">${sub}</p>` : ''}</div>`;
  // "You've been picked" moment: the other player's face, big, with a short line.
  const picked = (p, title, sub) => `<div class="wait picked">${window.BW.avatar(p, 'xl')}<h2>${title}</h2><p class="lead">${sub}</p></div>`;
  const skipBtn = (s, label) => (s.me.vip ? `<button class="btn-outline secondary push-down" data-act="skip">${label}</button>` : '');

  const cardBtn = (s, c, i, attr) => `
    <button class="cardbtn lvl-${c.difficulty}" ${attr}="${i}">
      <span class="lvl-tile">${pips(c.difficulty, true)}</span>
      <span class="mid"><b>${esc(c.hint)}</b><small>${LV[c.difficulty].name}</small></span>
      <span class="ladderbox"><b>${ladder(s, c.difficulty)}</b><small>points</small></span>
    </button>`;

  const faceCard = (s, card, answers) => `
    <div class="facecard lvl-${card.difficulty}">
      <div class="band">${pips(card.difficulty)}<b>${esc(card.hint)}</b><span>${ladder(s, card.difficulty)} pts</span></div>
      <ol>${card.questions.map((q, i) => `<li>${esc(q)}${answers ? `<span class="ans">${answers[i] ? esc(answers[i]) : '—'}</span>` : ''}</li>`).join('')}</ol>
    </div>`;

  const seg = (on, act, val, label, cls = 'opt') => `<button class="${cls} ${on ? 'on' : ''}" data-act="${act}" data-val="${val}" aria-pressed="${on}">${label}</button>`;
  const sw = (on, act, label, sub) => `<div class="row switch-row"><span><b>${label}</b><small>${sub}</small></span>
      <button class="switch" role="switch" aria-checked="${on}" aria-label="${label}" data-act="${act}"></button></div>`;

  const screens = {
    lobby: (s) => {
      const list = s.lobbyPlayers || [];
      const humans = list.filter((p) => !p.bot).length;
      const bots = list.length - humans;
      const count = `${humans} player${humans === 1 ? '' : 's'}${bots ? ` · ${bots} bot${bots === 1 ? '' : 's'}` : ''}`;
      if (!s.me.vip) {
        return `<div class="wait" style="gap:14px">
          <span class="hand" style="font-size:46px;color:var(--paper);line-height:1">You're in</span>
          <p class="lead">Waiting for ${esc(s.hostName || 'the host')} to start</p>
          <div class="tags" style="justify-content:center;margin-top:8px">${list.map((p) => tag(p, { icons: true })).join('')}</div>
          <p class="lead small">${count} · first to ${s.settings.target}</p>
        </div>`;
      }
      const st = s.settings;
      return `<div class="screen">
        <h1>Game setup</h1>
        <div class="setup">
          <div class="row"><span>Points to win</span>
            <div class="seg4">${s.targetChoices.map((n) => seg(st.target === n, 'target', n, n)).join('')}</div></div>
          <div class="row"><span>Time to answer</span>
            <div class="seg3">${s.answerChoices.map((n) => seg(st.answerSeconds === n, 'answerSeconds', n, `${n}s`)).join('')}</div></div>
          <div class="row"><span>Card levels</span>
            <div class="seg2">${Object.keys(LV).map((d) => seg(st.difficulties[d], 'level', d, `${LV[d].name} ${pips(d)}`, `lvlopt lvl-${d}`)).join('')}</div></div>
          ${sw(st.audienceBets, 'bets', 'Audience bets', 'Guess how many the pair will match')}
          ${sw(st.freshOnly, 'fresh', 'New cards only', `${s.freshLeft} left`)}
          ${sw(st.intro, 'intro', 'How to play', 'Show the intro before turn 1')}
          <button class="row link-row" data-act="bots"><span><b>Bots</b><small>${bots ? `${bots} bot${bots === 1 ? '' : 's'} · ${SKILL_LABEL[st.botSkill]}` : 'None'}</small></span>${ICON.chevron}</button>
        </div>
        <p class="label-sm center">${count} in the room</p>
        <button class="btn-paper primary push-down" data-act="start" ${s.playerCount < s.minPlayers ? 'disabled' : ''}>Start game</button>
        ${s.playerCount < s.minPlayers ? `<p class="lead small center">You need ${s.minPlayers} players. Add a bot to try it out.</p>` : ''}
      </div>`;
    },

    intro: (s) => `${wait(ICON.book, 'How to play', 'It\'s on the TV')}${s.me.vip ? '<button class="btn-paper primary push-down" data-act="skip">Skip intro</button>' : ''}`,

    choosing: (s) => {
      const t = s.current;
      if (t.role !== 'active') {
        return wait(ICON.cards, `${hn(t.active)} is choosing`, t.onlyPartner ? 'A card for you two' : 'A card or a partner');
      }
      if (partnerMode && !t.onlyPartner) {
        return `<div class="screen">
          <h1>Pick a partner</h1>
          <p class="lead">The Audience picks your card</p>
          <div class="stack">${t.partnerOptions.map((p) => `<button class="pbtn" data-partner="${esc(p.id)}" style="--pc:${esc(p.color)}"><span class="pbtn-who">${window.BW.avatar(p)}<span class="hand">${esc(p.name)}</span></span>${ICON.chevron}</button>`).join('')}</div>
          <button class="text-btn" data-act="back">Back to cards</button>
        </div>`;
      }
      return `<div class="screen">
        <h1>Your turn</h1>
        <div class="sec-head"><b>Pick a card</b><span>${t.onlyPartner ? `with ${esc(t.onlyPartner.name)}` : 'the spinner picks your partner'}</span></div>
        <div class="stack">${t.hand.map((c, i) => cardBtn(s, c, i, 'data-card')).join('')}</div>
        ${t.onlyPartner ? '' : `<div class="or">or</div>
          <button class="btn-outline big" data-act="partners"><b>Pick a partner</b><span>the Audience picks your card</span></button>`}
      </div>`;
    },

    spinning: (s) => {
      const t = s.current;
      if (Date.now() < spinLandAt) return wait(ICON.wheel, 'Spinning for a partner', 'Watch the TV');
      if (t.role === 'partner') return picked(t.active, 'The spinner picked you', `You're playing with ${hn(t.active)}. Get ready to match.`);
      if (t.role === 'active') return picked(t.partner, `${hn(t.partner)} is your partner`, 'Get ready to match.');
      return picked(t.partner, `${hn(t.partner)} is the partner`, `Playing with ${hn(t.active)}`);
    },

    voting: (s) => {
      const t = s.current;
      if (t.role === 'partner') return picked(t.active, `${hn(t.active)} picked you`, 'The Audience is choosing your card. Get ready to match.');
      if (t.role !== 'audience') return picked(t.partner, `You picked ${hn(t.partner)}`, 'The Audience is choosing your card.');
      if (t.myVote != null) return wait(ICON.check, 'Locked in', esc(t.hand[t.myVote].hint));
      return `<div class="screen">
        <h1>Pick their card</h1>
        <p class="lead">${hn(t.active)} and ${hn(t.partner)} will play it. Harder cards pay more, if they match.</p>
        <div class="stack">${t.hand.map((c, i) => cardBtn(s, c, i, 'data-vote')).join('')}</div>
      </div>`;
    },

    answering: (s) => {
      const t = s.current;
      const card = t.card;
      if (t.role === 'audience') {
        if (!s.settings.audienceBets) return `<div class="screen"><h1>${hn(t.active)} and ${hn(t.partner)} are answering</h1>${faceCard(s, card)}<p class="lead center">What would you say?</p></div>`;
        if (t.myBet != null) return wait(ICON.dice, `Locked in: ${t.myBet}`, `Waiting for ${hn(t.active)} and ${hn(t.partner)}`);
        return `<div class="screen">
          <h1>Place your bet</h1>
          <p class="lead">Guess how many they'll match. Right = +${s.betPoints}</p>
          <div class="bet-grid">${[0, 1, 2, 3].map((n) => `<button class="bet" data-bet="${n}"><b>${n}</b><span>${n === 0 ? 'none' : n === 3 ? 'all 3' : 'of 3'}</span></button>`).join('')}</div>
          ${faceCard(s, card)}
        </div>`;
      }
      if (t.myAnswers) return `<div class="screen"><h1>Locked in</h1>${faceCard(s, card, t.myAnswers)}<p class="lead center">Waiting for your partner</p></div>`;
      const partner = t.role === 'active' ? t.partner : t.active;
      return `<form class="screen" id="answerForm" autocomplete="off">
        <h1>Match ${hn(partner)}</h1>
        <div class="facecard lvl-${card.difficulty}"><div class="band">${pips(card.difficulty)}<b>${esc(card.hint)}</b><span>${ladder(s, card.difficulty)} pts</span></div></div>
        ${card.questions.map((q, i) => `
          <div class="field"><label for="a${i}">${i + 1}. ${esc(q)}</label>
            <input id="a${i}" data-i="${i}" class="answer" maxlength="40" autocapitalize="sentences" enterkeyhint="${i < 2 ? 'next' : 'done'}"></div>`).join('')}
        <div class="error" id="answerErr" role="alert"></div>
        <button class="btn-paper primary push-down" type="submit">Lock in</button>
      </form>`;
    },

    judging: (s) => {
      const t = s.current;
      if (t.role !== 'audience') return wait(ICON.scale, t.inAppeal ? 'The Audience is judging your close call' : 'The Audience is judging close calls', 'Fingers crossed');
      if (t.myJudged) return wait(ICON.check, 'Locked in', 'Waiting for the rest of the Audience');
      return `<div class="screen">
        <h1>Close call</h1>
        <p class="lead">${t.inAppeal ? `${hn(t.active)} and ${hn(t.partner)} say they meant the same thing.` : 'These answers are close.'} Tap the ones that count as a match.</p>
        <div class="stack">${t.closeCalls.map((cc) => `
          <button class="judge ${judgeSelection.has(cc.q) ? 'on' : ''}" data-q="${cc.q}" aria-pressed="${judgeSelection.has(cc.q)}">
            <span><span class="q">${esc(cc.question)}</span><span class="pair">${esc(cc.a)}<i>and</i>${esc(cc.b)}</span></span>
            <span class="box">${ICON.tick}</span></button>`).join('')}</div>
        <button class="btn-paper primary push-down" data-act="judge">Lock in</button>
      </div>`;
    },

    reveal: (s) => {
      const t = s.current;
      const ready = Date.now() >= appealReadyAt;
      const result = t.lastAppeal ? `<p class="appeal-result ${t.lastAppeal.upheld ? 'yes' : ''}">Close call: ${t.lastAppeal.upheld ? 'it counts as a match' : 'it doesn\'t count'}</p>` : '';
      if (t.role !== 'audience' && ready && t.appealable && t.appealable.length) {
        return `<div class="screen">
          <h1>Meant the same thing?</h1>
          <p class="lead">Ask the Audience to count it as a match</p>
          ${result}
          <div class="stack">${t.appealable.map((a) => `
            <div class="appeal">
              <span class="q">${esc(a.question)}</span>
              <span class="pair">${esc(a.mine)}<i>and</i>${esc(a.theirs)}</span>
              <button class="btn-paper" data-appeal="${a.q}">We meant the same thing</button>
            </div>`).join('')}</div>
          ${skipBtn(s, 'Skip to scores')}
        </div>`;
      }
      return `${wait(ICON.tv, 'Eyes on the TV')}${result ? `<div class="center">${result}</div>` : ''}${skipBtn(s, 'Skip to scores')}`;
    },

    scores: (s) => {
      const t = s.current;
      const pts = s.roundPoints;
      let label;
      if (t.role !== 'audience') label = t.meld ? 'Mind meld' : `${t.matchCount} of 3 matched`;
      else if (t.myBetResult) label = t.myBetResult.right ? 'Your bet was right' : `You bet ${t.myBetResult.bet}. They matched ${t.matchCount}.`;
      else label = 'Your turn is coming';
      return `<div class="wait">
          <span class="result ${pts ? '' : 'zero'}">+${fmt(pts)}</span>
          <h2>${label}</h2>
          ${s.me.streak > 1 ? `<p class="lead" style="color:var(--amber)">${s.me.streak} mind melds in a row</p>` : ''}
          <div class="pill"><b>${fmt(s.me.score)}</b> of ${s.settings.target} · <b>#${s.rank}</b></div>
        </div>${skipBtn(s, 'Next turn')}`;
    },

    final: (s) => `<div class="wait">
        <span class="result">#${s.rank}</span>
        <h2>${s.rank === 1 ? 'You win' : `of ${s.ranking.length}`}</h2>
        <div class="pill"><b>${fmt(s.me.score)}</b> points</div>
        ${s.myAwards && s.myAwards.length ? `<div class="stack" style="width:100%;margin-top:6px">${s.myAwards.map((a) => `<div class="pill center"><b>${esc(a.replace(/^\S+\s/, ''))}</b></div>`).join('')}</div>` : ''}
      </div>
      ${s.me.vip ? '<button class="btn-paper primary" data-act="again">Play again</button>' : `<p class="lead center">Waiting for ${esc(s.hostName || 'the host')} to start a new game</p>`}`,
  };

  function menuSheet(s) {
    let body;
    if (menu === 'rename') {
      body = `<form id="renameForm" class="stack" autocomplete="off">
          <h2>Edit name</h2>
          <div class="field"><label for="newName">Your name</label><input id="newName" maxlength="12" autocapitalize="words" value="${esc(s.me.name)}"></div>
          <div class="error" role="alert">${esc(menuError)}</div>
          <button class="btn-paper primary" type="submit">Save</button>
          <button type="button" class="text-btn" data-act="closeMenu">Cancel</button>
        </form>`;
    } else if (menu === 'leave') {
      body = `<div class="stack">
          <h2>Leave the room?</h2>
          <p class="lead">${s.phase === 'lobby' ? 'You can join again with the room code.' : 'Your score stays on the board if you rejoin with the same name.'}</p>
          <button class="btn-paper primary danger" data-act="leaveNow">Leave room</button>
          <button class="text-btn" data-act="closeMenu">Stay</button>
        </div>`;
    } else if (menu === 'bots') {
      const bots = (s.lobbyPlayers || []).filter((p) => p.bot);
      body = `<div class="stack">
          <h2>Bots</h2>
          <p class="lead">Fill empty seats when you don't have enough players.</p>
          <p class="ai-note ${s.aiBots ? 'on' : ''}">${s.aiBots ? 'AI is on: bots read each question and answer like a real player.' : 'AI is off. Bots use simple word lists. Add an Anthropic API key to the server to make them smarter.'}</p>
          <div class="tags">${bots.map((p) => tag(p, { remove: true })).join('') || '<span class="lead">No bots yet</span>'}</div>
          <button class="btn-dashed add-bot" data-act="addBot">+ Add a bot</button>
          <div class="skill"><span class="label-sm">Bot skill</span>
            <div class="seg3">${s.botSkills.map((k) => seg(s.settings.botSkill === k, 'botSkill', k, SKILL_LABEL[k])).join('')}</div>
            <small class="lead">${SKILL_HELP[s.settings.botSkill]}</small></div>
          <button class="btn-paper primary" data-act="closeMenu">Done</button>
        </div>`;
    } else if (menu === 'face') {
      body = `<div class="stack">
          <h2>Change face</h2>
          ${faceGrid(s.me.face)}
          <button class="text-btn" data-act="closeMenu">Done</button>
        </div>`;
    } else {
      body = `<div class="stack">
          <button class="sheet-row" data-act="face">Change face</button>
          <button class="sheet-row" data-act="rename">Edit name</button>
          <button class="sheet-row" data-act="leave">Leave room</button>
          <button class="text-btn" data-act="closeMenu">Close</button>
        </div>`;
    }
    return `<div class="sheet-backdrop" data-act="closeMenu"></div><div class="sheet" role="dialog" aria-label="Menu">${body}</div>`;
  }

  // ---------------------------------------------------------------- actions
  function sendAnswers(force) {
    if (answersSent) return;
    const inputs = [0, 1, 2].map((i) => document.getElementById(`a${i}`));
    if (inputs.some((x) => !x)) return;
    const answers = inputs.map((x) => x.value.trim());
    if (!force && answers.some((a) => !a)) {
      document.getElementById('answerErr').textContent = 'Answer all 3 to lock in';
      inputs.find((x) => !x.value.trim()).focus();
      return;
    }
    if (!answers.some(Boolean)) return;
    answersSent = true;
    socket.emit('player:answers', { answers });
  }

  function wire() {
    const form = document.getElementById('answerForm');
    if (form && !menu) {
      setTimeout(() => document.getElementById('a0')?.focus(), 50);
      form.querySelectorAll('input').forEach((input) => input.addEventListener('keydown', (e) => {
        const i = Number(input.dataset.i);
        if (e.key === 'Enter' && i < 2) { e.preventDefault(); document.getElementById(`a${i + 1}`).focus(); }
      }));
      form.onsubmit = (e) => { e.preventDefault(); sendAnswers(false); };
    }
    const rename = document.getElementById('renameForm');
    if (rename) {
      const input = document.getElementById('newName');
      input.focus();
      input.select();
      rename.onsubmit = (e) => {
        e.preventDefault();
        socket.emit('player:rename', { name: input.value }, (res) => {
          if (res && res.ok) {
            session = { ...session, name: res.name };
            ss.set('bw-session', JSON.stringify(session));
            ls.set('bw-name', res.name);
            menu = null;
            menuError = '';
          } else {
            menuError = (res && res.error) || 'Could not change your name.';
          }
          rerender();
        });
      };
    }
  }

  app.addEventListener('click', (e) => {
    const s = state;
    if (!s) return;
    const el = e.target.closest('button, .sheet-backdrop');
    if (!el) return;
    const d = el.dataset;
    if (d.card !== undefined) return socket.emit('player:choose', { mode: 'card', cardIndex: Number(d.card) });
    if (d.partner !== undefined) return socket.emit('player:choose', { mode: 'partner', partnerId: d.partner });
    if (d.vote !== undefined) return socket.emit('player:vote', { cardIndex: Number(d.vote) });
    if (d.bet !== undefined) return socket.emit('player:bet', { bet: Number(d.bet) });
    if (d.face !== undefined) {
      chosenFace = d.face;
      ls.set('bw-face', d.face);
      socket.emit('player:face', { face: d.face });
      return;
    }
    if (d.appeal !== undefined) { el.disabled = true; return socket.emit('player:appeal', { q: Number(d.appeal) }); }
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
      case 'answerSeconds': socket.emit('player:setting', { key: 'answerSeconds', value: Number(d.val) }); break;
      case 'level': socket.emit('player:setting', { key: 'difficulty', value: { name: d.val, on: !s.settings.difficulties[d.val] } }); break;
      case 'bets': socket.emit('player:setting', { key: 'audienceBets', value: !s.settings.audienceBets }); break;
      case 'fresh': socket.emit('player:setting', { key: 'freshOnly', value: !s.settings.freshOnly }); break;
      case 'intro': socket.emit('player:setting', { key: 'intro', value: !s.settings.intro }); break;
      case 'menu': menu = 'open'; menuError = ''; rerender(); break;
      case 'rename': menu = 'rename'; rerender(); break;
      case 'face': menu = 'face'; rerender(); break;
      case 'bots': menu = 'bots'; rerender(); break;
      case 'botSkill': socket.emit('player:setting', { key: 'botSkill', value: d.val }); break;
      case 'leave': menu = 'leave'; rerender(); break;
      case 'closeMenu': menu = null; menuError = ''; rerender(); break;
      case 'leaveNow': {
        const code = s.code;
        leftRoom = true;
        socket.emit('player:leave', {}, () => {
          session = null;
          ss.set('bw-session', null);
          token = newToken();
          ss.set('bw-token', token);
          menu = null;
          joinError = '';
          showJoin(code, s.me.name);
        });
        break;
      }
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
