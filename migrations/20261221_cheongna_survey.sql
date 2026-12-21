-- 청라관 스케줄 조사 (schedule.html + cheongna.html 📋 탭) — 2026-12-21
-- 학생별 고유 링크(cr_members.survey_token)로 월~금 등원·점심·타학원·하원을 받아 cr_survey_responses 에 담고,
-- 관리자가 cheongna.html 에서 공부 구간으로 바꿔 cr_schedules 에 반영한다.
-- 학생 쪽 읽기·쓰기는 토큰 검증 RPC 두 개로만.

alter table public.cr_members add column if not exists survey_token text unique;

create table if not exists public.cr_survey_responses (
  id                  uuid primary key default gen_random_uuid(),
  student_id          uuid not null unique references public.users(id) on delete cascade,
  answers             jsonb not null default '{}',
  -- {"1":{"off":false,"in":"16:00","out":"22:00","lunch":["18:00","18:40"],"acad":[{"from":"19:00","to":"20:30","subject":"영어"}]}, "2":{...}, ... "5":{...}}
  submitted_at        timestamptz not null default now(),
  status              text not null default 'submitted' check (status in ('submitted','applied','reopened')),
  applied_schedule_id uuid references public.cr_schedules(id) on delete set null,
  applied_at          timestamptz,
  applied_by          uuid,
  note                text
);
grant select, insert, update, delete on public.cr_survey_responses to anon, authenticated;

-- 학생: 토큰으로 내 조사 상태 읽기
create or replace function public.cr_survey_get(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; u record; r record;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  select * into m from cr_members where survey_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if m.left_on is not null and m.left_on < current_date then return jsonb_build_object('ok', false, 'error', 'left'); end if;
  select name, school, grade into u from users where id = m.student_id;
  select * into r from cr_survey_responses where student_id = m.student_id;
  return jsonb_build_object('ok', true,
    'student', jsonb_build_object('name', u.name, 'school', u.school, 'grade', u.grade),
    'status', coalesce(r.status, 'none'),
    'answers', coalesce(r.answers, '{}'::jsonb),
    'submitted_at', r.submitted_at,
    'can_edit', (r.id is null or r.status = 'reopened'));
end $$;

-- 학생: 제출 (첫 제출 또는 관리자가 다시 연 경우만)
create or replace function public.cr_survey_submit(p_token text, p_answers jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; r record; d text; a jsonb; k int := 0;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  select * into m from cr_members where survey_token = p_token;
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
  select * into r from cr_survey_responses where student_id = m.student_id;
  if found and r.status <> 'reopened' then return jsonb_build_object('ok', false, 'error', 'locked'); end if;
  insert into cr_survey_responses (student_id, answers, submitted_at, status, applied_schedule_id, applied_at, applied_by)
  values (m.student_id, p_answers, now(), 'submitted', null, null, null)
  on conflict (student_id) do update set answers = excluded.answers, submitted_at = now(), status = 'submitted',
    applied_schedule_id = null, applied_at = null, applied_by = null;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.cr_survey_get(text), public.cr_survey_submit(text, jsonb) to anon, authenticated;
