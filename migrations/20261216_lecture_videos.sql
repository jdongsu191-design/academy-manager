-- 2026-12-16 강의 영상(lecture.html) 1단계: 폴더·영상 표 + 비공개 버킷 lecture-videos
-- 원칙은 해설영상(naje-videos)과 같다: anon 은 올리기만, 읽기 정책 없음 → 재생·교체·삭제는 api/lecture-video.js(서비스 키)

-- 1) 폴더 (깊이 제한 없음, 최상위는 parent_id null)
create table if not exists public.lecture_folders (
  id          uuid primary key default gen_random_uuid(),
  parent_id   uuid references public.lecture_folders(id) on delete restrict,
  name        text not null check (length(trim(name)) between 1 and 80),
  sort        int  not null default 0,
  created_by  uuid,
  created_at  timestamptz not null default now()
);
-- 같은 폴더 안에 같은 이름 금지 (최상위는 parent_id 가 null 이라 coalesce)
create unique index if not exists lecture_folders_parent_name_uk
  on public.lecture_folders (coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), name);

-- 2) 영상 (파일은 Storage, 표가 기준 — 폴더 이동·제목 변경은 표만 바꾼다)
create table if not exists public.lecture_videos (
  id            uuid primary key default gen_random_uuid(),
  folder_id     uuid references public.lecture_folders(id) on delete restrict,
  title         text not null check (length(trim(title)) between 1 and 120),
  storage_path  text not null unique,          -- lecture-videos 버킷 안 경로: {video id}.mp4
  size_bytes    bigint,
  mime          text,
  duration_sec  int,
  memo          text,
  uploaded_by   uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  replaced_at   timestamptz                    -- 마지막 교체 시각
);
create index if not exists lecture_videos_folder_idx on public.lecture_videos (folder_id, created_at desc);

-- 3) 비공개 버킷 (파일 2GB 상한, 영상 MIME 만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lecture-videos', 'lecture-videos', false, 2147483648, array['video/mp4','video/quicktime','video/webm','video/x-m4v'])
on conflict (id) do nothing;

-- 4) 정책: anon 올리기만 (TUS 이어 올리기는 insert + update 둘 다 필요). 읽기 정책 없음
drop policy if exists lecture_videos_anon_insert on storage.objects;
create policy lecture_videos_anon_insert on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'lecture-videos');
drop policy if exists lecture_videos_anon_update on storage.objects;
create policy lecture_videos_anon_update on storage.objects
  for update to anon, authenticated using (bucket_id = 'lecture-videos') with check (bucket_id = 'lecture-videos');

-- 되돌리기:
-- drop policy if exists lecture_videos_anon_update on storage.objects; drop policy if exists lecture_videos_anon_insert on storage.objects;
-- delete from storage.buckets where id = 'lecture-videos';  (파일이 있으면 먼저 비워야 함)
-- drop table if exists public.lecture_videos; drop table if exists public.lecture_folders;
