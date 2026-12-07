// 게임별 단계형 설명(사전 라운드) 내용.
// 규칙 숫자는 각 게임 파일의 상수를 그대로 읽어서, 게임 규칙을 바꾸면 설명도 같이 바뀝니다.
// 게임 파일을 못 읽어도 설명은 뜨도록 기본값을 둡니다.
//
// 단계 모양: { title, big(live) → 큰 화면 HTML, phone → 휴대폰 HTML, practice? }
//   practice = { id, phase: "play" | "hint" | "reveal" }  같은 id 끼리는 휴대폰 입력이 이어집니다.
//   live = { docs: [연습 기록] }  연습 기록은 rooms/tutorial/practice/{pid} (tutorial.js 참고)
import { GAMES } from "../games.js";

export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const load = p => import(p).catch(e => { console.warn("tutorial: 규칙을 못 읽음", p, e); return {}; });
const sec = ms => Math.round(ms / 1000);
const li = arr => `<ul class="rules tu-rules">${arr.map(t => `<li>${t}</li>`).join("")}</ul>`;
const big = (e, cls = "") => `<div class="tu-emoji ${cls}" aria-hidden="true">${e}</div>`;

export async function loadTutorial(gameId) {
  const g = GAMES.find(x => x.id === gameId) || { id: gameId, title: gameId, emoji: "🎲" };
  const make = { similar: similarSteps, emoji: emojiSteps, invest: investSteps }[gameId];
  const steps = make ? await make(g) : [];
  if (!steps.some(s => s.waiting)) steps.push({
    // 마지막 쪽: 게임 시작 전 대기실. 입장한 사람이 실시간으로 보이고, 운영자가 넘기면 게임 시작 화면으로
    title: "곧 시작합니다!", waiting: true,
    big: live => `<p class="tu-lead">연습은 점수에 들어가지 않아요. 이제 진짜 <b>${esc(g.title)}</b>!</p>
      <div class="tu-count"><b class="mono">${live.players.length}</b><span class="muted">명 참가</span></div>
      ${live.players.length ? `<div class="tu-chips">${live.players.map(p => `<span>${esc(p.nick)}</span>`).join("")}</div>` : `<p class="muted">아직 입장한 사람이 없어요. QR로 입장해 주세요.</p>`}`,
    phone: `<p class="tu-lead">입장 완료! 진행자가 시작하면 바로 게임이 열려요.</p>`,
  });
  return { id: g.id, title: g.title, emoji: g.emoji, steps };
}

// 연습 기록 중 이 게임 것만, 먼저 낸 순서로
const byAt = docs => [...docs].sort((a, b) => (a.at || 0) - (b.at || 0));
const chips = (names, max = 24) => names.length
  ? `<div class="tu-chips">${names.slice(0, max).map(n => `<span>${esc(n)}</span>`).join("")}${names.length > max ? `<span>+${names.length - max}</span>` : ""}</div>`
  : "";

// ───────────────────────── H2맨틀 ─────────────────────────
async function similarSteps(g) {
  const C = await load("../../games/similar/common.js");
  const P = await import("./similar-practice.js");
  const S = await load("../../games/similar/practice.js");
  const ROUNDS = C.ROUNDS ?? 3, MIN = sec(C.DURATION_MS ?? 300000) / 60, CUT = C.RANK_CUTOFF ?? 1000;
  const HINTS = C.HINT_RANKS ?? [100, 30, 10], TOP = C.TOP_SIM_MIN ?? 0.8;
  const solve = C.solvePoints || (o => Math.max(50, 100 - 2 * o));
  const near = C.nearPoints || (b => (b <= 10 ? 30 : b <= 100 ? 20 : b <= 1000 ? 10 : 0));
  const p = similarPractice(P, TOP, C.norm, C.resolve);
  const SH = C.SOLO_HINTS || [500, 100, 30, 10].map((rank, i) => ({ afterMs: (i + 1) * 60_000, minN: (i + 1) * 10, rank }));
  const openText = (() => { const d = new Date(Date.parse(C.SOLO_OPEN_AT || "2026-12-08T09:00:00+09:00") + 9 * 3600_000); const h = d.getUTCHours(); return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 ${h < 12 ? "오전" : "오후"} ${h % 12 || 12}시`; })();
  const row = (w, x) => similarRow(w, x, CUT);
  const table = rows => `<table class="tu-table"><thead><tr><th>추측</th><th>유사도</th><th>순위</th><th></th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  const ex = ["바캉스", "산타", "성탄절"].map(w => row(esc(w), p.lookup(w)));

  return [
    // AG 2026-11-29: 라운드 없는 단판, 시간 제한 없음, 각자 휴대폰으로 자율 참여
    { title: `${g.title}`, big: () => `${big(g.emoji)}<p class="tu-lead">정답 단어 하나를 <b>추리</b>하는 게임이에요.</p>${li(["라운드 없이 <b>단판</b>, 시간 제한 없음", `${openText}부터 각자 휴대폰으로 편할 때 풀어요`, "단어를 넣을 때마다 정답 단어와 얼마나 가까운지 알려 줘요"])}`,
      phone: li(["라운드 없이 단판, 시간 제한 없음", "정답 단어를 추리해서 맞히세요"]) },
    { title: "단어를 넣으면 이렇게 나와요", big: () => `<p class="tu-lead">정답 단어가 <b>?</b>일 때 예시</p>${table(ex)}${li(["<b>유사도</b>: 뜻이 가까울수록 높아요. 100이면 정답", `<b>순위</b>: 정답 단어와 가장 가까운 단어가 1위. ${CUT}위 밖이면 멀어요`, "<b>적은 횟수</b>로 맞힐수록 좋아요"])}`,
      phone: table(ex) + li(["유사도가 높을수록, 순위가 1에 가까울수록 정답에 가까워요"]) },
    { title: "정답은 비밀로! 🤫", big: () => `${big("🤫")}${li(["<b>개인전</b>이에요. 정답이나 가까운 단어를 알려 주면 <b>내 수상 기회가 줄어요</b>", "맞혀도 비밀을 지켜 주세요", `막히면 힌트: 첫 단어부터 <b>1분</b>이 지나고 <b>10번</b> 넘게 추측할 때마다 ${SH.map(h => `<b>${h.rank}위</b>`).join(", ")} 단어를 차례로 보여 줘요`])}`,
      phone: li(["개인전이라 정답은 비밀로!", `1분·10번마다 ${SH.map(h => h.rank).join("·")}위 힌트`]) },
    { title: "행운번호 추첨", big: () => `${big("🍀")}${li(["정답을 맞히면 그때까지의 <b>시도 횟수</b>가 <b>행운번호</b>", "송년회가 시작되면 <b>10~100</b> 사이 번호를 추첨, 같은 번호가 없으면 가장 가까운 번호", "여럿이면 더 일찍 맞힌 사람이 우승", "못 맞히면 행운번호가 없어요"])}`,
      phone: li(["맞히면 시도 횟수가 행운번호", "10~100 추첨, 가장 가까운 번호 → 더 일찍 맞힌 사람"]) },
    { title: "연습 라운드", practice: { id: "similar", phase: "play" },
      // 본 게임과 같은 화면 (games/similar/practice.js). 운영자 화면이 연습 기록을 모아 휴대폰용 모두의 추측을 씀
      big: live => (S.practiceBig ? S.practiceBig(live.docs) : similarBoard(live.docs, row, table)),
      sync: (docs, ctx) => S.syncPracticeFeed && S.syncPracticeFeed(docs, ctx),
      phone: "" },
    { title: "연습 정답 공개", practice: { id: "similar", phase: "reveal" },
      big: live => { const solved = byAt(live.docs.filter(d => d.solved)).map(d => d.nick);
        return `<p class="tu-answer">${esc(P.WORD)}</p>${solved.length ? `<p class="tu-lead">맞힌 사람 ${solved.length}명</p>${chips(solved)}` : ""}<p class="muted" style="margin:6px 0">가장 가까운 단어</p>${table(p.top(8).map(x => row(esc(x.w), x)))}`; },
      phone: "" },
    { // 마지막 쪽: 지금까지 참가한 사람 수와 맞힌 사람 수만 (순위·이름은 숨김, AG 2026-11-29)
      title: "지금까지 H2맨틀", waiting: true,
      big: live => {
        const solo = live.solo || [];
        const ok = solo.filter(p => p.solvedAt != null).length;
        return `<div class="tu-stats"><div class="tu-count"><b class="mono">${solo.length}</b><span class="muted">명 참가</span></div>
          <div class="tu-count"><b class="mono">${ok}</b><span class="muted">명 정답</span></div></div>`;
      },
      phone: `<p class="tu-lead">정답은 비밀로! 🤫 지금 바로 휴대폰에서 풀 수 있어요.</p>` },
  ];
}

// 유사도 표 한 줄. w 는 이미 HTML 로 만든 글자(이름 표시용)일 수 있어 호출하는 쪽에서 esc 합니다.
export function similarRow(w, x, CUT = 1000) {
  const r = x?.r;
  const heat = r === 0 ? 1 : r == null ? 0 : Math.max(.04, 1 - Math.log10(r) / 3);
  return `<tr class="${r === 0 ? "hit" : ""}"><td>${w}</td><td class="mono">${x?.s != null ? x.s.toFixed(2) : "-"}</td><td class="mono">${r === 0 ? "정답" : r == null ? `${CUT}위 밖` : r + "위"}</td><td><i class="tu-heat" style="--h:${heat}"></i></td></tr>`;
}
export function similarPractice(P, TOP, norm, resolve) {
  const n = norm || (s => String(s ?? "").normalize("NFC").replace(/[^가-힣a-zA-Z0-9]/g, ""));
  const top = P.NEAR[0]?.[1] || 1;
  const boost = top > 0 && top < TOP ? TOP / top : 1;
  const map = new Map(P.NEAR.map(([w, s], i) => [w, { w, s: Math.min(99.99, Math.round(s * boost * 10000) / 100), r: i + 1 }]));
  const has = w => w === P.WORD || map.has(w);
  return {
    word: P.WORD,
    // 정답이면 {r: 0}, 표에 있으면 {w, s, r}, 없으면 {w, r: null}
    lookup(raw) {
      let w = n(raw);
      if (!w) return null;
      if (!has(w) && resolve) { const hit = resolve(raw, has); if (hit && !hit.parts) w = hit.w; }
      if (w === P.WORD) return { w, s: 100, r: 0 };
      return map.get(w) || { w, s: null, r: null };
    },
    top: k => P.NEAR.slice(0, k).map(([w]) => map.get(w)),
  };
}
function similarBoard(docs, row, table) {
  // 각자 가장 가까웠던 추측들을 모아 가까운 순으로
  const all = [];
  docs.forEach(d => (d.best || []).forEach(x => all.push({ ...x, nick: d.nick })));
  const seen = new Set();
  const rows = all.filter(x => x.r > 0).sort((a, b) => a.r - b.r).filter(x => !seen.has(x.w) && seen.add(x.w)).slice(0, 8);
  const solved = byAt(docs.filter(d => d.solved)).map(d => d.nick);
  const tries = docs.reduce((s, d) => s + (d.tries || 0), 0);
  return `<div class="tu-live"><span class="pill">참여 ${docs.length}명</span><span class="pill">추측 ${tries}번</span><span class="pill good">맞힘 ${solved.length}명</span></div>
    ${rows.length ? table(rows.map(x => row(`${esc(x.w)} <small class="muted">${esc(x.nick)}</small>`, x))) : `<p class="muted">아직 추측이 없어요. 휴대폰에 아무 단어나 넣어 보세요.</p>`}
    ${solved.length ? `<p class="muted" style="margin:8px 0 4px">맞힌 사람 (정답은 비밀!)</p>${chips(solved)}` : ""}`;
}

// ───────────────────────── 이모지 ─────────────────────────
// 연습 문제는 본 게임 문제와 겹치지 않게 따로 둡니다.
// 연습 문제: 유행어 "이거 제 이모지야". 정답 공개 때 원본 영상 썸네일을 보여 줍니다(못 불러오면 기본 썸네일, 그것도 안 되면 사진 없이).
export const EMOJI_PRACTICE = { t: "유행어", e: ["👉", "🙋", "😀😎👽"], a: "이거 제 이모지야",
  alt: ["이거 제 이모지야👽", "이거 내 이모지야", "이거 제 이모지에요", "이거 제 이모지예요", "이게 제 이모지야"],
  d: "👉 이거 🙋 제 😀😎👽 이모지야",
  img: { src: "https://i.ytimg.com/vi/EGYPVaQFPrI/oardefault.jpg?sqp=-oaymwEYCJUDENAFSFqQAgHyq4qpAwcIARUAAIhC&rs=AOn4CLDDRaBMvjuiaIuYMwxhgYY23_kJdQ",
    fallback: "https://i.ytimg.com/vi/EGYPVaQFPrI/hqdefault.jpg", credit: "사진: YouTube 영상 썸네일" } };
const photo = img => img?.src ? `<figure class="tu-photo"><img src="${esc(img.src)}"${img.fallback ? ` data-fb="${esc(img.fallback)}"` : ""} alt="" referrerpolicy="no-referrer"
  onerror="if(this.dataset.fb){this.src=this.dataset.fb;delete this.dataset.fb}else{this.closest('figure').remove()}">${img.credit ? `<figcaption>${esc(img.credit)}</figcaption>` : ""}</figure>` : "";

async function emojiSteps(g) {
  const Q = await load("../../games/emoji/questions.js");
  const N = Q.MAIN ?? 15, HIDE = Q.HIDE_LAST ?? 3, T1 = sec(Q.DURATION_MS ?? 30000), T3 = sec(Q.HARD_DURATION_MS ?? 40000);
  const qs = Q.QUESTIONS || [];
  const lv = k => qs.filter(q => q.lvl === k).length;
  const types = [...new Set(qs.map(q => q.t).filter(Boolean))];
  const cho = Q.chosung ? Q.chosung(EMOJI_PRACTICE.a) : "";
  const P = EMOJI_PRACTICE;
  const emo = (lines, cls = "") => `<div class="tu-emoji ${cls}" aria-hidden="true">${lines.map(l => `<div>${l}</div>`).join("")}</div>`;
  return [
    { title: g.title, big: () => `${big(g.emoji)}<p class="tu-lead">이모지만 보고 정답을 맞히는 게임이에요.</p>${li([`모두 ${N}문제${qs.length ? ` (쉬움 ${lv(1)}, 보통 ${lv(2)}, 어려움 ${lv(3)})` : ""}`, "1인 1폰, 각자 풀어요"])}`,
      phone: li([`${N}문제, 각자 휴대폰으로 풀어요`]) },
    { title: "이렇게 풀어요", big: () => `<span class="pill">예시 · 속담</span>${emo(["⏰🌅🐦", "🐛🍽️"])}<p class="tu-lead">→ 일찍 일어나는 새가 벌레를 잡는다</p>${li(["휴대폰 입력칸에 정답을 쓰고 보내요", "<b>띄어쓰기는 상관없어요</b>. 오타 한두 글자도 봐줘요"])}`,
      phone: `<p class="tu-emoji-s">⏰🌅🐦 🐛🍽️</p><p>→ 일찍 일어나는 새가 벌레를 잡는다</p>${li(["띄어쓰기는 상관없어요"])}` },
    { title: "문제 유형이 섞여 나와요", big: () => `<div class="tu-tags">${(types.length ? types : ["속담", "사자성어", "영화 제목", "드라마 제목"]).map(t => `<span class="pill">${esc(t)}</span>`).join("")}</div>${li(["문제 위에 <b>유형</b>이 떠요. 유형부터 보고 떠올려 보세요", "속담으로 몸풀고, 사자성어·노래 가사·유행어·드라마 제목이 섞여 나와요", "<b>어려움은 넌센스와 유행어</b>가 나와요"])}`,
      phone: li(["문제 위에 유형(속담, 노래 가사, 유행어 …)이 떠요", "어려움은 넌센스, 말장난으로 풀어요"]) },
    { title: "점수", big: () => `${li(["최고 점수는 <b>쉬움 100 · 보통 200 · 어려움 300점</b>", "시간이 갈수록 <b>똑같은 속도로</b> 깎여서 마감 순간엔 절반", "시간 절반이 지나면 <b>초성 힌트</b>, 어려움은 <b>그림 힌트</b>가 떠요. 힌트는 점수와 상관없어요", `쉬움·보통은 ${T1}초, 어려움은 ${T3}초`])}`,
      phone: li(["쉬움 100 · 보통 200 · 어려움 300점", "빨리 낼수록 높고, 마감 때 절반", "어려움은 초성 대신 그림 힌트"]) },
    { title: "순위와 우승", big: () => `${li(["문제마다 정답과 순위를 보여 줘요", `마지막 <b>${HIDE}문제</b>는 순위를 가려요. 끝까지 몰라요!`, "점수가 같으면 맞힌 개수, 그다음 걸린 시간이 짧은 사람이 앞"])}`,
      phone: li([`마지막 ${HIDE}문제는 순위를 가려요`, "동점이면 맞힌 개수, 그다음 걸린 시간"]) },
    { title: "연습 문제", practice: { id: "emoji", phase: "play" },
      big: live => `<span class="pill">연습 · ${P.t}</span>${emo(P.e)}${emojiLive(live.docs)}`, phone: "" },
    { title: "초성 힌트", practice: { id: "emoji", phase: "hint" },
      big: live => `<span class="pill">연습 · ${P.t}</span>${emo(P.e, "sm")}<p class="tu-hint">${esc(cho)}</p><p class="muted" style="margin:0">본 게임에선 시간 절반이 지나면 이렇게 떠요</p>${emojiLive(live.docs)}`, phone: "" },
    { title: "연습 정답", practice: { id: "emoji", phase: "reveal" },
      big: live => { const ok = byAt(live.docs.filter(d => d.ok)).map(d => d.nick);
        return `${photo(P.img)}<p class="tu-answer">${esc(P.a)}</p><p class="muted">${esc(P.d)}</p>${ok.length ? `<p class="tu-lead">맞힌 사람 ${ok.length}명. 가장 빨리 맞힌 사람은 <b>${esc(ok[0])}</b>님!</p>${chips(ok)}` : ""}`; },
      phone: "" },
  ];
}
function emojiLive(docs) {
  const ok = byAt(docs.filter(d => d.ok)).map(d => d.nick);
  return `<div class="tu-live"><span class="pill">참여 ${docs.length}명</span><span class="pill good">정답 ${ok.length}명</span></div>${chips(ok)}`;
}

// ───────────────────────── 반도체왕 임삼성 ─────────────────────────
// 연습 장: 결과는 미리 정해 둔 등락
export const INVEST_PRACTICE = {
  title: "연습 뉴스: 북극 한파 경보! 전기요금 비상",
  bullets: ["비트코인 채굴장 전기료 폭등, 채굴 중단 속출", "한파에 실내 생활 늘며 게임·PC 수요 증가", "불안할 땐 역시 금?"],
  boss: "추우면 다들 집에서 PC 하겠지? DRAM 가즈아!",
  move: { dram: 8, nand: 4, gold: 6, btc: -18, cash: 2 },
};
async function investSteps(g) {
  const D = await load("../../games/invest/data.js");
  const START = D.START_MONEY ?? 1e8, R = D.ROUNDS?.length ?? 5;
  const ALLIN = D.ALL_IN_SECONDS ?? 5, AUTO = (D.AUTO_ORDER_MS ?? 3000) / 1000, TAG = D.BOSS_TAG || "반도체 30년 외길";
  const PRE = D.PRE_SECONDS ?? 20, MK = D.MARKET_SECONDS ?? 30, FA = D.FLASH_AT ?? 15, FS = D.FLASH_SECONDS ?? 5, LOCK = D.SLIDER_LOCK_SECONDS ?? 3;
  const won = D.won || (v => Math.round(v / 1e4).toLocaleString("ko-KR") + "만원");
  const assets = D.ASSETS || [];
  const P = INVEST_PRACTICE;
  const news = `<article class="tu-news"><h3>${esc(P.title)}</h3><ul>${P.bullets.map(b => `<li>${esc(b)}</li>`).join("")}</ul><p class="tu-boss">🧑‍💼 임삼성: “${esc(P.boss)}”</p></article>`;
  return [
    { title: g.title, big: () => `${big(g.emoji)}<p class="tu-lead"><b>${D.TEAM_COUNT ?? 10}팀 팀전!</b> 팀마다 <b>${won(START)}</b>으로 시작해서 ${R}라운드 투자</p>${li(["휴대폰에서 <b>우리 팀 번호</b>를 골라요", "뉴스를 보고 팀원끼리 어디에 얼마나 넣을지 정해요. 주문은 운영자가 지정한 <b>팀 대표</b> 폰에서", `${R}라운드 뒤 자산 1등 팀이 올해의 반도체왕`])}`,
      phone: li(["폰에서 우리 팀 번호 고르기", `팀마다 ${won(START)}으로 시작, ${R}라운드`, "주문은 팀 대표 폰에서", "마지막 자산 1등 팀이 우승"]) },
    { title: "투자할 수 있는 것", big: () => `<div class="tu-assets">${assets.map(a => `<div style="--c:${a.color}"><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div>`).join("")}</div>`,
      phone: `<div class="tu-assets sm">${assets.map(a => `<div style="--c:${a.color}"><b>${esc(a.name)}</b></div>`).join("")}</div>` },
    { title: "한 라운드는 이렇게", big: () => `<div class="tu-flow"><div><b>📰 뉴스</b><small>시간 제한 없이 함께 토의. 진행자가 넘겨요</small></div><div><b>⏳ 프리장 ${PRE}초</b><small>진행자가 열면 미리 주문. 모두 내면 ${ALLIN}초 뒤 바로 본장!</small></div><div><b>📈 본장 ${MK}초</b><small>차트 보며 비율 변경</small></div><div><b>⚡ 속보</b><small>본장 ${FA}초째, 장이 ${FS}초 멈추고 토의. 모두의 평균 투자 비율 공개</small></div><div><b>🧾 결과</b><small>순위, 찌라시 진위, 수익 1등·꼴등 인터뷰</small></div></div>`,
      phone: li(["뉴스·토의 → (프리장) → 본장(실시간) → 결과", "프리장은 진행자가 열 때만 있어요", `본장 중간에 속보가 뜨면 장이 ${FS}초 멈춰요. 이때 토의!`]) },
    { title: "슬라이더로 비율을 정해요", big: () => `${li(["종목마다 슬라이더로 <b>몇 %</b>를 넣을지 정해요 (5% 단위)", `슬라이더에서 손 떼고 <b>${AUTO}초</b> 그대로 두면 <b>자동 주문</b>. 급하면 버튼으로 바로!`, "넣지 않은 나머지는 <b>현금</b>. 라운드마다 이자 +2%", `본장에서 주문하면 슬라이더가 <b>${LOCK}초 잠겨요</b> (거래 수수료)`, "마지막 라운드는 등락 2배 <b>더블 찬스</b>"])}`,
      phone: li(["종목별 슬라이더로 비율 정하기, 나머지는 현금", `손 떼고 ${AUTO}초 지나면 자동 주문`, `본장 주문 뒤 ${LOCK}초 잠김`, "마지막 라운드는 등락 2배"]) },
    { title: "임삼성 회장의 한마디", big: () => `${big("🧑‍💼💬")}<p class="tu-lead"><b>${esc(TAG)}</b></p>${li(["라운드마다 뉴스와 함께 임삼성 회장이 투자 방향을 콕 집어 줘요", "휴대폰으로 회장님 촉을 <b>따를지 안 따를지</b> 투표하고, 결과에서 누가 맞았는지 공개돼요"])}`,
      phone: li(["뉴스마다 임삼성 회장의 한마디", "따를지 말지 투표해 보세요"]) },
    { title: "🤫 찌라시는 사람마다 달라요!", big: () => `${big("📱🤫📱")}<p class="tu-lead">휴대폰마다 <b style="color:var(--gold,#ffc43d)">서로 다른 비밀 찌라시</b>가 하나씩 와요.</p>${li(["<b>같은 팀원이라도 폰마다 다른 정보</b>가 떠 있어요", "그중엔 <b>진짜도, 가짜도</b> 섞여 있어요", "팀원끼리 찌라시를 모아 보세요. 맞춰 볼수록 진짜가 보여요", "어느 게 진짜였는지는 라운드 결과에서 공개!"])}`,
      phone: `<p class="tu-lead">🤫 내 찌라시는 <b>나만</b> 받아요.<br>옆 사람 폰에는 <b>다른 내용</b>이 떠요!</p>${li(["진짜도 가짜도 섞여 있어요", "팀원끼리 모아 보세요"])}` },
    { title: `속보가 뜨면 ${FS}초 토의`, big: () => `${big("⚡💬")}${li([`본장 ${FA}초째 추가 속보! 장이 <b>${FS}초</b> 멈춰요`, "이때만 큰 화면에 <b>모두의 평균 투자 비율</b>이 공개돼요", "따라갈지, 거꾸로 갈지 주변과 토의하세요"])}`,
      phone: li([`속보가 뜨면 장이 ${FS}초 멈춰요`, "큰 화면에 모두의 투자 비율이 떠요. 토의 타임!"]) },
    { title: "연습 투자", practice: { id: "invest", phase: "play" },
      big: live => `${news}<div class="tu-count" style="justify-content:center"><span class="muted">주문</span><b style="font-size:clamp(2.4rem,5vw,4rem)">${live.docs.filter(d => d.alloc).length}</b><span class="muted" style="font-size:1.4rem">/ ${live.players.length}명</span></div><p class="muted" style="margin:0">휴대폰 슬라이더로 비율을 정하고 '주문'을 눌러 보세요.</p>`, phone: "" },
    { title: "연습 결과", practice: { id: "invest", phase: "reveal" },
      big: live => {
        const res = live.docs.filter(d => d.alloc).map(d => ({ nick: d.nick, v: investResult(START, d.alloc), at: d.at || 0 }))
          .sort((a, b) => b.v - a.v || a.at - b.at).slice(0, 5);
        return `<div class="tu-moves">${assets.map(a => { const m = P.move[a.id] ?? 0; return `<div style="--c:${a.color}"><b>${esc(a.short || a.name)}</b><span class="${m > 0 ? "up" : m < 0 ? "down" : ""}">${m > 0 ? "▲" : m < 0 ? "▼" : "–"} ${Math.abs(m)}%</span></div>`; }).join("")}</div>
          ${res.length ? `<ol class="tu-rank">${res.map((r, i) => `<li><span>${i + 1}위</span><b>${esc(r.nick)}</b><span class="mono">${won(r.v)}</span></li>`).join("")}</ol>` : `<p class="muted">주문한 사람이 없어요.</p>`}`;
      }, phone: "" },
  ];
}
export function investResult(start, alloc) {
  const m = INVEST_PRACTICE.move;
  let inv = 0, v = 0;
  for (const k of ["dram", "nand", "gold", "btc"]) { const p = alloc?.[k] || 0; inv += p; v += start * p / 100 * (1 + (m[k] || 0) / 100); }
  return v + start * Math.max(0, 100 - inv) / 100 * (1 + (m.cash || 0) / 100);
}
