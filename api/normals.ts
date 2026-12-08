// 평년값: 기상청 API허브 지상 평년값(sfc_norm1, 일 단위, 1991~2020). 값이 고정이라 캐시 1일.
// 요청인자는 API허브 명세 기준. 응답은 EUC-KR 텍스트라 디코딩 후 파싱한다.
import { handle, HttpError, requireEnv } from "../server/http.js";
import { asosStation, DEFAULT_LOCATION, pointParam } from "../server/location.js";
import { badShape } from "../server/anomaly.js";
import { reportAnomaly, tracked } from "../server/monitor.js";
import { parseTyp01 } from "../server/normals.js";

export const GET = handle(86400, async (url) => {
  const p = pointParam(url);
  const stn = url.searchParams.get("stn") ?? String(p ? asosStation(p).stn : DEFAULT_LOCATION.asosStn);
  // 기본은 1년 전체(1/1~12/31). 기간: MM1월 DD1일 ~ MM2월 DD2일
  const qs = new URLSearchParams({
    norm: "D",
    tmst: "2021", // 2021 = 1991~2020 평년
    stn,
    MM1: url.searchParams.get("MM1") ?? "1",
    DD1: url.searchParams.get("DD1") ?? "1",
    MM2: url.searchParams.get("MM2") ?? "12",
    DD2: url.searchParams.get("DD2") ?? "31",
    authKey: requireEnv("KMA_APIHUB_AUTH_KEY"),
  });
  const rows = await tracked("normals", "sfc_norm1", async () => {
    const res = await fetch(`https://apihub.kma.go.kr/api/typ01/url/sfc_norm1.php?${qs}`, {
      signal: AbortSignal.timeout(8000),
    });
    const raw = new TextDecoder("euc-kr").decode(await res.arrayBuffer());
    if (!res.ok) throw new HttpError(502, `upstream ${res.status}: ${raw.slice(0, 200)}`);
    const rows = parseTyp01(raw);
    if (rows.length === 0) {
      reportAnomaly("normals", "sfc_norm1", "shape", `파싱 실패: ${raw.slice(0, 120)}`);
      throw new HttpError(502, `평년값 파싱 실패: ${raw.slice(0, 200)}`);
    }
    if (badShape("normals", "sfc_norm1", rows[0], ["MM", "DD", "TA", "TA_MAX", "TA_MIN"]))
      throw new HttpError(502, "평년값 응답 형식 변경");
    return rows;
  });
  return {
    stn,
    days: rows.map((r) => ({ mm: r.MM, dd: r.DD, ta: r.TA, taMax: r.TA_MAX, taMin: r.TA_MIN, rn: r.RN })),
  };
});
