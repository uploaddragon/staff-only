-- 0010: 알림 (Web Push)
--
-- 흐름
--  - 앱이 "이 기기에서 알림 받기"를 누르면 브라우저가 준 구독 정보(주소+키)를 push_subscriptions에 저장해요.
--  - DB가 보낼 내용을 계산해서 서버 함수(send-push)에 넘기면, 함수가 암호화해서 각 기기로 보내요.
--      · 근무일 아침: 30분마다 도는 예약 작업(pg_cron)이 "지금 아침 알림 시간인 사람"을 찾아 보내요.
--      · 필독 공지: 공지가 올라오는 순간(트리거) 그 매장 멤버에게 보내요.
--  - 서버 함수 주소와 비밀값은 Vault(암호화 저장소)에 둬요. 이 파일에는 없어요.
--    → 배포 후 별도 설정 SQL(supabase/push-setup.local.sql, Git에 안 올라감)로 넣어요.
--
-- 이 파일은 여러 번 실행해도 괜찮아요.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- ── 기기별 구독 ───────────────────────────────────────────
create table if not exists public.push_subscriptions (
  endpoint text primary key, -- 브라우저 푸시 서버 주소 (기기마다 달라요)
  user_id uuid not null references auth.users (id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;

drop policy if exists "본인 구독 보기" on public.push_subscriptions;
create policy "본인 구독 보기" on public.push_subscriptions for select
  to authenticated using (user_id = auth.uid());
-- 추가·삭제는 아래 함수로만 해요

-- ── 사람별 알림 설정 ─────────────────────────────────────
create table if not exists public.notification_prefs (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  morning_enabled boolean not null default true,
  -- 서울 시각, 30분 단위 (예: 07:30, 08:00)
  morning_time time not null default '08:00'
    check (extract(second from morning_time) = 0 and extract(minute from morning_time) in (0, 30)),
  notice_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;

drop policy if exists "본인 알림 설정 보기" on public.notification_prefs;
drop policy if exists "본인 알림 설정 만들기" on public.notification_prefs;
drop policy if exists "본인 알림 설정 바꾸기" on public.notification_prefs;
create policy "본인 알림 설정 보기" on public.notification_prefs for select
  to authenticated using (user_id = auth.uid());
create policy "본인 알림 설정 만들기" on public.notification_prefs for insert
  to authenticated with check (user_id = auth.uid());
create policy "본인 알림 설정 바꾸기" on public.notification_prefs for update
  to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ── 구독 저장·삭제 (앱에서 불러요) ───────────────────────
-- 같은 기기를 다른 계정으로 쓰면 그 기기 구독은 마지막에 로그인한 사람 것이 돼요
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요해요.'; end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000 then raise exception '알림 주소가 올바르지 않아요.'; end if;
  insert into public.push_subscriptions (endpoint, user_id, p256dh, auth)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth)
  on conflict (endpoint) do update
    set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  insert into public.notification_prefs (user_id) values (auth.uid()) on conflict do nothing;
end;
$$;

create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
revoke execute on function public.delete_push_subscription(text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;

-- ── 보내기: 서버 함수 send-push 호출 ─────────────────────
-- messages: [{ endpoint, p256dh, auth, title, body, url, tag }]
-- Vault 설정 전이면 아무것도 안 하고 넘어가요 (공지 작성 같은 원래 동작은 막지 않아요)
create or replace function public.push_dispatch(p_messages jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_key text;
begin
  if p_messages is null or jsonb_array_length(p_messages) = 0 then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_function_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'push_secret';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'push_api_key';
  if v_url is null or v_secret is null then return; end if;
  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', v_secret, 'apikey', coalesce(v_key, '')),
    body := jsonb_build_object('messages', p_messages),
    timeout_milliseconds := 10000
  );
end;
$$;
revoke execute on function public.push_dispatch(jsonb) from public, anon, authenticated;

-- 보내다가 "이 기기는 더 이상 없음"(404/410)이 나온 구독을 지워요. 서버 함수만 비밀값으로 불러요
create or replace function public.prune_push_subscriptions(p_secret text, p_endpoints text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_secret is null or p_secret is distinct from
     (select decrypted_secret from vault.decrypted_secrets where name = 'push_secret') then
    raise exception 'forbidden';
  end if;
  delete from public.push_subscriptions where endpoint = any(p_endpoints);
end;
$$;
revoke execute on function public.prune_push_subscriptions(text, text[]) from public;
grant execute on function public.prune_push_subscriptions(text, text[]) to anon, authenticated;

-- ── 근무일 아침 알림 내용 계산 ───────────────────────────
-- 홈 화면(useTodayList)과 같은 규칙이에요
--  - 알바: 내가 담당인 매대만 / 점주: 모든 매대
--  - 알바가 근무 요일을 정했으면 근무일에만 보내고, "다음 근무일 전에 임박하는 상품"까지 세요
--  - 근무 요일이 없거나 점주면 매일 보내고, 임박일이 오늘이거나 지난 상품을 세요
--  - 오늘 뺄 상품·기간 지난 상품·안 읽은 필독 공지가 하나도 없으면 보내지 않아요
create or replace function public.push_morning_messages(p_now timestamptz default now())
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with clock as (
    select (p_now at time zone 'Asia/Seoul')::date as today,
           -- 30분 단위로 내림 (예약 작업이 몇 초 늦게 돌아도 맞게)
           make_time(extract(hour from (p_now at time zone 'Asia/Seoul'))::int,
                     (extract(minute from (p_now at time zone 'Asia/Seoul'))::int / 30) * 30, 0) as slot
  ),
  targets as (
    select distinct s.user_id
    from public.push_subscriptions s
    left join public.notification_prefs p on p.user_id = s.user_id
    cross join clock
    where coalesce(p.morning_enabled, true) and coalesce(p.morning_time, '08:00'::time) = clock.slot
  ),
  memberships as (
    select m.user_id, m.store_id, m.role, st.name as store_name, clock.today,
           case
             when m.role = 'staff' and cardinality(m.work_days) > 0 then
               (select min(clock.today + i) from generate_series(1, 7) i
                where extract(dow from clock.today + i)::smallint = any(m.work_days))
             else clock.today + 1
           end as cutoff
    from public.store_members m
    join targets t on t.user_id = m.user_id
    join public.stores st on st.id = m.store_id
    cross join clock
    where m.status = 'approved'
      and (m.role = 'owner' or cardinality(m.work_days) = 0
           or extract(dow from clock.today)::smallint = any(m.work_days))
  ),
  counts as (
    select ms.*,
      (select count(*) from public.products pr join public.categories c on c.id = pr.category_id
       where pr.store_id = ms.store_id and not pr.out_of_stock and pr.earliest_expiry is not null
         and (ms.role = 'owner' or c.assignee_id = ms.user_id)
         and pr.earliest_expiry >= ms.today
         and pr.earliest_expiry - c.warn_days < ms.cutoff) as due,
      (select count(*) from public.products pr join public.categories c on c.id = pr.category_id
       where pr.store_id = ms.store_id and not pr.out_of_stock and pr.earliest_expiry is not null
         and (ms.role = 'owner' or c.assignee_id = ms.user_id)
         and pr.earliest_expiry < ms.today) as expired,
      case when ms.role = 'staff' then
        (select count(*) from public.notices n
         where n.store_id = ms.store_id and n.is_required
           and not exists (select 1 from public.notice_reads r where r.notice_id = n.id and r.user_id = ms.user_id))
      else 0 end as unread
    from memberships ms
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
    'title', c.store_name || ' · 오늘 할 일',
    'body', concat_ws(' · ',
      case when c.due > 0 then '오늘 뺄 상품 ' || c.due || '개' end,
      case when c.expired > 0 then '기간 지난 상품 ' || c.expired || '개' end,
      case when c.unread > 0 then '안 읽은 필독 공지 ' || c.unread || '건' end),
    'url', '/',
    'tag', 'morning-' || c.store_id
  )), '[]'::jsonb)
  from counts c
  join public.push_subscriptions s on s.user_id = c.user_id
  where c.due + c.expired + c.unread > 0;
$$;
revoke execute on function public.push_morning_messages(timestamptz) from public, anon, authenticated;

create or replace function public.push_morning_run()
returns void
language sql security definer set search_path = ''
as $$
  select public.push_dispatch(public.push_morning_messages(now()));
$$;
revoke execute on function public.push_morning_run() from public, anon, authenticated;

-- ── 필독 공지가 올라오면 바로 ────────────────────────────
create or replace function public.push_on_required_notice()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not new.is_required then return new; end if;
  perform public.push_dispatch((
    select coalesce(jsonb_agg(jsonb_build_object(
      'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
      'title', '필독 공지 · ' || st.name,
      'body', new.title,
      'url', '/notices/' || new.id,
      'tag', 'notice-' || new.id
    )), '[]'::jsonb)
    from public.store_members m
    join public.stores st on st.id = m.store_id
    join public.push_subscriptions s on s.user_id = m.user_id
    left join public.notification_prefs p on p.user_id = m.user_id
    where m.store_id = new.store_id and m.status = 'approved'
      and m.user_id is distinct from new.author_id
      and coalesce(p.notice_enabled, true)
  ));
  return new;
end;
$$;

drop trigger if exists notices_push on public.notices;
create trigger notices_push
  after insert on public.notices
  for each row execute function public.push_on_required_notice();

-- ── 테스트 알림: 내 기기들로 한 번 보내 보기 ──────────────
create or replace function public.send_test_push()
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_messages jsonb;
begin
  if auth.uid() is null then raise exception '로그인이 필요해요.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'endpoint', endpoint, 'p256dh', p256dh, 'auth', auth,
    'title', '스태프온리 알림 테스트', 'body', '이 기기로 알림이 잘 와요 👍', 'url', '/settings', 'tag', 'test'
  )), '[]'::jsonb) into v_messages
  from public.push_subscriptions where user_id = auth.uid();
  perform public.push_dispatch(v_messages);
  return jsonb_array_length(v_messages);
end;
$$;
revoke execute on function public.send_test_push() from public, anon;
grant execute on function public.send_test_push() to authenticated;

-- ── 예약 작업: 30분마다 아침 알림 확인 ───────────────────
select cron.unschedule(jobid) from cron.job where jobname = 'push-morning';
select cron.schedule('push-morning', '*/30 * * * *', 'select public.push_morning_run()');
