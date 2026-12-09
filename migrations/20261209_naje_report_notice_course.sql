-- 초중등 N제 — 문항 오류 제보 알림 팝업에 세트 과정(course)·set_id 를 함께 내린다 (2026-12-09)
-- 화면이 초중등 번호를 '월요일 1번' 처럼 보여 주기 위한 것. 20261126_naje_report_notice.sql 의 두 함수를 같은 내용에 두 칸만 더해 다시 만든다.
-- Supabase SQL Editor 에서 한 번 실행. 여러 번 실행해도 된다. 안 돌려도 동작은 하고(DB 번호 그대로 표시) 팝업 문구만 다르다.
begin;

create or replace function public.naje_report_notices(p_student_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_rows jsonb;
begin
  if not exists(select 1 from users where id = p_student_id and role = 'student' and status = 'active') then
    return jsonb_build_object('ok', false, 'rows', '[]'::jsonb);
  end if;
  with hit as (
    update naje_error_reports r set student_notified_at = now()
     where r.student_id = p_student_id and r.status = 'done' and r.student_notified_at is null
    returning r.set_id, r.problem_number, r.reason, r.handled_at
  )
  select coalesce(jsonb_agg(jsonb_build_object('set_title', s.title, 'set_id', s.id, 'course', s.course,
                                               'no', h.problem_number, 'reason', h.reason, 'handled_at', h.handled_at)
                            order by h.handled_at desc, h.problem_number), '[]'::jsonb)
    into v_rows
    from hit h left join naje_sets s on s.id = h.set_id;
  return jsonb_build_object('ok', true, 'rows', v_rows);
end $$;

create or replace function public.naje_report_new(p_actor_id uuid, p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_n integer; v_last timestamptz; v_rows jsonb;
begin
  if not naje_report_admin_ok(p_actor_id) then return jsonb_build_object('ok', false, 'count', 0, 'rows', '[]'::jsonb); end if;
  select count(*)::integer, max(created_at) into v_n, v_last
    from naje_error_reports where status = 'open' and (p_since is null or created_at > p_since);
  select coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb) into v_rows
    from (select r.created_at, jsonb_build_object('set_title', s.title, 'set_id', s.id, 'course', s.course,
                   'no', r.problem_number, 'reason', r.reason,
                   'student_name', u.name, 'created_at', r.created_at) as j
            from naje_error_reports r
            left join naje_sets s on s.id = r.set_id
            left join users u on u.id = r.student_id
           where r.status = 'open' and (p_since is null or r.created_at > p_since)
           order by r.created_at desc limit 8) x;
  return jsonb_build_object('ok', true, 'count', v_n, 'last', v_last, 'rows', v_rows);
end $$;

revoke all on function public.naje_report_notices(uuid), public.naje_report_new(uuid, timestamptz) from public;
grant execute on function public.naje_report_notices(uuid), public.naje_report_new(uuid, timestamptz) to anon, authenticated;

commit;
