-- 2026-12-08 초중등 일일N제 등록 준비: 세트에 과정·레벨, 문항에 요일·번호·유형·난이도
-- 기존 고등 세트/문항은 기본값(course='high', 나머지 NULL)이라 영향 없음

-- 1) naje_sets: 과정(high=고등, mid=초5~중3) + 레벨
alter table public.naje_sets
  add column if not exists course text not null default 'high',
  add column if not exists level  text;

alter table public.naje_sets drop constraint if exists naje_sets_course_chk;
alter table public.naje_sets
  add constraint naje_sets_course_chk check (course in ('high','mid'));

comment on column public.naje_sets.course is 'high=고등(단계식) / mid=초5~중3(요일식 12문항×5일)';
comment on column public.naje_sets.level  is '초등 A·B·C, 중등 A1·A2·B1·B2·C1·C2·C, 복습 세트는 NULL';
-- target_grade(초5~중3)·week_number(주차)·subject(단원명)는 기존 컬럼 그대로 사용

create index if not exists naje_sets_course_grade_idx
  on public.naje_sets (course, target_grade, level, week_number);

-- 2) naje_problems: 요일(0=일~4=목)·요일 안 번호(1~12)·유형명·난이도
--    problem_number 는 1~60 연속(일1=1 … 목12=60)으로 두어 기존 엔진과 호환
--    해설 영상 URL 은 기존 qr_url 컬럼을 그대로 사용(mp4 는 화면 안 재생)
alter table public.naje_problems
  add column if not exists day_idx    smallint,
  add column if not exists day_number smallint,
  add column if not exists topic      text,
  add column if not exists difficulty text;

alter table public.naje_problems drop constraint if exists naje_problems_day_chk;
alter table public.naje_problems
  add constraint naje_problems_day_chk
  check (day_idx is null or (day_idx between 0 and 4 and day_number between 1 and 12));

comment on column public.naje_problems.day_idx    is '초중등: 0=일 1=월 2=화 3=수 4=목, 고등은 NULL';
comment on column public.naje_problems.day_number is '초중등: 요일 안 번호 1~12';
comment on column public.naje_problems.topic      is '문항 유형명 (예: 크기가 같은 분수 알아보기)';
comment on column public.naje_problems.difficulty is '하·중·상·최상';

-- 확인
select column_name, data_type, column_default
  from information_schema.columns
 where table_name in ('naje_sets','naje_problems')
   and column_name in ('course','level','day_idx','day_number','topic','difficulty')
 order by table_name, column_name;
