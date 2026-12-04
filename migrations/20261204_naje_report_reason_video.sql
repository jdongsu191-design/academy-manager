-- N제 문항 오류 제보: 제보 항목에 '해설영상이 이해가 잘 안 됨'(video) 추가 (2026-12-04)
-- 20261124_naje_error_reports.sql 적용 후 실행. CHECK 제약과 제출 RPC 의 허용 목록을 함께 넓힌다. 다른 RPC 는 reason 을 그대로 전달만 하므로 무수정.
begin;

alter table public.naje_error_reports drop constraint if exists naje_error_reports_reason_check;
alter table public.naje_error_reports add constraint naje_error_reports_reason_check
  check (reason in ('book','answer','invisible','video','custom'));

create or replace function public.naje_report_submit(
  p_student_id uuid, p_set_id uuid, p_no integer, p_reason text, p_detail text default null,
  p_phase text default 'solving', p_day_id uuid default null, p_step integer default null, p_answer text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_detail text := nullif(left(btrim(coalesce(p_detail, '')), 500), '');
  v_phase  text := case when p_phase = 'result' then 'result' else 'solving' end;
  v_ans    text := nullif(left(btrim(coalesce(p_answer, '')), 60), '');
  v_id     uuid;
begin
  if not exists(select 1 from users where id = p_student_id and role = 'student' and status = 'active') then
    return jsonb_build_object('ok', false, 'msg', '학생 계정을 확인할 수 없습니다');
  end if;
  if p_reason is null or p_reason not in ('book','answer','invisible','video','custom') then
    return jsonb_build_object('ok', false, 'msg', '제보 항목을 골라 주세요');
  end if;
  if p_reason = 'custom' and v_detail is null then
    return jsonb_build_object('ok', false, 'msg', '내용을 적어 주세요');
  end if;
  if not exists(select 1 from naje_problems where set_id = p_set_id and problem_number = p_no) then
    return jsonb_build_object('ok', false, 'msg', '문항을 찾을 수 없습니다');
  end if;
  -- 이 학생에게 부여된 N제인지(단계 부여 또는 요일 부여)
  if not exists(select 1 from naje_assignments where student_id = p_student_id and set_id = p_set_id)
     and not exists(select 1 from naje_daily where student_id = p_student_id and set_id = p_set_id) then
    return jsonb_build_object('ok', false, 'msg', '부여되지 않은 N제입니다');
  end if;

  select id into v_id from naje_error_reports
   where student_id = p_student_id and set_id = p_set_id and problem_number = p_no and reason = p_reason and status = 'open'
   order by created_at desc limit 1;
  if v_id is not null then
    update naje_error_reports
       set detail = coalesce(v_detail, detail), phase = v_phase, my_answer = coalesce(v_ans, my_answer),
           day_id = coalesce(p_day_id, day_id), step = coalesce(p_step, step), updated_at = now()
     where id = v_id;
    return jsonb_build_object('ok', true, 'id', v_id, 'dup', true);
  end if;
  insert into naje_error_reports(student_id, set_id, problem_number, reason, detail, phase, day_id, step, my_answer)
  values (p_student_id, p_set_id, p_no, p_reason, v_detail, v_phase, p_day_id, p_step, v_ans)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id, 'dup', false);
end $$;

commit;

-- 확인
-- select pg_get_constraintdef(oid) from pg_constraint where conname = 'naje_error_reports_reason_check';
