-- 학생 본인 연락처 칸 — 2026-12-30 (사용자 승인 12/30). 기존 users.phone 은 학부모/대표 연락처로 그대로 두고 학생 번호를 따로 둔다.
-- 되돌리기: alter table public.users drop column student_phone;
-- 철산관 164명 데이터 입력은 Supabase 마이그레이션 users_student_phone_cheolsan_20261230 에만 기록(전화번호라 저장소에 넣지 않음)
alter table public.users add column if not exists student_phone text;
