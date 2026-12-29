-- 청라관 스케줄 조사 종류(kind) 추가 — 2026-12-29 (사용자 승인 12/29)
-- 기존 조사(regular) 옆에 '스케줄 조사(수학집중)'(math) 를 같은 링크(토큰)로 받는다: schedule.html?k=토큰&t=math
-- 되돌리기: drop index cr_survey_responses_student_kind_uq; alter table cr_survey_responses add constraint cr_survey_responses_student_id_key unique (student_id);
--           alter table cr_survey_responses drop column kind; RPC 2개는 migrations/20261221_cheongna_survey.sql 판으로 재생성
-- 영향 행: 기존 응답 10행은 kind='regular' 기본값만 채워지고 내용 무변경. 주의: 되돌릴 때 math 행이 있으면 유일 제약 복원 전에 지워야 한다

alter table public.cr_survey_responses add column if not exists kind text not null default 'regular'
  check (kind in ('regular','math'));
alter table public.cr_survey_responses drop constraint if exists cr_survey_responses_student_id_key;
create unique index if not exists cr_survey_responses_student_kind_uq on public.cr_survey_responses (student_id, kind);

-- 학생: 토큰으로 내 조사 상태 읽기 (종류별)
create or replace function public.cr_survey_get(p_token text, p_kind text default 'regular')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; u record; r record;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if p_kind not in ('regular','math') then return jsonb_build_object('ok', false, 'error', 'bad_kind'); end if;
  select * into m from cr_members where survey_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if m.left_on is not null and m.left_on < current_date then return jsonb_build_object('ok', false, 'error', 'left'); end if;
  select name, school, grade into u from users where id = m.student_id;
  select * into r from cr_survey_responses where student_id = m.student_id and kind = p_kind;
  return jsonb_build_object('ok', true,
    'kind', p_kind,
    'student', jsonb_build_object('name', u.name, 'school', u.school, 'grade', u.grade),
    'status', coalesce(r.status, 'none'),
    'answers', coalesce(r.answers, '{}'::jsonb),
    'submitted_at', r.submitted_at,
    'can_edit', (r.id is null or r.status = 'reopened'));
end $$;

-- 학생: 제출 (첫 제출 또는 관리자가 다시 연 경우만), 종류별
create or replace function public.cr_survey_submit(p_token text, p_answers jsonb, p_kind text default 'regular')
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare m record; r record; d text; a jsonb; k int := 0;
begin
  if p_token is null or length(p_token) < 8 then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if p_kind not in ('regular','math') then return jsonb_build_object('ok', false, 'error', 'bad_kind'); end if;
  select * into m from cr_members where survey_token = p_token;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_token'); end if;
  if m.left_on is not null and m.left_on < current_date then return jsonb_build_object('ok', false, 'error', 'left'); end if;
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
  select * into r from cr_survey_responses where student_id = m.student_id and kind = p_kind;
  if found and r.status <> 'reopened' then return jsonb_build_object('ok', false, 'error', 'locked'); end if;
  insert into cr_survey_responses (student_id, kind, answers, submitted_at, status, applied_schedule_id, applied_at, applied_by)
  values (m.student_id, p_kind, p_answers, now(), 'submitted', null, null, null)
  on conflict (student_id, kind) do update set answers = excluded.answers, submitted_at = now(), status = 'submitted',
    applied_schedule_id = null, applied_at = null, applied_by = null;
  return jsonb_build_object('ok', true);
end $$;

-- 옛 서명(2·1인자) 함수는 default 인자가 있는 새 함수와 겹치므로 제거
drop function if exists public.cr_survey_get(text);
drop function if exists public.cr_survey_submit(text, jsonb);
grant execute on function public.cr_survey_get(text, text), public.cr_survey_submit(text, jsonb, text) to anon, authenticated;
