// 4~10일: 기상청 중기 육상예보 + 중기 기온. 하루 2회 발표라 캐시 30분.
import { midTmFc } from "../server/base-time.js";
import { callDataGoKr } from "../server/datagokr.js";
import { handle } from "../server/http.js";
import { DEFAULT_LOCATION, midRegion, pointParam } from "../server/location.js";

const BASE = "https://apis.data.go.kr/1360000/MidFcstInfoService";

type Row = Record<string, string | number>;

export const GET = handle(1800, async (url) => {
  const p = pointParam(url);
  const region = p ? midRegion(p) : null;
  const landRegId = url.searchParams.get("landRegId") ?? region?.landRegId ?? DEFAULT_LOCATION.midLandRegId;
  const taRegId = url.searchParams.get("taRegId") ?? region?.taRegId ?? DEFAULT_LOCATION.midTaRegId;
  const tmFc = midTmFc(new Date());
  const common = { tmFc, pageNo: 1, numOfRows: 10 };

  const [land, ta] = await Promise.all([
    callDataGoKr<Row>(`${BASE}/getMidLandFcst`, { ...common, regId: landRegId }),
    callDataGoKr<Row>(`${BASE}/getMidTa`, { ...common, regId: taRegId }),
  ]);
  const l = land[0] ?? {};
  const t = ta[0] ?? {};

  // 응답 필드: wf{n}Am/Pm, rnSt{n}Am/Pm (n=4..7), wf{n}, rnSt{n} (n=8..10), taMin{n}/taMax{n}
  // 18시 발표엔 4일차가 없다(단기예보가 맡음). 빈 날은 빼서 단기가 없을 때 빈 줄이 생기지 않게 한다
  const days = [];
  for (let n = 4; n <= 10; n++) {
    if (!(`taMin${n}` in t) && !(`wf${n}Am` in l) && !(`wf${n}` in l)) continue;
    days.push({
      dayOffset: n,
      wfAm: l[`wf${n}Am`] ?? l[`wf${n}`] ?? null,
      wfPm: l[`wf${n}Pm`] ?? l[`wf${n}`] ?? null,
      popAm: l[`rnSt${n}Am`] ?? l[`rnSt${n}`] ?? null,
      popPm: l[`rnSt${n}Pm`] ?? l[`rnSt${n}`] ?? null,
      tmin: t[`taMin${n}`] ?? null,
      tmax: t[`taMax${n}`] ?? null,
    });
  }
  return { tmFc, landRegId, taRegId, days };
});
