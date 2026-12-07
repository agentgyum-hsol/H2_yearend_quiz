// Firebase 콘솔 > 프로젝트 설정 > 내 앱(웹) 에서 복사한 값을 붙여 넣으세요.
// 비워 두면 같은 브라우저 안에서만 동작하는 로컬 모의 DB로 실행됩니다(리허설·개발용).
// 이 값들은 공개되어도 되는 웹 설정입니다. 접근 제어는 firestore.rules 가 담당합니다.
export const firebaseConfig = {
  apiKey: "AIzaSyCIlXoqbzWh0aN5UBSN5IfEEwZkPZOxHV4",
  authDomain: "h2-yearend-quiz.firebaseapp.com",
  projectId: "h2-yearend-quiz",
  appId: "1:160367061064:web:689fb3ca714f466413907d",
};

// 행사 이름 (화면 상단에 표시)
export const EVENT_NAME = "2026 송년회";

// 로비 QR·안내에 쓰는 짧은 참가 주소 (https://agentgyum-hsol.github.io/H2_yearend_quiz/play/ 로 이동)
// 비워 두면 실제 참가 주소(play/)를 그대로 씁니다. 모의 DB(?mock=1)에서는 항상 실제 주소를 씁니다.
export const SHORT_JOIN_URL = "https://zrr.kr/179w7o";
