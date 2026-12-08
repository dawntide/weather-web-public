// 기상특보: 기상청 기상특보 조회서비스 발효현황. 특보는 수시 발표라 캐시 5분.
import { callDataGoKr } from "../server/datagokr.js";
import { handle } from "../server/http.js";
import { DEFAULT_LOCATION, pointParam, warnArea } from "../server/location.js";
import { activeWarnings, kmaTimeToIso, preliminaryWarnings, type PwnStatusItem } from "../server/warnings.js";

const ENDPOINT = "https://apis.data.go.kr/1360000/WthrWrnInfoService/getPwnStatus";

export const GET = handle(300, async (url) => {
  const p = pointParam(url);
  const area = url.searchParams.get("area") ?? (p ? warnArea(p) : DEFAULT_LOCATION.warnArea);
  const items = await callDataGoKr<PwnStatusItem>(ENDPOINT, { pageNo: 1, numOfRows: 10 });
  const s = items[0];
  return {
    area,
    issuedAt: kmaTimeToIso(s?.tmFc),
    effectiveAt: kmaTimeToIso(s?.tmEf),
    active: activeWarnings(s?.t6, area),
    preliminary: preliminaryWarnings(s?.t7, area),
  };
});
