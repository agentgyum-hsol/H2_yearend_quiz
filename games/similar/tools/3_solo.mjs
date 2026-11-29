// 자율 참여용 점수표 만들기: node games/similar/tools/3_solo.mjs
// 운영자 화면과 똑같은 계산(engine.js)으로 정답과 모든 단어의 원래 유사도를 구해
// data/solo.bin (단어마다 int16, 유사도 x10000, words.json 순서) 로 저장합니다. 정답 칸은 10000.
// 휴대폰은 17MB 벡터 대신 이 파일(약 115KB)만 받아 바로 채점합니다.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

globalThis.fetch = async u => {
  const buf = await readFile(fileURLToPath(u));
  return { ok: true, json: async () => JSON.parse(buf.toString()), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
};
const { loadEngine, PARTY_ANSWERS } = await import("../engine.js");
const eng = await loadEngine();
const answer = PARTY_ANSWERS()[0];
const t = eng.table(answer);
const a = eng.words.indexOf(t.answer);
const out = new Int16Array(eng.words.length);
t.sims.forEach((x, i) => { out[i] = Math.max(-10000, Math.min(9999, Math.round(x * 10000))); });
out[a] = 10000;
await writeFile(new URL("../data/solo.bin", import.meta.url), Buffer.from(out.buffer));
console.log("정답", t.answer, "단어", out.length);
console.log(t.top(30).map(x => `${x.r}.${x.w} ${x.s}`).join("  "));
