-- 주말 공동관리(위임)에 분원 단위 위임 추가 — 2026-12-29 (사용자 승인 12/29, 포텐셜 공동관리 창에서 사용)
-- 분원 행(branch_id)은 포텐셜 명단 조회에서 그 분원 재원 학생 전체를 위임 선생님 범위에 합류시킨다.
-- 되돌리기: drop index weekend_delegations_branch_uq; alter table weekend_delegations drop constraint weekend_delegations_target_chk;
--           delete from weekend_delegations where branch_id is not null; alter table weekend_delegations drop column branch_id;
--           alter table weekend_delegations alter column student_id set not null;
alter table public.weekend_delegations alter column student_id drop not null;
alter table public.weekend_delegations add column if not exists branch_id uuid references public.branches(id) on delete cascade;
alter table public.weekend_delegations add constraint weekend_delegations_target_chk
  check ((student_id is not null)::int + (branch_id is not null)::int = 1);
create unique index if not exists weekend_delegations_branch_uq
  on public.weekend_delegations (branch_id, program, delegate_teacher_id) where branch_id is not null;
