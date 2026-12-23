-- 베티 성적표(bety_omr_report) 누적 점수 이력 중복 수정 (2026-12-23, 적용 완료)
--   weekend_sessions 를 날짜로만 조인해 같은 날짜에 분원별·학년별 회차 행이 여러 개면 이력이 그 수만큼 중복됐다
--   (이력 3,216행 중 1,034행, 최대 12배, 학생 460명). 날짜당 한 행만: 학생 분원 → 학생 학년 → 공통 → 생성순.
--   회차 번호는 라벨일 뿐이라 2027년 1회차가 2026년 1회차와 겹쳐도 식별에는 쓰이지 않는다(유일 제약은 프로그램·날짜·분원·학년).
--   함수 본문은 Supabase 에 적용된 것과 동일 (마이그레이션 bety_omr_report_history_one_session_per_date).
CREATE OR REPLACE FUNCTION public.bety_omr_report(p_actor_id uuid, p_exam_id uuid, p_student_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
declare v_role text; v_exam bety_omr_exams%rowtype; v_sub bety_omr_submissions%rowtype; v_student jsonb; v_questions jsonb; v_history jsonb; v_takers int; v_avg numeric;
        v_branch uuid; v_grade text;
begin
  select role into v_role from users where id = p_actor_id;
  if v_role is null or v_role not in ('admin','desk') then return jsonb_build_object('ok', false, 'error', 'forbidden'); end if;
  select * into v_exam from bety_omr_exams where id = p_exam_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'exam_not_found'); end if;
  select * into v_sub from bety_omr_submissions where exam_id = p_exam_id and student_id = p_student_id and is_void = false order by submitted_at desc limit 1;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_submission'); end if;
  select jsonb_build_object('id', u.id, 'name', u.name, 'school', u.school, 'grade', u.grade), u.branch_id, ko_grade_num(u.grade)::text
    into v_student, v_branch, v_grade from users u where u.id = p_student_id;
  select count(*), round(avg(score)::numeric, 1) into v_takers, v_avg from bety_omr_submissions where exam_id = p_exam_id and is_void = false;
  with subs as ( select id from bety_omr_submissions where exam_id = p_exam_id and is_void = false ),
       stat as ( select a.q_no, count(*)::int as taker_cnt, count(*) filter (where a.is_correct)::int as correct_cnt
                 from bety_omr_answers a join subs s on s.id = a.submission_id group by a.q_no )
  select jsonb_agg(jsonb_build_object(
           'q_no', q.q_no, 'points', q.points, 'q_type', q.q_type, 'is_excluded', q.is_excluded,
           'content_area', nullif(trim(coalesce(q.content_area, '')), ''), 'behavior_area', nullif(trim(coalesce(q.behavior_area, '')), ''),
           'is_correct', coalesce(ma.is_correct, false), 'earned_points', coalesce(ma.earned_points, 0),
           'correct_cnt', coalesce(st.correct_cnt, 0), 'taker_cnt', coalesce(st.taker_cnt, 0)) order by q.q_no)
    into v_questions
    from bety_omr_questions q
    left join bety_omr_answers ma on ma.submission_id = v_sub.id and ma.q_no = q.q_no
    left join stat st on st.q_no = q.q_no
   where q.exam_id = p_exam_id;
  select jsonb_agg(jsonb_build_object('session_date', h.session_date, 'round_no', ws.round_no, 'score', h.score, 'avg_score', av.avg_score) order by h.session_date)
    into v_history
    from weekend_bety h
    left join lateral ( select round(avg(w2.score)::numeric, 1) as avg_score from weekend_bety w2 where w2.session_date = h.session_date and w2.score is not null ) av on true
    left join lateral ( select w.round_no from weekend_sessions w
                         where w.program = 'bety' and w.session_date = h.session_date
                         order by (w.branch_id is not distinct from v_branch and w.branch_id is not null) desc,
                                  (w.grade = v_grade) desc,
                                  (w.branch_id is null and w.grade is null) desc,
                                  w.created_at
                         limit 1 ) ws on true
   where h.student_id = p_student_id and h.score is not null;
  return jsonb_build_object(
    'ok', true,
    'exam', jsonb_build_object('id', v_exam.id, 'session_date', v_exam.session_date, 'grade', v_exam.grade, 'school_level', v_exam.school_level,
                               'level', v_exam.level, 'elective', v_exam.elective, 'question_count', v_exam.question_count,
                               'total_score', v_exam.total_score, 'bonus_points', v_exam.bonus_points),
    'student', v_student,
    'submission', jsonb_build_object('score', v_sub.score, 'raw_score', v_sub.raw_score, 'correct_count', v_sub.correct_count, 'submitted_at', v_sub.submitted_at),
    'taker_count', v_takers, 'exam_avg', v_avg,
    'questions', coalesce(v_questions, '[]'::jsonb),
    'history', coalesce(v_history, '[]'::jsonb));
end; $function$;
