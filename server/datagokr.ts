import { fetchJson, HttpError, requireEnv } from "./http.js";
import { badShape, checkItems, isRejection } from "./anomaly.js";
import { dataGoKrService, reportAnomaly, tracked } from "./monitor.js";

interface DataGoKrResponse<T> {
  response: {
    header: { resultCode: string; resultMsg: string };
    // 기상청은 items.item 배열, 에어코리아는 items가 곧 배열
    body?: { items: { item: T[] } | T[] | "" };
  };
}

// 게이트웨이 단 오류(한도 초과·키 오류)는 JSON 요청에도 XML로 온다:
// <OpenAPI_ServiceResponse>…<returnAuthMsg>LIMITED_NUMBER_OF_SERVICE_REQUESTS_EXCEEDS_ERROR</returnAuthMsg><returnReasonCode>22</returnReasonCode>
const GATEWAY_MSG: Record<string, string> = {
  "12": "폐기되었거나 없는 서비스",
  "20": "서비스 접근 거부(활용신청 확인)",
  "22": "일일 호출 한도 초과",
  "30": "등록되지 않은 서비스키",
  "31": "기한 만료된 서비스키",
  "32": "등록되지 않은 IP",
};

/** XML 게이트웨이 오류를 "<코드> <설명>"으로. 해당 없으면 null */
export function gatewayError(text: string | undefined): string | null {
  const code = text && /<returnReasonCode>\s*(\d+)\s*<\/returnReasonCode>/.exec(text)?.[1];
  if (!code) return null;
  const auth = /<returnAuthMsg>\s*([^<]*?)\s*<\/returnAuthMsg>/.exec(text!)?.[1];
  return `${code.padStart(2, "0")} ${GATEWAY_MSG[code.padStart(2, "0")] ?? auth ?? "게이트웨이 오류"}`;
}

/** 공공데이터포털 공통 호출. serviceKey는 디코딩 키를 넣고 URLSearchParams가 인코딩한다. */
export function callDataGoKr<T>(endpoint: string, params: Record<string, string | number>): Promise<T[]> {
  const op = endpoint.slice(endpoint.lastIndexOf("/") + 1);
  const svc = dataGoKrService(endpoint);
  return tracked(svc, op, async () => {
    const qs = new URLSearchParams({
      serviceKey: requireEnv("DATA_GO_KR_SERVICE_KEY"),
      dataType: "JSON",
      returnType: "json", // 에어코리아는 returnType을 쓴다
      ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
    });
    let data: DataGoKrResponse<T>;
    try {
      data = await fetchJson<DataGoKrResponse<T>>(`${endpoint}?${qs}`);
    } catch (e) {
      const gw = e instanceof HttpError ? gatewayError(e.body) : null;
      if (gw) {
        reportAnomaly(svc, op, "rejected", gw);
        throw new HttpError(502, gw);
      }
      if (e instanceof HttpError && e.body !== undefined) reportAnomaly(svc, op, "format", e.message);
      throw e;
    }
    if (badShape(svc, op, data?.response, ["header"], "response.") || badShape(svc, op, data.response.header, ["resultCode"], "header."))
      throw new HttpError(502, `응답 형식 변경: ${op}`);
    const { header, body } = data.response;
    if (header.resultCode !== "00") {
      const msg = `${header.resultCode} ${header.resultMsg}`;
      if (isRejection(header.resultCode)) reportAnomaly(svc, op, "rejected", msg);
      throw new HttpError(502, msg);
    }
    const raw = body?.items;
    if (!raw) return [];
    const item = Array.isArray(raw) ? raw : (raw.item ?? []);
    // 항목이 하나면 배열 대신 객체로 오는 경우가 있다
    if (!Array.isArray(item) && (typeof item !== "object" || item === null)) {
      reportAnomaly(svc, op, "shape", "items가 배열이 아님");
      throw new HttpError(502, `응답 형식 변경: ${op}`);
    }
    const items: T[] = Array.isArray(item) ? item : [item];
    checkItems(svc, op, items);
    return items;
  });
}
