-- weather-web의 Supabase 스키마. 전용 롤(weather_app)로 접속한다. PostgREST에는 노출하지 않는다.
-- 비밀번호는 여기 두지 않는다. SQL Editor에서 한 번: alter role weather_app password '<무작위 비밀번호>';
-- 되돌리기: select cron.unschedule('weather-push-check'); select cron.unschedule('weather-event-log-prune'); drop schema weather cascade; drop role weather_app;

create schema if not exists weather;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'weather_app') then
    create role weather_app login noinherit;
  end if;
end
$$;

revoke all on schema weather from public, anon, authenticated;
grant usage on schema weather to weather_app;

-- 웹푸시 구독. id는 endpoint 해시, state는 알림 중복 방지 상태(server/push-rules.ts)
-- 한 행 = 한 구독·한 위치. 저장 지역 전체 알림의 다른 지역은 id가 "<기준 id>~<lat>,<lon>"인 행으로 둔다(server/push-store.ts)
create table if not exists weather.push_subs (
  id text primary key,
  sub jsonb not null,
  place jsonb not null,
  state jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
-- 알림 종류·조용한 시간·아침 브리핑 시각(server/push-rules.ts PushPrefs). 비어 있으면 기본값(전부 켜짐, 23~6시 쉼, 브리핑 없음)
alter table weather.push_subs add column if not exists prefs jsonb not null default '{}';
grant select, insert, update, delete on weather.push_subs to weather_app;

-- data.go.kr 일일 호출량·오류(KST 날짜 기준)
create table if not exists weather.api_quota (
  day date not null,
  service text not null,
  calls int not null default 0,
  errors int not null default 0,
  last_error jsonb,
  primary key (day, service)
);
grant select, insert, update on weather.api_quota to weather_app;

-- 갱신 후 오늘 호출 수를 돌려준다. p_error는 {code, message}, 실패일 때만 last_error를 덮는다.
drop function if exists weather.bump_quota(text, boolean, jsonb);
create function weather.bump_quota(p_service text, p_ok boolean, p_error jsonb default null)
returns int
language sql
set search_path = ''
as $$
  insert into weather.api_quota (day, service, calls, errors, last_error)
  values ((now() at time zone 'Asia/Seoul')::date, p_service, 1, case when p_ok then 0 else 1 end,
          case when p_ok then null else p_error end)
  on conflict (day, service) do update set
    calls = weather.api_quota.calls + 1,
    errors = weather.api_quota.errors + excluded.errors,
    last_error = coalesce(excluded.last_error, weather.api_quota.last_error)
  returning calls;
$$;
revoke all on function weather.bump_quota(text, boolean, jsonb) from public, anon, authenticated;
grant execute on function weather.bump_quota(text, boolean, jsonb) to weather_app;

-- 외부 API 응답 이상(형식 변경·거부). 하루·서비스·오퍼레이션·종류마다 한 행, 푸시하면 notified_at (server/anomaly.ts)
create table if not exists weather.api_anomaly (
  day date not null,
  service text not null,
  op text not null,
  kind text not null,
  detail text not null,
  count int not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  notified_at timestamptz,
  primary key (day, service, op, kind)
);
grant select, insert, update on weather.api_anomaly to weather_app;
-- Supabase가 새 테이블에 RLS를 자동으로 켠다. 정책이 없으면 weather_app의 쓰기가 막히므로 이 롤에만 전체 허용
drop policy if exists weather_app_all on weather.api_anomaly;
create policy weather_app_all on weather.api_anomaly for all to weather_app using (true) with check (true);

-- 디버깅 이벤트(클라이언트 오류·저장본 표시·첫 화면 시간·기능 사용, 푸시 발송 실패, 점검 회차). server/events.ts
-- 좌표·지명·구독 endpoint는 넣지 않는다. 30일 지나면 매일 04:15(UTC)에 지운다.
create table if not exists weather.event_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  source text not null,
  kind text not null,
  detail jsonb not null default '{}'
);
create index if not exists event_log_at on weather.event_log (at desc);
create index if not exists event_log_kind_at on weather.event_log (kind, at desc);
grant select, insert on weather.event_log to weather_app;
drop policy if exists weather_app_all on weather.event_log;
create policy weather_app_all on weather.event_log for all to weather_app using (true) with check (true);

select cron.schedule(
  'weather-event-log-prune',
  '15 4 * * *',
  $job$ delete from weather.event_log where at < now() - interval '30 days' $job$
);

-- 닫힌 앱 푸시 점검: 10분마다, 구독이 있을 때만 /api/push-check 호출.
-- Vault에 자신의 배포 URL과 토큰(Vercel CRON_SECRET과 같은 값)을 등록한다.
--   select vault.create_secret('https://your-app.example.com/api/push-check', 'weather_push_check_url');
--   select vault.create_secret('<CRON_SECRET>', 'weather_push_check_token');

select cron.schedule(
  'weather-push-check',
  '*/10 * * * *',
  $job$
  select net.http_get(
    url := target.decrypted_secret,
    headers := jsonb_build_object('Authorization', 'Bearer ' || token.decrypted_secret),
    timeout_milliseconds := 30000
  )
  from vault.decrypted_secrets as target
  cross join vault.decrypted_secrets as token
  where target.name = 'weather_push_check_url'
    and token.name = 'weather_push_check_token'
    and target.decrypted_secret <> ''
    and token.decrypted_secret <> ''
    and exists (select 1 from weather.push_subs)
  $job$
);
