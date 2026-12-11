-- 2026-12-11 반 주교재·부교재 (MCP apply_migration 'classes_add_books' 로 적용 완료)
alter table public.classes add column if not exists book_main text, add column if not exists book_sub text;
comment on column public.classes.book_main is '주교재 (반 카드 수정 창, 진도계획서 반 정보 채우기)';
comment on column public.classes.book_sub is '부교재';
-- 되돌리기: alter table public.classes drop column book_main, drop column book_sub;
