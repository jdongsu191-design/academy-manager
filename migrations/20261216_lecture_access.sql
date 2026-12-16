-- 강의 영상 2단계: 공개 범위 + 시청 기록 (2026-12-16) — 마이그레이션 lecture_access_v1
-- 되돌리기: drop table if exists public.lecture_views; drop table if exists public.lecture_access;

create table if not exists public.lecture_access (
  id uuid primary key default gen_random_uuid(),
  folder_id  uuid references public.lecture_folders(id) on delete cascade,
  video_id   uuid references public.lecture_videos(id)  on delete cascade,
  class_id   uuid references public.classes(id)         on delete cascade,
  student_id uuid references public.users(id)           on delete cascade,
  open_from  date,
  open_until date,
  created_by uuid,
  created_at timestamptz not null default now(),
  constraint lecture_access_target_chk check ((folder_id is null) <> (video_id is null)),
  constraint lecture_access_scope_chk  check ((class_id is null) <> (student_id is null)),
  constraint lecture_access_range_chk  check (open_from is null or open_until is null or open_from <= open_until)
);
create unique index if not exists lecture_access_uniq on public.lecture_access (
  coalesce(folder_id,'00000000-0000-0000-0000-000000000000'), coalesce(video_id,'00000000-0000-0000-0000-000000000000'),
  coalesce(class_id,'00000000-0000-0000-0000-000000000000'),  coalesce(student_id,'00000000-0000-0000-0000-000000000000'));
create index if not exists lecture_access_folder_idx on public.lecture_access(folder_id);
create index if not exists lecture_access_video_idx  on public.lecture_access(video_id);

create table if not exists public.lecture_views (
  student_id  uuid not null references public.users(id) on delete cascade,
  video_id    uuid not null references public.lecture_videos(id) on delete cascade,
  last_pos_sec int not null default 0,
  max_pos_sec  int not null default 0,
  play_count   int not null default 0,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  primary key (student_id, video_id)
);
create index if not exists lecture_views_video_idx on public.lecture_views(video_id, last_at desc);
