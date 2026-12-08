export const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** 이모지 아이콘에 스크린리더용 이름을 붙인다 */
export const icon = (emoji: string, label: string) => `<span role="img" aria-label="${esc(label)}">${emoji}</span>`;
const ICON_LABEL: Record<string, string> = {
  "☀️": "맑음",
  "⛅": "구름많음",
  "☁️": "흐림",
  "🌧️": "비",
  "🌨️": "비 또는 눈",
  "❄️": "눈",
  "🌦️": "소나기",
};
export const ic = (emoji: string) => icon(emoji, ICON_LABEL[emoji] ?? "");
export const deg = (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${Math.round(n)}°`);

/** 받침에 맞는 조사. eul("예보") → "예보를", eul("예측") → "예측을" */
export function eul(word: string) {
  const c = word.charCodeAt(word.length - 1);
  const batchim = c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0;
  return word + (batchim ? "을" : "를");
}
