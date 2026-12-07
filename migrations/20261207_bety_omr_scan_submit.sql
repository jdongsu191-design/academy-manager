-- 베티모의고사 — 종이 OMR 스캔 채점 저장 RPC (2026-12-07, 사용자 결정: 기제출은 스캔 결과로 덮어쓴다)
-- v2: bety_omr_events.kind CHECK 에 'scan' 이 없어 1차 적용본이 실패(12/07 실측) → 이력 insert 를 예외 무시 블록으로.
-- Supabase SQL Editor 에서 한 번 실행한다. 여러 번 실행해도 된다. 표·칸은 추가하지 않는다(함수 하나).
--
-- bety-admin.html 📷 OMR 채점 탭 [💾 채점 저장] 이 쪽(학생)마다 한 번씩 부른다.
--   · 관리자·데스크·부원장만. 학생 화면의 start 와 달리 오픈 시각·제한시간·bety_yn 검사는 하지 않는다(감독 하 종이 시험)
--   · 같은 (시험지, 학생) 의 유효한 제출(진행 중 포함)은 무효화(is_void) 하고 사유를 남긴다 → 활성 유니크(bety_omr_sub_active_uk) 자리가 비워진다
--   · 새 제출 행 + 답안 행(bety_omr_answers) 을 만들고 bety_omr_finalize 로 채점한다 (채점·출석부(weekend_bety.score) 반영은 기존 한 곳 그대로)
--   · p_answers 는 학생 화면과 같은 {"1":"3","22":"112"} 모양. 비운 문항(무응답·복수 마킹)은 키 자체가 없다
--   · 돌려주는 것: finalize 결과(score·correct_count·…) + ok · submission_id · replaced(덮어쓴 제출 수)
begin;

create or replace function public.bety_omr_scan_submit(
  p_actor_id uuid, p_exam_id uuid, p_student_id uuid, p_answers jsonb,
  p_page integer default null, p_file text default null)
returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare
  v_role text; v_sub uuid; v_replaced int := 0; v_note text; v_res jsonb; v_k text; v_v text;
begin
  select role into v_role from users where id = p_actor_id and status = 'active';
  if v_role is null or v_role not in ('admin','desk','vice_director') then
    return jsonb_build_object('ok', false, 'reason', 'forbidden');
  end if;
  if not exists(select 1 from bety_omr_exams where id = p_exam_id) then
    return jsonb_build_object('ok', false, 'reason', 'no_exam');
  end if;
  if not exists(select 1 from users where id = p_student_id and role = 'student') then
    return jsonb_build_object('ok', false, 'reason', 'no_student');
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad_answers');
  end if;

  v_note := '스캔 채점' || coalesce(' · ' || p_file, '') || coalesce(' ' || p_page || '쪽', '');

  -- ① 기존 유효 제출(진행 중·제출·만료 전부) 무효화 — 덮어쓰기
  update bety_omr_submissions
     set is_void = true, reset_by = p_actor_id, reset_at = now(), reset_reason = '스캔 덮어쓰기 (' || v_note || ')'
   where exam_id = p_exam_id and student_id = p_student_id and not is_void;
  get diagnostics v_replaced = row_count;

  -- ② 새 제출 행 (진행 중 상태로 만든 뒤 finalize 가 submitted 로 바꾼다)
  insert into bety_omr_submissions (exam_id, student_id, status, started_at, submitted_at)
  values (p_exam_id, p_student_id, 'in_progress', now(), now())
  returning id into v_sub;

  -- ③ 답안 행 — 숫자 문항번호만, 빈 값은 건너뛴다
  for v_k, v_v in select key, value #>> '{}' from jsonb_each(p_answers) loop
    if v_k ~ '^\d+$' and v_v is not null and btrim(v_v) <> '' then
      insert into bety_omr_answers (submission_id, q_no, response) values (v_sub, v_k::int, btrim(v_v));
    end if;
  end loop;

  -- 이력(bety_omr_events.kind 는 CHECK 로 종류가 정해져 있어 'scan' 이 거부될 수 있다 → 거부되면 이력 없이 진행. 사유는 reset_reason 에도 남는다)
  begin
    insert into bety_omr_events (submission_id, kind, note) values (v_sub, 'scan', v_note || ' · 실행 ' || p_actor_id::text || ' · 덮어쓴 제출 ' || v_replaced);
  exception when check_violation then
    null;
  end;

  -- ④ 채점 — 기존 한 곳
  v_res := bety_omr_finalize(v_sub, false);
  return coalesce(v_res, '{}'::jsonb) || jsonb_build_object('ok', true, 'submission_id', v_sub, 'replaced', v_replaced);
end $function$;

commit;
