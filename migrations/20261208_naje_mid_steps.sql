-- 초중등(course='mid') 일일N제 응시 — "단계" = 요일, 한 요일 = 12문항 (2026-12-08)
-- Supabase SQL Editor 에서 한 번 실행한다. 적용 전엔 초중등 세트의 단계 범위가 8문항씩으로 잘려 나온다.
--
-- 구조: 고등 세트는 그대로(8문항 = 1단계, 81~ 킬러). 초중등 세트는 문항 번호를 일1=1 … 목12=60 으로 펴 두었으니
--       단계 d(1 일·2 월·3 화·4 수·5 목) = 문항 (d-1)*12+1 ~ d*12. naje_assignments.steps 에 1~5 를 넣으면 그 요일이 부여된다.
--       단계 → 번호 범위·이름을 세트 기준으로 고르는 오버로드(p_set_id 를 받는 것)를 더하고, 학생 RPC 세 개가 그걸 쓰게 바꾼다.
--       naje_eligible · naje_finalize · naje_start · naje_submit 등은 naje_step_problems 를 거치므로 그대로.
--       요일 부여(naje_daily)·템플릿은 고등 전용 — 초중등 세트는 화면에서 숨긴다.
begin;

-- ── 1. 세트 기준 헬퍼 ────────────────────────────────────────
create or replace function public.naje_set_course(p_set_id uuid) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select s.course from public.naje_sets s where s.id = p_set_id), 'high') $$;

create or replace function public.naje_step_lo(p_set_id uuid, p_step integer) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case when naje_set_course(p_set_id) = 'mid' then (p_step - 1) * 12 + 1 else naje_step_lo(p_step) end $$;

create or replace function public.naje_step_hi(p_set_id uuid, p_step integer) returns integer
language sql stable security definer set search_path = public, pg_temp as $$
  select case when naje_set_course(p_set_id) = 'mid' then p_step * 12 else naje_step_hi(p_step) end $$;

create or replace function public.naje_step_name(p_set_id uuid, p_step integer) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when naje_set_course(p_set_id) = 'mid'
    then case p_step when 1 then '일요일' when 2 then '월요일' when 3 then '화요일' when 4 then '수요일' when 5 then '목요일' else p_step || '일차' end
    else naje_step_name(p_step) end $$;

create or replace function public.naje_step_type(p_set_id uuid, p_step integer) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select case when naje_set_course(p_set_id) = 'mid' then '초중등' else naje_step_type(p_step) end $$;

-- ── 2. 단계의 실제 문항 — 범위를 세트 기준으로 ─────────────────
create or replace function public.naje_step_problems(p_student_id uuid, p_set_id uuid, p_step integer)
returns table(id uuid, problem_number integer, image_url text, qr_url text, correct_answer text, level_name text)
language sql stable security definer set search_path = public, pg_temp as $$
  select p.id, p.problem_number, p.image_url, p.qr_url, p.correct_answer, p.level_name
  from public.naje_problems p
  left join public.naje_assignments a on a.student_id = p_student_id and a.set_id = p_set_id
  where p.set_id = p_set_id
    and p.problem_number between naje_step_lo(p_set_id, p_step) and naje_step_hi(p_set_id, p_step)
    and not (p.problem_number = any(coalesce(a.excluded_problems, '{}'::integer[])))
  order by p.problem_number;
$$;

-- ── 3. 학생 목록 (20261116_naje_daily 판 + course/level + 세트 기준 단계 이름) ──
create or replace function public.naje_list_for_student(p_student_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u public.users; a record; st integer; sets jsonb := '[]'; steps jsonb; days jsonb; cnt integer; sub public.naje_submissions; answered integer; d public.naje_daily;
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_student'); end if;
  for a in select s.id, s.title, s.target_grade, s.folder_name, s.week_number, s.subject, s.created_at, s.course, s.level, asg.steps as asg_steps
           from public.naje_sets s
           left join public.naje_assignments asg on asg.set_id = s.id and asg.student_id = p_student_id
           where asg.student_id is not null
              or exists(select 1 from public.naje_daily dd where dd.set_id = s.id and dd.student_id = p_student_id)
           order by s.created_at desc loop
    days := '[]';
    for d in select * from public.naje_daily dd where dd.set_id = a.id and dd.student_id = p_student_id order by dd.day_no loop
      days := days || jsonb_build_array(naje_day_json(p_student_id, d));
    end loop;
    steps := '[]';
    if jsonb_array_length(days) = 0 then   -- 요일 줄이 있으면 요일 화면만 (단계 목록은 숨긴다)
      for st in select unnest(coalesce(a.asg_steps, '{}'::integer[])) order by 1 loop
        select count(*) into cnt from naje_step_problems(p_student_id, a.id, st);
        if cnt = 0 then continue; end if;
        select * into sub from public.naje_submissions where student_id = p_student_id and set_id = a.id and step = st and day_id is null and not is_void;
        answered := 0;
        if found and sub.submitted_at is null then
          select count(*) into answered from jsonb_each_text(sub.answers) e where nullif(trim(e.value), '') is not null;
        end if;
        steps := steps || jsonb_build_array(jsonb_build_object('step', st, 'name', naje_step_name(a.id, st), 'type', naje_step_type(a.id, st),
          'total', cnt, 'status', coalesce(sub.status, 'todo'), 'answered', answered,
          'started_at', sub.started_at, 'submitted_at', sub.submitted_at,
          'correct_count', sub.result->'correct_count', 'graded', sub.result->'graded'));
        sub := null;
      end loop;
    end if;
    if jsonb_array_length(steps) = 0 and jsonb_array_length(days) = 0 then continue; end if;
    sets := sets || jsonb_build_array(jsonb_build_object('id', a.id, 'title', a.title, 'target_grade', a.target_grade,
      'folder_name', a.folder_name, 'week_number', a.week_number, 'subject', a.subject, 'created_at', a.created_at,
      'course', coalesce(a.course, 'high'), 'level', a.level,
      'steps', steps, 'days', days));
  end loop;
  return jsonb_build_object('ok', true, 'sets', sets, 'server_now', now(), 'today', naje_kst_today());
end $$;

-- ── 4. 단계의 문항 (정답 없음) — set 에 course/level, 단계 이름은 세트 기준 ──
create or replace function public.naje_get_step(p_student_id uuid, p_set_id uuid, p_step integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.naje_sets; sub public.naje_submissions; probs jsonb;
begin
  select * into s from public.naje_sets where id = p_set_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_set'); end if;
  if not naje_eligible(p_student_id, p_set_id, p_step) then return jsonb_build_object('ok', false, 'reason', 'not_eligible'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('no', pr.problem_number, 'image_url', pr.image_url, 'level_name', pr.level_name) order by pr.problem_number), '[]')
    into probs from naje_step_problems(p_student_id, p_set_id, p_step) pr;
  select * into sub from public.naje_submissions where student_id = p_student_id and set_id = p_set_id and step = p_step and not is_void;
  return jsonb_build_object('ok', true, 'submitted', sub.submitted_at is not null, 'status', coalesce(sub.status, 'todo'),
    'set', jsonb_build_object('id', s.id, 'title', s.title, 'target_grade', s.target_grade, 'week_number', s.week_number,
                              'course', coalesce(s.course, 'high'), 'level', s.level),
    'step', jsonb_build_object('step', p_step, 'name', naje_step_name(p_set_id, p_step), 'type', naje_step_type(p_set_id, p_step)),
    'problems', probs);
end $$;

-- ── 5. 응시 현황 (20261116 판) — 단계 이름만 세트 기준 ─────────
create or replace function public.naje_sub_list(p_actor_id uuid, p_set_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not naje_actor_ok(p_actor_id) then '[]'::jsonb else
    coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'student_id', u.id, 'name', u.name, 'school', u.school, 'grade', u.grade,
      'teacher_id', u.teacher_id, 'step', s.step, 'step_name', case when s.step is null then null else naje_step_name(p_set_id, s.step) end,
      'day_id', s.day_id, 'day_no', d.day_no, 'status', s.status,
      'started_at', s.started_at, 'submitted_at', s.submitted_at, 'away_count', s.away_count,
      'correct_count', s.result->'correct_count', 'total', s.result->'total', 'graded', s.result->'graded')
      order by u.name, d.day_no, s.step)
     from public.naje_submissions s join public.users u on u.id = s.student_id
     left join public.naje_daily d on d.id = s.day_id
     where s.set_id = p_set_id and not s.is_void), '[]'::jsonb) end;
$$;

-- ── 6. 권한 — 새 헬퍼는 RPC 안에서만 쓴다 ───────────────────
revoke all on function
  public.naje_set_course(uuid), public.naje_step_lo(uuid, integer), public.naje_step_hi(uuid, integer),
  public.naje_step_name(uuid, integer), public.naje_step_type(uuid, integer)
from public;
commit;

-- 확인 (실행 후):
-- select naje_step_lo(id, 2), naje_step_hi(id, 2), naje_step_name(id, 2) from naje_sets where course = 'mid' limit 1;   -- 13 | 24 | 월요일
-- select naje_step_lo(id, 2), naje_step_hi(id, 2), naje_step_name(id, 2) from naje_sets where course = 'high' limit 1;  -- 9 | 16 | 내신3점
