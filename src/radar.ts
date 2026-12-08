// 강수 레이더 카드: Leaflet 지도 위에 RainViewer 레이더 타일(지난 1시간)과 예측 강수 격자(앞으로 6시간)를
// 한 타임라인으로 이어 재생한다. 예측은 서버가 준 격자를 캔버스로 보간해 이미지로 겹친다.
// Leaflet(약 40KB)과 타일은 카드가 화면 가까이 왔을 때만 불러온다. 레이더는 지난 자료라 오프라인 저장본을 두지 않는다.
import type * as Leaflet from "leaflet";
import type { RadarRes, RainFcstRes } from "./types";

type L = typeof Leaflet;
type Frame = RadarRes["frames"][number];
/** 타임라인 한 칸: 레이더 프레임 또는 예측 프레임 */
type Step = { time: number; radar: Frame } | { time: number; fcst: RainFcstRes["frames"][number] };

/** RainViewer 무료 타일 최대 줌. 더 확대하면 줌 7 타일을 늘려 쓴다 */
const RADAR_MAX_ZOOM = 7;
/** 색 2 = Universal Blue(무료에서 남은 유일한 색), 옵션 smooth=1, snow=0 */
const radarUrl = (f: Frame) => `${f.base}/256/{z}/{x}/{y}/2/1_0.png`;
const RADAR_OPACITY = 0.8;
const STEP_MS = 600;
/** 마지막(최근) 프레임에서 몇 칸 더 머무를지 */
const HOLD_STEPS = 3;

const ATTRIBUTION =
  '<a href="https://www.rainviewer.com/" target="_blank" rel="noopener">RainViewer</a> · <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

/** 예측 격자 한 칸을 몇 픽셀로 늘려 그릴지(격자 간격 약 40km) */
const FCST_SCALE = 24;
/** 1시간 강수량(mm) → 색. RainViewer Universal Blue와 비슷한 파랑 계열, 강한 비는 보라 */
const FCST_COLORS: [number, [number, number, number, number]][] = [
  [0.1, [136, 198, 255, 110]],
  [1, [64, 150, 240, 170]],
  [3, [24, 100, 220, 200]],
  [10, [20, 50, 170, 220]],
  [30, [140, 40, 190, 230]],
];

/** 키 없이 쓸 수 있는 OSM 표준 타일(개인 앱 수준 사용량은 타일 정책 허용, 출처 표시 필수).
 *  CARTO는 키 없이 "API KEY REQUIRED" 타일을 돌려줘서 뺐다. 다크 모드는 CSS 필터로 뒤집는다(.radar-base) */
const BASE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export function radarCard(): string {
  return `<section class="card radar">
    <h2>강수 레이더<span class="sub">지난 1시간 · 앞으로 6시간</span></h2>
    <div class="radar-map" aria-label="강수 레이더 지도. 두 손가락으로 확대·이동"></div>
    <div class="radar-bar">
      <button class="radar-play" aria-label="재생" disabled>▶</button>
      <input class="radar-slider" type="range" min="0" max="0" value="0" aria-label="레이더 시각" disabled />
      <span class="radar-time">–</span>
    </div>
    <p class="radar-note">지난 1시간 비구름과 앞으로 6시간 예측이에요. 진한 색일수록 강한 비.</p>
  </section>`;
}

/** 다시 그릴 때 앞 지도를 치우기 위한 정리 함수 */
let cleanup: (() => void) | null = null;

export function mountRadar(card: HTMLElement | null, lat: number, lon: number) {
  cleanup?.();
  cleanup = null;
  if (!card) return;
  const note = card.querySelector<HTMLElement>(".radar-note")!;
  if (!navigator.onLine) {
    note.textContent = "오프라인에서는 레이더를 볼 수 없어요.";
    card.classList.add("off");
    return;
  }
  let disposed = false;
  let dispose = () => undefined as void;
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      start(card, lat, lon, () => disposed).then(
        (d) => (disposed ? d() : (dispose = d)),
        () => {
          if (disposed) return;
          note.innerHTML = `레이더를 불러오지 못했어요. <button class="retry">다시 시도</button>`;
          card.classList.add("off");
        },
      );
    },
    { rootMargin: "300px 0px" },
  );
  io.observe(card);
  cleanup = () => {
    disposed = true;
    io.disconnect();
    dispose();
  };
}

const getJson = <T>(url: string) =>
  fetch(url).then((r) => (r.ok ? (r.json() as Promise<T>) : Promise.reject(new Error(String(r.status)))));

/** 1시간 강수량 → RGBA. 0.1mm 아래는 투명, 구간 사이는 선형으로 잇는다 */
export function rainColor(mm: number): [number, number, number, number] {
  if (mm < FCST_COLORS[0][0]) return [0, 0, 0, 0];
  for (let i = 1; i < FCST_COLORS.length; i++) {
    const [hi, c1] = FCST_COLORS[i];
    if (mm >= hi) continue;
    const [lo, c0] = FCST_COLORS[i - 1];
    const t = (mm - lo) / (hi - lo);
    return c0.map((v, k) => Math.round(v + (c1[k] - v) * t)) as [number, number, number, number];
  }
  return FCST_COLORS[FCST_COLORS.length - 1][1];
}

/** 격자(남쪽 줄부터)를 쌍선형 보간해 PNG 데이터 URL로. 이미지 위쪽이 북쪽이다 */
function fcstImage(g: RainFcstRes, mm: number[]): string {
  const w = (g.cols - 1) * FCST_SCALE + 1;
  const h = (g.rows - 1) * FCST_SCALE + 1;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(w, h);
  const at = (r: number, c: number) => mm[r * g.cols + c] ?? 0;
  for (let y = 0; y < h; y++) {
    const gr = (h - 1 - y) / FCST_SCALE;
    const r0 = Math.min(Math.floor(gr), g.rows - 2);
    const fy = gr - r0;
    for (let x = 0; x < w; x++) {
      const gc = x / FCST_SCALE;
      const c0 = Math.min(Math.floor(gc), g.cols - 2);
      const fx = gc - c0;
      const v =
        at(r0, c0) * (1 - fx) * (1 - fy) + at(r0, c0 + 1) * fx * (1 - fy) + at(r0 + 1, c0) * (1 - fx) * fy + at(r0 + 1, c0 + 1) * fx * fy;
      img.data.set(rainColor(v), (y * w + x) * 4);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL("image/png");
}

const hhmm = (sec: number) =>
  new Date(sec * 1000).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

async function start(card: HTMLElement, lat: number, lon: number, gone: () => boolean): Promise<() => void> {
  const [mod, , radar, fcst] = await Promise.all([
    import("leaflet"),
    import("leaflet/dist/leaflet.css"),
    getJson<RadarRes>("/api/radar").catch(() => null),
    // 예측이 실패해도 레이더는 보여 준다
    getJson<RainFcstRes>(`/api/rainfcst?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`).catch(() => null),
  ]);
  if (gone()) return () => undefined;
  const L: L = (mod as unknown as { default?: L }).default ?? mod;
  const past = radar?.frames ?? [];
  const lastPast = past.at(-1)?.time ?? 0;
  const future = (fcst?.frames ?? []).filter((f) => f.time > lastPast);
  const steps: Step[] = [...past.map((f) => ({ time: f.time, radar: f })), ...future.map((f) => ({ time: f.time, fcst: f }))];
  const note = card.querySelector<HTMLElement>(".radar-note")!;
  if (steps.length === 0) throw new Error("no frames");

  const map = L.map(card.querySelector<HTMLElement>(".radar-map")!, {
    center: [lat, lon],
    zoom: RADAR_MAX_ZOOM,
    minZoom: 5,
    maxZoom: 10,
    zoomControl: false,
    // 페이지 스크롤을 지도가 가로채지 않게 휠 확대는 끈다(두 손가락·더블탭 확대는 됨)
    scrollWheelZoom: false,
    // 터치 화면에서 한 손가락 끌기를 끈다. 지도 위에서도 페이지가 스크롤되고, 두 손가락 확대로 옮겨 본다
    dragging: !matchMedia("(pointer: coarse)").matches,
    maxBounds: [
      [28, 118],
      [44, 138],
    ],
    maxBoundsViscosity: 0.8,
  });
  map.attributionControl.setPrefix(false).addAttribution(ATTRIBUTION);

  L.tileLayer(BASE_URL, { maxZoom: 10, className: "radar-base" }).addTo(map);

  const css = getComputedStyle(document.documentElement);
  L.circleMarker([lat, lon], {
    radius: 6,
    color: css.getPropertyValue("--card").trim() || "#fff",
    weight: 2,
    fillColor: css.getPropertyValue("--btn").trim() || "#1f6fd1",
    fillOpacity: 1,
    interactive: false,
  }).addTo(map);

  // 프레임별 레이어는 처음 보일 때 만든다. 재생을 누르면 나머지를 미리 받아 둔다
  const layers: (Leaflet.TileLayer | Leaflet.ImageOverlay | undefined)[] = [];
  const layer = (i: number) => {
    const s = steps[i];
    return (layers[i] ??=
      "radar" in s
        ? L.tileLayer(radarUrl(s.radar), {
            maxNativeZoom: RADAR_MAX_ZOOM,
            maxZoom: 10,
            opacity: 0,
            zIndex: 5,
            keepBuffer: 1,
          }).addTo(map)
        : L.imageOverlay(fcstImage(fcst!, s.fcst.mm), fcst!.bounds, { opacity: 0, interactive: false }).addTo(map));
  };

  const play = card.querySelector<HTMLButtonElement>(".radar-play")!;
  const slider = card.querySelector<HTMLInputElement>(".radar-slider")!;
  const time = card.querySelector<HTMLElement>(".radar-time")!;
  const last = steps.length - 1;
  let current = -1;
  const show = (i: number) => {
    if (current >= 0) layers[current]?.setOpacity(0);
    layer(i).setOpacity(RADAR_OPACITY);
    current = i;
    slider.value = String(i);
    const s = steps[i];
    const ago = Math.round((Date.now() / 1000 - s.time) / 60);
    const ahead = Math.max(1, Math.round(-ago / 60));
    time.textContent = "fcst" in s ? `${hhmm(s.time)} · ${ahead}시간 뒤` : `${hhmm(s.time)} · ${ago < 10 ? "최근" : `${ago}분 전`}`;
    card.classList.toggle("fcst", "fcst" in s);
  };

  let timer = 0;
  let hold = 0;
  const stop = () => {
    clearInterval(timer);
    timer = 0;
    play.textContent = "▶";
    play.setAttribute("aria-label", "재생");
  };
  const tick = () => {
    if (current === last && hold++ < HOLD_STEPS) return;
    hold = 0;
    show(current === last ? 0 : current + 1);
  };
  play.onclick = () => {
    if (timer) return stop();
    steps.forEach((_, i) => layer(i));
    if (current === last) show(0);
    timer = window.setInterval(tick, STEP_MS);
    play.textContent = "❚❚";
    play.setAttribute("aria-label", "멈춤");
  };
  slider.max = String(last);
  slider.oninput = () => {
    stop();
    show(Number(slider.value));
  };
  play.disabled = slider.disabled = false;
  const parts = [];
  if (past.length) parts.push(`지난 ${Math.round((lastPast - past[0].time) / 60)}분 비구름`);
  if (future.length) parts.push(`앞으로 ${future.length}시간 예측`);
  note.textContent = `${parts.join("과 ")}이에요. 진한 색일수록 강한 비.${future.length ? " 예측은 모델 계산이라 위치가 어긋날 수 있어요." : ""}`;
  // 처음엔 가장 최근 레이더(없으면 첫 예측)
  show(Math.max(0, past.length - 1));

  return () => {
    stop();
    map.remove();
  };
}
