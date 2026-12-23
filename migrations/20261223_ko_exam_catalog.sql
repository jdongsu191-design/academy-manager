-- 국어·영어 모의고사 시험지 카탈로그 (2026-12-23)
--   · 시험지를 미리 등록해 두고 표에서 발행 시각·마감·공개범위(학년+분원)·응시 현황·결과를 본다
--   · bmaps_ko_exams: source(교육청/평가원)·exam_year·exam_month·org(주관)·closes_at(마감)·branch_ids(공개 분원, null=전체)
--   · ko_eligible 이 branch_ids·student_ids 도 본다(기존 학교급·학년 판정은 그대로)
--   · ko_get_exam/ko_start: 마감 지나면 reason 'closed' · ko_list_for_student 에 closes_at·source 추가
--   · 관리자 RPC: ko_exam_meta_set(여러 시험지 일괄), ko_admin_catalog(전체 표), ko_admin_exam_stats(대상 명단·분포·문항별 정답률)
begin;

alter table public.bmaps_ko_exams
  add column if not exists source text,
  add column if not exists exam_year integer,
  add column if not exists exam_month integer,
  add column if not exists org text,
  add column if not exists closes_at timestamptz,
  add column if not exists branch_ids uuid[];

-- ── 대상 판정 ──
create or replace function public.ko_eligible(p_student_id uuid, p_exam public.bmaps_ko_exams) returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u public.users;
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active' and bety_yn;
  if not found then return false; end if;
  if p_exam.school_level is not null and coalesce(u.school_level,'') not in (p_exam.school_level, 'both') then return false; end if;
  if p_exam.grade is not null and ko_grade_num(u.grade) is distinct from p_exam.grade then return false; end if;
  if p_exam.branch_ids is not null and cardinality(p_exam.branch_ids) > 0 and not (u.branch_id = any(p_exam.branch_ids)) then return false; end if;
  if p_exam.student_ids is not null and cardinality(p_exam.student_ids) > 0 and not (u.id = any(p_exam.student_ids)) then return false; end if;
  return true;
end $$;

-- 대상 학생 집합(집계용, ko_eligible 과 같은 규칙)
create or replace function public.ko_target_ids(p_exam public.bmaps_ko_exams) returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select u.id from public.users u
   where u.role = 'student' and u.status = 'active' and u.bety_yn
     and (p_exam.school_level is null or coalesce(u.school_level,'') in (p_exam.school_level, 'both'))
     and (p_exam.grade is null or ko_grade_num(u.grade) = p_exam.grade)
     and (p_exam.branch_ids is null or cardinality(p_exam.branch_ids) = 0 or u.branch_id = any(p_exam.branch_ids))
     and (p_exam.student_ids is null or cardinality(p_exam.student_ids) = 0 or u.id = any(p_exam.student_ids));
$$;

-- ── 학생 쪽: 마감 ──
create or replace function public.ko_get_exam(p_student_id uuid, p_exam_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare ex public.bmaps_ko_exams; att public.bmaps_ko_attempts;
begin
  select * into ex from public.bmaps_ko_exams where id = p_exam_id and published;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_exam'); end if;
  if not ko_eligible(p_student_id, ex) then return jsonb_build_object('ok', false, 'reason', 'not_eligible'); end if;
  select * into att from public.bmaps_ko_attempts where exam_id = p_exam_id and student_id = p_student_id and not is_void;
  if att.submitted_at is null and ex.closes_at is not null and now() > ex.closes_at then
    return jsonb_build_object('ok', false, 'reason', 'closed', 'closes_at', ex.closes_at); end if;
  return jsonb_build_object('ok', true, 'submitted', att.submitted_at is not null,
    'exam', jsonb_build_object('id', ex.id, 'title', ex.title, 'session_date', ex.session_date, 'elective', ex.elective, 'subject', ex.subject,
              'duration_min', ex.duration_min, 'question_count', ex.question_count, 'total_score', ex.total_score, 'opens_at', ex.opens_at, 'closes_at', ex.closes_at),
    'sets', ex.body);
end $$;

create or replace function public.ko_start(p_student_id uuid, p_exam_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare ex public.bmaps_ko_exams; att public.bmaps_ko_attempts;
begin
  select * into ex from public.bmaps_ko_exams where id = p_exam_id and published;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_exam'); end if;
  if not ko_eligible(p_student_id, ex) then return jsonb_build_object('ok', false, 'reason', 'not_eligible'); end if;
  if ex.opens_at is not null and now() < ex.opens_at then return jsonb_build_object('ok', false, 'reason', 'not_open', 'opens_at', ex.opens_at); end if;
  select * into att from public.bmaps_ko_attempts where exam_id = p_exam_id and student_id = p_student_id and not is_void;
  if not found and ex.closes_at is not null and now() > ex.closes_at then
    return jsonb_build_object('ok', false, 'reason', 'closed', 'closes_at', ex.closes_at); end if;
  insert into public.bmaps_ko_attempts(exam_id, student_id, deadline, status)
    values(p_exam_id, p_student_id, now() + make_interval(mins => ex.duration_min), 'in_progress')
    on conflict (exam_id, student_id) where not is_void do nothing;
  select * into att from public.bmaps_ko_attempts where exam_id = p_exam_id and student_id = p_student_id and not is_void for update;
  if att.submitted_at is not null then return jsonb_build_object('ok', false, 'reason', 'already_submitted', 'result', att.result); end if;
  if now() > att.deadline then
    return jsonb_build_object('ok', false, 'reason', 'time_over', 'result', ko_finalize(att.id, true));
  end if;
  update public.bmaps_ko_attempts set last_seen_at = now() where id = att.id;
  return jsonb_build_object('ok', true, 'submission_id', att.id, 'server_now', now(), 'expires_at', att.deadline,
                            'started_at', att.started_at, 'answers', att.answers);
end $$;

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
    group by e.session_date) x;
  return jsonb_build_object('ok', true, 'rounds', rounds, 'server_now', now());
end $$;

-- ── 관리자: 메타·발행 일괄 설정 ── (p_meta 에 있는 키만 바꾼다)
create or replace function public.ko_exam_meta_set(p_actor_id uuid, p_exam_ids uuid[], p_meta jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n integer;
begin
  if not ko_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  if p_exam_ids is null or cardinality(p_exam_ids) = 0 then raise exception '시험지를 고르세요'; end if;
  if p_meta ? 'duration_min' and ((p_meta->>'duration_min')::int not between 1 and 240) then raise exception '제한시간은 1~240분'; end if;
  update public.bmaps_ko_exams e set
    title        = case when p_meta ? 'title'        then nullif(trim(p_meta->>'title'),'') else e.title end,
    published    = case when p_meta ? 'published'    then coalesce((p_meta->>'published')::boolean,false) else e.published end,
    opens_at     = case when p_meta ? 'opens_at'     then nullif(p_meta->>'opens_at','')::timestamptz else e.opens_at end,
    closes_at    = case when p_meta ? 'closes_at'    then nullif(p_meta->>'closes_at','')::timestamptz else e.closes_at end,
    duration_min = case when p_meta ? 'duration_min' then (p_meta->>'duration_min')::int else e.duration_min end,
    branch_ids   = case when p_meta ? 'branch_ids'   then (select nullif(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(p_meta->'branch_ids','[]')) x) else e.branch_ids end,
    student_ids  = case when p_meta ? 'student_ids'  then (select nullif(array_agg(x::uuid), '{}') from jsonb_array_elements_text(coalesce(p_meta->'student_ids','[]')) x) else e.student_ids end,
    source       = case when p_meta ? 'source'       then nullif(p_meta->>'source','') else e.source end,
    exam_year    = case when p_meta ? 'exam_year'    then nullif(p_meta->>'exam_year','')::int else e.exam_year end,
    exam_month   = case when p_meta ? 'exam_month'   then nullif(p_meta->>'exam_month','')::int else e.exam_month end,
    org          = case when p_meta ? 'org'          then nullif(p_meta->>'org','') else e.org end,
    grade        = case when p_meta ? 'grade'        then nullif(p_meta->>'grade','')::int else e.grade end,
    updated_at   = now()
   where e.id = any(p_exam_ids);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'updated', n);
end $$;

-- ── 관리자: 전체 시험지 표(응시 통계 포함) ──
create or replace function public.ko_admin_catalog(p_actor_id uuid) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not ko_actor_ok(p_actor_id) then jsonb_build_object('error','권한 없음') else
    jsonb_build_object('server_now', now(),
      'branches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) order by b.name), '[]') from public.branches b where b.active),
      'exams', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'title', e.title, 'subject', e.subject, 'school_level', e.school_level, 'grade', e.grade, 'elective', e.elective,
        'source', e.source, 'exam_year', e.exam_year, 'exam_month', e.exam_month, 'org', e.org, 'session_date', e.session_date,
        'duration_min', e.duration_min, 'published', e.published, 'opens_at', e.opens_at, 'closes_at', e.closes_at,
        'branch_ids', e.branch_ids, 'student_ids', e.student_ids,
        'question_count', e.question_count, 'total_score', e.total_score, 'created_at', e.created_at, 'updated_at', e.updated_at,
        'target_cnt', (select count(*) from ko_target_ids(e)),
        'submit_cnt', s.submit_cnt, 'in_progress_cnt', s.in_progress_cnt, 'avg_score', s.avg_score, 'max_score', s.max_score, 'min_score', s.min_score,
        'last_submitted_at', s.last_submitted_at
      ) order by case e.subject when 'korean' then 0 else 1 end, e.exam_year desc nulls last, e.exam_month desc nulls last, e.session_date desc, e.grade, e.elective)
      from public.bmaps_ko_exams e
      cross join lateral (
        select count(*) filter (where a.submitted_at is not null) submit_cnt,
               count(*) filter (where a.submitted_at is null) in_progress_cnt,
               round(avg((a.result->>'score')::numeric) filter (where a.submitted_at is not null), 1) avg_score,
               max((a.result->>'score')::int) filter (where a.submitted_at is not null) max_score,
               min((a.result->>'score')::int) filter (where a.submitted_at is not null) min_score,
               max(a.submitted_at) last_submitted_at
          from public.bmaps_ko_attempts a where a.exam_id = e.id and not a.is_void) s), '[]'::jsonb)) end;
$$;

-- ── 관리자: 시험지 하나 — 대상 명단·점수 분포·문항별 정답률 ──
create or replace function public.ko_admin_exam_stats(p_actor_id uuid, p_exam_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare ex public.bmaps_ko_exams; students jsonb; perq jsonb; dist jsonb;
begin
  if not ko_actor_ok(p_actor_id) then return jsonb_build_object('ok', false, 'reason', 'forbidden'); end if;
  select * into ex from public.bmaps_ko_exams where id = p_exam_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_exam'); end if;
  -- 대상 학생 + 응시 기록(대상에서 빠졌지만 기록이 있는 학생도 포함)
  select coalesce(jsonb_agg(jsonb_build_object('student_id', u.id, 'name', u.name, 'school', u.school, 'grade', u.grade,
           'branch_id', u.branch_id, 'branch', b.name, 'is_target', t.id is not null,
           'status', a.status, 'started_at', a.started_at, 'submitted_at', a.submitted_at, 'auto_submitted', a.auto_submitted,
           'away_count', a.away_count, 'score', a.result->'score', 'correct_count', a.result->'correct_count', 'total_score', a.result->'total_score')
           order by (a.submitted_at is null), a.submitted_at desc, b.name, u.name), '[]')
    into students
    from (select tid.id from ko_target_ids(ex) as tid(id)
          union select a2.student_id from public.bmaps_ko_attempts a2 where a2.exam_id = p_exam_id and not a2.is_void) ids
    join public.users u on u.id = ids.id
    left join public.branches b on b.id = u.branch_id
    left join ko_target_ids(ex) as t(id) on t.id = u.id
    left join public.bmaps_ko_attempts a on a.exam_id = p_exam_id and a.student_id = u.id and not a.is_void;
  -- 문항별 정답률·응답 분포
  select coalesce(jsonb_agg(jsonb_build_object('no', q.no, 'points', q.points, 'answer', ex.answer_key->q.no::text->>'answer',
           'n', q.n, 'correct', q.correct, 'rate', case when q.n > 0 then round(100.0 * q.correct / q.n) else null end,
           'choices', (select coalesce(jsonb_object_agg(z.k, z.v), '{}') from (
                         select coalesce(i2->>'response','-') k, count(*) v
                           from public.bmaps_ko_attempts a2, jsonb_array_elements(a2.result->'items') i2
                          where a2.exam_id = p_exam_id and not a2.is_void and a2.submitted_at is not null and (i2->>'q_no')::int = q.no
                          group by 1) z))
           order by q.no), '[]')
    into perq
    from (select (i->>'q_no')::int no, max((i->>'points')::int) points, count(*) n,
                 count(*) filter (where (i->>'is_correct')::boolean) correct
            from public.bmaps_ko_attempts a, jsonb_array_elements(a.result->'items') i
           where a.exam_id = p_exam_id and not a.is_void and a.submitted_at is not null
           group by (i->>'q_no')::int) q;
  -- 점수 분포(10점 구간)
  select coalesce(jsonb_object_agg(bucket, cnt), '{}') into dist
    from (select (floor((a.result->>'score')::numeric / 10) * 10)::int bucket, count(*) cnt
            from public.bmaps_ko_attempts a where a.exam_id = p_exam_id and not a.is_void and a.submitted_at is not null group by 1) d;
  return jsonb_build_object('ok', true, 'exam_id', ex.id, 'title', ex.title, 'total_score', ex.total_score, 'question_count', ex.question_count,
                            'students', students, 'per_q', perq, 'dist', dist);
end $$;

revoke all on function public.ko_target_ids(public.bmaps_ko_exams), public.ko_exam_meta_set(uuid, uuid[], jsonb),
  public.ko_admin_catalog(uuid), public.ko_admin_exam_stats(uuid, uuid) from public;
grant execute on function public.ko_exam_meta_set(uuid, uuid[], jsonb), public.ko_admin_catalog(uuid), public.ko_admin_exam_stats(uuid, uuid) to anon, authenticated;
commit;
