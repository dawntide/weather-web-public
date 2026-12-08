// 상태: 오늘(KST) 외부 API 서비스별 호출·오류 수와 일일 한도 대비 사용률. DB 없으면 한도만.
// events: 최근 7일 디버깅 이벤트 집계·첫 화면 시간 중앙값·최근 오류(server/events.ts)
// POST는 클라이언트 디버깅 이벤트 수집(server/ingest.ts). Hobby 함수 12개 제한 때문에 여기에 같이 둔다
import { readEvents } from "../server/events.js";
import { handle } from "../server/http.js";
import { ingest } from "../server/ingest.js";
import { readStatus } from "../server/monitor.js";

export const GET = handle(60, async () => {
  const [status, events] = await Promise.all([readStatus(), readEvents()]);
  return { ...status, events };
});

export const POST = ingest;
