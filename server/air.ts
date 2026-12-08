// 에어코리아 측정소별 실시간 측정정보(매시 갱신). /api/air와 미세먼지 푸시가 함께 쓴다.
import { callDataGoKr } from "./datagokr.js";

const ENDPOINT = "https://apis.data.go.kr/B552584/ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty";

export interface AirRow {
  dataTime: string;
  pm10Value: string;
  pm25Value: string;
  pm10Grade: string;
  pm25Grade: string;
}

export async function airNow(station: string): Promise<AirRow | undefined> {
  const rows = await callDataGoKr<AirRow>(ENDPOINT, {
    stationName: station,
    dataTerm: "DAILY",
    ver: "1.3",
    pageNo: 1,
    numOfRows: 1,
  });
  return rows[0];
}
