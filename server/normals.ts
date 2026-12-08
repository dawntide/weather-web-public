// API허브 typ01 텍스트 응답(EUC-KR, '#' 주석 + 쉼표 구분 행)을 객체 배열로 바꾼다.
// 헤더 행 예: "# ST,STN, MM, DD,    TA,TA_MAX,TA_MIN,    RN, ...,="

export type NormalRow = Record<string, number>;

export function parseTyp01(text: string): NormalRow[] {
  const lines = text.split(/\r?\n/);
  const header = lines.find((l) => /^#\s*ST\s*,/.test(l));
  if (!header) return [];
  const cols = header
    .replace(/^#/, "")
    .split(",")
    .map((c) => c.trim())
    .filter((c) => c && c !== "=");

  return lines
    .filter((l) => l.trim() && !l.startsWith("#"))
    .map((l) => {
      const vals = l.split(",").map((v) => v.trim());
      const row: NormalRow = {};
      cols.forEach((c, i) => {
        const n = Number(vals[i]);
        if (vals[i] !== undefined && vals[i] !== "" && Number.isFinite(n)) row[c] = n;
      });
      return row;
    });
}
