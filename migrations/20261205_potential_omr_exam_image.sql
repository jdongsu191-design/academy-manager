-- 포텐셜 답안 입력: 학생용 답안지 RPC 가 문항 이미지 경로(image_url)도 주도록 (bety-omr v2.7 한 문항씩 화면)
-- 20261205_potential_omr_images.sql 적용 후 실행. 같은 서명으로 덮어쓴다(권한 그대로). 정답은 여전히 주지 않는다.
begin;

create or replace function public.pt_omr_get_exam(p_student_id uuid, p_session_date date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u public.users; gk text; lv text; qs jsonb; lo int; hi int;
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active';
  if not found or coalesce(u.potential_yn, false) = false then return jsonb_build_object('ok', false, 'reason', 'not_participant'); end if;
  gk := pt_omr_grade_key(p_session_date, pt_omr_grade_num(u.grade));
  if gk is null then return jsonb_build_object('ok', false, 'reason', 'no_answers'); end if;
  lv := pt_omr_level_of(p_student_id, p_session_date);
  if lv not in ('A','B') then return jsonb_build_object('ok', false, 'reason', 'no_level'); end if;
  if lv = 'B' then lo := 1; hi := 8; else lo := 5; hi := 12; end if;
  select coalesce(jsonb_agg(jsonb_build_object('q_num', q_num, 'points', case when lv = 'B' then score_b else score_a end, 'image_url', image_url) order by q_num), '[]') into qs
    from public.potential_answers where session_date = p_session_date and grade = gk and q_num between lo and hi;
  return jsonb_build_object('ok', true, 'level', lv, 'grade_key', gk, 'questions', qs,
           'submitted', exists(select 1 from public.potential_submissions where student_id = p_student_id and session_date = p_session_date and not is_void),
           'window', pt_omr_window(p_session_date));
end $$;

commit;

-- 확인: image_url 키가 보이면 적용된 것
-- select jsonb_path_query_first(pt_omr_get_exam('<학생 id>'::uuid, '2026-11-28'::date), '$.questions[0].image_url');
