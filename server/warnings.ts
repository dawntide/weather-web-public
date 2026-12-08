// 기상특보 발효현황(getPwnStatus) 텍스트를 시·도 구역 기준으로 거른다.
// t6(발효 중)은 "o 건조주의보 : 서울, 인천, 경기도(…)" 같은 줄 목록이다.

export interface PwnStatusItem {
  tmFc?: string | number;
  tmEf?: string | number;
  t6?: string;
  t7?: string;
}

export interface ActiveWarning {
  /** 예: 건조주의보, 호우경보 */
  name: string;
  level: "주의보" | "경보" | "기타";
  /** 해당 시·도 구역만. 괄호 안은 시·군 세부 구역 */
  areas: string[];
}

const lines = (s = "") =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

/** 괄호 안 쉼표는 무시하고 최상위 쉼표로만 나눈다. "경기도(안산, 시흥), 서울" → ["경기도(안산, 시흥)", "서울"] */
export function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** 구역 이름(괄호 앞)이 area와 같은가. "경기도(가평, 군포)" → 경기도 */
export const inArea = (segment: string, area: string) => segment.split("(")[0].trim() === area;

export function activeWarnings(t6: string | undefined, area: string): ActiveWarning[] {
  const result: ActiveWarning[] = [];
  for (const line of lines(t6)) {
    const m = line.match(/^o\s*(.+?)\s*:\s*(.+)$/);
    if (!m) continue;
    const name = m[1].trim();
    const areas = splitTopLevel(m[2]).filter((a) => inArea(a, area));
    if (areas.length === 0) continue;
    const level = name.endsWith("경보") ? "경보" : name.endsWith("주의보") ? "주의보" : "기타";
    result.push({ name, level, areas });
  }
  return result;
}

export interface PreliminaryWarning {
  /** 예: 강풍 */
  name: string;
  /** 예: 10월 27일 밤(18시~24시) */
  when: string;
  areas: string[];
}

/** 예비특보(t7): "(1) 강풍 예비특보" 머리줄 아래 "o 10월 27일 밤(18시~24시) : 울산, …" 줄이 이어진다. */
export function preliminaryWarnings(t7: string | undefined, area: string): PreliminaryWarning[] {
  const result: PreliminaryWarning[] = [];
  let name = "";
  for (const line of lines(t7)) {
    const head = line.match(/^\(\d+\)\s*(.+?)\s*예비특보/);
    if (head) {
      name = head[1];
      continue;
    }
    const m = line.match(/^o\s*(.+?)\s*:\s*(.+)$/);
    if (!m || !name) continue;
    const areas = splitTopLevel(m[2]).filter((a) => inArea(a, area));
    if (areas.length) result.push({ name, when: m[1].trim(), areas });
  }
  return result;
}

/** 202610270600 → "2026-10-27T06:00+09:00" */
export function kmaTimeToIso(t: string | number | undefined): string | null {
  const s = t === undefined ? "" : String(t);
  if (!/^\d{12}$/.test(s)) return null;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}+09:00`;
}
