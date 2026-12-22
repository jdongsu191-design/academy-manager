-- 초중등(course='mid') 일일N제 — 책(세트) 통째 부여 + 시작일 (2026-12-08)
-- Supabase SQL Editor 에서 한 번 실행한다. (20261208_naje_mid_steps.sql 위에 얹는다)
--
-- 사용자 결정: 초중등은 단계·문항 선별이 없고 일~목 한 권을 통째로 부여한다. 시작일은 학생에게 안내되는 날짜일 뿐
--   잠금이 아니다(부여되면 시작일 전에도 풀 수 있다 — 미리 공부하는 학생을 위해). 그래서 naje_eligible 은 손대지 않는다.
-- 저장 모양: naje_assignments.steps = {1,2,3,4,5}, excluded_problems = {}, start_date = 시작일(없을 수 있음).
begin;

alter table public.naje_assignments add column if not exists start_date date;

-- 학생 목록 — 20261208_naje_mid_steps 판 + start_date
create or replace function public.naje_list_for_student(p_student_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u public.users; a record; st integer; sets jsonb := '[]'; steps jsonb; days jsonb; cnt integer; sub public.naje_submissions; answered integer; d public.naje_daily;
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active';
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_student'); end if;
  for a in select s.id, s.title, s.target_grade, s.folder_name, s.week_number, s.subject, s.created_at, s.course, s.level, asg.steps as asg_steps, asg.start_date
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
      'course', coalesce(a.course, 'high'), 'level', a.level, 'start_date', a.start_date,
      'steps', steps, 'days', days));
  end loop;
  return jsonb_build_object('ok', true, 'sets', sets, 'server_now', now(), 'today', naje_kst_today());
end $$;
commit;

-- 확인: select student_id, steps, start_date from naje_assignments a join naje_sets s on s.id = a.set_id where s.course = 'mid';
