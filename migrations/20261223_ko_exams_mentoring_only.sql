-- 모의고사 공개범위: 멘토링(독서실) 참여 학생만 (2026-12-23, 적용 완료 — 마이그레이션 ko_exams_mentoring_only_scope)
--   bmaps_ko_exams.mentoring_only boolean default false
--   ko_is_mentoring(student): 본인이 독서실 현역(reading_room_yn, 미퇴원) 이거나 linked_student_id 로 연결된 독서실 현역 계정이 있음
--   ko_eligible / ko_target_ids 에 조건 추가, ko_exam_meta_set 키 mentoring_only, ko_admin_catalog 반환에 mentoring_only
--   12/23 기준 베티 참여 학생 중 멘토링: 고1 23(+본인 5)·고2 19(+본인 18)·고3 1
alter table public.bmaps_ko_exams add column if not exists mentoring_only boolean not null default false;
create or replace function public.ko_is_mentoring(p_student_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.users u where u.id = p_student_id and u.reading_room_yn and u.reading_room_withdrawn_at is null)
      or exists (select 1 from public.users r where r.linked_student_id = p_student_id and r.role = 'student' and r.reading_room_yn
                   and r.reading_room_withdrawn_at is null and r.deleted_at is null);
$$;
-- ko_eligible: ... if p_exam.mentoring_only and not ko_is_mentoring(u.id) then return false; end if;
-- ko_target_ids: ... and (not p_exam.mentoring_only or ko_is_mentoring(u.id))
-- ko_exam_meta_set: mentoring_only = case when p_meta ? 'mentoring_only' then coalesce((p_meta->>'mentoring_only')::boolean,false) else e.mentoring_only end
-- (전체 본문은 Supabase 마이그레이션 이력 참조)
