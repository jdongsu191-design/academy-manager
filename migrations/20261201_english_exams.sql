-- 영어 모의고사 — 국어 시험지 표를 과목(subject) 칸으로 공유한다 (2026-12-01).
-- Supabase SQL Editor 에서 한 번 실행. 20261013_korean_exams_v2.sql 이 적용돼 있어야 한다.
--
-- 바뀌는 것
--   · bmaps_ko_exams.subject ('korean' | 'english', 기본 'korean') — 기존 행은 전부 korean
--   · ko_exam_list / ko_exam_upsert / ko_list_for_student 에 p_subject 인자(기본 'korean') — 기존 호출은 그대로 동작
--   · ko_exam_get 반환에 subject 추가
--   · 영어 회차는 weekend_sessions program='english' 행 (관리 화면에서 insert)
--   · 응시 기록·채점·제출 RPC(ko_start/ko_submit/ko_finalize/ko_get_result/ko_sub_list)는 시험지 id 기준이라 무변경
begin;

alter table public.bmaps_ko_exams add column if not exists subject text not null default 'korean';
alter table public.bmaps_ko_exams drop constraint if exists bmaps_ko_exams_subject_chk;
alter table public.bmaps_ko_exams add constraint bmaps_ko_exams_subject_chk check (subject in ('korean','english'));
create index if not exists bmaps_ko_exams_subject_ix on public.bmaps_ko_exams(subject, session_date);

-- ── 시험지 목록(날짜·과목) ──
drop function if exists public.ko_exam_list(uuid, date);
create or replace function public.ko_exam_list(p_actor_id uuid, p_session_date date, p_subject text default 'korean') returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not ko_actor_ok(p_actor_id) then jsonb_build_object('error','권한 없음') else
    coalesce((select jsonb_agg(jsonb_build_object(
      'id', e.id, 'title', e.title, 'school_level', e.school_level, 'grade', e.grade, 'elective', e.elective, 'subject', e.subject,
      'duration_min', e.duration_min, 'published', e.published, 'opens_at', e.opens_at,
      'question_count', e.question_count, 'total_score', e.total_score, 'pdf_name', e.pdf_name, 'created_at', e.created_at,
      'submit_cnt', (select count(*) from public.bmaps_ko_attempts a where a.exam_id = e.id and not a.is_void and a.submitted_at is not null),
      'in_progress_cnt', (select count(*) from public.bmaps_ko_attempts a where a.exam_id = e.id and not a.is_void and a.submitted_at is null)
    ) order by e.grade nulls last, e.elective, e.created_at)
    from public.bmaps_ko_exams e where e.session_date = p_session_date and e.subject = coalesce(p_subject,'korean')), '[]'::jsonb) end;
$$;

-- ── 시험지 추가·수정 ── (영어는 선택과목 없이 '공통')
drop function if exists public.ko_exam_upsert(uuid, uuid, date, text, integer, text, integer, text, boolean, timestamptz);
create or replace function public.ko_exam_upsert(p_actor_id uuid, p_exam_id uuid, p_session_date date,
  p_school_level text, p_grade integer, p_elective text, p_duration_min integer, p_title text,
  p_published boolean, p_opens_at timestamptz, p_subject text default 'korean') returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare eid uuid; t text; subj text := coalesce(p_subject,'korean'); el text := p_elective;
begin
  if not ko_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  if subj not in ('korean','english') then raise exception '과목 오류'; end if;
  if p_session_date is null then raise exception '회차를 고르세요'; end if;
  if subj = 'english' then el := '공통';
  elsif el not in ('공통','화법과 작문','언어와 매체') then raise exception '선택과목 오류'; end if;
  if p_duration_min is null or p_duration_min not between 1 and 240 then raise exception '제한시간은 1~240분'; end if;
  if p_school_level is not null and p_school_level not in ('high','middle') then raise exception '학교급 오류'; end if;
  if p_grade is not null and p_grade not between 1 and 3 then raise exception '학년 오류'; end if;
  t := nullif(trim(coalesce(p_title,'')), '');
  if t is null then
    t := to_char(p_session_date, 'YYYY-MM-DD') || case subj when 'english' then ' 영어 · ' else ' 국어 · ' end ||
         case p_school_level when 'high' then '고등 ' when 'middle' then '중등 ' else '' end ||
         case when p_grade is null then '전학년' else p_grade || '학년' end ||
         case when subj = 'english' then '' else ' · ' || el end;
  end if;
  if p_exam_id is null then
    eid := gen_random_uuid();
    insert into public.bmaps_ko_exams(id, title, elective, duration_min, body, answer_key, student_ids, published, created_by,
                                      session_date, school_level, grade, opens_at, subject)
    values(eid, t, el, p_duration_min, '[]', '{}', null, coalesce(p_published,false), p_actor_id,
           p_session_date, p_school_level, p_grade, p_opens_at, subj);
  else
    update public.bmaps_ko_exams set title = t, elective = el, duration_min = p_duration_min,
      published = coalesce(p_published,false), session_date = p_session_date, school_level = p_school_level,
      grade = p_grade, opens_at = p_opens_at, updated_at = now()
     where id = p_exam_id and subject = subj returning id into eid;
    if eid is null then raise exception '시험지가 없습니다'; end if;
  end if;
  return eid;
end $$;

-- ── 시험지 상세(관리자) — subject 추가 ──
create or replace function public.ko_exam_get(p_actor_id uuid, p_exam_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not ko_actor_ok(p_actor_id) then jsonb_build_object('ok', false, 'reason', 'forbidden') else
    (select jsonb_build_object('ok', true, 'id', e.id, 'title', e.title, 'session_date', e.session_date, 'school_level', e.school_level,
       'grade', e.grade, 'elective', e.elective, 'subject', e.subject, 'duration_min', e.duration_min, 'published', e.published, 'opens_at', e.opens_at,
       'question_count', e.question_count, 'total_score', e.total_score, 'pdf_name', e.pdf_name, 'sets', e.body, 'keys', e.answer_key)
     from public.bmaps_ko_exams e where e.id = p_exam_id) end;
$$;

-- ── 학생 회차 목록(과목별) ──
drop function if exists public.ko_list_for_student(uuid);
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
                        'total_score', e.total_score, 'question_count', e.question_count, 'opens_at', e.opens_at,
                        'status', a.status, 'submitted', a.submitted_at is not null, 'score', a.result->'score', 'expires_at', a.deadline)
                      order by e.elective)) r
    from public.bmaps_ko_exams e
    left join public.bmaps_ko_attempts a on a.exam_id = e.id and a.student_id = p_student_id and not a.is_void
    where e.published and e.session_date is not null and e.question_count > 0 and e.subject = subj and ko_eligible(p_student_id, e)
    group by e.session_date) x;
  return jsonb_build_object('ok', true, 'rounds', rounds, 'server_now', now());
end $$;

grant execute on function public.ko_exam_list(uuid, date, text) to anon, authenticated;
grant execute on function public.ko_exam_upsert(uuid, uuid, date, text, integer, text, integer, text, boolean, timestamptz, text) to anon, authenticated;
grant execute on function public.ko_list_for_student(uuid, text) to anon, authenticated;
commit;
