-- 교재 아카이브 v0.2: 표지 이미지(썸네일) + 파일 종류 '표지' — 2026-12-16
-- A) 표지 이미지: textbooks.cover_path + 공개 버킷 textbook-covers (png/jpg/webp, 5MB)
alter table public.textbooks add column if not exists cover_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('textbook-covers', 'textbook-covers', true, 5242880, array['image/png','image/jpeg','image/webp'])
on conflict (id) do nothing;

drop policy if exists textbook_covers_anon_insert on storage.objects;
create policy textbook_covers_anon_insert on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'textbook-covers');
drop policy if exists textbook_covers_anon_update on storage.objects;
create policy textbook_covers_anon_update on storage.objects
  for update to anon, authenticated using (bucket_id = 'textbook-covers') with check (bucket_id = 'textbook-covers');

-- B) 파일 종류 '표지' (인쇄용 hwp·pdf 등)
alter table public.textbook_files drop constraint if exists textbook_files_kind_check;
alter table public.textbook_files add constraint textbook_files_kind_check
  check (kind in ('교재','해설','원본','표지','기타'));

-- 되돌리기:
-- alter table public.textbook_files drop constraint textbook_files_kind_check;
-- alter table public.textbook_files add constraint textbook_files_kind_check check (kind in ('교재','해설','원본','기타'));  (표지 행이 있으면 먼저 기타로 바꿀 것)
-- drop policy if exists textbook_covers_anon_update on storage.objects; drop policy if exists textbook_covers_anon_insert on storage.objects;
-- delete from storage.buckets where id = 'textbook-covers';  (파일이 있으면 먼저 비워야 함)
-- alter table public.textbooks drop column cover_path;
