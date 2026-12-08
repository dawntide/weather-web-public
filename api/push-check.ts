// 닫힌 앱 푸시 점검. Supabase Cron이 10분마다 호출한다(Hobby 플랜 Vercel Cron은 하루 1회라 못 쓴다, db/weather.sql).
// 특보는 한 번, 초단기실황·예보는 구독 위치의 격자마다 한 번 부른다. 켠 사람이 없는 종류는 부르지 않는다.
// 미세먼지는 매시 갱신이고 에어코리아 한도가 하루 500회라 매시 20분대 회차에만 측정소마다 한 번 본다.
// 저장 지역 전체 알림이면 구독 하나가 여러 행(지역)이다. 브리핑과 API 이상 알림은 기준 위치 행에서만 보낸다.
// 아침 브리핑은 고른 시각의 첫 회차에 단기예보(격자마다 한 번)와 권역 미세먼지 예보(전국 한 번, 1시간 캐시)로 만든다.
import { airNow, type AirRow } from "../server/air.js";
import { dustForecast } from "../server/dust-forecast.js";
import { nearestAirStation } from "../server/air-stations.js";
import { anomalyMessage, markNotified, unnotifiedAnomalies } from "../server/anomaly.js";
import { ultraFcstBaseTime, ultraNowcastBaseTime } from "../server/base-time.js";
import { callDataGoKr } from "../server/datagokr.js";
import { logEvent } from "../server/events.js";
import { HttpError, json } from "../server/http.js";
import { latLonToGrid } from "../server/kma-grid.js";
import { hhmm, toKst, yyyymmdd } from "../server/kst.js";
import { dustRegion, warnArea } from "../server/location.js";
import { flushMonitor } from "../server/monitor.js";
import { deleteSub, isPrimary, loadSubs, saveSub, send } from "../server/push.js";
import { briefDue, briefMessage, decideDust, decideRain, decideWarnings, isQuietHour, type PushMessage } from "../server/push-rules.js";
import { groupVilage, vilageFcst, type VilageHour, type VilageItem } from "../server/vilage.js";
import { activeWarnings, preliminaryWarnings, type PwnStatusItem } from "../server/warnings.js";

const BASE = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0";
const PWN = "https://apis.data.go.kr/1360000/WthrWrnInfoService/getPwnStatus";

/** CRON_SECRET을 Authorization: Bearer 또는 ?key= 로 받는다(헤더를 못 넣는 스케줄러용). */
function authorize(request: Request, url: URL) {
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new HttpError(503, "CRON_SECRET 환경변수가 설정되지 않았습니다");
  const given = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? url.searchParams.get("key");
  if (given !== secret) throw new HttpError(401, "unauthorized");
}

async function nearTerm(nx: number, ny: number, now: Date): Promise<{ pty: string | undefined; soon: VilageHour[] } | null> {
  const nc = ultraNowcastBaseTime(now);
  const uf = ultraFcstBaseTime(now);
  try {
    const [ncst, ultra] = await Promise.all([
      callDataGoKr<{ category: string; obsrValue: string }>(`${BASE}/getUltraSrtNcst`, {
        base_date: nc.baseDate,
        base_time: nc.baseTime,
        nx,
        ny,
        pageNo: 1,
        numOfRows: 20,
      }),
      callDataGoKr<VilageItem>(`${BASE}/getUltraSrtFcst`, {
        base_date: uf.baseDate,
        base_time: uf.baseTime,
        nx,
        ny,
        pageNo: 1,
        numOfRows: 60,
      }),
    ]);
    return { pty: ncst.find((i) => i.category === "PTY")?.obsrValue, soon: groupVilage(ultra) };
  } catch {
    return null; // 이번 회차는 비 판단을 건너뛴다
  }
}

/** 오늘 권역 미세먼지 예보(미세·초미세 등급 텍스트). 실패하면 미세먼지 없이 브리핑한다 */
async function dustToday(region: string, today: string) {
  try {
    const { pm10, pm25 } = await dustForecast();
    const iso = `${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6)}`;
    const grade = (days: typeof pm10) => days.find((d) => d.date === iso)?.grades[region] ?? null;
    return { pm10: grade(pm10), pm25: grade(pm25) };
  } catch {
    return null;
  }
}

/**
 * API 응답 이상을 조용한 시간이 아닌 구독자에게 한 통으로. 한 건이라도 받으면 알린 것으로 표시한다(하루·종류마다 한 번).
 * 모두 조용한 시간이면 다음 회차로 미룬다
 */
async function notifyAnomalies(subs: Awaited<ReturnType<typeof loadSubs>>, kstHour: number): Promise<number> {
  await flushMonitor(); // 이번 회차 호출에서 생긴 이상도 포함
  const awake = [...subs].filter(([id]) => isPrimary(id)).map(([, r]) => r).filter((r) => !isQuietHour(r.prefs.quiet, kstHour));
  if (awake.length === 0) return 0;
  try {
    const rows = await unnotifiedAnomalies();
    if (rows.length === 0) return 0;
    const m = anomalyMessage(rows);
    let ok = false;
    for (const r of awake) if ((await send(r.sub, m)) === "ok") ok = true;
    if (ok) await markNotified(rows);
    return ok ? rows.length : 0;
  } catch (e) {
    console.error(JSON.stringify({ evt: "anomaly_notify_error", err: String(e) }));
    return 0;
  }
}

export async function GET(request: Request): Promise<Response> {
  const started = Date.now();
  try {
    const url = new URL(request.url);
    authorize(request, url);
    const subs = await loadSubs();
    if (subs.size === 0) return json({ subs: 0, sent: 0 }, { sMaxAge: 0 });

    const now = new Date();
    const kst = toKst(now);
    const nowKey = yyyymmdd(kst) + hhmm(kst.hour);

    const today = yyyymmdd(kst);
    const dustHour = kst.minute >= 20 && kst.minute < 30;
    const all = [...subs.values()];

    // 실패하면 특보 판단을 건너뛴다(빈 목록으로 보면 '해제'로 잘못 알린다)
    const pwn = all.some((r) => r.prefs.warn)
      ? await callDataGoKr<PwnStatusItem>(PWN, { pageNo: 1, numOfRows: 10 })
          .then((items) => items[0] ?? null)
          .catch(() => null)
      : null;

    const grids = new Map<string, ReturnType<typeof nearTerm>>();
    const airs = new Map<string, Promise<AirRow | null>>();
    const forecasts = new Map<string, Promise<VilageHour[] | null>>();
    const dusts = new Map<string, ReturnType<typeof dustToday>>();
    let sent = 0;
    let removed = 0;
    const errors: string[] = [];

    // 만료된 구독(기준 위치 id). 지울 때 다른 지역 행도 함께 지워지므로 남은 행은 건너뛴다
    const dead = new Set<string>();
    for (const [id, r] of subs) {
      const base = id.split("~")[0];
      if (dead.has(base)) continue;
      const state = { ...r.state };
      const messages: PushMessage[] = [];
      const quiet = isQuietHour(r.prefs.quiet, kst.hour);
      if (pwn && r.prefs.warn) {
        const area = warnArea(r.place);
        const w = decideWarnings(state.warn, activeWarnings(pwn.t6, area), preliminaryWarnings(pwn.t7, area), r.place.name);
        state.warn = w.warn;
        if (w.message) messages.push(w.message);
      }
      if (r.prefs.rain) {
        const { nx, ny } = latLonToGrid(r.place.lat, r.place.lon);
        const key = `${nx},${ny}`;
        if (!grids.has(key)) grids.set(key, nearTerm(nx, ny, now));
        const near = await grids.get(key)!;
        if (near) {
          const rain = decideRain(state.rain, near.pty, near.soon, nowKey, quiet, r.place.name);
          state.rain = rain.rain;
          if (rain.message) messages.push(rain.message);
        }
      }
      if (r.prefs.dust && dustHour) {
        state.station ??= await nearestAirStation(r.place.lat, r.place.lon).catch(() => undefined);
        const station = state.station;
        if (station) {
          if (!airs.has(station)) airs.set(station, airNow(station).then((a) => a ?? null, () => null));
          const air = await airs.get(station)!;
          if (air) {
            const d = decideDust(state, air, today, quiet, r.place.name);
            state.dust = d.dust;
            state.dustDay = d.dustDay;
            if (d.message) messages.push(d.message);
          }
        }
      }

      if (isPrimary(id) && briefDue(r.prefs.brief, state.briefDay, kst.hour, today)) {
        const { nx, ny } = latLonToGrid(r.place.lat, r.place.lon);
        const key = `${nx},${ny}`;
        if (!forecasts.has(key)) forecasts.set(key, vilageFcst(nx, ny, now).then((f) => groupVilage(f.items), () => null));
        const region = dustRegion(r.place);
        if (!dusts.has(region)) dusts.set(region, dustToday(region, today));
        const hours = await forecasts.get(key)!;
        const m = hours && briefMessage(hours, today, await dusts.get(region)!, r.place.name);
        // 예보를 못 받으면 다음 회차에 다시 본다
        if (m) {
          messages.push(m);
          state.briefDay = today;
        }
      }

      let gone = false;
      let failed = false;
      // 같은 tag는 알림 센터에서 덮어쓰므로 다른 지역 알림은 tag에 좌표를 붙인다
      const suffix = isPrimary(id) ? "" : id.slice(id.indexOf("~"));
      for (const m of messages) {
        const res = await send(r.sub, suffix ? { ...m, tag: m.tag + suffix } : m);
        if (res === "ok") sent++;
        if (res === "error") {
          failed = true;
          errors.push(`${id}:${m.tag}`);
        }
        if (res === "gone") gone = true;
      }
      if (gone) {
        dead.add(base);
        await deleteSub(base);
        removed++;
      } else if (!failed && JSON.stringify(state) !== JSON.stringify(r.state)) {
        // 발송이 실패하면 상태를 그대로 둬서 다음 회차에 다시 보낸다
        await saveSub(id, { ...r, state });
      }
    }
    const anomalies = await notifyAnomalies(subs, kst.hour);
    const result = { subs: [...subs.keys()].filter(isPrimary).length, places: subs.size, grids: grids.size, stations: airs.size, briefs: forecasts.size, warnings: pwn !== null, sent, removed, errors, anomalies };
    // 회차 이력: 알림이 안 왔을 때 점검이 돌았는지·무엇을 보냈는지 되짚는다
    logEvent("cron", "push_round", { ...result, errors: errors.length, ms: Date.now() - started });
    await flushMonitor();
    return json(result, { sMaxAge: 0 });
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 401)) {
      logEvent("cron", "cron_error", { msg: e instanceof Error ? e.message : String(e), ms: Date.now() - started });
      await flushMonitor();
    }
    return json({ error: e instanceof Error ? e.message : String(e) }, { sMaxAge: 0, status: e instanceof HttpError ? e.status : 502 });
  }
}
