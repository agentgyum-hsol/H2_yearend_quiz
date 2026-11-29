// 운영 화면 비밀번호 확인.
// 비밀번호 자체는 소스에 없고, PBKDF2-SHA256(20만 회) 결과만 비교합니다.
// 정적 사이트라 소스를 고치면 우회할 수 있어 완전한 보안은 아니고, 참가자가 운영 화면을 여는 것을 막는 용도입니다.
// 한 번 맞히면 이 탭(sessionStorage)에서는 새로고침해도 다시 묻지 않습니다.
const SALT = "h2yq-host-2026";
const ITER = 200_000;
const HASH = "07592da903a16d659220f95c1883a92bc572a118e0f5ed427a00254b8ce50820";
const KEY = "h2yq-host-ok";

async function derive(pw) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(SALT), iterations: ITER }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function remembered() {
  try { return sessionStorage.getItem(KEY) === HASH; } catch { return false; }
}

// 비밀번호가 맞을 때까지 화면을 가리고 기다립니다.
export function hostGate() {
  if (remembered()) { document.documentElement.classList.remove("locked"); return Promise.resolve(); }
  return new Promise(resolve => {
    const box = document.createElement("section");
    box.id = "gate";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.innerHTML = `<form class="card" autocomplete="off">
      <h2>운영 화면</h2>
      <p class="muted" style="margin:0">비밀번호를 입력해 주세요.</p>
      <input class="field" type="password" id="gatePw" autocomplete="current-password" aria-label="비밀번호">
      <button class="btn primary" type="submit">들어가기</button>
      <p class="muted" id="gateNote" role="status" style="margin:0;min-height:1.4em"></p>
    </form>`;
    document.body.append(box);
    const form = box.querySelector("form"), input = box.querySelector("#gatePw"), noteEl = box.querySelector("#gateNote");
    if (!globalThis.crypto?.subtle) noteEl.textContent = "이 브라우저에서는 확인할 수 없어요. https 주소로 열어 주세요.";
    input.focus();
    form.onsubmit = async e => {
      e.preventDefault();
      const btn = form.querySelector("button");
      btn.disabled = true; noteEl.textContent = "확인 중…";
      try {
        if (await derive(input.value) === HASH) {
          try { sessionStorage.setItem(KEY, HASH); } catch {}
          box.remove();
          document.documentElement.classList.remove("locked");
          resolve();
          return;
        }
        noteEl.textContent = "비밀번호가 맞지 않아요.";
        input.select();
      } catch (err) { console.error(err); noteEl.textContent = "확인하지 못했어요: " + (err?.message || err); }
      finally { btn.disabled = false; }
    };
  });
}
