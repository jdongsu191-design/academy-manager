-- 교재 아카이브 1단계 (2026-12-16) — 마이그레이션 textbooks_v1
-- 선생님이 직접 만든 교재를 등록하고, 다른 선생님이 사용 신청 → 다운로드. 신청·다운로드 기록은 수수료 산정 근거.
-- 되돌리기(맨 아래)

create table if not exists public.textbooks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id),
  title text not null check (char_length(title) between 1 and 120),
  school_level text not null default 'high' check (school_level in ('middle','high','both')),
  grade text,                      -- 학년(자유 입력: 중1·고2 …)
  category text,                   -- 단원·유형 등 분류(자유 입력)
  description text,
  status text not null default 'active' check (status in ('active','hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists textbooks_owner_idx on public.textbooks (owner_id, created_at desc);
create index if not exists textbooks_status_idx on public.textbooks (status, created_at desc);

create table if not exists public.textbook_files (
  id uuid primary key default gen_random_uuid(),
  textbook_id uuid not null references public.textbooks(id) on delete cascade,
  kind text not null default '교재' check (kind in ('교재','해설','원본','기타')),
  file_name text not null,
  storage_path text not null unique,  -- {textbook_id}/{file_id}.{ext}
  size_bytes bigint,
  uploaded_by uuid,
  created_at timestamptz not null default now(),
  replaced_at timestamptz
);
create index if not exists textbook_files_tb_idx on public.textbook_files (textbook_id, created_at);

-- 사용 신청: 교재×선생님 1건 (처음 신청 시각). 수수료 산정의 기본 단위
create table if not exists public.textbook_uses (
  textbook_id uuid not null references public.textbooks(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  branch_id uuid,                  -- 신청 당시 분원 스냅샷
  created_at timestamptz not null default now(),
  primary key (textbook_id, user_id)
);

-- 다운로드 1회 = 1행 (서버가 서명 URL 을 줄 때 기록)
create table if not exists public.textbook_downloads (
  id bigserial primary key,
  textbook_id uuid not null references public.textbooks(id) on delete cascade,
  file_id uuid references public.textbook_files(id) on delete set null,
  user_id uuid not null references public.users(id) on delete cascade,
  branch_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists textbook_downloads_tb_idx on public.textbook_downloads (textbook_id, created_at desc);

-- 비공개 버킷 (파일 200MB, MIME 제한 없음 — hwp 는 브라우저가 MIME 을 못 정하므로 확장자는 화면·서버에서 검사)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('textbooks', 'textbooks', false, 209715200, null)
on conflict (id) do nothing;

drop policy if exists textbooks_anon_insert on storage.objects;
create policy textbooks_anon_insert on storage.objects
  for insert to anon, authenticated with check (bucket_id = 'textbooks');
drop policy if exists textbooks_anon_update on storage.objects;
create policy textbooks_anon_update on storage.objects
  for update to anon, authenticated using (bucket_id = 'textbooks') with check (bucket_id = 'textbooks');

-- 되돌리기:
-- drop policy if exists textbooks_anon_update on storage.objects; drop policy if exists textbooks_anon_insert on storage.objects;
-- delete from storage.buckets where id = 'textbooks';  (파일이 있으면 먼저 비워야 함)
-- drop table if exists public.textbook_downloads; drop table if exists public.textbook_uses; drop table if exists public.textbook_files; drop table if exists public.textbooks;
