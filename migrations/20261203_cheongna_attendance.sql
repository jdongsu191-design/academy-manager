-- 청라관 전용 독서실 출결 (cheongna.html) — 2026-12-03 1차
-- 기존 독서실 표(reading_room_*)와 완전히 분리. 접두어 cr_
-- ⚠ DDL 은 사용자가 Supabase SQL Editor 에서 직접 실행

-- 1. 등록 학생
create table if not exists cr_members (
  student_id  uuid primary key references users(id) on delete cascade,
  kiosk_code  text unique,                       -- 키오스크 코드(연락처 뒤 4자리 기본, 충돌 시 변경)
  joined_on   date not null default current_date,
  left_on     date,                              -- 비면 재원
  note        text,
  created_at  timestamptz not null default now()
);

-- 2. 주간 스케줄 — 적용 시작일(그 주 월요일) 버전. 바꿔도 지난 주 계산이 안 바뀐다
create table if not exists cr_schedules (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references users(id) on delete cascade,
  effective_from date not null,                  -- 월요일
  slots          jsonb not null default '{}',    -- {"1":[["16:00","19:00"],["20:00","22:00"]], ... "5":[...]}  1=월 … 5=금, 하루 최대 2구간
  weekly_minutes int  not null default 0,        -- slots 합(저장 때 계산)
  created_by     uuid,
  created_at     timestamptz not null default now(),
  unique (student_id, effective_from)
);
create index if not exists cr_schedules_student_idx on cr_schedules(student_id, effective_from desc);

-- 3. 출결 — 학생×날짜 한 행
create table if not exists cr_attendance (
  id             uuid primary key default gen_random_uuid(),
  student_id     uuid not null references users(id) on delete cascade,
  attend_date    date not null,
  check_in       time,
  check_out      time,
  outs           jsonb not null default '[]',    -- [{"out":"18:00","back":"18:40"}, ...]  back 이 없으면 외출 중
  excuse         text,                           -- 면제 사유(병결·학교행사·기타). 있으면 그날 계획을 분모에서 뺀다
  memo           text,
  last_action_at timestamptz,
  last_action_type text,                         -- in | out | back | leave
  unique (student_id, attend_date)
);
create index if not exists cr_attendance_date_idx on cr_attendance(attend_date);

-- 4. 판정 수치
create table if not exists cr_settings (
  key   text primary key,
  value jsonb not null
);
insert into cr_settings(key, value) values
  ('late_grace_min',  '10'),     -- 계획 시작 + N분까지 정상
  ('early_leave_min', '10'),     -- 계획 종료 − N분 이전 하원이면 조퇴
  ('out_counts',      'true')    -- 외출 시간을 실제 공부시간에서 뺀다
on conflict (key) do nothing;

-- 권한: 다른 독서실 표와 같은 수준(anon 읽기·쓰기). RLS 전면 정리는 별도 작업
grant select, insert, update, delete on cr_members, cr_schedules, cr_attendance, cr_settings to anon, authenticated;
