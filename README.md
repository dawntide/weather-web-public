# weather-web

개인용 날씨 PWA. 기상청 단기·중기예보, 에어코리아, Open-Meteo 앙상블, 기상청 평년값을 서버리스 프록시로 모아 보여준다.

## 구조

```
api/          Vercel Functions (파일 하나 = 엔드포인트 하나)
  short.ts      0~3일   기상청 초단기실황·초단기예보 + 단기예보  캐시 10분
  mid.ts        4~10일  기상청 중기 육상예보 + 기온        캐시 30분
  ensemble.ts   11~33일 Open-Meteo ECMWF / GFS0.5 앙상블   캐시 30분
  air.ts        미세먼지 에어코리아 실시간                 캐시 30분
  normals.ts    평년값  기상청 API허브 sfc_norm1           캐시 1일
  alerts.ts     특보    기상청 기상특보 발효현황           캐시 5분
  uv.ts         자외선 Open-Meteo 캐시 30분. /api/pollen(꽃가루 기상청, 캐시 1시간)도 여기서(vercel.json 다시 쓰기, 함수 12개 제한)
  push.ts       웹푸시 구독 저장·해지
  push-check.ts 닫힌 앱 푸시 점검. Supabase Cron이 10분마다 호출
db/weather.sql  Supabase weather 스키마·전용 롤·cron 잡
  status.ts     오늘 외부 API 호출·오류 수와 일일 한도 대비 사용률 + 최근 7일 디버깅 이벤트(events). POST는 클라이언트 이벤트 수집(함수 12개 제한)
server/       프록시 공용 로직 (격자 변환, 발표시각, 응답 가공)
src/          PWA 프론트 (Vite + vite-plugin-pwa)
```

캐시는 `Cache-Control: s-maxage` + `stale-while-revalidate`로 Vercel CDN에 맡긴다. 함수 리전은 `icn1`(서울) 고정.

## 개발

```
npm install
cp .env.example .env.local   # 키 입력
npx vercel dev               # 프론트 + /api 함께 실행
npm test
```

## 환경변수

- `DATA_GO_KR_SERVICE_KEY` — 공공데이터포털 **Decoding** 키. 단기예보·중기예보·에어코리아·기상특보·꽃가루농도위험지수 조회서비스 활용신청 필요.
- `KMA_APIHUB_AUTH_KEY` — 기상청 API허브 인증키 (평년값).
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` — 웹푸시 키 쌍. `npx web-push generate-vapid-keys`.
- `VAPID_SUBJECT` — 웹푸시 운영자 연락처(`mailto:`) 또는 서비스의 HTTPS URL.
- `CRON_SECRET` — `/api/push-check` 호출 비밀값. `Authorization: Bearer <값>` 또는 `?key=<값>`.
- `WEATHER_DATABASE_URL` — 자신의 Supabase 트랜잭션 풀러(6543) 주소, weather 스키마만 쓰는 `weather_app` 롤(`db/weather.sql`). 푸시 구독 저장에 필요하고, 있으면 일일 호출 수도 쌓는다. 없으면 `/api/status`는 한도만 보여준다.

## 닫힌 앱 푸시

`db/weather.sql`로 스키마를 구성하고 Vault에 자신의 배포 URL과 Cron 토큰을 등록한다. SQL 파일에 설정 예시가 있다.

Hobby 플랜 Vercel Cron은 하루 1회만 돌아서, Supabase Cron(pg_cron + pg_net)이 10분마다 `GET /api/push-check`를 부른다
(구독이 있을 때만). 구독과 알림 상태는 Supabase의 `weather` 스키마에 저장한다.
회차마다 기상특보 1회 + 구독 위치 격자마다 초단기실황·초단기예보 각 1회를 호출한다. 비는 2시간 안 시작(또는 이미 내림)일 때 한 번,
마를 때까지 다시 안 보내고 23~06시는 쉰다. 특보는 새 발효·예비특보·해제를 시간과 무관하게 보낸다.
iOS는 홈 화면에 추가한 앱(16.4+)에서만 켤 수 있다.

## 호출량·오류 모니터링

외부 호출은 모두 `server/monitor.ts`의 `tracked()`를 거친다(data.go.kr은 `callDataGoKr`이 자동으로). 호출마다 `{"evt":"upstream","svc","op","ok","ms","code","err"}` 한 줄을 로그로 남기고, 실패는 error 레벨, 한도 80% 도달은 `quota_high` warning 한 줄이다. Hobby 런타임 로그는 1시간만 보존되므로 일일 집계는 Supabase `weather.api_quota`(KST 날짜·서비스별 calls, errors, last_error)에 `weather.bump_quota()`로 쌓는다.

data.go.kr 게이트웨이 오류(XML)는 `22 일일 호출 한도 초과`, `30 등록되지 않은 서비스키`처럼 코드로 바꿔 응답·로그에 남긴다.

일일 한도(개발계정): 단기·중기·특보 각 10,000, 에어코리아 대기오염·측정소 각 500. 위치 하나를 하루 종일 켜 둔 최악의 경우(CDN 창마다 1회 갱신) 단기 432, 중기 96, 특보 288, 대기오염 48이다. 푸시 스케줄러(10분 주기)는 위치 격자당 단기 288, 특보 144를 더한다. 측정소 목록은 함수 인스턴스가 새로 뜰 때마다 1회라 콜드 스타트 수만큼 쓴다.

## 화면 테스트(E2E)

`e2e/`에 Playwright로 주요 화면(첫 화면 카드, 저장본 먼저 그리기·앙상블 지연, 먼 날짜 펼치기, 레이더, API 실패·오프라인 저장본, 새로고침, 위치 검색·삭제, 카드 순서·숨기기, 두 곳 비교, 알림·아침 브리핑 설정)을 검증한다.
`/api/*`·지도 타일·지명 검색은 `e2e/fixtures.ts` 목 응답이고 시계는 2026-10-27 09:30 KST로 고정해 키·네트워크 없이 돈다.
빌드본을 `vite preview`로 띄워 모바일(Pixel 7)·데스크톱 크로미움 두 화면 크기로 돈다. 셀렉터는 클래스 대신 역할·접근성 이름·문구를 쓴다.

```
npx playwright install chromium   # 처음 한 번
npm run test:e2e
```

GitHub Actions(`.github/workflows/e2e.yml`)는 main 대상 PR에서만 타입 검사·단위 테스트·E2E를 돌린다(1회 약 2~3분).
화면 문구를 바꾸면 해당 테스트 기대값도 같이 고친다.

## 배포 전 확인

이 앱은 개인 사용을 전제로 한다. 서비스 URL을 널리 공유하기 전에 상태 조회와 푸시 구독 변경 경로에 적절한 접근 제한을 구성하고, 각 데이터 제공자의 이용 범위와 출처 표기 조건을 확인한다.
