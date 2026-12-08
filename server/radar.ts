// RainViewer 레이더 프레임 목록. 무료 API는 지난 2시간을 10분 간격으로 주고, 타일은 클라이언트가 직접 받는다.
// 기상청 API허브 레이더 합성자료는 LCC 이진 격자라 서버에서 풀고 재투영해야 해서 쓰지 않는다.

export interface RainViewerMaps {
  host?: string;
  radar?: { past?: { time: number; path: string }[] };
}

export interface RadarFrame {
  /** 프레임 생성 시각(Unix 초) */
  time: number;
  /** 타일 URL 앞부분: {base}/{size}/{z}/{x}/{y}/{color}/{options}.png */
  base: string;
}

/** 최근 프레임부터 n개를 시간순으로. 예상 밖 호스트·경로는 버린다 */
export function radarFrames(maps: RainViewerMaps, n: number): RadarFrame[] {
  const host = maps.host ?? "";
  if (!/^https:\/\/[a-z0-9.-]+\.rainviewer\.com$/.test(host)) throw new Error(`예상 밖 레이더 호스트: ${host}`);
  return (maps.radar?.past ?? [])
    .filter((f) => Number.isFinite(f.time) && /^\/v2\/radar\/[\w-]+$/.test(f.path))
    .sort((a, b) => a.time - b.time)
    .slice(-n)
    .map((f) => ({ time: f.time, base: host + f.path }));
}
