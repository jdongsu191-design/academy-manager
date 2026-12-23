-- 학생 목록에서 마감(closes_at) 지난 미응시 시험지를 뺀다 (2026-12-23, 적용 완료)
--   응시 중·제출 기록이 있으면 그대로 보인다. 관리자 응시 현황에는 여전히 '미응시'로 집계.
create or replace function public.ko_list_for_student(p_student_id uuid, p_subject text default 'korean') returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u public.users; rounds jsonb; subj text := coalesce(p_subject,'korean');
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active';
  if not found or not u.bety_yn then return jsonb_build_object('ok', false, 'reason', 'not_participant'); end if;
  select coalesce(jsonb_agg(r order by r->>'session_date' desc), '[]') into rounds from (
    select jsonb_build_object('session_date', e.session_date,
             'round_no', (select ws.round_no from public.weekend_sessions ws where ws.program = subj and ws.session_date = e.session_date limit 1),
             'exams', jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'elective', e.elective, 'subject', e.subject, 'duration_min', e.duration_min,
                        'total_score', e.total_score, 'question_count', e.question_count, 'opens_at', e.opens_at, 'closes_at', e.closes_at,
                        'source', e.source, 'org', e.org, 'exam_year', e.exam_year, 'exam_month', e.exam_month,
                        'status', a.status, 'submitted', a.submitted_at is not null, 'score', a.result->'score', 'expires_at', a.deadline)
                      order by e.elective)) r
    from public.bmaps_ko_exams e
    left join public.bmaps_ko_attempts a on a.exam_id = e.id and a.student_id = p_student_id and not a.is_void
    where e.published and e.session_date is not null and e.question_count > 0 and e.subject = subj and ko_eligible(p_student_id, e)
      and (a.id is not null or e.closes_at is null or e.closes_at > now())
    group by e.session_date) x;
  return jsonb_build_object('ok', true, 'rounds', rounds, 'server_now', now());
end $$;
