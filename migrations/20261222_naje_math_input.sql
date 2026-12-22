-- 2026-12-22 고등 N제: 세트별 수식 입력 키패드 플래그(naje_sets.math_input) + 수치 비교 채점(전 세트)
-- 채점 = naje_norm 문자열 일치  또는  (학생 계산값 ∨ 숫자·분수 파싱) 과 (정답 answer_value ∨ 숫자·분수 파싱) 이 상대오차 1e-6 이내.
-- 학생 계산값은 answers jsonb 의 '_v' 키({문항번호: 수}) 로 함께 들어온다(assets/pt-eval.js 가 브라우저에서 계산). 옛 제출(_v 없음)은 숫자·분수 파싱으로 보완.

alter table public.naje_sets     add column if not exists math_input   boolean not null default false;
alter table public.naje_problems add column if not exists answer_value double precision;

-- 숫자·분수만 서버에서 값으로 (정답 answer_value 가 없을 때, 학생 _v 가 없을 때의 보조). naje_norm 을 먼저 거치므로 ①→1, '9개'→9
create or replace function public.naje_num(p text) returns double precision
language plpgsql immutable as $$
declare s text; m text[];
begin
  s := naje_norm(p);
  if s ~ '^-?[0-9]+(\.[0-9]+)?$' then return s::double precision; end if;
  m := regexp_match(s, '^(-?[0-9]+(?:\.[0-9]+)?)/([0-9]+(?:\.[0-9]+)?)$');
  if m is not null and m[2]::double precision <> 0 then return m[1]::double precision / m[2]::double precision; end if;
  return null;
exception when others then return null;
end $$;

create or replace function public.naje_match(p_resp text, p_resp_v double precision, p_ans text, p_ans_v double precision) returns boolean
language sql immutable as $$
  select p_ans is not null and p_resp is not null and (
    naje_norm(p_resp) = naje_norm(p_ans)
    or (coalesce(p_resp_v, naje_num(p_resp)) is not null and coalesce(p_ans_v, naje_num(p_ans)) is not null
        and abs(coalesce(p_resp_v, naje_num(p_resp)) - coalesce(p_ans_v, naje_num(p_ans)))
            <= 1e-6 * greatest(1, abs(coalesce(p_ans_v, naje_num(p_ans))))));
$$;

create or replace function public.naje_resp_v(p_answers jsonb, p_no integer) returns double precision
language sql immutable as $$
  select case when jsonb_typeof(p_answers->'_v'->(p_no::text)) = 'number' then (p_answers->'_v'->>(p_no::text))::double precision end;
$$;

-- 학생이 보낸 _v 를 정리: nums 안의 문항, 숫자 값, 답 글자가 있는 것만
create or replace function public.naje_clean_v(p_answers jsonb, p_nums integer[]) returns jsonb
language sql immutable as $$
  select coalesce((select jsonb_object_agg(e.key, e.value)
                   from jsonb_each(case when jsonb_typeof(p_answers->'_v') = 'object' then p_answers->'_v' else '{}'::jsonb end) e
                   where e.key ~ '^[0-9]+$' and e.key::integer = any(p_nums) and jsonb_typeof(e.value) = 'number'
                     and nullif(trim(coalesce(p_answers->>e.key, '')), '') is not null), '{}'::jsonb);
$$;

-- ── 임시저장 3종: '_v' 키는 문항 검사에서 건너뛰고 정리해서 함께 저장 ──
create or replace function public.naje_save_draft(p_student_id uuid, p_set_id uuid, p_step integer, p_answers jsonb, p_away integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sub public.naje_submissions; a jsonb := '{}'; kk text; v text; nums integer[]; vv jsonb;
begin
  select * into sub from public.naje_submissions where student_id = p_student_id and set_id = p_set_id and step = p_step and not is_void for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_started'); end if;
  if sub.submitted_at is not null then return jsonb_build_object('ok', false, 'reason', 'already_submitted', 'result', sub.result); end if;
  if jsonb_typeof(coalesce(p_answers, '{}')) <> 'object' then raise exception '답안 형식 오류'; end if;
  select coalesce(array_agg(problem_number), '{}') into nums from naje_step_problems(p_student_id, p_set_id, p_step);
  for kk in select jsonb_object_keys(coalesce(p_answers, '{}')) loop
    if kk = '_v' then continue; end if;
    if kk !~ '^[0-9]+$' or not (kk::integer = any(nums)) then raise exception '유효하지 않은 문항: %', kk; end if;
    v := nullif(trim(coalesce(p_answers->>kk, '')), '');
    if v is null then continue; end if;
    if length(v) > 40 then raise exception '%번 답이 너무 깁니다', kk; end if;
    a := a || jsonb_build_object(kk, v);
  end loop;
  vv := naje_clean_v(p_answers, nums);
  if vv <> '{}'::jsonb then a := a || jsonb_build_object('_v', vv); end if;
  update public.naje_submissions set answers = a, last_seen_at = now(), away_count = greatest(away_count, coalesce(p_away, 0)) where id = sub.id;
  return jsonb_build_object('ok', true, 'saved', true, 'server_now', now());
end $$;

create or replace function public.naje_day_save_draft(p_student_id uuid, p_day_id uuid, p_answers jsonb, p_away integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sub public.naje_submissions; a jsonb := '{}'; kk text; v text; nums integer[]; vv jsonb;
begin
  select * into sub from public.naje_submissions where student_id = p_student_id and day_id = p_day_id and not is_void for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_started'); end if;
  if sub.submitted_at is not null then return jsonb_build_object('ok', false, 'reason', 'already_submitted', 'result', sub.result); end if;
  if jsonb_typeof(coalesce(p_answers, '{}')) <> 'object' then raise exception '답안 형식 오류'; end if;
  select coalesce(array_agg(problem_number), '{}') into nums from naje_daily_problems(p_student_id, p_day_id);
  for kk in select jsonb_object_keys(coalesce(p_answers, '{}')) loop
    if kk = '_v' then continue; end if;
    if kk !~ '^[0-9]+$' or not (kk::integer = any(nums)) then raise exception '유효하지 않은 문항: %', kk; end if;
    v := nullif(trim(coalesce(p_answers->>kk, '')), '');
    if v is null then continue; end if;
    if length(v) > 40 then raise exception '%번 답이 너무 깁니다', kk; end if;
    a := a || jsonb_build_object(kk, v);
  end loop;
  vv := naje_clean_v(p_answers, nums);
  if vv <> '{}'::jsonb then a := a || jsonb_build_object('_v', vv); end if;
  update public.naje_submissions set answers = a, last_seen_at = now(), away_count = greatest(away_count, coalesce(p_away, 0)) where id = sub.id;
  return jsonb_build_object('ok', true, 'saved', true, 'server_now', now());
end $$;

create or replace function public.naje_day_step_save_draft(p_student_id uuid, p_day_id uuid, p_step integer, p_answers jsonb, p_away integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sub public.naje_submissions; a jsonb := '{}'::jsonb; kept jsonb; kept_v jsonb; vv jsonb; kk text; v text; nums integer[];
begin
  select * into sub from public.naje_submissions where student_id = p_student_id and day_id = p_day_id and not is_void for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_started'); end if;
  if sub.submitted_at is not null then return jsonb_build_object('ok', false, 'reason', 'already_submitted'); end if;
  if naje_sub_step_done(sub.submitted_at, sub.result, p_step) then return jsonb_build_object('ok', false, 'reason', 'step_submitted'); end if;
  if jsonb_typeof(coalesce(p_answers, '{}'::jsonb)) <> 'object' then raise exception '답안 형식 오류'; end if;
  nums := naje_day_step_nums(p_student_id, p_day_id, p_step);
  if cardinality(nums) = 0 then return jsonb_build_object('ok', false, 'reason', 'no_problems'); end if;
  for kk in select jsonb_object_keys(coalesce(p_answers, '{}'::jsonb)) loop
    if kk = '_v' then continue; end if;
    if kk !~ '^[0-9]+$' then raise exception '유효하지 않은 문항: %', kk; end if;
    if not (kk::integer = any(nums)) then raise exception '유효하지 않은 문항: %', kk; end if;
    v := nullif(trim(coalesce(p_answers->>kk, '')), '');
    if v is null then continue; end if;
    if length(v) > 40 then raise exception '%번 답이 너무 깁니다', kk; end if;
    a := a || jsonb_build_object(kk, v);
  end loop;
  -- 다른 단계의 답·계산값은 그대로 두고 이 단계 것만 갈아끼운다
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into kept from jsonb_each(coalesce(sub.answers, '{}'::jsonb)) e
   where e.key <> '_v' and not (case when e.key ~ '^[0-9]+$' then e.key::integer = any(nums) else false end);
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into kept_v
    from jsonb_each(case when jsonb_typeof(sub.answers->'_v') = 'object' then sub.answers->'_v' else '{}'::jsonb end) e
   where not (e.key ~ '^[0-9]+$' and e.key::integer = any(nums));
  vv := kept_v || naje_clean_v(p_answers, nums);
  if vv <> '{}'::jsonb then a := a || jsonb_build_object('_v', vv); end if;
  update public.naje_submissions set answers = kept || a, last_seen_at = now(), away_count = greatest(away_count, coalesce(p_away, 0)) where id = sub.id;
  return jsonb_build_object('ok', true, 'saved', true, 'server_now', now());
end $$;

-- ── 채점 3곳: naje_match 로 교체 ──
create or replace function public.naje_finalize(p_sub_id uuid, p_auto boolean) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sub public.naje_submissions; pr record; resp text; ok boolean; av double precision;
        correct integer := 0; total integer := 0; graded integer := 0; items jsonb := '[]'; res jsonb;
begin
  select * into sub from public.naje_submissions where id = p_sub_id for update;
  if not found then raise exception '응시 기록이 없습니다'; end if;
  if sub.submitted_at is not null then return sub.result; end if;
  for pr in
    select * from naje_daily_problems(sub.student_id, sub.day_id) where sub.day_id is not null
    union all
    select * from naje_step_problems(sub.student_id, sub.set_id, sub.step) where sub.day_id is null
  loop
    total := total + 1;
    resp := nullif(trim(coalesce(sub.answers->>pr.problem_number::text, '')), '');
    if pr.correct_answer is not null then graded := graded + 1; end if;
    select p.answer_value into av from public.naje_problems p where p.id = pr.id;
    ok := naje_match(resp, naje_resp_v(sub.answers, pr.problem_number), pr.correct_answer, av);
    if ok then correct := correct + 1; end if;
    items := items || jsonb_build_array(jsonb_build_object('no', pr.problem_number, 'response', resp,
               'is_correct', ok, 'graded', pr.correct_answer is not null, 'qr_url', pr.qr_url));
  end loop;
  res := jsonb_build_object('correct_count', correct, 'total', total, 'graded', graded, 'items', items);
  update public.naje_submissions set status = 'submitted', submitted_at = now(), auto_submitted = p_auto, result = res
   where id = p_sub_id;
  return res;
end $$;

create or replace function public.naje_day_step_submit(p_student_id uuid, p_day_id uuid, p_step integer, p_answers jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sub public.naje_submissions; dr jsonb; nums integer[]; pr record; resp text; is_ok boolean; av double precision;
        n_correct integer := 0; n_total integer := 0; n_graded integer := 0; step_items jsonb := '[]'::jsonb;
        all_items jsonb; res jsonb; done_steps jsonb; step_at jsonb; a_cor integer; a_gr integer; a_tot integer; remaining boolean;
begin
  dr := naje_day_step_save_draft(p_student_id, p_day_id, p_step, p_answers, null);
  if not (dr->>'ok')::boolean then return dr; end if;
  select * into sub from public.naje_submissions where student_id = p_student_id and day_id = p_day_id and not is_void for update;
  nums := naje_day_step_nums(p_student_id, p_day_id, p_step);
  for pr in select q.* from naje_daily_problems(p_student_id, p_day_id) q where q.problem_number = any(nums) order by q.problem_number loop
    n_total := n_total + 1;
    resp := nullif(trim(coalesce(sub.answers->>pr.problem_number::text, '')), '');
    if pr.correct_answer is not null then n_graded := n_graded + 1; end if;
    select p.answer_value into av from public.naje_problems p where p.id = pr.id;
    is_ok := naje_match(resp, naje_resp_v(sub.answers, pr.problem_number), pr.correct_answer, av);
    if is_ok then n_correct := n_correct + 1; end if;
    step_items := step_items || jsonb_build_array(jsonb_build_object('no', pr.problem_number, 'response', resp,
                    'is_correct', is_ok, 'graded', pr.correct_answer is not null, 'qr_url', pr.qr_url));
  end loop;
  res := coalesce(sub.result, '{}'::jsonb);
  select coalesce(jsonb_agg(u.v order by (u.v->>'no')::integer), '[]'::jsonb) into all_items from (
    select t.v from jsonb_array_elements(coalesce(res->'items', '[]'::jsonb)) as t(v) where not ((t.v->>'no')::integer = any(nums))
    union all
    select t.v from jsonb_array_elements(step_items) as t(v)) u;
  done_steps := coalesce(res->'done_steps', '[]'::jsonb);
  if not (done_steps @> to_jsonb(p_step)) then done_steps := done_steps || to_jsonb(p_step); end if;
  step_at := coalesce(res->'step_at', '{}'::jsonb) || jsonb_build_object(p_step::text, now());
  select count(*) filter (where (t.v->>'is_correct')::boolean), count(*) filter (where (t.v->>'graded')::boolean), count(*)
    into a_cor, a_gr, a_tot from jsonb_array_elements(all_items) as t(v);
  res := jsonb_build_object('correct_count', a_cor, 'total', a_tot, 'graded', a_gr, 'items', all_items, 'done_steps', done_steps, 'step_at', step_at);
  update public.naje_submissions set result = res, last_seen_at = now() where id = sub.id;
  select exists(select 1 from unnest(naje_day_steps(p_student_id, p_day_id)) as s(st) where not (done_steps @> to_jsonb(s.st))) into remaining;
  if not remaining then
    perform naje_finalize(sub.id, false);   -- 하루 전체를 다시 채점해 닫는다 (모양은 전과 같다)
    update public.naje_submissions set result = result || jsonb_build_object('done_steps', done_steps, 'step_at', step_at) where id = sub.id;
  end if;
  return jsonb_build_object('ok', true, 'step', p_step, 'day_done', not remaining,
    'correct_count', n_correct, 'total', n_total, 'graded', n_graded, 'items', step_items);
end $$;

create or replace function public.naje_regrade(p_actor_id uuid, p_set_id uuid, p_nos integer[]) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare sub record; it jsonb; new_items jsonb; v_no integer; v_ans text; v_qr text; v_av double precision; v_resp text; v_ok boolean; v_hit boolean;
        v_changed boolean; old_cor integer; a_cor integer; a_gr integer; n_sub integer := 0; n_changed integer := 0; detail jsonb := '[]'::jsonb;
begin
  if not exists(select 1 from public.users where id = p_actor_id and role = 'admin' and status = 'active') then
    raise exception '관리자만 재채점할 수 있습니다';
  end if;
  if p_nos is null or cardinality(p_nos) = 0 then return jsonb_build_object('ok', true, 'subs', 0, 'changed', 0, 'rows', '[]'::jsonb); end if;
  for sub in
    select s.id, s.student_id, s.day_id, s.step, s.result, s.answers
      from public.naje_submissions s
     where s.set_id = p_set_id and not s.is_void and jsonb_typeof(s.result->'items') = 'array'
       and exists(select 1 from jsonb_array_elements(s.result->'items') as t(v) where (t.v->>'no')::integer = any(p_nos))
     order by s.created_at
       for update of s
  loop
    new_items := '[]'::jsonb; v_changed := false;
    for it in select t.v from jsonb_array_elements(sub.result->'items') with ordinality as t(v, ord) order by t.ord loop
      v_no := (it->>'no')::integer;
      if v_no = any(p_nos) then
        select p.correct_answer, p.qr_url, p.answer_value into v_ans, v_qr, v_av from public.naje_problems p where p.set_id = p_set_id and p.problem_number = v_no;
        v_hit := found;
        if v_hit then
          v_resp := nullif(trim(coalesce(it->>'response', '')), '');
          v_ok := naje_match(v_resp, naje_resp_v(sub.answers, v_no), v_ans, v_av);
          if coalesce((it->>'is_correct')::boolean, false) is distinct from v_ok
             or coalesce((it->>'graded')::boolean, false) is distinct from (v_ans is not null) then v_changed := true; end if;
          it := it || jsonb_build_object('is_correct', v_ok, 'graded', v_ans is not null, 'qr_url', v_qr);
        end if;
      end if;
      new_items := new_items || jsonb_build_array(it);
    end loop;
    select count(*) filter (where (t.v->>'is_correct')::boolean), count(*) filter (where (t.v->>'graded')::boolean)
      into a_cor, a_gr from jsonb_array_elements(new_items) as t(v);
    old_cor := (sub.result->>'correct_count')::integer;
    update public.naje_submissions
       set result = result || jsonb_build_object('items', new_items, 'correct_count', a_cor, 'graded', a_gr)
     where id = sub.id;
    n_sub := n_sub + 1;
    if v_changed then
      n_changed := n_changed + 1;
      detail := detail || jsonb_build_array(jsonb_build_object('student_id', sub.student_id,
        'name', (select u.name from public.users u where u.id = sub.student_id),
        'day_id', sub.day_id, 'step', sub.step, 'before', old_cor, 'after', a_cor, 'graded', a_gr));
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'subs', n_sub, 'changed', n_changed, 'rows', detail);
end $$;

-- ── 학생이 세트를 열 때 math_input 을 함께 내려준다 ──
create or replace function public.naje_get_step(p_student_id uuid, p_set_id uuid, p_step integer) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s public.naje_sets; sub public.naje_submissions; probs jsonb;
begin
  select * into s from public.naje_sets where id = p_set_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'no_set'); end if;
  if not naje_eligible(p_student_id, p_set_id, p_step) then return jsonb_build_object('ok', false, 'reason', 'not_eligible'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('no', pr.problem_number, 'image_url', pr.image_url, 'level_name', pr.level_name) order by pr.problem_number), '[]')
    into probs from naje_step_problems(p_student_id, p_set_id, p_step) pr;
  select * into sub from public.naje_submissions where student_id = p_student_id and set_id = p_set_id and step = p_step and not is_void;
  return jsonb_build_object('ok', true, 'submitted', sub.submitted_at is not null, 'status', coalesce(sub.status, 'todo'),
    'set', jsonb_build_object('id', s.id, 'title', s.title, 'target_grade', s.target_grade, 'week_number', s.week_number,
                              'course', coalesce(s.course, 'high'), 'level', s.level, 'math_input', coalesce(s.math_input, false)),
    'step', jsonb_build_object('step', p_step, 'name', naje_step_name(p_set_id, p_step), 'type', naje_step_type(p_set_id, p_step)),
    'problems', probs);
end $$;

create or replace function public.naje_day_get(p_student_id uuid, p_day_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare d public.naje_daily; s public.naje_sets; sub public.naje_submissions; probs jsonb;
begin
  select * into d from public.naje_daily where id = p_day_id and student_id = p_student_id;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_eligible'); end if;
  if not naje_day_eligible(p_student_id, p_day_id) then
    return jsonb_build_object('ok', false, 'reason', case when d.due_date > naje_kst_today() then 'locked' else 'not_eligible' end, 'due_date', d.due_date);
  end if;
  select * into s from public.naje_sets where id = d.set_id;
  select coalesce(jsonb_agg(jsonb_build_object('no', pr.problem_number, 'image_url', pr.image_url, 'level_name', pr.level_name) order by pr.problem_number), '[]')
    into probs from naje_daily_problems(p_student_id, p_day_id) pr;
  select * into sub from public.naje_submissions where student_id = p_student_id and day_id = p_day_id and not is_void;
  return jsonb_build_object('ok', true, 'submitted', sub.submitted_at is not null, 'status', coalesce(sub.status, 'todo'),
    'set', jsonb_build_object('id', s.id, 'title', s.title, 'target_grade', s.target_grade, 'week_number', s.week_number,
                              'course', coalesce(s.course, 'high'), 'math_input', coalesce(s.math_input, false)),
    'day', naje_day_json(p_student_id, d), 'problems', probs);
end $$;

-- 이미 등록된 수식형 정답 2개의 계산값 (pt-eval.js 로 구함). 숫자·분수·'9개' 류는 naje_num 이 즉석에서 처리하므로 채울 필요 없음
update public.naje_problems set answer_value = 0.7071067811865476  where correct_answer = '√2/2' and answer_value is null;
update public.naje_problems set answer_value = 27.712812921102035 where correct_answer = '16√3' and answer_value is null;

-- 되돌리기: naje_finalize·naje_day_step_submit·naje_regrade·save_draft 3종·naje_get_step·naje_day_get 은 각각
--   20261116_naje_daily / 20261120_naje_day_steps / 20261126_naje_regrade / 20261013_naje_submissions / 20261208_naje_mid_steps 의 정의를 다시 실행.
--   drop function naje_num(text), naje_match(text,double precision,text,double precision), naje_resp_v(jsonb,integer), naje_clean_v(jsonb,integer[]);
--   alter table naje_sets drop column math_input; alter table naje_problems drop column answer_value;
