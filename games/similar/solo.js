// H2맨틀 자율 참여 (휴대폰). 행사 당일 09:00부터 진행자 없이 각자 풉니다.
// 채점은 이 화면이 미리 계산된 점수표(data/solo.bin, tools/3_solo.mjs)로 바로 하고,
// 내 기록은 rooms/similar/solo/{pid} 에 남겨 다른 휴대폰에서 이어 하거나 운영 화면이 순위를 볼 수 있게 합니다.
// 정답을 맞히면 감사 메시지 → '다음'을 누르면 송년회 카운트다운.
// 송년회가 시작돼 마감되면(closed) 정답 단어와 내 기록만 보여 줌. 감사 메시지는 맞혔을 때만 (AG 2026-12-04).
import { ROOM, RANK_CUTOFF, MIN_GAP_MS, SOLO_OPEN_AT, PARTY_AT, PARTY_TITLE, THANKS, PARTY_INFO, SOLO_HINTS, SOLO_HINT_EVERY_MS, SOLO_HINT_EVERY_N, hintFlash,
  loadStyle, loadWords, esc, norm, resolve, fmtSim, fmtRank, bar, calibrate, now, soloOpen, TOP_SIM_MIN, syncClock } from "./common.js";
import * as PRACTICE from "../../shared/tutorial/similar-practice.js";
import { similarPractice } from "../../shared/tutorial/content.js";

// 설명(프리게임): 참가자가 휴대폰에서 직접 넘기며 규칙을 익힘 (AG 요청 2026-11-29). 처음 한 번 자동으로 뜨고, '설명' 버튼으로 다시 봄.
const introKey = pid => `h2m-intro:${pid}`;
const introSeen = pid => { try { return localStorage.getItem(introKey(pid)) === "1"; } catch { return false; } };
const markIntro = pid => { try { localStorage.setItem(introKey(pid), "1"); } catch {} };
const INTRO_EXAMPLE = ["바캉스", "산타", "성탄절"];
const HINT_MIN = SOLO_HINT_EVERY_MS / 60_000;

// ── 점수표 ──
let tableP = null;
function loadTable() {
  if (!tableP) tableP = Promise.all([
    loadWords(),
    fetch(new URL("./data/solo.bin", import.meta.url)).then(r => { if (!r.ok) throw new Error("점수표를 받지 못했어요"); return r.arrayBuffer(); }),
  ]).then(([{ core, words }, buf]) => {
    const raw = new Int16Array(buf);
    if (raw.length !== words.length) throw new Error("점수표 크기가 맞지 않아요");
    const index = new Map(words.map((w, i) => [w, i]));
    const has = w => index.has(w);
    const a = raw.indexOf(10000);
    const order = [];
    for (let i = 0; i < core; i++) if (i !== a) order.push(i);
    order.sort((x, y) => raw[y] - raw[x]);
    const sorted = Float32Array.from(order, i => raw[i] / 10000);
    const rank = new Int32Array(core);
    order.forEach((i, k) => { rank[i] = k + 1; });
    const rankOf = s => { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] > s) lo = m + 1; else hi = m; } return lo + 1; };
    const show = calibrate(sorted);
    const out = (w, x, r) => ({ w, s: show(x), r: r <= RANK_CUTOFF ? r : null });
    return {
      has, answer: words[a],
      at(r) { const i = order[r - 1]; return i == null ? null : { w: words[i], s: show(sorted[r - 1]), r }; },
      lookup(word) {
        const hit = resolve(word, has);
        if (!hit) return null;
        const i = index.get(hit.w);
        if (i === a) return { w: words[a], s: 100, r: 0 };
        if (i != null) { const x = raw[i] / 10000; return out(words[i], x, i < core ? rank[i] : rankOf(x)); }
        // 합성어: 두 단어 점수로 어림 (운영 화면은 벡터 합으로 계산)
        const [x1, x2] = hit.parts.map(p => raw[index.get(p)] / 10000);
        const x = Math.min(0.99, (x1 + x2) / 1.58);
        return out(hit.w, x, rankOf(x));
      },
    };
  });
  tableP.catch(() => { tableP = null; });
  return tableP;
}

const fmtTime = t => { const s = Math.round((t || 0) / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}시간 ${m}분` : `${m}분 ${s % 60}초`; };
const pad = n => String(n).padStart(2, "0");
// 행사 시각은 휴대폰 시간대와 상관없이 한국 시간으로 표시
const kst = iso => { const d = new Date(Date.parse(iso) + 9 * 3600_000); return { M: d.getUTCMonth() + 1, D: d.getUTCDate(), w: "일월화수목금토"[d.getUTCDay()], h: d.getUTCHours(), m: d.getUTCMinutes() }; };
const ampm = t => `${t.h < 12 ? "오전" : "오후"} ${t.h % 12 || 12}시${t.m ? ` ${t.m}분` : ""}`;
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export function mount(el, { db, fs, player, closed = false }) {
  loadStyle();
  const meRef = fs.doc(db, ...ROOM, "solo", player.id);
  let tbl = null, tblErr = null, me = null, loaded = false;
  let view = null;        // null(알아서) | "play" | "thanks" | "landing" | "intro"  (마감 뒤엔 null(마감 안내) | "thanks"(맞힌 사람) | "landing")
  let page = 0, pTries = [], pMsg = "", pShow = false;   // 설명 쪽 번호, 연습 기록
  const prac = similarPractice(PRACTICE, TOP_SIM_MIN, norm, resolve);
  let lastWord = null, msg = "", lastSent = 0, drawn = null, drawnKey = null;
  let fx = null, tick = null;
  const unsubs = [];

  el.innerHTML = `<div class="sp so" id="so"></div>`;
  const root = el.querySelector("#so");

  loadTable().then(t => { tbl = t; render(); }, e => { tblErr = e.message; render(); });
  let synced = false;
  syncClock(db, fs, player.id).finally(() => { synced = true; drawnKey = null; render(); });
  unsubs.push(fs.onSnapshot(meRef, s => {
    const d = s.exists() ? s.data() : null;
    // 내가 방금 쓴 것보다 오래된 값이 늦게 오면 무시
    if (!me || !d || (d.n || 0) >= (me.n || 0)) me = d;
    loaded = true; render();
  }));
  // 내 순위: 맞힌 사람 문서만 구독 (적은 추측 횟수 → 걸린 시간 순). 맞힌 사람이 생길 때만 읽기가 늘어남
  let solvers = [];
  unsubs.push(fs.onSnapshot(fs.query(fs.collection(db, ...ROOM, "solo"), fs.where("solvedAt", ">", 0)), s => {
    solvers = s.docs.map(d => ({ id: d.id, n: d.data().n, t: d.data().solvedMs ?? 0, at: d.data().solvedAt }));
    updateRank();
  }, e => console.warn("solo rank", e)));
  function myRank() {
    if (!solved()) return null;
    const all = solvers.some(x => x.id === player.id) ? solvers : [...solvers, { id: player.id, n: me.n, t: me.solvedMs ?? 0, at: me.solvedAt }];
    all.sort((a, b) => a.n - b.n || a.t - b.t || a.at - b.at);
    return { rank: all.findIndex(x => x.id === player.id) + 1, total: all.length };
  }
  function updateRank() {
    const r = myRank();
    root.querySelectorAll("[data-rank]").forEach(e => { e.innerHTML = r ? `현재 <b>${r.rank}위</b> <small>/ 맞힌 ${r.total}명</small>` : ""; });
  }
  tick = setInterval(() => {
    if (state() !== drawn) render();
    else { updateClock(); if (drawn === "play") renderHints(); }
  }, 250);

  const solved = () => me?.solvedAt != null;
  function state() {
    // 마감: 맞혔든 못 맞혔든 정답 공개 + 감사 메시지부터
    if (closed) return view === "landing" ? "landing" : view === "thanks" && solved() ? "thanks" : loaded ? "closed" : "wait";
    // 아직 한 번도 안 넣은 사람은 처음에 설명부터
    if (view == null && loaded && !introSeen(player.id) && !(me?.list || []).length) return "intro";
    if (!soloOpen()) return "pre";
    if (view) return view;
    return solved() ? "landing" : "play";
  }

  function render() {
    const st = state();
    const key = st === "play" ? `play:${!!tbl}:${loaded}:${!!tblErr}:${synced}` : st === "intro" ? `intro:${page}` : st;
    if (key === drawnKey && st === "play") { renderList(); return; }
    if (key === drawnKey && st !== "pre") return;
    if (drawn === "thanks" || drawn === "landing") stopFx();
    drawn = st; drawnKey = key;
    if (st === "wait") { root.innerHTML = `<div class="sp-center"><p class="muted">불러오는 중…</p></div>`; return; }
    if (st === "closed") return renderClosed();
    if (st === "intro") return renderIntro();
    if (st === "pre") return renderPre();
    if (st === "play") return renderPlay();
    if (st === "thanks") return renderThanks();
    return renderLanding();
  }

  // ── 설명 (참가자가 직접 넘김) ──
  function openIntro() { view = "intro"; page = 0; render(); }
  function closeIntro() { markIntro(player.id); view = null; page = 0; render(); }
  const openAt = kst(SOLO_OPEN_AT);
  const exRow = (w, x) => `<div class="sp-row ${x?.r === 0 ? "hit" : ""}"><span class="i"></span><span class="w">${esc(w)}</span><span class="s mono">${fmtSim(x?.s)}</span>
    <span class="r">${bar(x?.r ?? null, `intro:${w}`)}<small class="mono">${fmtRank(x?.r ?? null)}</small></span></div>`;
  const exHead = `<div class="sp-head"><span></span><span>단어</span><span class="s">유사도</span><span class="r">순위</span></div>`;
  const PAGES = [
    { t: "H2맨틀이 뭐예요?", e: "🌡️🔤🕵️", h: () => `<ul class="rules">
        <li>숨겨진 <b>정답 단어 하나</b>를 추리하는 게임이에요</li>
        <li>아무 단어나 넣으면 정답 단어와 <b>얼마나 가까운지</b> 알려 줘요</li>
        <li>라운드 없이 <b>단판</b>, 시간 제한 없음. ${openAt.M}월 ${openAt.D}일 ${ampm(openAt)}부터 편할 때 풀어요</li></ul>` },
    { t: "이렇게 나와요", e: "📊", h: () => `<p class="muted" style="margin:0">정답이 <b>?</b>일 때 예시</p>
        <div class="so-ex">${exHead}${INTRO_EXAMPLE.map(w => exRow(w, prac.lookup(w))).join("")}</div>
        <ul class="rules"><li><b>유사도</b>: 뜻이 가까울수록 높아요. 1위 단어가 90점쯤, 정답은 100</li>
        <li><b>순위</b>: 정답과 가장 가까운 단어가 1위. ${RANK_CUTOFF}위 밖이면 아직 멀어요</li></ul>` },
    { t: "직접 해 봐요 (연습)", e: "✍️", practice: true, h: () => {
        const rows = [...pTries].sort((a, b) => (a.r === 0 ? -1 : b.r === 0 ? 1 : (b.s ?? -1) - (a.s ?? -1)));
        const hit = pTries.some(x => x.r === 0);
        return `<p class="muted" style="margin:0">점수에 들어가지 않는 연습이에요. 겨울에 어울리는 단어부터 넣어 보세요.</p>
        <form id="soPForm" class="so-pform" autocomplete="off"><input class="field" id="soPText" maxlength="12" placeholder="연습 단어" enterkeyhint="send" autocapitalize="off" spellcheck="false" ${hit ? "disabled" : ""}>
        <button class="btn primary" type="submit" ${hit ? "disabled" : ""}>추측</button></form>
        <div class="sp-msg" role="status">${esc(pMsg)}</div>
        ${rows.length ? `<div class="so-ex">${exHead}${rows.map(x => exRow(x.w, x)).join("")}</div>` : ""}
        ${hit ? `<p class="sp-big ok" style="font-size:1.4rem">🎉 ${pTries.length}번 만에 정답!</p>`
          : pShow ? `<p style="margin:0">연습 정답은 <b style="color:var(--gold)">${esc(prac.word)}</b> 였어요</p>`
          : pTries.length >= 3 ? `<button class="btn" id="soPShow" type="button">연습 정답 보기</button>` : ""}`; } },
    { t: "막히면 힌트", e: "💡", h: () => `<ul class="rules">
        <li>첫 단어를 넣은 뒤 <b>${HINT_MIN}분</b>이 지나고 <b>${SOLO_HINT_EVERY_N}번</b> 넘게 추측할 때마다 힌트가 하나씩 열려요</li>
        <li>기다리기만 해서는 안 열려요. 시간과 횟수 둘 다 채워야 해요</li>
        <li>정답과 ${SOLO_HINTS.map(h => `<b>${h.rank}위</b>`).join(", ")} 단어를 차례로 보여 줘요</li>
        <li>그 단어를 이미 넣었다면 바로 위 순위의 다른 단어를 보여 줘요</li>
        <li>목록에 없는 단어, 이미 넣은 단어, 힌트 단어는 횟수에 안 들어가요</li></ul>` },
    { t: "정답은 비밀로!", e: "🤫", h: () => `<ul class="rules">
        <li><b>개인전</b>이에요. 정답이나 가까운 단어를 알려 주면 <b>내 수상 기회가 줄어요</b></li>
        <li>맞힌 뒤에도 비밀을 지켜 주세요</li></ul>` },
    { t: "우승은?", e: "🏆", h: () => `<ul class="rules">
        <li><b>가장 적은 횟수</b>로 맞힌 사람이 우승</li>
        <li>횟수가 같으면 첫 추측부터 맞힐 때까지 <b>더 빨리</b> 맞힌 사람</li>
        <li>송년회가 시작되면 마감돼요</li></ul>` },
  ];
  function renderIntro() {
    const n = PAGES.length, i = Math.min(page, n - 1), pg = PAGES[i], last = i === n - 1;
    root.innerHTML = `<div class="so-intro">
      <div class="so-dots" aria-label="${i + 1}/${n}쪽">${PAGES.map((_, k) => `<i class="${k === i ? "on" : k < i ? "done" : ""}"></i>`).join("")}</div>
      <div class="so-page" id="soPage">
        <div class="emoji so-pe" aria-hidden="true">${pg.e}</div>
        <h2 class="so-pt">${esc(pg.t)}</h2>
        ${pg.h()}
      </div>
      <div class="so-nav">
        <button class="btn" id="soPrev" type="button" ${i === 0 ? "disabled" : ""}>‹ 이전</button>
        <span class="muted mono">${i + 1} / ${n}</span>
        <button class="btn primary" id="soNextP" type="button">${last ? (soloOpen() ? "시작하기 ›" : "확인 ›") : "다음 ›"}</button>
      </div>
      ${last ? "" : `<button class="so-skip" id="soSkip" type="button">설명 건너뛰기</button>`}
    </div>`;
    const go = d => { const k = page + d; if (k < 0) return; if (k >= n) return closeIntro(); page = k; render(); };
    root.querySelector("#soPrev").onclick = () => go(-1);
    root.querySelector("#soNextP").onclick = () => go(1);
    root.querySelector("#soSkip")?.addEventListener("click", closeIntro);
    // 옆으로 밀어서 넘기기
    const box = root.querySelector("#soPage");
    let sx = null, sy = null;
    box.addEventListener("touchstart", e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    box.addEventListener("touchend", e => {
      if (sx == null) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && !(e.target.closest && e.target.closest("input"))) go(dx < 0 ? 1 : -1);
    });
    const f = root.querySelector("#soPForm");
    if (f) {
      const inp = root.querySelector("#soPText");
      f.onsubmit = ev => {
        ev.preventDefault();
        const typed = norm(inp.value); if (!typed) return;
        const x = prac.lookup(typed);
        if (!x) { pMsg = "다른 단어를 넣어 보세요"; }
        else if (pTries.some(y => y.w === x.w)) pMsg = `"${x.w}"는 이미 넣었어요`;
        else { pTries.push(x); pMsg = x.r == null ? `"${x.w}"는 ${RANK_CUTOFF}위 밖이에요. 멀어요!` : ""; }
        drawnKey = null; render();
        root.querySelector("#soPText")?.focus();
      };
      root.querySelector("#soPShow")?.addEventListener("click", () => { pShow = true; drawnKey = null; render(); });
    }
  }

  // ── 열리기 전 ──
  function renderPre() {
    const open = kst(SOLO_OPEN_AT);
    root.innerHTML = `<div class="sp-center">
      <div class="emoji" style="font-size:3rem" aria-hidden="true">🌡️🔤🕵️</div>
      <p class="sp-big">H2맨틀</p>
      <p style="margin:0">${open.M}월 ${open.D}일 (${open.w}) ${ampm(open)}에 열려요</p>
      <div class="so-clock" id="soClock" aria-live="off"></div>
      <ul class="rules">
        <li>진행자 없이 각자 편할 때 풀면 돼요</li>
        <li>정답 단어 하나를 맞히는 게임이에요. 아무 단어나 넣으면 얼마나 가까운지 <b>유사도</b>와 <b>순위</b>가 나와요</li>
        <li><b>적은 횟수</b>로 맞힐수록 높은 순위예요. 시간 제한은 없어요</li>
        <li>첫 단어부터 ${HINT_MIN}분·${SOLO_HINT_EVERY_N}번마다 ${SOLO_HINTS.map(h => h.rank).join(", ")}위 단어를 힌트로 보여 줘요 (시간과 횟수 둘 다 채워야 열려요)</li>
        <li>개인전이에요. 정답은 <b>비밀</b>로! 알려 주면 내 수상 기회가 줄어요 🤫</li>
        <li>진행자가 다른 게임을 시작하면 화면이 자동으로 바뀝니다</li>
      </ul>
      <button class="btn" id="soIntro" type="button">📖 설명 다시 보기 · 연습</button></div>`;
    root.querySelector("#soIntro").onclick = openIntro;
    updateClock();
  }

  // ── 게임 ──
  function renderPlay() {
    const ready = tbl && loaded && synced;
    root.innerHTML = `
      <div class="sp-meta"><span class="pill">H2맨틀 · 자율 참여</span><button class="so-dday" id="soIntro" type="button">📖 설명</button><button class="so-dday" id="soDday" type="button" aria-label="송년회 카운트다운 보기"></button></div>
      <ul class="rules so-rules"><li>정답 단어를 맞혀 보세요. <b>적은 횟수</b>로 맞힐수록 높은 순위</li><li>유사도가 높은 단어를 따라가세요 (1위 단어가 90점쯤)</li><li>정답은 비밀로! 🤫</li></ul>
      <div class="sp-hints" id="soHints"></div>
      <form id="spForm" autocomplete="off">
        <input class="field" id="spText" maxlength="12" placeholder="${ready ? "단어를 넣어 보세요" : tblErr ? "점수표를 못 받았어요. 새로고침해 주세요" : "불러오는 중…"}" enterkeyhint="send" autocapitalize="off" spellcheck="false" ${ready ? "" : "disabled"}>
        <button class="btn primary" id="spBtn" type="submit" ${ready ? "" : "disabled"}>추측</button>
      </form>
      <div class="sp-msg" id="spMsg" role="status">${esc(msg)}</div>
      <div class="sp-last" id="spLast"></div>
      <div class="sp-sub" id="soCount"></div>
      <div class="sp-head"><span>#</span><span>단어</span><span class="s">단어 유사도</span><span class="r">순위</span></div>
      <div class="sp-list" id="spList"></div>`;
    root.querySelector("#spForm").onsubmit = submit;
    root.querySelector("#soDday").onclick = () => { view = "landing"; render(); };
    root.querySelector("#soIntro").onclick = openIntro;
    renderList(); updateClock();
  }

  async function submit(e) {
    e.preventDefault();
    const input = root.querySelector("#spText");
    const typed = norm(input.value);
    const say = t => { msg = t; const m = root.querySelector("#spMsg"); if (m) m.textContent = t; };
    if (!typed || !tbl || solved()) return;
    const x = tbl.lookup(typed);
    if (!x) { input.value = ""; return say(`"${typed}"는 단어 목록에 없어요. 다른 단어를 넣어 주세요 (횟수에 안 들어가요)`); }
    const list = me?.list || [];
    if (list.some(y => y.w === x.w)) { lastWord = x.w; input.value = ""; renderList(); return say(`"${x.w}"는 이미 넣은 단어예요`); }
    if (hintWords().some(h => h.w === x.w)) { input.value = ""; return say(`"${x.w}"는 힌트로 받은 단어예요 (횟수에 안 들어가요)`); }
    if (lastSent + MIN_GAP_MS > Date.now()) return say("조금만 천천히 넣어 주세요");
    lastSent = Date.now();
    const t = now();
    const next = {
      nick: player.nick, list: [...list, x], n: list.length + 1,
      firstAt: me?.firstAt ?? t, solvedAt: null, solvedMs: null,
      best: !me?.best || x.s > me.best.s ? x : me.best,
    };
    if (x.r === 0) { next.solvedAt = t; next.solvedMs = t - next.firstAt; next.best = me?.best || null; }
    const prev = me;
    me = next; lastWord = x.w; input.value = "";
    say(x.r === 0 ? "" : x.w !== typed ? `"${typed}" → "${x.w}"(으)로 넣었어요` : "");
    if (x.r === 0) { view = "thanks"; render(); } else renderList();
    try { await fs.setDoc(meRef, next); }
    catch (err) {
      console.error(err);
      if (x.r !== 0) { me = prev; input.value = typed; say("저장하지 못했어요. 다시 눌러 주세요."); renderList(); }
      else setTimeout(() => fs.setDoc(meRef, next).catch(console.error), 2000);
    } finally { input.focus?.(); }
  }

  // 첫 추측부터 시간이 지나면 열리는 힌트. 기록에 따로 남기지 않고 firstAt과 지금 시각으로 매번 계산.
  // 그 순위 단어를 이미 넣었으면 바로 위 순위에서 아직 안 넣은 단어로 대체. 공개된 힌트 단어는 추측으로 못 넣게 막으므로
  // 나중에 단어를 더 넣어도 이미 열린 힌트 단어는 바뀌지 않음.
  function hintWords() {
    if (!tbl || me?.firstAt == null) return [];
    const el = (solved() ? me.solvedAt : now()) - me.firstAt;
    const guessed = new Set((me.list || []).map(x => x.w)), used = new Set();
    const n = (me.list || []).length;
    const out = [];
    for (const h of SOLO_HINTS) {
      if (el < h.afterMs || n < h.minN) break;
      for (let r = h.rank; r >= 1; r--) {
        const x = tbl.at(r);
        if (x && !guessed.has(x.w) && !used.has(x.w)) { used.add(x.w); out.push({ ...x, want: h.rank }); break; }
      }
    }
    return out;
  }
  let hintsKey = "";
  function renderHints() {
    const box = root.querySelector("#soHints"); if (!box || !tbl) return;
    const open = hintWords();
    const next = SOLO_HINTS[open.length];
    const n = (me?.list || []).length;
    const left = next && me?.firstAt != null ? Math.max(0, Math.ceil((me.firstAt + next.afterMs - now()) / 1000)) : null;
    const need = [left ? `${Math.floor(left / 60)}:${pad(left % 60)} 뒤` : "", next && n < next.minN ? `${next.minN - n}번 더 추측하면` : ""].filter(Boolean).join(", ");
    const tail = !next || solved() ? ""
      : left == null ? `첫 단어부터 ${HINT_MIN}분·${SOLO_HINT_EVERY_N}번마다 힌트가 열려요`
      : `${need} ${next.rank}위 힌트`;
    const key = open.map(h => h.w).join() + "|" + tail;
    if (key === hintsKey && box.childElementCount + box.textContent.length) return;
    hintsKey = key;
    box.innerHTML = open.map(h => `<span class="${hintFlash(h)}"><small>💡 ${h.want}위 힌트${h.r !== h.want ? ` → ${h.r}위` : ""}</small> ${esc(h.w)}</span>`).join("")
      + (tail ? `<small class="muted so-next-hint">${tail}</small>` : "");
  }

  function rowHtml(x, i, cls = "") {
    return `<div class="sp-row ${x.r === 0 ? "hit" : ""} ${cls}"><span class="i mono">${i ?? ""}</span><span class="w">${esc(x.w)}</span><span class="s mono">${fmtSim(x.s)}</span>
      <span class="r">${bar(x.r, `solo:${x.w}`)}<small class="mono">${fmtRank(x.r)}</small></span></div>`;
  }
  function renderList() {
    const box = root.querySelector("#spList"); if (!box) return;
    const list = (me?.list || []).map((x, i) => ({ ...x, i: i + 1 }));
    const last = list.find(x => x.w === lastWord);
    root.querySelector("#spLast").innerHTML = last ? `<div class="muted" style="font-size:.85rem">방금 넣은 단어</div>${rowHtml(last, last.i, "latest")}` : "";
    root.querySelector("#soCount").textContent = list.length ? `내 추측 ${list.length}번` : "";
    hintsKey = ""; renderHints();
    const rows = [...list].sort((a, b) => b.s - a.s);
    box.innerHTML = rows.length ? rows.map(x => rowHtml(x, x.i)).join("")
      : `<p class="muted" style="text-align:center">아직 추측이 없어요. 아무 단어나 시작해 보세요!</p>`;
  }

  // ── 정답: 감사 메시지 ──
  function renderThanks() {
    // 글자마다 차례로 등장. [정답]은 앞 글자가 다 나온 뒤 잠깐 쉬었다가 크게 찍히듯 등장 (불꽃도 그때 한 번 더)
    let d = 0.9, keyAt = null;
    const ch = c => { const h = `<i style="--d:${d.toFixed(2)}s">${c === " " ? "&nbsp;" : esc(c)}</i>`; d += 0.07; return h; };
    const lines = THANKS.map((t, li) => {
      const m = t.match(/^(.*)\[(.+)\](.*)$/);
      if (!m) return `<span class="so-line l${li}">${[...t].map(ch).join("")}</span>`;
      const pre = [...m[1]].map(ch).join("");
      d += 0.35; keyAt = d;
      const key = `<span class="so-key" style="--d:${d.toFixed(2)}s"><span class="so-key-w">${esc(m[2])}</span><span class="so-key-glow" aria-hidden="true"></span></span>`;
      d += 0.9;
      return `<span class="so-line key">${pre}${key}${[...m[3]].map(ch).join("")}</span>`;
    }).join("");
    const done = d;
    // 마감 뒤 못 맞힌 사람: 정답 공개 + 내 기록
    const ok = solved();
    const badge = ok ? `🎉 정답! <b>${esc(me?.list?.at(-1)?.w || tbl?.answer || "")}</b>` : `⏰ H2맨틀 마감 · 정답 공개`;
    const best = me?.best;
    const stat = ok ? `<span class="so-rank" data-rank></span><span class="muted">${me?.n || 0}번 만에 · ${fmtTime(me?.solvedMs)}</span>`
      : me?.n ? `<span class="muted">${me.n}번 도전${best ? ` · 가장 가까웠던 단어 <b>${esc(best.w)}</b> (${fmtRank(best.r)})` : ""}</span>`
      : `<span class="muted">함께해 주셔서 고마워요</span>`;
    root.innerHTML = `<div class="so-fx so-thanks" role="dialog" aria-label="${ok ? "정답" : "정답 공개"}">
      <canvas class="so-canvas"></canvas>
      <div class="so-ring" aria-hidden="true"></div><div class="so-ring r2" aria-hidden="true"></div>
      <div class="so-inner">
        <div class="so-badge">${badge}</div>
        <h1 class="so-msg" aria-label="${esc(THANKS.join(" ").replace(/[[\]]/g, ""))}">${lines}<span class="so-shine" style="--d:${done.toFixed(2)}s" aria-hidden="true"></span></h1>
        <p class="so-stat" style="--d:${(done + 0.4).toFixed(2)}s">${stat}</p>
        <button class="btn primary so-next" style="--d:${(done + 0.9).toFixed(2)}s" id="soNext">다음 ›</button>
      </div></div>`;
    root.querySelector("#soNext").onclick = () => { view = "landing"; render(); };
    startFx(root.querySelector(".so-canvas"), "burst", keyAt);
    updateRank();
  }

  // ── 마감 (송년회 시작): 정답 단어와 내 기록. 우승자는 운영 화면에서 발표 ──
  function renderClosed() {
    const answer = tbl?.answer || (THANKS.join("").match(/\[(.+)\]/) || [])[1] || "";
    const best = me?.best;
    root.innerHTML = `<div class="sp-center so-closed">
      <div class="emoji" style="font-size:3rem" aria-hidden="true">⏰</div>
      <p class="sp-big">H2맨틀 마감</p>
      <p style="margin:0">정답 단어는 <b style="color:var(--gold);font-size:1.8rem">${esc(answer)}</b></p>
      ${solved() ? `<p style="margin:0">🎉 ${me.n}번 만에 맞혔어요</p>`
        : me?.n ? `<p class="muted" style="margin:0">${me.n}번 도전${best ? ` · 가장 가까웠던 단어 <b>${esc(best.w)}</b> (${fmtRank(best.r)})` : ""}</p>` : ""}
      <p class="muted" style="margin:0">🏆 우승자는 큰 화면에서 발표해요</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
        ${solved() ? `<button class="btn" id="soAgain">감사 메시지 다시 보기</button>` : ""}
        <button class="btn" id="soDday2">🥂 송년회 안내</button>
      </div></div>`;
    root.querySelector("#soAgain")?.addEventListener("click", () => { view = "thanks"; render(); });
    root.querySelector("#soDday2").onclick = () => { view = "landing"; render(); };
  }

  // ── 송년회 카운트다운 ──
  function renderLanding() {
    const at = kst(PARTY_AT);
    const [eb, ...rest] = PARTY_TITLE.split(" ");
    root.innerHTML = `<div class="so-fx so-landing">
      <canvas class="so-canvas"></canvas>
      <div class="so-inner">
        <div class="so-eyebrow">${esc(eb)} <b>${esc(rest.slice(0, -1).join(" "))}</b></div>
        <h1 class="so-title"><span class="t1">${esc(rest.at(-1))}</span><span class="t2">커밍-쑨</span></h1>
        <p class="so-when">${at.M}월 ${at.D}일 (${at.w}) ${ampm(at)}</p>
        <div class="so-cd" id="soCd" aria-live="off"></div>
        <p class="so-tag" id="soTag">올해의 마지막 축제가 곧 시작됩니다 🥂</p>
        <dl class="so-info">${PARTY_INFO.map(x => `<div><dt><span class="emoji" aria-hidden="true">${x.icon}</span> ${esc(x.label)}</dt>
          <dd>${esc(x.text)}${x.swatches ? `<span class="so-sw" aria-hidden="true">${x.swatches.map(c => `<i style="background:${c}"></i>`).join("")}</span>` : ""}</dd></div>`).join("")}</dl>
        <div class="so-foot">
          ${solved() ? `<span class="pill so-rankpill">H2맨틀 정답 ✓ · <span data-rank></span></span><button class="btn" id="soAgain">감사 메시지 다시 보기</button>`
            : closed ? `<span class="pill">H2맨틀 마감</span><button class="btn" id="soAgain">마감 안내 다시 보기</button>`
            : `<button class="btn primary" id="soBack">H2맨틀 계속하기</button>`}
        </div>
      </div></div>`;
    root.querySelector("#soAgain")?.addEventListener("click", () => { view = closed ? null : "thanks"; render(); });
    root.querySelector("#soBack")?.addEventListener("click", () => { view = "play"; render(); });
    startFx(root.querySelector(".so-canvas"), "snow");
    updateClock(); updateRank();
  }

  let lastCd = "";
  function updateClock() {
    const left = Date.parse(drawn === "pre" ? SOLO_OPEN_AT : PARTY_AT) - now();
    const s = Math.max(0, Math.floor(left / 1000));
    const d = Math.floor(s / 86400), hh = Math.floor(s / 3600) % 24, mm = Math.floor(s / 60) % 60, ss = s % 60;
    const c = root.querySelector("#soClock");
    if (c) c.textContent = `${d ? `${d}일 ` : ""}${pad(hh)}:${pad(mm)}:${pad(ss)}`;
    const dd = root.querySelector("#soDday");
    if (dd) {
      const p = Math.max(0, Date.parse(PARTY_AT) - now());
      const ps = Math.floor(p / 1000);
      dd.innerHTML = p ? `🥂 송년회까지 <b class="mono">${Math.floor(ps / 86400) ? `D-${Math.ceil(ps / 86400)}` : `${pad(Math.floor(ps / 3600))}:${pad(Math.floor(ps / 60) % 60)}:${pad(ps % 60)}`}</b>` : "🥂 송년회 시작!";
    }
    const cd = root.querySelector("#soCd");
    if (cd) {
      const key = `${d}:${hh}:${mm}:${ss}`;
      if (key === lastCd && cd.childElementCount) return;
      lastCd = key;
      if (!s) {
        cd.innerHTML = `<div class="so-now">지금 시작합니다!</div>`;
        root.querySelector("#soTag").textContent = "모두 자리에 모여 주세요 🎉";
        return;
      }
      const cell = (v, u, cls = "") => `<div class="so-cell ${cls}"><b class="mono">${v}</b><small>${u}</small></div>`;
      cd.innerHTML = cell(d, "일") + cell(pad(hh), "시간") + cell(pad(mm), "분") + cell(pad(ss), "초", "tick");
    }
  }

  // ── 모션그래픽: 금빛 불꽃(burst)·떠오르는 빛가루 / 눈(snow) ──
  function startFx(canvas, mode, keyAt) {
    stopFx();
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(2, devicePixelRatio || 1);
    let W = 0, H = 0;
    const size = () => { W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size(); addEventListener("resize", size);
    const calm = reduceMotion();
    const golds = ["#f2c14e", "#ffd97a", "#fff1c1", "#e0483c", "#ffb35c"];
    const P = [];
    const rnd = (a, b) => a + Math.random() * (b - a);
    const spark = (x, y, sp) => { const a = rnd(0, Math.PI * 2), v = rnd(sp * .3, sp); P.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 1, life: rnd(60, 120), age: 0, r: rnd(1.2, 3), c: golds[Math.random() * golds.length | 0], k: "spark" }); };
    const mote = () => P.push({ x: rnd(0, W), y: H + 10, vx: rnd(-.2, .2), vy: rnd(-1.1, -.4), life: rnd(240, 420), age: 0, r: rnd(1, 3.4), c: golds[Math.random() * 3 | 0], k: "mote", ph: rnd(0, 6) });
    const flake = (y) => P.push({ x: rnd(0, W), y: y ?? -10, vx: rnd(-.3, .3), vy: rnd(.4, 1.3), life: 1e9, age: 0, r: rnd(1, 3.2), c: "#ffffff", k: "snow", ph: rnd(0, 6) });
    const stars = Array.from({ length: 60 }, () => ({ x: Math.random(), y: Math.random() * .7, r: rnd(.4, 1.4), ph: rnd(0, 6) }));
    let frame = 0, raf = 0;
    const keyFrame = keyAt ? Math.round((keyAt + 0.25) * 60) : 0;   // 정답 글자가 찍히는 순간
    if (mode === "burst" && !calm) { for (let i = 0; i < 160; i++) spark(W / 2, H * .42, 9); }
    if (mode === "snow") for (let i = 0; i < (calm ? 40 : 90); i++) flake(rnd(0, H));
    const loop = () => {
      frame++;
      ctx.clearRect(0, 0, W, H);
      if (mode === "snow") {
        for (const s of stars) { ctx.globalAlpha = .25 + .35 * Math.sin(frame / 40 + s.ph) ** 2; ctx.fillStyle = "#fff1c1"; ctx.beginPath(); ctx.arc(s.x * W, s.y * H, s.r, 0, 7); ctx.fill(); }
      } else {
        if (!calm && frame === 40) for (let i = 0; i < 90; i++) spark(rnd(W * .2, W * .8), rnd(H * .2, H * .5), 7);
        if (!calm && keyFrame && frame === keyFrame) {
          const k = canvas.parentElement.querySelector(".so-key-w")?.getBoundingClientRect(), c = canvas.getBoundingClientRect();
          const x = k ? k.left + k.width / 2 - c.left : W / 2, y = k ? k.top + k.height / 2 - c.top : H / 2;
          for (let i = 0; i < 200; i++) spark(x, y, 11);
        }
        if (frame % (calm ? 12 : 4) === 0) mote();
      }
      ctx.globalCompositeOperation = "lighter";
      for (let i = P.length - 1; i >= 0; i--) {
        const p = P[i]; p.age++;
        if (p.k === "spark") { p.vx *= .97; p.vy = p.vy * .97 + .09; }
        if (p.k !== "spark") p.x += Math.sin((frame + p.ph * 50) / 50) * .3;
        if (!calm || p.k !== "snow") { p.x += p.vx; p.y += p.vy; } else { p.y += p.vy * .4; }
        if (p.k === "snow" && p.y > H + 10) { p.y = -10; p.x = rnd(0, W); }
        const t = p.age / p.life;
        if (t >= 1 || (p.k === "mote" && p.y < -10)) { P.splice(i, 1); continue; }
        const al = p.k === "spark" ? 1 - t : p.k === "mote" ? Math.sin(Math.PI * t) * .8 : .75;
        ctx.globalAlpha = al;
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3);
        g.addColorStop(0, p.c); g.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 3, 0, 7); ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    fx = () => { cancelAnimationFrame(raf); removeEventListener("resize", size); };
  }
  function stopFx() { if (fx) { fx(); fx = null; } }

  return () => { unsubs.forEach(u => u()); clearInterval(tick); stopFx(); };
}
