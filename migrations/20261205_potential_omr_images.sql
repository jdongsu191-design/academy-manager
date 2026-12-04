-- 포텐셜 답안 입력 2단계: 문항 이미지 경로 (bety-exam/pt/<회차>/<학년>/<번호>.jpg)
-- 20261204_potential_omr.sql 적용 후 실행. 기존 RPC 3개를 같은 서명으로 덮어쓴다(권한 그대로).
begin;

alter table public.potential_answers add column if not exists image_url text;

-- 저장: p_rows 에 image_url 이 있으면 바꾸고, 없으면(정답만 고칠 때) 기존 이미지를 지킨다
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
    if length(coalesce(r->>'image_url','')) > 200 or coalesce(r->>'image_url','') ~ '[^A-Za-z0-9_./-]' then raise exception '%번 이미지 경로 오류', n; end if;
    insert into public.potential_answers(session_date, grade, q_num, answer, answer_value, score_a, score_b, video_url, image_url, updated_at, updated_by)
    values (p_session_date, p_grade, n, a, (r->>'answer_value')::double precision,
            (r->>'score_a')::numeric, (r->>'score_b')::numeric, nullif(btrim(coalesce(r->>'video_url','')), ''),
            nullif(btrim(coalesce(r->>'image_url','')), ''), now(), p_actor_id)
    on conflict (session_date, grade, q_num) do update
      set answer = excluded.answer, answer_value = excluded.answer_value, score_a = excluded.score_a, score_b = excluded.score_b,
          video_url = excluded.video_url, image_url = coalesce(excluded.image_url, potential_answers.image_url),
          updated_at = now(), updated_by = p_actor_id;
    kept := kept || n; saved := saved + 1;
  end loop;
  delete from public.potential_answers where session_date = p_session_date and grade = p_grade and not (q_num = any(kept));
  return jsonb_build_object('ok', true, 'saved', saved);
end $$;

create or replace function public.pt_omr_get_answers(p_actor_id uuid, p_session_date date, p_grade text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pt_omr_actor_ok(p_actor_id) then raise exception '권한 없음'; end if;
  if p_grade is null then
    return (select coalesce(jsonb_object_agg(grade, cnt), '{}') from (
      select grade, count(*) cnt from public.potential_answers where session_date = p_session_date group by grade) x);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('q_num', q_num, 'answer', answer, 'answer_value', answer_value,
            'score_a', score_a, 'score_b', score_b, 'video_url', video_url, 'image_url', image_url, 'updated_at', updated_at) order by q_num), '[]')
          from public.potential_answers where session_date = p_session_date and grade = p_grade);
end $$;

-- 결과 화면: 문항 이미지·해설 영상 함께
create or replace function public.pt_omr_get_result(p_student_id uuid, p_session_date date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.potential_submissions; items jsonb; tot numeric;
begin
  select * into s from public.potential_submissions where student_id = p_student_id and session_date = p_session_date and not is_void;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_submitted'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('q_num', (r->>'q')::int, 'is_correct', (r->>'ok')::boolean, 'points', (r->>'points')::numeric,
            'response', (select a->>'a' from jsonb_array_elements(s.answers) a where (a->>'q')::int = (r->>'q')::int limit 1),
            'answer', k.answer, 'video_url', k.video_url, 'image_url', k.image_url) order by (r->>'q')::int), '[]'), coalesce(sum((r->>'points')::numeric), 0)
    into items, tot
    from jsonb_array_elements(s.results) r
    left join public.potential_answers k on k.session_date = s.session_date and k.grade = s.grade and k.q_num = (r->>'q')::int;
  return jsonb_build_object('ok', true, 'level', s.level, 'score', s.score, 'total_score', tot, 'submitted_at', s.submitted_at,
           'correct_count', (select count(*) from jsonb_array_elements(s.results) r where (r->>'ok')::boolean), 'items', items);
end $$;

commit;

-- 확인
select column_name from information_schema.columns where table_name = 'potential_answers' and column_name = 'image_url';
