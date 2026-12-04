-- 포텐셜 답안 입력(학생 자동 채점) 1단계 — 2026-12-04
-- Supabase SQL Editor 에서 한 번 실행한다. 20261130_potential_question_meta(_grade).sql 이 먼저 적용돼 있어야 한다.
--
-- 흐름: 토요일에 종이 시험지로 풀고 → 학생이 bety-omr.html 포텐셜 탭에서 답 8칸만 입력 → 서버 채점 →
--       weekend_potential.score + wrong_answers[8] 에 써서 출석부·성적표·분기 순위가 그대로 연동된다.
--       선생님은 기존 정오답 모달에서 부분점수를 덮어쓸 수 있다(그쪽 코드는 무수정).
--
-- 표
--   potential_answers      회차+학년+번호(1~12) → 정답 문자열·정답 수치·배점 A/B·해설 영상 URL. RLS 잠금(학생이 REST 로 못 본다)
--   potential_submissions  학생+회차 1건. 답 8개·문항별 O/X·점수. RLS 잠금
--   ※ potential_question_meta(단원·영역)는 그대로 둔다. 배점은 메타 표가 비어 있는 회차가 많아 정답 표에 함께 저장한다
--     (관리자 화면이 저장할 때 메타 → 배점 설정 순서로 채워 넣는다).
--
-- 채점: ① pt_norm 정규화 문자열 일치 ② 수치 일치(오차 1e-6 상대) — 110/3π = 110π/3 = (110/3)π 를 한 식으로 안 맞춰도 정답.
--       수치는 양쪽 다 브라우저 평가기(관리자 저장 때·학생 제출 때)가 계산해 보낸다. 서버는 비교만 한다.
-- 기한: 어제(12/03) 만든 입력 기한 규칙과 같다 — 회차일 ~ +7일 23:59(KST). app_settings.pt_input_window 에서
--       회차(sessions[date]=false)·분기(quarters[q]=false)가 꺼져 있으면 기한 없음.
begin;

-- ── 1. 표 ───────────────────────────────────────────────────
create table if not exists public.potential_answers (
  session_date  date    not null,
  grade         text    not null check (grade in ('1','2','3','all')),
  q_num         int     not null check (q_num between 1 and 12),
  answer        text    not null,            -- 정답 원문 (예: 192π, 56/9, 400π-600, 32cm²)
  answer_value  double precision,            -- 정답 수치 (브라우저 평가기 결과, 평가 불가면 null)
  score_a       numeric,                     -- A레벨 배점 (5~12번)
  score_b       numeric,                     -- B레벨 배점 (1~8번)
  video_url     text,                        -- 해설 영상 (이번엔 비움, QR 디코드 안 됨)
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  primary key (session_date, grade, q_num)
);
alter table public.potential_answers enable row level security;   -- 정책 없음 = anon 직접 접근 차단

create table if not exists public.potential_submissions (
  id            uuid primary key default gen_random_uuid(),
  student_id    uuid not null,
  session_date  date not null,
  grade         text not null,               -- 채점에 쓴 정답 표의 학년 키('1'/'2'/'3'/'all')
  level         text not null check (level in ('A','B')),
  answers       jsonb not null,              -- [{q, a, v}] 8개 (q 문항 번호, a 입력 원문, v 수치)
  results       jsonb not null,              -- [{q, ok, points}] 8개
  score         numeric not null,
  submitted_at  timestamptz not null default now(),
  is_void       boolean not null default false,
  voided_at     timestamptz,
  voided_by     uuid
);
create unique index if not exists potential_submissions_active_uk
  on public.potential_submissions(student_id, session_date) where not is_void;
create index if not exists potential_submissions_date_ix on public.potential_submissions(session_date);
alter table public.potential_submissions enable row level security;

-- ── 2. 공통 헬퍼 ─────────────────────────────────────────────
-- 답 정규화: 공백 제거·소문자·전각→반각·파이 표기 통일·곱셈 기호 제거·동그라미 숫자·끝에 붙은 단위 제거
-- "192π"="192 파이"="192*pi"="192×π", "32cm²"="32", "21명"="21", "90°"="90", "56/9" 그대로
create or replace function public.pt_norm(p text) returns text
language sql immutable as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(
               lower(translate(regexp_replace(coalesce(p,''), '\s+', '', 'g'),
                     '①②③④⑤（）＋－−×·∙＊／０１２３４５６７８９', '12345()+--****/0123456789')),
               '(파이|pi|ㅠ)', 'π', 'g'),
             '\*', '', 'g'),
           '^(-?[0-9][0-9./π]*)(([가-힣]+|%|°|cm|mm|km|m|kg|g|ml|l)[²³23]?|㎝|㎜|㎞|㎠|㎡|㎤|㎥)$',
           '\1')
$$;

create or replace function public.pt_omr_actor_ok(p_actor_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists(select 1 from public.users where id = p_actor_id and role = 'admin' and status = 'active');
$$;

-- users.grade 는 '1학년'·'1' 이 섞여 있다 → 숫자만
create or replace function public.pt_omr_grade_num(p_grade text) returns integer
language sql immutable as $$
  select nullif(regexp_replace(coalesce(p_grade,''), '[^0-9]', '', 'g'), '')::integer;
$$;

-- 이 회차에 이 학년이 쓸 정답 표의 학년 키: 학년 전용 → 공통('all') → 없음(null)
create or replace function public.pt_omr_grade_key(p_date date, p_grade_num integer) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select g from (
    select grade g, case when grade = 'all' then 2 else 1 end pri
      from public.potential_answers
     where session_date = p_date and (grade = p_grade_num::text or grade = 'all')
     group by grade) x
  order by pri limit 1;
$$;

-- 제출 가능 기간: 회차일 00:00 ~ +7일 23:59:59 (KST). 회차·분기가 꺼져 있으면 기한 없음(회차일 이후면 언제나)
create or replace function public.pt_omr_window(p_date date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare cfg jsonb; q text; deadline timestamptz; opens timestamptz; no_limit boolean := false;
begin
  select value into cfg from public.app_settings where key = 'pt_input_window';
  select coalesce(ws.quarter, to_char(p_date, 'YYYY') || '-Q' || ((extract(month from p_date)::int - 1) / 3 + 1)) into q
    from public.weekend_sessions ws where ws.program = 'potential' and ws.session_date = p_date and ws.branch_id is null and ws.grade is null
   limit 1;
  if q is null then q := to_char(p_date, 'YYYY') || '-Q' || ((extract(month from p_date)::int - 1) / 3 + 1); end if;
  if cfg is not null and ((cfg->'sessions'->>(p_date::text)) = 'false' or (cfg->'quarters'->>q) = 'false') then no_limit := true; end if;
  opens    := (p_date::text || ' 00:00:00')::timestamp at time zone 'Asia/Seoul';
  deadline := ((p_date + 7)::text || ' 23:59:59')::timestamp at time zone 'Asia/Seoul';
  return jsonb_build_object('opens_at', opens, 'deadline', case when no_limit then null else deadline end,
                            'open', now() >= opens and (no_limit or now() <= deadline));
end $$;

-- ── 3. 관리자 ────────────────────────────────────────────────
-- 정답 저장. p_rows = [{q_num, answer, answer_value, score_a, score_b, video_url}] — answer 가 빈 행은 지운다
create or replace function public.pt_omr_save_answers(p_actor_id uuid, p_session_date date, p_grade text, p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r jsonb; n int; a text; kept int[] := '{}'; saved int := 0;
begin
  if not pt_omr_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  if p_session_date is null then raise exception '회차를 고르세요'; end if;
  if p_grade not in ('1','2','3','all') then raise exception '학년 오류'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception '형식 오류'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    n := (r->>'q_num')::int;
    if n is null or n not between 1 and 12 then raise exception '문항 번호 오류: %', r->>'q_num'; end if;
    a := nullif(btrim(coalesce(r->>'answer','')), '');
    if a is null then continue; end if;
    if length(a) > 80 then raise exception '%번 정답이 너무 깁니다', n; end if;
    insert into public.potential_answers(session_date, grade, q_num, answer, answer_value, score_a, score_b, video_url, updated_at, updated_by)
    values (p_session_date, p_grade, n, a, (r->>'answer_value')::double precision,
            (r->>'score_a')::numeric, (r->>'score_b')::numeric, nullif(btrim(coalesce(r->>'video_url','')), ''), now(), p_actor_id)
    on conflict (session_date, grade, q_num) do update
      set answer = excluded.answer, answer_value = excluded.answer_value, score_a = excluded.score_a, score_b = excluded.score_b,
          video_url = excluded.video_url, updated_at = now(), updated_by = p_actor_id;
    kept := kept || n; saved := saved + 1;
  end loop;
  delete from public.potential_answers where session_date = p_session_date and grade = p_grade and not (q_num = any(kept));
  return jsonb_build_object('ok', true, 'saved', saved);
end $$;

-- 정답 조회(편집 화면). p_grade null 이면 그 회차의 학년별 개수만
create or replace function public.pt_omr_get_answers(p_actor_id uuid, p_session_date date, p_grade text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pt_omr_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  if p_grade is null then
    return (select coalesce(jsonb_object_agg(grade, cnt), '{}') from (
      select grade, count(*) cnt from public.potential_answers where session_date = p_session_date group by grade) x);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('q_num', q_num, 'answer', answer, 'answer_value', answer_value,
            'score_a', score_a, 'score_b', score_b, 'video_url', video_url, 'updated_at', updated_at) order by q_num), '[]')
          from public.potential_answers where session_date = p_session_date and grade = p_grade);
end $$;

-- 정답이 등록된 회차 목록 (세팅 화면 ● 표시용): { 'YYYY-MM-DD': { '1': 12, 'all': 12 } }
create or replace function public.pt_omr_answer_dates(p_actor_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pt_omr_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  return (select coalesce(jsonb_object_agg(d, m), '{}') from (
    select session_date d, jsonb_object_agg(grade, cnt) m from (
      select session_date, grade, count(*) cnt from public.potential_answers group by session_date, grade) y group by session_date) x);
end $$;

-- 제출 현황 (회차별)
create or replace function public.pt_omr_list_submissions(p_actor_id uuid, p_session_date date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pt_omr_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'student_id', s.student_id, 'name', u.name, 'grade', u.grade,
            'branch_id', u.branch_id, 'level', s.level, 'score', s.score, 'submitted_at', s.submitted_at, 'answers', s.answers, 'results', s.results)
            order by u.name), '[]')
          from public.potential_submissions s join public.users u on u.id = s.student_id
          where s.session_date = p_session_date and not s.is_void);
end $$;

-- 재응시 허용: 제출을 무효화한다. weekend_potential 의 점수는 건드리지 않는다(선생님이 출석부에서 정리)
create or replace function public.pt_omr_reset(p_actor_id uuid, p_student_id uuid, p_session_date date) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  if not pt_omr_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  update public.potential_submissions set is_void = true, voided_at = now(), voided_by = p_actor_id
   where student_id = p_student_id and session_date = p_session_date and not is_void;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'voided', n);
end $$;

-- ── 4. 학생 ──────────────────────────────────────────────────
-- 학생의 레벨: 그 회차 출석부 행 → users.potential_level. 없으면 null
create or replace function public.pt_omr_level_of(p_student_id uuid, p_date date) returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select upper(coalesce(
    (select nullif(btrim(level), '') from public.weekend_potential where student_id = p_student_id and session_date = p_date),
    (select nullif(btrim(potential_level), '') from public.users where id = p_student_id)));
$$;

-- 회차 목록: 정답이 등록된 회차 중 내 학년 것. 휴강 회차 제외. 제출 여부·점수·기한 포함
create or replace function public.pt_omr_list_for_student(p_student_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare u public.users; gn int; rounds jsonb;
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active';
  if not found or coalesce(u.potential_yn, false) = false then return jsonb_build_object('ok', false, 'reason', 'not_participant'); end if;
  gn := pt_omr_grade_num(u.grade);
  select coalesce(jsonb_agg(r order by r->>'session_date' desc), '[]') into rounds from (
    select jsonb_build_object('session_date', d.session_date, 'grade_key', d.gk,
             'round_no', (select ws.round_no from public.weekend_sessions ws where ws.program = 'potential' and ws.session_date = d.session_date and ws.branch_id is null and ws.grade is null limit 1),
             'title',    (select ws.title    from public.weekend_sessions ws where ws.program = 'potential' and ws.session_date = d.session_date and ws.branch_id is null and ws.grade is null limit 1),
             'level', pt_omr_level_of(p_student_id, d.session_date),
             'submitted', s.id is not null, 'score', s.score, 'submitted_at', s.submitted_at,
             'window', pt_omr_window(d.session_date)) r
    from (select distinct a.session_date, pt_omr_grade_key(a.session_date, gn) gk from public.potential_answers a) d
    left join public.potential_submissions s on s.student_id = p_student_id and s.session_date = d.session_date and not s.is_void
    where d.gk is not null
      and not exists (select 1 from public.weekend_sessions ws where ws.program = 'potential' and ws.session_date = d.session_date
                        and ws.branch_id is null and ws.grade is null and ws.is_closed)) x;
  return jsonb_build_object('ok', true, 'rounds', rounds, 'grade', gn, 'server_now', now());
end $$;

-- 답안지 모양: 레벨에 맞는 8문항 번호·배점 (정답은 주지 않는다)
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
  select coalesce(jsonb_agg(jsonb_build_object('q_num', q_num, 'points', case when lv = 'B' then score_b else score_a end) order by q_num), '[]') into qs
    from public.potential_answers where session_date = p_session_date and grade = gk and q_num between lo and hi;
  return jsonb_build_object('ok', true, 'level', lv, 'grade_key', gk, 'questions', qs,
           'submitted', exists(select 1 from public.potential_submissions where student_id = p_student_id and session_date = p_session_date and not is_void),
           'window', pt_omr_window(p_session_date));
end $$;

-- 제출+채점. p_answers = [{q, a, v}] — 레벨 범위 8문항 전부 있어야 한다(a 가 빈 칸이면 오답).
create or replace function public.pt_omr_submit(p_student_id uuid, p_session_date date, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare u public.users; gk text; lv text; lo int; hi int; w jsonb;
        ans jsonb; q int; a text; v double precision; ok boolean; pts numeric; key public.potential_answers;
        results jsonb := '[]'; wrong jsonb := '[]'; total numeric := 0; full_total numeric := 0; sid uuid;
begin
  select * into u from public.users where id = p_student_id and role = 'student' and status = 'active';
  if not found or coalesce(u.potential_yn, false) = false then raise exception '포텐셜 참여 학생이 아닙니다'; end if;
  if exists(select 1 from public.potential_submissions where student_id = p_student_id and session_date = p_session_date and not is_void) then
    raise exception '이미 제출했습니다. 다시 하려면 관리자에게 초기화를 요청하세요';
  end if;
  gk := pt_omr_grade_key(p_session_date, pt_omr_grade_num(u.grade));
  if gk is null then raise exception '이 회차의 정답이 아직 등록되지 않았습니다'; end if;
  lv := pt_omr_level_of(p_student_id, p_session_date);
  if lv not in ('A','B') then raise exception '레벨(A/B)이 지정되지 않았습니다. 선생님께 문의하세요'; end if;
  w := pt_omr_window(p_session_date);
  if not (w->>'open')::boolean then raise exception '제출 기간이 아닙니다'; end if;
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) <> 8 then raise exception '답안 형식 오류'; end if;
  if lv = 'B' then lo := 1; hi := 8; else lo := 5; hi := 12; end if;

  for q in lo..hi loop
    select * into key from public.potential_answers where session_date = p_session_date and grade = gk and q_num = q;
    if not found then raise exception '%번 정답이 등록되지 않았습니다', q; end if;
    pts := case when lv = 'B' then key.score_b else key.score_a end;
    if pts is null then raise exception '%번 배점이 등록되지 않았습니다', q; end if;
    select e into ans from jsonb_array_elements(p_answers) e where (e->>'q')::int = q limit 1;
    if ans is null then raise exception '%번 답이 없습니다', q; end if;
    a := left(btrim(coalesce(ans->>'a','')), 80);
    v := case when jsonb_typeof(ans->'v') = 'number' then (ans->>'v')::double precision else null end;
    ok := a <> '' and (
            pt_norm(a) = pt_norm(key.answer)
            or (v is not null and key.answer_value is not null and abs(v - key.answer_value) <= 1e-6 * greatest(1, abs(key.answer_value))));
    results := results || jsonb_build_object('q', q, 'ok', ok, 'points', pts);
    wrong := wrong || to_jsonb(ok);
    full_total := full_total + pts;
    if ok then total := total + pts; end if;
  end loop;
  total := round(total, 1);

  insert into public.potential_submissions(student_id, session_date, grade, level, answers, results, score)
  values (p_student_id, p_session_date, gk, lv, p_answers, results, total) returning id into sid;

  -- 출석부 연동: 행이 있으면 점수·정오답만, 없으면 출석 행을 새로 만든다. 선생님은 이후 정오답 모달에서 부분점수를 덮어쓸 수 있다
  insert into public.weekend_potential(student_id, session_date, level, attendance, score, wrong_answers, score_at, created_by, created_at, updated_at)
  values (p_student_id, p_session_date, lv, 'present', round(total, 1)::text, wrong, now(), p_student_id, now(), now())   -- score 칸은 text 형
  on conflict (student_id, session_date) do update
    set score = excluded.score, wrong_answers = excluded.wrong_answers, score_at = now(), updated_at = now(),
        level = coalesce(weekend_potential.level, excluded.level);

  return jsonb_build_object('ok', true, 'submission_id', sid, 'score', total, 'total_score', full_total,
           'correct_count', (select count(*) from jsonb_array_elements(results) r where (r->>'ok')::boolean), 'level', lv);
end $$;

-- 결과: 문항별 내 답·정답·O/X·배점·해설 영상
create or replace function public.pt_omr_get_result(p_student_id uuid, p_session_date date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.potential_submissions; items jsonb; tot numeric;
begin
  select * into s from public.potential_submissions where student_id = p_student_id and session_date = p_session_date and not is_void;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_submitted'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('q_num', (r->>'q')::int, 'is_correct', (r->>'ok')::boolean, 'points', (r->>'points')::numeric,
            'response', (select a->>'a' from jsonb_array_elements(s.answers) a where (a->>'q')::int = (r->>'q')::int limit 1),
            'answer', k.answer, 'video_url', k.video_url) order by (r->>'q')::int), '[]'), coalesce(sum((r->>'points')::numeric), 0)
    into items, tot
    from jsonb_array_elements(s.results) r
    left join public.potential_answers k on k.session_date = s.session_date and k.grade = s.grade and k.q_num = (r->>'q')::int;
  return jsonb_build_object('ok', true, 'level', s.level, 'score', s.score, 'total_score', tot, 'submitted_at', s.submitted_at,
           'correct_count', (select count(*) from jsonb_array_elements(s.results) r where (r->>'ok')::boolean), 'items', items);
end $$;

-- ── 5. 권한 ─────────────────────────────────────────────────
revoke all on function
  public.pt_norm(text), public.pt_omr_actor_ok(uuid), public.pt_omr_grade_num(text), public.pt_omr_grade_key(date, integer),
  public.pt_omr_window(date), public.pt_omr_level_of(uuid, date),
  public.pt_omr_save_answers(uuid, date, text, jsonb), public.pt_omr_get_answers(uuid, date, text), public.pt_omr_answer_dates(uuid),
  public.pt_omr_list_submissions(uuid, date), public.pt_omr_reset(uuid, uuid, date),
  public.pt_omr_list_for_student(uuid), public.pt_omr_get_exam(uuid, date), public.pt_omr_submit(uuid, date, jsonb), public.pt_omr_get_result(uuid, date)
from public;
grant execute on function
  public.pt_omr_save_answers(uuid, date, text, jsonb), public.pt_omr_get_answers(uuid, date, text), public.pt_omr_answer_dates(uuid),
  public.pt_omr_list_submissions(uuid, date), public.pt_omr_reset(uuid, uuid, date),
  public.pt_omr_list_for_student(uuid), public.pt_omr_get_exam(uuid, date), public.pt_omr_submit(uuid, date, jsonb), public.pt_omr_get_result(uuid, date)
to anon, authenticated;
commit;

-- ── 확인 (전부 t 가 나와야 한다) ─────────────────────────────
select pt_norm('192π') = pt_norm('192 파이')      as 파이_한글,
       pt_norm('192π') = pt_norm('192*pi')        as 파이_영문,
       pt_norm('192π') = pt_norm('192×π')         as 곱셈기호,
       pt_norm('32cm²') = pt_norm('32')           as 단위_제곱,
       pt_norm('21명') = pt_norm('21')            as 단위_명,
       pt_norm('90°') = pt_norm('90')             as 단위_도,
       pt_norm('56/9') = '56/9'                   as 분수_그대로,
       pt_norm('400π-600') = pt_norm('400π − 600') as 빼기_공백,
       pt_norm('110/3π') <> pt_norm('110π/3')     as 식순서_문자열은다름_수치비교로잡음,
       pt_norm('12') <> pt_norm('13')             as 다른수_오답;
