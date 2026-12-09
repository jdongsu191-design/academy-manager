-- 2026-12-09 초중등 N제 해설영상 현황 — 관리자 N제 관리 "🎬 해설영상" 탭이 한 번에 읽는다
-- 비공개 버킷(naje-videos)은 anon 이 목록을 못 보므로, 이 함수(security definer)가 storage.objects 를 대신 읽어
--   영상 목록(name·size·updated_at) + 초중등(course='mid') 세트와 요일별 문항 번호를 jsonb 하나로 돌려준다.
-- 권한: 관리자(role='admin', active)만. 영상 내용(URL)은 주지 않고 경로 이름만 준다.
create or replace function public.naje_video_status(p_actor_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sets jsonb;
  v_videos jsonb;
begin
  if not exists(select 1 from public.users where id = p_actor_id and role = 'admin' and status = 'active') then
    raise exception '권한 없음';
  end if;

  -- 초중등 세트 + 요일(day_idx 0~4)별 문항 번호 배열  예) "days": {"0":[1,2,...,12], "1":[...]}
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'title', s.title, 'target_grade', s.target_grade, 'level', s.level,
           'week_number', s.week_number, 'created_at', s.created_at, 'days', d.days)
         order by s.target_grade, s.level, s.week_number), '[]'::jsonb)
    into v_sets
    from public.naje_sets s
    left join lateral (
      select jsonb_object_agg(x.day_idx::text, x.nums) as days
        from (select p.day_idx, jsonb_agg(p.day_number order by p.day_number) as nums
                from public.naje_problems p
               where p.set_id = s.id and p.day_idx is not null
               group by p.day_idx) x
    ) d on true
   where s.course = 'mid';

  -- 버킷 안 mp4 전부 (경로 예: e5A/w05/1_01.mp4)
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', o.name, 'size', (o.metadata->>'size')::bigint, 'updated_at', o.updated_at)
         order by o.name), '[]'::jsonb)
    into v_videos
    from storage.objects o
   where o.bucket_id = 'naje-videos' and o.name like '%.mp4';

  return jsonb_build_object('sets', v_sets, 'videos', v_videos);
end $$;

revoke all on function public.naje_video_status(uuid) from public;
grant execute on function public.naje_video_status(uuid) to anon, authenticated;

-- 확인: select jsonb_array_length(naje_video_status('<관리자 users.id>')->'videos'),
--              jsonb_array_length(naje_video_status('<관리자 users.id>')->'sets');
