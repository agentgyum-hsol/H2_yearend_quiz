// 반도체왕 임삼성: 운영자(프로젝터) 화면
// mount(el, ctx) → unmount 함수. ctx = { db, fs, gameId, joinUrl? }
// 팀전(10팀): 참가자는 폰에서 팀을 고르고, 운영자는 로비에서 이름을 눌러 다른 팀으로 옮기거나 남은 사람을 자동 배정.
//   팀마다 포트폴리오 하나(portfolios/t1~t10). 운영자가 팀마다 대표 1명을 지정하고, 대표 폰에서만 주문. 순위·인터뷰·우승 모두 팀 단위.
//   게임 중에도 아래 '팀·대표 관리'로 대표를 바꿀 수 있음 (대표 폰이 꺼졌을 때).
// 진행: 로비(팀 구성) → (라운드마다) 뉴스·토의(찌라시, 군중 포지션) → [운영자 선택: 프리장 20초 시초 주문 | 바로 본장]
//       → (모두 시초 주문하면 5초 카운트다운) → 본장 30초(15초째 속보로 30초 정지·토의) → 자동 마감·결과(임삼성 조언 적중/헛다리, 찌라시 진위) → … → 최종(TOP 5, 우승 확정)
// 캐시 피하기: 운영·참가 화면이 host.js?v=… 로 불러오면 data.js·css 도 같은 v 로 새로 받음(예전 코드가 섞이지 않게)
const V = new URL(import.meta.url).search;
const { ASSETS, INVEST, ROUNDS, ZERO, START_MONEY, MARKET_SECONDS, PRE_SECONDS, MARKET_WALL, preOf, FLASH_SECONDS, SLIDER_LOCK_SECONDS, VOTE_BONUS, TOP_N, BOSS_TAG, ALL_IN_SECONDS, tickAt, flashLeft, cashOf, moveOf, pricePath, valueAt, indexSeries,
  toMs, won, pct, cls, arrow, esc, rankList, lineChart, loadCss, TEAMS, TEAM_COUNT, teamId, isTeamId, newTeamPort, repOf } = await import('./data.js' + V);
import { watchWinners, pickWinner, otherGameTitle, confirmWinner, clearWinner } from '../../shared/winners.js';

const GAME = 'invest';
const AUTO_HINT = '3초 뒤 자동 주문';
const TITLES = { emoji: '이게 제 이모지야👽', invest: '반도체왕 임삼성', similar: 'H2맨틀' };
const PHASE_LABEL = { news: '뉴스·토의', market: '장', reveal: '결과' };
const newRun = () => Date.now().toString(36);
const T = MARKET_SECONDS, PRE = PRE_SECONDS, W = MARKET_WALL;

export function mount(el, ctx) {
  const { db, fs } = ctx;
  loadCss(new URL('./invest.css' + V, import.meta.url).href);

  const roomRef = fs.doc(db, 'rooms', GAME);
  const portCol = fs.collection(db, 'rooms', GAME, 'portfolios');
  const memCol = fs.collection(db, 'rooms', GAME, 'members'); // 팀 소속
  const tradeCol = (run, r) => fs.collection(db, 'rooms', GAME, `trades_${run}_${r}`);
  const voteCol = (run, r) => fs.collection(db, 'rooms', GAME, `votes_${run}_${r}`); // 회장님 믿음 투표
  const ts = () => (fs.serverTimestamp ? fs.serverTimestamp() : Date.now());

  let room = null, ports = {}, trades = [], tradeKey = '', unTrades = null, votes = [], unVotes = null, winners = {}, roster = [], members = {};
  let ui = { pick: null, manage: false, confirm: null, revealed: 0, revealKey: '', busy: false, err: '', settling: '' };
  let timer = null;

  el.innerHTML = '';
  const root = document.createElement('div');
  root.className = 'inv inv-host';
  root.innerHTML = `<header class="ticker"><div class="wrap" data-r="ticker"></div></header>
    <main><div class="wrap" data-r="stage"></div></main>
    <nav class="inv-bar" aria-label="게임 진행"><div class="wrap" data-r="bar"></div></nav>`;
  el.appendChild(root);
  const $ = k => root.querySelector(`[data-r="${k}"]`);

  /* ---------- 구독 ---------- */
  const unRoom = fs.onSnapshot(roomRef, snap => {
    if (!snap.exists()) { fs.setDoc(roomRef, { phase: 'lobby', round: 0, runId: newRun() }); return; }
    room = snap.data();
    const key = room.runId + '_' + room.round;
    if (key !== tradeKey) {
      unTrades && unTrades(); trades = []; tradeKey = key;
      unTrades = fs.onSnapshot(tradeCol(room.runId, room.round), s => { trades = s.docs.map(d => d.data()); allIn(); render(); });
      unVotes && unVotes(); votes = [];
      unVotes = fs.onSnapshot(voteCol(room.runId, room.round), s => { votes = s.docs.map(d => d.data()); render(); });
    }
    if (room.phase === 'reveal' && ui.revealKey !== key) startReveal(key);
    render();
  }, e => showErr(e));
  // 팀 포트폴리오만 (예전 개인전 기록은 무시)
  const unPorts = fs.onSnapshot(portCol, s => { ports = {}; s.forEach(d => { if (isTeamId(d.id)) ports[d.id] = d.data(); }); render(); }, e => showErr(e));
  const unMem = fs.onSnapshot(memCol, s => { members = {}; s.forEach(d => { members[d.id] = d.data(); }); render(); }, e => showErr(e));
  // 팀별 팀원 [{id, nick}] (이름순)
  const teamMembers = () => {
    const by = {}; TEAMS.forEach(t => { by[t.id] = []; });
    Object.entries(members).forEach(([id, m]) => { const t = teamId(m.team); if (t) by[t].push({ id, nick: m.nick }); });
    Object.values(by).forEach(a => a.sort((x, y) => String(x.nick).localeCompare(String(y.nick), 'ko')));
    return by;
  };
  const memberNames = (tid, max = 6) => { const a = teamMembers()[tid] || []; return a.slice(0, max).map(m => m.nick).join(', ') + (a.length > max ? ` 외 ${a.length - max}명` : ''); };
  const unassigned = () => Object.entries(members).filter(([, m]) => !teamId(m.team)).map(([id, m]) => ({ id, nick: m.nick }));
  const unWin = watchWinners(db, fs, w => { winners = w; render(); });
  // 메인 입장 명단. 이 게임에 아직 안 들어온 사람을 '명단에서 불러오기'로 채울 때 씀
  const unRoster = fs.onSnapshot(fs.collection(db, 'players'), s => { roster = s.docs.map(d => ({ id: d.id, nick: d.data().nick })); render(); });

  // 장 중에는 1초마다 다시 그리고, 시간이 다 되면 자동 정산
  const tickTimer = setInterval(() => {
    if (room?.phase !== 'market') return;
    if (elapsedMs() >= (W + 2.5) * 1000 && ui.settling !== tradeKey) settle();
    allIn();
    render();
  }, 1000);

  // 프리장에서 모든 팀이 시초 주문을 내면 ALL_IN_SECONDS 초 뒤 본장 시작 (프리장 길이 preSec 을 줄임 → 폰도 같이 따라옴)
  const orderedCount = () => new Set(trades.map(t => t.pid).filter(id => ports[id])).size;
  // force: 운영자가 '5초 뒤 본장' 버튼을 누른 경우 (안 들어온 사람이 있어도 바로 카운트다운)
  function allIn(force) {
    if (!isPre() || ui.allIn === tradeKey || !room.marketStartMs) return;
    const n = Object.keys(ports).length, ordered = orderedCount();
    if (!force && (!n || ordered < n)) return;
    if (-elapsedMs() <= (ALL_IN_SECONDS + 0.5) * 1000) return;
    ui.allIn = tradeKey;
    const preSec = Math.ceil((Date.now() - room.marketStartMs) / 1000) + ALL_IN_SECONDS;
    fs.updateDoc(roomRef, { preSec }).catch(() => { ui.allIn = ''; });
  }
  function showErr(e) { ui.err = '서버 연결에 문제가 있어요: ' + (e?.message || e); render(); }
  // 본장 시작 기준 경과 시간(운영자 시계). 음수면 프리장
  const pre = () => preOf(room);
  const elapsedMs = () => (room?.marketStartMs ? Date.now() - (room.marketStartMs + pre() * 1000) : -pre() * 1000);
  const isPre = () => room?.phase === 'market' && elapsedMs() < 0;
  const curTick = () => tickAt(Math.max(0, elapsedMs()));
  const flashNow = () => (room?.phase === 'market' && !isPre() ? flashLeft(elapsedMs()) : 0);

  /* ---------- 주문 기록 → 자산 ---------- */
  // 참가자별 주문을 시간순으로 모아 tick 으로 바꿈. 장 시작 전 주문은 0초(시초가)로 체결.
  function tradesByPid() {
    const open = toMs(room.marketStart), start = open == null ? null : open + pre() * 1000; // 서버 시각 기준 본장 시작
    const by = {};
    trades.map(t => ({ ...t, ms: toMs(t.at) ?? t.atMs }))
      .filter(t => t.ms != null && (!start || t.ms - start <= W * 1000 + 500))
      .sort((a, b) => a.ms - b.ms)
      .forEach(t => {
        const tick = start ? tickAt(Math.max(0, t.ms - start)) : 0;
        (by[t.pid] ||= []).push({ tick, alloc: { ...ZERO, ...t.alloc }, ms: t.ms });
      });
    return by;
  }
  function liveValues(tick) {
    const by = tradesByPid(), out = {};
    Object.entries(ports).forEach(([id, p]) => {
      const v = valueAt(p.value, p.lastAlloc, by[id] || [], room.round, tick);
      out[id] = { nick: p.nick, value: v, roundRet: (v / p.value - 1) * 100, totalTime: p.totalTime || 0 };
    });
    return out;
  }

  /* ---------- 진행 동작 ---------- */
  async function act(fn) {
    if (ui.busy) return;
    ui.busy = true; ui.err = ''; render();
    try { await fn(); } catch (e) { ui.err = '저장하지 못했어요. 다시 눌러 주세요. (' + (e?.message || e) + ')'; }
    ui.busy = false; ui.confirm = null; render();
  }
  const go = patch => act(() => fs.updateDoc(roomRef, patch));

  function settle() {
    if (ui.settling === tradeKey) return;
    ui.settling = tradeKey;
    return act(async () => {
      // 마감 직전 주문이 구독에 아직 안 들어왔을 수 있어 서버에서 한 번 더 읽음
      try { const snap = await fs.getDocs(tradeCol(room.runId, room.round)); trades = snap.docs.map(d => d.data()); } catch (e) { /* 구독 목록으로 진행 */ }
      try { const vs = await fs.getDocs(voteCol(room.runId, room.round)); votes = vs.docs.map(d => d.data()); } catch (e) { /* 구독 목록으로 진행 */ }
      // 회장님 조언 투표 보너스: 결과(따르는 게 맞았는지)를 맞힌 팀원 1명당 VOTE_BONUS
      const right = !ROUNDS[room.round].bossWrong, hits = {};
      votes.forEach(v => { const t = teamId(members[v.pid]?.team); if (t && v.trust === right) hits[t] = (hits[t] || 0) + 1; });
      const r = room.round, by = tradesByPid(), open = toMs(room.marketStart), start = open == null ? null : open + pre() * 1000;
      const before = rankList(ports).map(p => p.id);
      const next = {};
      Object.entries(ports).forEach(([id, p]) => {
        const tr = by[id] || [];
        const voteHits = hits[id] || 0, voteBonus = voteHits * VOTE_BONUS;
        const v = valueAt(p.value, p.lastAlloc, tr, r, T) + voteBonus;
        const last = tr[tr.length - 1];
        // 동점 처리용 결정 시간: 장 시작부터 마지막 주문까지(장 전 주문은 0초). 주문이 없으면 장 전체 시간.
        const roundTime = last && start ? Math.max(0, Math.min(W * 1000, last.ms - start)) : W * 1000;
        next[id] = { nick: p.nick, value: v, hist: [...(p.hist || [p.value]), v], lastAlloc: last ? last.alloc : (p.lastAlloc || ZERO),
          prevAlloc: p.lastAlloc || ZERO, roundRet: (v / p.value - 1) * 100, prevRank: before.indexOf(id) + 1,
          trades: tr.length, voteHits, voteBonus, settledRound: r, roundTime, totalTime: (p.totalTime || 0) + roundTime };
      });
      // 순위를 각자 문서에 적어 둠: 참가자 폰은 자기 문서 하나만 구독
      const order = rankList(next), total = order.length;
      const b = fs.writeBatch(db);
      order.forEach((p, k) => { const { id, nick, ...rest } = p; b.set(fs.doc(portCol, id), { ...rest, rank: k + 1, total }, { merge: true }); });
      b.update(roomRef, { phase: 'reveal' });
      await b.commit();
    });
  }
  function unsettle() { // 결과 취소: 이번 라운드 정산을 되돌리고 뉴스 화면으로 (장을 다시 열 수 있음)
    return act(async () => {
      const b = fs.writeBatch(db);
      Object.entries(ports).forEach(([id, p]) => {
        if (p.settledRound !== room.round || !p.hist || p.hist.length < 2) return;
        const hist = p.hist.slice(0, -1);
        b.set(fs.doc(portCol, id), { value: hist[hist.length - 1], hist, lastAlloc: p.prevAlloc || ZERO, settledRound: room.round - 1,
          rank: p.prevRank || null, totalTime: Math.max(0, (p.totalTime || 0) - (p.roundTime || 0)), roundTime: 0 }, { merge: true });
      });
      b.update(roomRef, { phase: 'news', marketStart: null, marketStartMs: null });
      await b.commit();
      ui.settling = '';
    });
  }
  // 팀원이 있는 팀은 포트폴리오를 만들고, 로비에서는 빈 팀의 포트폴리오를 지움 (순위에 빈 팀이 안 나오게)
  function syncTeamPorts(b, by, lobby) {
    TEAMS.forEach(t => {
      const has = by[t.id].length > 0;
      if (has && !ports[t.id]) b.set(fs.doc(portCol, t.id), newTeamPort(t.id));
      if (!has && ports[t.id] && lobby) b.delete(fs.doc(portCol, t.id));
    });
  }
  // 팀원이 가장 적은 팀 번호 (같으면 번호가 작은 팀)
  const smallest = by => TEAMS.reduce((best, t) => (by[t.id].length < by[best.id].length ? t : best), TEAMS[0]);
  // 사람들을 인원이 적은 팀부터 채워 넣음
  function assignInto(b, by, people) {
    people.forEach(p => {
      const t = smallest(by);
      b.set(fs.doc(memCol, p.id), { nick: p.nick, team: t.no }, { merge: true });
      by[t.id].push(p);
    });
    syncTeamPorts(b, by, room.phase === 'lobby');
  }
  function startGame() {
    return act(async () => {
      const b = fs.writeBatch(db);
      syncTeamPorts(b, teamMembers(), true);
      b.update(roomRef, { phase: 'news', round: 0, newsStartMs: Date.now(), marketStart: null, marketStartMs: null });
      await b.commit();
    });
  }
  function moveMember(pid, no) {
    return act(async () => {
      const m = members[pid]; if (!m) return;
      const by = teamMembers();
      TEAMS.forEach(t => { by[t.id] = by[t.id].filter(x => x.id !== pid); });
      if (teamId(no)) by[teamId(no)].push({ id: pid, nick: m.nick });
      const b = fs.writeBatch(db);
      b.set(fs.doc(memCol, pid), { team: no || null, rep: false }, { merge: true });
      syncTeamPorts(b, by, room.phase === 'lobby');
      await b.commit();
      ui.pick = null;
    });
  }
  // 팀 대표 지정: 같은 팀의 다른 사람은 대표에서 뺌
  function setRep(pid) {
    return act(async () => {
      const m = members[pid], tid = teamId(m?.team); if (!tid) return;
      const b = fs.writeBatch(db);
      (teamMembers()[tid] || []).forEach(x => b.set(fs.doc(memCol, x.id), { rep: x.id === pid }, { merge: true }));
      await b.commit();
      ui.pick = null;
    });
  }
  function autoAssign() {
    return act(async () => { const b = fs.writeBatch(db); assignInto(b, teamMembers(), unassigned()); await b.commit(); });
  }
  function resetGame() {
    return act(async () => {
      const b = fs.writeBatch(db), by = teamMembers();
      Object.keys(ports).forEach(id => { if (by[id]?.length) b.set(fs.doc(portCol, id), newTeamPort(id)); else b.delete(fs.doc(portCol, id)); });
      syncTeamPorts(b, by, true);
      b.set(roomRef, { phase: 'lobby', round: 0, runId: newRun() });
      b.delete(fs.doc(db, 'winners', GAME));
      await b.commit();
      ui.settling = '';
    });
  }
  function clearPlayers() { // 팀 구성과 팀 자산을 모두 비움. 화면을 켜 둔 사람은 다시 팀을 고르게 됨
    return act(async () => {
      const b = fs.writeBatch(db);
      Object.keys(ports).forEach(id => b.delete(fs.doc(portCol, id)));
      Object.keys(members).forEach(id => b.delete(fs.doc(memCol, id)));
      b.set(roomRef, { phase: 'lobby', round: 0, runId: newRun() });
      await b.commit();
    });
  }

  // 메인 명단에 있는데 이 게임에 없는 사람을 인원이 적은 팀에 자동 배정 (폰이 꺼져 있던 사람 복구)
  function importRoster() {
    return act(async () => { const b = fs.writeBatch(db); assignInto(b, teamMembers(), roster.filter(p => !members[p.id])); await b.commit(); });
  }

  function startReveal(key) {
    ui.revealKey = key; ui.revealed = 0; clearInterval(timer);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { ui.revealed = 99; return; }
    timer = setInterval(() => { ui.revealed++; render(); if (ui.revealed > ASSETS.length) clearInterval(timer); }, 900);
  }

  const finalRows = () => rankList(ports).map((p, k) => ({ ...p, rank: k + 1 }));

  /* ---------- 클릭 ---------- */
  root.addEventListener('click', e => {
    const t = e.target.closest('[data-a]'); if (!t || t.disabled) return;
    const a = t.dataset.a;
    // 라운드를 열면 먼저 뉴스·토의 화면. 운영자가 프리장(시초 주문)을 열지, 바로 본장을 열지 고름
    const openRound = r => go({ phase: 'news', round: r, newsStartMs: Date.now(), marketStart: null, marketStartMs: null });
    if (a === 'start') startGame();
    else if (a === 'pick') { ui.pick = ui.pick === t.dataset.id ? null : t.dataset.id; render(); }
    else if (a === 'move') moveMember(ui.pick, +t.dataset.team);
    else if (a === 'rep') setRep(ui.pick);
    else if (a === 'manage') { ui.manage = !ui.manage; ui.pick = null; render(); }
    else if (a === 'auto') autoAssign();
    else if (a === 'open-pre') (ui.allIn = '', go({ phase: 'market', preSec: PRE, marketStart: ts(), marketStartMs: Date.now() }));
    else if (a === 'open-now') go({ phase: 'market', preSec: 0, marketStart: ts(), marketStartMs: Date.now() });
    else if (a === 'settle') settle();
    else if (a === 'go-now') { allIn(true); render(); }
    else if (a === 'next') room.round >= ROUNDS.length - 1 ? go({ phase: 'final' }) : openRound(room.round + 1);
    else if (a === 'unsettle') unsettle();
    else if (a === 'back-reveal') go({ phase: 'reveal' });
    else if (a === 'skip') { clearInterval(timer); ui.revealed = 99; render(); }
    else if (a === 'ask') { ui.confirm = t.dataset.k; render(); }
    else if (a === 'cancel') { ui.confirm = null; render(); }
    else if (a === 'reset') resetGame();
    else if (a === 'clear') clearPlayers();
    else if (a === 'import') importRoster();
    else if (a === 'confirm-win') act(async () => {
      const p = pickWinner(finalRows(), winners, GAME); if (!p.winner) return;
      await confirmWinner(db, fs, GAME, p.winner);
      // 우승 팀 팀원 이름도 남겨 둠 (메인 우승자 발표에서 함께 보여 줌)
      await fs.setDoc(fs.doc(db, 'winners', GAME), { team: true, members: (teamMembers()[p.winner.id] || []).map(m => m.nick) }, { merge: true });
    });
    else if (a === 'unconfirm-win') act(() => clearWinner(db, fs, GAME));
  });

  /* ---------- 렌더 ---------- */
  function render() {
    if (!room) { $('stage').innerHTML = '<p class="muted">게임 정보를 불러오는 중…</p>'; return; }
    renderTicker(); renderBar();
    const v = room.phase !== 'lobby' && ui.manage ? vManage : ({ lobby: vLobby, news: vNews, market: vMarket, reveal: vReveal, final: vFinal }[room.phase] || vLobby);
    $('stage').innerHTML = (ui.err ? `<p class="warn" role="alert" style="margin-bottom:16px">${esc(ui.err)}</p>` : '') + v();
  }

  function renderTicker() {
    let h = '<div class="brand">반도체왕 임삼성</div>';
    const hideLast = room.phase === 'reveal' && ui.revealed <= ASSETS.length;
    const upto = room.phase === 'lobby' ? -1 : (room.phase === 'reveal' || room.phase === 'final') ? room.round : room.round - 1;
    INVEST.forEach((a, k) => {
      const arr = indexSeries(a.id, hideLast && k >= ui.revealed ? upto - 1 : upto);
      let v = arr[arr.length - 1], prev = arr.length > 1 ? arr[arr.length - 2] : v;
      if (room.phase === 'market') { prev = v; v = v * pricePath(room.round, a.id)[curTick()]; }
      const ch = (v / prev - 1) * 100, show = arr.length > 1 || room.phase === 'market';
      h += `<div class="tick"><span class="dot" style="background:${a.color}"></span><b>${a.short}</b><span class="num">${v.toFixed(1)}</span><span class="num ${cls(ch)}">${show ? arrow(ch) + ' ' + pct(Math.abs(ch), false) : ''}</span></div>`;
    });
    $('ticker').innerHTML = h;
  }

  function confirmBox(k, q, yes) {
    return ui.confirm === k ? `<span class="confirm">${q} <button class="btn" data-a="${k}">${yes}</button><button class="btn ghost" data-a="cancel">취소</button></span>` : '';
  }

  function renderBar() {
    const n = Object.keys(ports).length, busy = ui.busy ? 'disabled' : '';
    let steps = '', btns = '';
    if (room.phase === 'lobby') {
      const by = teamMembers(), teams = TEAMS.filter(t => by[t.id].length).length, people = Object.keys(members).length, free = unassigned().length;
      steps = `<span class="muted">${teams}팀 · ${people}명 · ${ROUNDS.length}라운드 · 라운드마다 ${T}초 장</span>`;
      const missing = roster.filter(p => !members[p.id]).length;
      steps += missing ? ` <span class="muted">· 메인 명단 중 ${missing}명 아직 안 들어옴</span>` : '';
      btns = confirmBox('clear', '팀 구성과 팀 자산을 모두 비울까요? 화면을 켜 둔 사람은 팀을 다시 고르게 돼요.', '예, 비우기') ||
        `<button class="btn ghost" data-a="ask" data-k="clear" ${people ? '' : 'disabled'}>팀 구성 비우기</button>`;
      if (missing) btns += `<button class="btn ghost" data-a="import" ${busy}>명단에서 불러와 팀 배정 (${missing}명)</button>`;
      if (free) btns += `<button class="btn" data-a="auto" ${busy}>팀 안 고른 ${free}명 자동 배정</button>`;
      btns += `<button class="btn primary" data-a="start" ${teams < 1 || ui.busy ? 'disabled' : ''}>게임 시작</button>`;
    } else if (room.phase === 'final') {
      steps = '<span class="step on">최종 결과</span>';
      btns = `<button class="btn ghost" data-a="back-reveal" ${busy}>마지막 라운드 결과로</button>` +
        (winners[GAME] ? `<button class="btn ghost" data-a="unconfirm-win" ${busy}>우승 확정 취소</button>` : '');
    } else {
      steps = `<span class="step">R${room.round + 1}/${ROUNDS.length}</span>` +
        ['news', 'market', 'reveal'].map(p => `<span class="step ${p === room.phase ? 'on' : ''}">${PHASE_LABEL[p]}</span>`).join('');
      if (room.phase === 'news') btns = `<button class="btn ghost" data-a="open-now" ${busy}>바로 본장 시작</button>` +
        `<button class="btn primary" data-a="open-pre" ${busy}>프리장 열기 (${PRE}초 시초 주문 → 본장)</button>`;
      if (room.phase === 'market') {
        const over = elapsedMs() >= W * 1000;
        const canGo = isPre() && ui.allIn !== tradeKey && -elapsedMs() > (ALL_IN_SECONDS + 0.5) * 1000;
        btns = (canGo ? `<button class="btn" data-a="go-now">${ALL_IN_SECONDS}초 뒤 본장 시작</button>` : '') +
          `<button class="btn primary" data-a="settle" ${over && !ui.busy ? '' : 'disabled'}>${over ? '마감 · 결과 공개' : isPre() ? '프리장 진행 중…' : flashNow() ? '속보! 장 일시 정지…' : '본장 진행 중…'}</button>`;
      }
      if (room.phase === 'reveal') {
        const done = ui.revealed > ASSETS.length;
        btns = (confirmBox('unsettle', '이번 라운드를 취소하고 장을 다시 열까요?', '예, 취소') ||
          `<button class="btn ghost" data-a="ask" data-k="unsettle" ${busy}>결과 취소</button>`) +
          `<button class="btn primary" data-a="next" ${done && !ui.busy ? '' : 'disabled'}>${room.round >= ROUNDS.length - 1 ? '최종 순위 발표' : '다음 라운드'}</button>`;
      }
    }
    if (room.phase !== 'lobby') btns = `<button class="btn ${ui.manage ? 'primary' : 'ghost'}" data-a="manage">${ui.manage ? '게임 화면으로' : '팀·대표 관리'}</button>` + btns;
    const reset = confirmBox('reset', '모든 참가자의 자산과 우승 확정을 처음으로 되돌릴까요?', '예, 처음부터') ||
      (room.phase !== 'lobby' ? `<button class="btn ghost" data-a="ask" data-k="reset" ${busy}>처음부터</button>` : '');
    $('bar').innerHTML = `<div class="steps">${steps}</div>${reset}${btns}`;
  }

  function vLobby() {
    return `<div class="lobby">
      <div class="stack">
        <div class="eyebrow">송년회 투자 배틀 · ${TEAM_COUNT}팀 팀전</div>
        <h1>반도체왕 <span style="color:var(--accent)">임삼성</span></h1>
        <ul class="rules" style="font-size:1.1rem">
          <li>폰에서 <b>1~${TEAM_COUNT}팀</b> 중 우리 팀을 고르세요. 팀마다 <b>${won(START_MONEY)}</b>으로 시작, ${ROUNDS.length}라운드 뒤 자산 1등 팀이 올해의 반도체왕</li>
          <li>라운드마다 <b>뉴스·작전 회의</b>: 팀원마다 <b>다른 비밀 찌라시</b>가 와요. 팀원끼리 모아 진짜를 가려내세요</li>
          <li>주문은 <b>팀 대표</b> 폰에서만 (운영자가 지정). 팀원 폰에는 우리 팀 비율이 실시간으로 떠요</li>
          <li>운영자가 고르면 <b>${PRE}초 프리장</b>(시초 주문) → <b>${T}초 본장</b></li>
          <li>본장 중간 <b>추가 속보</b>: 장이 ${FLASH_SECONDS}초 멈추고 팀 회의. 이때만 <b>모든 팀의 평균 비율</b> 공개</li>
          <li>${BOSS_TAG}, <b>임삼성 회장</b>의 한마디도 나와요. 조언을 따를지 투표해서 <b>맞히면 맞힌 팀원 1명당 팀 +${won(VOTE_BONUS)}</b>. 거래 수수료: 본장 주문 뒤 팀 슬라이더 <b>${SLIDER_LOCK_SECONDS}초 잠김</b>(속보 중엔 없음)</li>
          <li>마지막 라운드는 등락 2배 <b>더블 찬스</b></li>
        </ul>
        <div class="card stack" style="gap:8px">
          ${ASSETS.map(a => `<div class="asset-li"><div class="asset-ic" style="background:${a.color}">${a.short}</div><div><b>${a.name}</b> <span class="muted" style="font-size:.9rem">${a.desc}</span></div></div>`).join('')}
        </div>
      </div>
      ${teamPanel()}
    </div>`;
  }

  // 팀 구성 패널: 이름을 누르면 그 사람을 대표로 지정하거나 다른 팀으로 옮김. ⭐ = 대표 (미지정이면 ☆ 임시 대표 = 이름순 첫 팀원)
  function teamPanel() {
    const by = teamMembers(), free = unassigned(), pick = ui.pick && members[ui.pick];
    const rep = {}; TEAMS.forEach(t => { rep[t.id] = repOf(members, t.id); });
    const chip = m => { const r = rep[teamId(members[m.id]?.team)], star = r?.id === m.id ? (r.fixed ? '⭐ ' : '☆ ') : '';
      return `<button class="name chip ${ui.pick === m.id ? 'on' : ''} ${star && r.fixed ? 'rep' : ''}" data-a="pick" data-id="${esc(m.id)}" title="눌러서 대표 지정 또는 팀 옮기기">${star}${esc(m.nick)}</button>`; };
    return `<div class="card stack" style="gap:12px">
        <div class="row" style="justify-content:space-between"><div class="eyebrow">팀 구성 <span class="muted" style="font-weight:400;letter-spacing:0">· 이름을 눌러 대표 지정·팀 옮기기</span></div><b class="num">${Object.keys(members).length}명</b></div>
        ${pick ? `<div class="mover"><b>${esc(pick.nick)}</b> ${teamId(pick.team) ? `<button class="btn primary" data-a="rep" ${ui.busy || (rep[teamId(pick.team)]?.fixed && rep[teamId(pick.team)].id === ui.pick) ? 'disabled' : ''}>⭐ ${pick.team}팀 대표로 지정</button>` : ''} 다른 팀으로: <span class="team-btns">${TEAMS.map(t => `<button class="btn ${pick.team === t.no ? 'primary' : ''}" data-a="move" data-team="${t.no}" ${ui.busy ? 'disabled' : ''}>${t.no}</button>`).join('')}</span></div>` : ''}
        <div class="teams">${TEAMS.map(t => `<div class="team ${by[t.id].length ? '' : 'empty'}"><div class="team-h"><b>${t.name}</b><span class="muted num">${by[t.id].length ? (rep[t.id]?.fixed ? '대표 ✓ · ' : '<span class="warn">대표 미지정</span> · ') : ''}${by[t.id].length}명</span></div>
          <div class="names">${by[t.id].map(chip).join('') || '<span class="muted" style="font-size:.85rem">아직 없음</span>'}</div></div>`).join('')}</div>
        ${free.length ? `<div class="stack" style="gap:6px"><div class="eyebrow">아직 팀을 안 고른 사람 ${free.length}명</div><div class="names">${free.map(chip).join('')}</div></div>` : ''}
        ${Object.keys(members).length ? '' : '<p class="muted">참가자 폰이 이 게임 화면으로 바뀌면 팀을 고르고, 여기에 이름이 뜹니다.</p>'}
      </div>`;
  }
  function vManage() {
    return `<div class="stack" style="max-width:1100px;margin:0 auto"><h2 style="font-size:clamp(1.4rem,2.6vw,2rem)">팀·대표 관리</h2>
      <p class="muted">대표 폰이 꺼졌으면 다른 팀원을 대표로 지정하세요. 바로 그 폰에서 주문할 수 있어요. ⭐ 지정된 대표 · ☆ 임시 대표(이름순 첫 팀원)</p>${teamPanel()}</div>`;
  }

  function doubleBanner() {
    return `<div class="twist" style="border-color:var(--accent);background:rgba(255,196,61,.12);font-size:1.3rem"><b style="color:var(--accent)">더블 찬스!</b> 이번 라운드는 DRAM, NAND, 금, 비트코인이 평소의 2배로 움직입니다.</div>`;
  }

  // 오른쪽 순위판: 한 줄짜리 행으로 TOP 10. mode: total(누적) | round(이번 라운드 실시간) | reveal(정산 직후, 순위 변동 표시)
  function board(rows, limit, mode) {
    return `<ol class="side-board">${rows.slice(0, limit).map((p, k) => {
      const d = mode === 'reveal' && p.prevRank ? p.prevRank - (k + 1) : 0;
      const sub = mode === 'total' ? (p.value / START_MONEY - 1) * 100 : (p.roundRet || 0);
      return `<li class="${k < 3 ? 'top' : ''}"><span class="rk">${k + 1}</span>
        <span class="nm">${esc(p.nick)}<span class="mem">${esc(memberNames(p.id, 3))}</span>${d ? ` <span class="num ${cls(d)}" style="font-size:.75rem">${arrow(d)}${Math.abs(d)}</span>` : ''}</span>
        <span class="vv num">${won(p.value)}<br><span class="${cls(sub)}">${pct(sub)}</span></span></li>`;
    }).join('')}</ol>`;
  }
  function side(title, rows, mode) {
    const n = Object.keys(ports).length;
    return `<aside class="side card"><div class="row" style="justify-content:space-between"><div class="eyebrow" style="color:var(--accent)">${title}</div><span class="muted" style="font-size:.85rem">${n}팀</span></div>
      ${rows.length ? board(rows, 10, mode) : '<p class="muted">아직 순위가 없어요.</p>'}</aside>`;
  }
  // 라운드 화면 공통 틀: 왼쪽 내용 + 오른쪽 순위 (스크롤 없이 한 화면)
  const layout = (main, aside) => `<div class="rd"><div class="rd-main">${main}</div>${aside}</div>`;
  const totalSide = () => side(room.round > 0 ? '팀 누적 순위' : '팀 순위', room.round > 0 ? rankList(ports) : [], 'total');

  const bossHtml = (r, extra = '') => `<div class="boss"><div class="face" aria-hidden="true">임</div><div class="bubble">
    <div class="boss-h"><b>임삼성 회장</b><span class="boss-tag">${BOSS_TAG}</span></div>“${esc(r.boss)}”${extra}</div></div>`;

  function vNews() { // 라운드 시작: 뉴스를 띄워 두고 토의. 운영자가 프리장 또는 바로 본장을 엶
    const r = ROUNDS[room.round];
    return layout(`
      <div class="row" style="justify-content:space-between;gap:8px 16px"><div class="eyebrow">라운드 ${room.round + 1} / ${ROUNDS.length} · 뉴스 · 토의 시간</div>
        <b class="talk-line">💬 팀 작전 회의! 팀원마다 <span style="color:var(--accent)">다른</span> 비밀 찌라시를 모아 진짜를 가려내세요</b></div>
      ${r.double ? doubleBanner() : ''}
      <article class="news"><div class="when">${r.when}</div><h2>${r.title}</h2><ul>${r.bullets.map(b => `<li>${b}</li>`).join('')}</ul></article>
      ${bossHtml(r)}
      ${votePanel(r, false)}`, totalSide());
  }

  function vPre() {
    const r = ROUNDS[room.round], left = Math.ceil(-elapsedMs() / 1000);
    const ordered = orderedCount(), n = Object.keys(ports).length, p = n ? Math.round(ordered / n * 100) : 0;
    const all = n > 0 && ordered >= n;
    return layout(`
      <div class="eyebrow">라운드 ${room.round + 1} / ${ROUNDS.length} · 프리장${r.double ? ' · 더블 찬스 ×2' : ''}</div>
      ${r.double ? doubleBanner() : ''}
      <div class="pre-grid">
        <div class="card stack" style="gap:6px;align-items:center;justify-content:center">
          <div class="eyebrow" style="color:var(--accent)">본장까지</div>
          <div class="clock num" style="font-size:clamp(4rem,9vw,7rem);color:${left <= 5 ? 'var(--up)' : 'var(--accent)'}">${left}<span>초</span></div>
        </div>
        <div class="card stack" style="gap:12px;min-width:0;justify-content:center">
          <div class="muted num">${r.when}</div>
          <h2 style="font-size:clamp(1.4rem,2.6vw,2.1rem)">${r.title}</h2>
          <ul class="news-ul">${r.bullets.map(b => `<li>${b}</li>`).join('')}</ul>
        </div>
      </div>
      ${bossHtml(r)}
      <div class="card stack" style="gap:10px">
        <div class="row" style="justify-content:space-between"><b style="font-size:1.3rem">시초 주문 <span class="num" style="color:var(--accent)">${ordered}</span> / ${n}팀</b><span class="muted">${all ? '모든 팀 주문 완료! 곧 본장 시작' : `모든 팀이 내면 ${ALL_IN_SECONDS}초 뒤 바로 본장 · 안 내면 지난 비율 그대로`}</span></div>
        <div class="meter"><span style="width:${p}%"></span></div>
      </div>
      ${left <= ALL_IN_SECONDS ? `<div class="countdown" aria-live="assertive"><div class="eyebrow">${all ? '모든 팀 주문 완료! ' : ''}본장 시작까지</div><div class="cd-num num">${left}</div></div>` : ''}`,
      totalSide());
  }

  function vMarket() {
    if (isPre()) return vPre();
    const r = ROUNDS[room.round], tick = curTick(), left = T - tick, fl = flashNow();
    const series = INVEST.map(a => ({ color: a.color, data: pricePath(room.round, a.id), w: 3.5 }));
    const live = rankList(liveValues(tick));
    return layout(`
      <div class="row" style="justify-content:space-between">
        <div class="eyebrow">라운드 ${room.round + 1} · 실시간 장${r.double ? ' · 더블 찬스 ×2' : ''}</div>
        <span class="muted">주문 ${trades.length}건</span>
      </div>
      ${fl ? `<div class="flash" role="alert"><div class="row" style="justify-content:space-between;align-items:center">
          <span class="flash-tag">추가 속보 · 장 정지 · 토의 타임</span><span class="clock num">${fl}<span>초</span></span></div>
        <h2>${r.flash.title}</h2><ul>${r.flash.bullets.map(b => `<li>${b}</li>`).join('')}</ul>
        <div class="muted" style="font-size:1.1rem">💬 팀 회의 타임! 지금은 <b style="color:var(--fg)">잠김 없이</b> 몇 번이든 비율을 바꿀 수 있어요. 멈춘 가격으로 체결, ${fl}초 뒤 장 재개</div>
        ${crowdPanel()}</div>` : ''}
      <div class="card chart-card">
        <div class="row" style="justify-content:space-between;align-items:flex-end;flex-wrap:nowrap">
          <h2 style="font-size:clamp(1.2rem,2.2vw,1.7rem)">${r.title}</h2>
          <div class="clock num" style="color:${left <= 5 ? 'var(--up)' : 'var(--accent)'}">${left}<span>초</span></div>
        </div>
        <div class="chart-fill">${lineChart(series, T + 1, tick, { h: 300 })}</div>
        <div class="row" style="gap:18px">${INVEST.map(a => { const c = (pricePath(room.round, a.id)[tick] - 1) * 100; return `<span class="row" style="gap:6px;font-size:1.1rem"><span class="dot" style="background:${a.color}"></span><b>${a.short}</b><span class="num ${cls(c)}">${arrow(c)} ${pct(Math.abs(c), false)}</span></span>`; }).join('')}</div>
      </div>
      ${fl ? '' : `<div class="hint-live big">📱 장 중에도 <b>언제든 비율을 바꿀 수 있어요</b>. 팀 대표 폰 슬라이더를 움직이면 ${AUTO_HINT}</div>`}`, side('팀 실시간 순위 · 이번 라운드', live, 'round'));
  }

  function vReveal() {
    const r = ROUNDS[room.round], m = moveOf(room.round), done = ui.revealed > ASSETS.length;
    const cards = ASSETS.map((a, k) => {
      const on = k < ui.revealed;
      const sp = a.id === 'cash' ? '' : `<div style="color:var(--muted)">${lineChart([{ color: a.color, data: pricePath(room.round, a.id) }], T + 1, on ? T : 0, { h: 40 })}</div>`;
      return `<div class="move ${on ? 'shown' : ''}"><div class="row" style="gap:8px;font-weight:700"><span class="dot" style="background:${a.color}"></span>${a.name}</div>
        <div class="pct ${on ? cls(m[a.id]) : 'flat'}">${on ? arrow(m[a.id]) + ' ' + pct(Math.abs(m[a.id]), false) : '??'}</div>${sp}</div>`;
    }).join('');
    return layout(`
      <div class="row" style="justify-content:space-between;flex-wrap:nowrap"><div class="stack" style="gap:4px;min-width:0"><div class="eyebrow">라운드 ${room.round + 1} · 장 마감</div><h2 style="font-size:clamp(1.3rem,2.4vw,1.8rem)">${r.title}${r.double ? ' <span style="color:var(--accent)">· 더블 찬스 ×2</span>' : ''}</h2></div>${done ? '' : '<button class="btn ghost" data-a="skip">한 번에 공개</button>'}</div>
      <div class="moves">${cards}</div>
      ${done ? `<div class="rv-grid">
        <div class="stack" style="gap:12px;min-width:0">${bossVerdict(r)}${votePanel(r, true)}<div class="twist">${r.twist}</div></div>
        <div class="stack" style="gap:10px;min-width:0">${interview()}${tipsVerdict(r)}</div>
      </div>` : ''}`, done ? side('팀 누적 순위', rankList(ports), 'reveal') : totalSide());
  }

  // 군중 포지션: 팀마다 지금 들고 있는 비율(마지막 주문, 없으면 지난 라운드 비율)의 평균
  function crowdAlloc() {
    const by = tradesByPid(), ids = Object.keys(ports), sum = { cash: 0 };
    INVEST.forEach(x => { sum[x.id] = 0; });
    ids.forEach(id => {
      const tr = by[id], a = { ...ZERO, ...(tr?.length ? tr[tr.length - 1].alloc : ports[id].lastAlloc) };
      INVEST.forEach(x => { sum[x.id] += a[x.id] || 0; }); sum.cash += cashOf(a);
    });
    const n = ids.length || 1, out = {};
    ASSETS.forEach(x => { out[x.id] = sum[x.id] / n; });
    return out;
  }
  function crowdPanel() {
    const c = crowdAlloc();
    return `<div class="herd stack" style="gap:8px"><div class="eyebrow" style="color:var(--fg)">👀 지금 모든 팀의 투자 비율 (평균)</div>
      <div class="crowd-bar">${ASSETS.map(x => c[x.id] >= 0.5 ? `<span style="flex:${c[x.id]};background:${x.color}">${c[x.id] >= 7 ? `${x.short} ${Math.round(c[x.id])}%` : ''}</span>` : '').join('')}</div></div>`;
  }

  // 회장님 믿음 투표. after=true(결과 화면)면 누가 맞혔는지 함께 보여 줌
  function votePanel(r, after) {
    const yes = votes.filter(v => v.trust).length, no = votes.length - yes, n = votes.length, py = n ? Math.round(yes / n * 100) : 50;
    if (after && !n) return '';
    const win = after ? (r.bossWrong ? `안 따른 ${no}명 적중! 팀 보너스 +${won(no * VOTE_BONUS)}` : `따른 ${yes}명 적중! 팀 보너스 +${won(yes * VOTE_BONUS)}`) : '';
    return `<div class="card stack" style="gap:8px;padding:14px 16px">
      <div class="row" style="justify-content:space-between"><div class="eyebrow">🗳 회장님 조언, 따른다? 안 따른다? · 맞히면 1명당 팀 +${won(VOTE_BONUS)}</div><b>${after ? win : `${n}명 투표`}</b></div>
      <div class="vote-bar"><span class="y" style="flex:${n ? yes : 1}">👍 따른다 ${yes}명${n ? ` · ${py}%` : ''}</span><span class="n" style="flex:${n ? no : 1}">🙅 안 따른다 ${no}명${n ? ` · ${100 - py}%` : ''}</span></div></div>`;
  }

  // 인터뷰 카드: 이번 라운드 수익률 최고·최저 팀. 사회자가 마이크를 넘길 팀
  function interview() {
    const rows = Object.entries(ports).map(([id, p]) => ({ id, ...p })).filter(p => p.settledRound === room.round);
    if (rows.length < 2) return '';
    rows.sort((a, b) => (b.roundRet || 0) - (a.roundRet || 0));
    const best = rows[0], worst = rows[rows.length - 1];
    const cell = (tag, p, q) => `<div class="iv"><div class="eyebrow">${tag}</div><div class="iv-nm">${esc(p.nick)}</div><div class="muted" style="font-size:.85rem">${esc(memberNames(p.id, 4))}</div>
      <div class="num ${cls(p.roundRet || 0)}" style="font-size:1.4rem;font-weight:700">${pct(p.roundRet || 0)}</div><div class="muted">${q}</div></div>`;
    return `<div class="eyebrow">🎤 인터뷰 타임</div><div class="ivs">
      ${cell('이번 라운드 수익 1등 팀', best, '비결이 뭐였나요?')}${cell('이번 라운드 수익 꼴등 팀', worst, '무슨 생각이었나요?')}</div>`;
  }

  function tipsVerdict(r) {
    return `<div class="card stack" style="gap:6px;padding:14px 16px"><div class="eyebrow">🤫 이번 라운드 찌라시 진위</div>
      ${r.tips.map(t => `<div class="row" style="gap:10px;flex-wrap:nowrap;font-size:1rem"><b style="flex:none;color:${t.real ? 'var(--up)' : 'var(--down)'}">${t.real ? '진짜' : '가짜'}</b><span>${esc(t.text)}</span></div>`).join('')}</div>`;
  }

  function bossVerdict(r) {
    return bossHtml(r, `<br><b style="font-size:1.35rem;color:${r.bossWrong ? 'var(--down)' : 'var(--up)'}">${r.bossWrong ? '🙈 회장님 헛다리!' : '🎯 회장님 촉 적중!'}</b>`);
  }

  function vFinal() {
    const rows = finalRows();
    if (!rows.length) return '<p class="muted">참가한 팀이 없어요.</p>';
    const pick = pickWinner(rows, winners, GAME), confirmed = winners[GAME];
    let head;
    if (confirmed) {
      const w = rows.find(x => x.id === confirmed.pid);
      head = `<div class="crown" aria-hidden="true" style="font-size:4.5rem">👑</div>
        <div class="eyebrow">올해의 반도체왕 팀</div>
        <h1 style="color:var(--accent);font-size:clamp(3.2rem,9vw,6.5rem);overflow-wrap:anywhere">${esc(confirmed.nick)}</h1>
        <div style="font-size:clamp(1.2rem,2.6vw,1.8rem);font-weight:700">${esc(memberNames(confirmed.pid, 12))}</div>
        ${w ? `<div class="num" style="font-size:clamp(1.5rem,3.6vw,2.4rem);font-weight:700">${won(w.value)} <span class="${cls(w.value - START_MONEY)}">${pct((w.value / START_MONEY - 1) * 100)}</span></div>` : ''}`;
    } else {
      head = `<div class="eyebrow">최종 결과</div><h1>올해의 반도체왕 팀은…</h1>
        ${pick.winner ? `<p style="font-size:1.2rem">우승 후보는 <b style="color:var(--accent)">${esc(pick.winner.nick)}</b> (${pick.winner.rank}위)</p>
          <div><button class="btn primary" data-a="confirm-win" ${ui.busy ? 'disabled' : ''}>${esc(pick.winner.nick)} 우승 확정</button></div>` : '<p class="muted">우승할 수 있는 팀이 없어요.</p>'}`;
    }
    const winId = confirmed ? confirmed.pid : pick.winner?.id;
    return `<div class="stack" style="gap:26px;text-align:center;align-items:center">
      ${head}
      <div class="stack" style="gap:8px;width:100%;max-width:760px;text-align:left">
        <div class="eyebrow">TOP ${TOP_N}</div>
        ${rows.slice(0, TOP_N).map(p => {
          const isW = winId === p.id;
          return `<div class="brow ${isW ? 'top' : ''}" style="grid-template-columns:48px minmax(0,1fr) auto;padding:12px 16px">
            <span class="rk" style="font-size:1.6rem">${p.rank}</span>
            <span class="nm" style="font-size:1.25rem">${esc(p.nick)}${isW && confirmed ? ' 👑' : ''} <span class="muted" style="font-size:.9rem;font-weight:400">${esc(memberNames(p.id, 8))}</span></span>
            <span class="vv num" style="font-size:1.1rem">${won(p.value)}<br><span class="${cls(p.value - START_MONEY)}">${pct((p.value / START_MONEY - 1) * 100)}</span></span></div>`;
        }).join('')}
      </div>
    </div>`;
  }

  return function unmount() {
    clearInterval(timer); clearInterval(tickTimer); unRoom(); unPorts(); unWin(); unRoster(); unMem(); unTrades && unTrades(); unVotes && unVotes(); el.innerHTML = '';
  };
}
