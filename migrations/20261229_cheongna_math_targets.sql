-- 청라관 수학집중(1to5) 조사 전용 명단 — 2026-12-29 (사용자 승인 12/29)
-- 수학집중 조사 대상은 출결 명단(cr_members)과 별개로 cr_math_targets 에 둔다. 종류 math 의 토큰은 이 표에서 찾는다.
-- 되돌리기: drop table cr_math_targets; RPC 2개는 migrations/20261229_cheongna_survey_math_kind.sql 판으로 재생성

create table if not exists public.cr_math_targets (
  student_id   uuid primary key references public.users(id) on delete cascade,
  survey_token text unique,
  added_on     date not null default current_date,
  added_by     uuid,
  note         text
);
grant select, insert, update, delete on public.cr_math_targets to anon, authenticated;

create or replace function public.cr_survey_get(p_token text, p_kind text default 'regular')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare sid uuid; u record; r record;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if p_kind not in ('regular','math') then return jsonb_build_object('ok', false, 'error', 'bad_kind'); end if;
  if p_kind = 'math' then
    select student_id into sid from cr_math_targets where survey_token = p_token;
    if sid is null then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  else
    select student_id into sid from cr_members where survey_token = p_token and (left_on is null or left_on >= current_date);
    if sid is null then
      if exists (select 1 from cr_members where survey_token = p_token) then return jsonb_build_object('ok', false, 'error', 'left'); end if;
      return jsonb_build_object('ok', false, 'error', 'bad_token');
    end if;
  end if;
  select name, school, grade into u from users where id = sid;
  select * into r from cr_survey_responses where student_id = sid and kind = p_kind;
  return jsonb_build_object('ok', true,
    'kind', p_kind,
    'student', jsonb_build_object('name', u.name, 'school', u.school, 'grade', u.grade),
    'status', coalesce(r.status, 'none'),
    'answers', coalesce(r.answers, '{}'::jsonb),
    'submitted_at', r.submitted_at,
    'can_edit', (r.id is null or r.status = 'reopened'));
end $$;

create or replace function public.cr_survey_submit(p_token text, p_answers jsonb, p_kind text default 'regular')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare sid uuid; r record; d text; a jsonb; k int := 0;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if p_kind not in ('regular','math') then return jsonb_build_object('ok', false, 'error', 'bad_kind'); end if;
  if p_kind = 'math' then
    select student_id into sid from cr_math_targets where survey_token = p_token;
    if sid is null then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  else
    select student_id into sid from cr_members where survey_token = p_token and (left_on is null or left_on >= current_date);
    if sid is null then
      if exists (select 1 from cr_members where survey_token = p_token) then return jsonb_build_object('ok', false, 'error', 'left'); end if;
      return jsonb_build_object('ok', false, 'error', 'bad_token');
    end if;
  end if;
  if jsonb_typeof(p_answers) <> 'object' then return jsonb_build_object('ok', false, 'error', 'bad_answers'); end if;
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
  select * into r from cr_survey_responses where student_id = sid and kind = p_kind;
  if found and r.status <> 'reopened' then return jsonb_build_object('ok', false, 'error', 'locked'); end if;
  insert into cr_survey_responses (student_id, kind, answers, submitted_at, status, applied_schedule_id, applied_at, applied_by)
  values (sid, p_kind, p_answers, now(), 'submitted', null, null, null)
  on conflict (student_id, kind) do update set answers = excluded.answers, submitted_at = now(), status = 'submitted',
    applied_schedule_id = null, applied_at = null, applied_by = null;
  return jsonb_build_object('ok', true);
end $$;
