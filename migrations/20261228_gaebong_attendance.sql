-- 개봉관 출결 — 청라관(cr_) 표·RPC 를 접두어 gb_ 로 복제 (2026-12-28, tools/cheongna/clone_gaebong.py 생성)
-- 데이터는 분원별 완전 분리. 아래는 20261203_cheongna_attendance.sql + 20261221_cheongna_survey.sql 의 치환본

-- 개봉관 전용 독서실 출결 (gaebong.html) — 2026-12-03 1차
-- 기존 독서실 표(reading_room_*)와 완전히 분리. 접두어 gb_
-- ⚠ DDL 은 사용자가 Supabase SQL Editor 에서 직접 실행

-- 1. 등록 학생
create table if not exists gb_members (
  student_id  uuid primary key references users(id) on delete cascade,
  kiosk_code  text unique,                       -- 키오스크 코드(연락처 뒤 4자리 기본, 충돌 시 변경)
  joined_on   date not null default current_date,
  left_on     date,                              -- 비면 재원
  note        text,
  created_at  timestamptz not null default now()
);

-- 2. 주간 스케줄 — 적용 시작일(그 주 월요일) 버전. 바꿔도 지난 주 계산이 안 바뀐다
create table if not exists gb_schedules (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references users(id) on delete cascade,
  effective_from date not null,                  -- 월요일
  slots          jsonb not null default '{}',    -- {"1":[["16:00","19:00"],["20:00","22:00"]], ... "5":[...]}  1=월 … 5=금, 하루 최대 2구간
  weekly_minutes int  not null default 0,        -- slots 합(저장 때 계산)
  created_by     uuid,
  created_at     timestamptz not null default now(),
  unique (student_id, effective_from)
);
create index if not exists gb_schedules_student_idx on gb_schedules(student_id, effective_from desc);

-- 3. 출결 — 학생×날짜 한 행
create table if not exists gb_attendance (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references users(id) on delete cascade,
  attend_date    date not null,
  check_in       time,
  check_out      time,
  outs           jsonb not null default '[]',    -- [{"out":"18:00","back":"18:40"}, ...]  back 이 없으면 외출 중
  excuse         text,                           -- 면제 사유(병결·학교행사·기타). 있으면 그날 계획을 분모에서 뺀다
  memo           text,
  last_action_at timestamptz,
  last_action_type text,                         -- in | out | back | leave
  unique (student_id, attend_date)
);
create index if not exists gb_attendance_date_idx on gb_attendance(attend_date);

-- 4. 판정 수치
create table if not exists gb_settings (
  key   text primary key,
  value jsonb not null
);
insert into gb_settings(key, value) values
  ('late_grace_min',  '10'),     -- 계획 시작 + N분까지 정상
  ('early_leave_min', '10'),     -- 계획 종료 − N분 이전 하원이면 조퇴
  ('out_counts',      'true')    -- 외출 시간을 실제 공부시간에서 뺀다
on conflict (key) do nothing;

-- 권한: 다른 독서실 표와 같은 수준(anon 읽기·쓰기). RLS 전면 정리는 별도 작업
grant select, insert, update, delete on gb_members, gb_schedules, gb_attendance, gb_settings to anon, authenticated;


-- 개봉관 스케줄 조사 (schedule-gaebong.html + gaebong.html 📋 탭) — 2026-12-21
-- 학생별 고유 링크(gb_members.survey_token)로 월~금 등원·점심·타학원·하원을 받아 gb_survey_responses 에 담고,
-- 관리자가 gaebong.html 에서 공부 구간으로 바꿔 gb_schedules 에 반영한다.
-- 학생 쪽 읽기·쓰기는 토큰 검증 RPC 두 개로만.

alter table public.gb_members add column if not exists survey_token text unique;

create table if not exists public.gb_survey_responses (
  id                  uuid primary key default gen_random_uuid(),
  student_id          uuid not null unique references public.users(id) on delete cascade,
  answers             jsonb not null default '{}',
  -- {"1":{"off":false,"in":"16:00","out":"22:00","lunch":["18:00","18:40"],"acad":[{"from":"19:00","to":"20:30","subject":"영어"}]}, "2":{...}, ... "5":{...}}
  submitted_at        timestamptz not null default now(),
  status              text not null default 'submitted' check (status in ('submitted','applied','reopened')),
  applied_schedule_id uuid references public.gb_schedules(id) on delete set null,
  applied_at          timestamptz,
  applied_by          uuid,
  note                text
);
grant select, insert, update, delete on public.gb_survey_responses to anon, authenticated;

-- 학생: 토큰으로 내 조사 상태 읽기
create or replace function public.gb_survey_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; u record; r record;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  select * into m from gb_members where survey_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if m.left_on is not null and m.left_on < current_date then return jsonb_build_object('ok', false, 'error', 'left'); end if;
  select name, school, grade into u from users where id = m.student_id;
  select * into r from gb_survey_responses where student_id = m.student_id;
  return jsonb_build_object('ok', true,
    'student', jsonb_build_object('name', u.name, 'school', u.school, 'grade', u.grade),
    'status', coalesce(r.status, 'none'),
    'answers', coalesce(r.answers, '{}'::jsonb),
    'submitted_at', r.submitted_at,
    'can_edit', (r.id is null or r.status = 'reopened'));
end $$;

-- 학생: 제출 (첫 제출 또는 관리자가 다시 연 경우만)
create or replace function public.gb_survey_submit(p_token text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; r record; d text; a jsonb; k int := 0;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  select * into m from gb_members where survey_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if m.left_on is not null and m.left_on < current_date then return jsonb_build_object('ok', false, 'error', 'left'); end if;
  if jsonb_typeof(p_answers) <> 'object' then return jsonb_build_object('ok', false, 'error', 'bad_answers'); end if;
  -- 요일 1~5 만, 안 오는 날이 아니면 등원·하원 필수
  for d in select * from jsonb_object_keys(p_answers) loop
    if d not in ('1','2','3','4','5') then return jsonb_build_object('ok', false, 'error', 'bad_day'); end if;
    a := p_answers -> d;
    if jsonb_typeof(a) <> 'object' then return jsonb_build_object('ok', false, 'error', 'bad_day'); end if;
    if coalesce((a ->> 'off')::boolean, false) = false then
      if coalesce(a ->> 'in', '') !~ '^\d\d:\d\d$' or coalesce(a ->> 'out', '') !~ '^\d\d:\d\d$' then return jsonb_build_object('ok', false, 'error', 'missing_time', 'day', d); end if;
      if (a ->> 'in') >= (a ->> 'out') then return jsonb_build_object('ok', false, 'error', 'order', 'day', d); end if;
      k := k + 1;
    end if;
  end loop;
  if k = 0 then return jsonb_build_object('ok', false, 'error', 'all_off'); end if;
  select * into r from gb_survey_responses where student_id = m.student_id;
  if found and r.status <> 'reopened' then return jsonb_build_object('ok', false, 'error', 'locked'); end if;
  insert into gb_survey_responses (student_id, answers, submitted_at, status, applied_schedule_id, applied_at, applied_by)
  values (m.student_id, p_answers, now(), 'submitted', null, null, null)
  on conflict (student_id) do update set answers = excluded.answers, submitted_at = now(), status = 'submitted',
    applied_schedule_id = null, applied_at = null, applied_by = null;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.gb_survey_get(text), public.gb_survey_submit(text, jsonb) to anon, authenticated;


-- 키오스크 실시간 현황(관리 화면 LIVE 카드) — 청라관과 같이 발행 목록에 추가
alter publication supabase_realtime add table public.gb_attendance;
