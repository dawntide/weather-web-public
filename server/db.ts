// weather 스키마 권한을 가진 전용 롤(weather_app)로 접속한다.
// 서버리스라 Supavisor 풀러(6543, transaction 모드)를 쓰고, 그 모드는 prepared statement를 못 쓴다.
import postgres from "postgres";
import { HttpError } from "./http.js";

let client: postgres.Sql | null = null;

export function db(): postgres.Sql {
  if (client) return client;
  const url = process.env.WEATHER_DATABASE_URL;
  if (!url) throw new HttpError(503, "WEATHER_DATABASE_URL 환경변수가 설정되지 않았습니다");
  client = postgres(url, { prepare: false, max: 1, idle_timeout: 5, connect_timeout: 5 });
  return client;
}
