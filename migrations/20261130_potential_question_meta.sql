-- 포텐셜 문항 메타 (2026-11-30) — 회차별 12문항(B전용 1~4 · 공통 5~8 · A전용 9~12)의 단원·내용영역·배점
-- 용도: 회차별 성적표(단원 분석·내용영역 분석·정답률). 채점·출석부 코드는 이 표를 읽지 않는다.
-- 배점(score_a/score_b)은 비워 둘 수 있다 — 성적표는 이 값이 있으면 우선, 없으면 화면 배점 설정(localStorage)을 쓴다.
create table if not exists public.potential_question_meta (
  session_date date    not null,
  q_num        int     not null check (q_num between 1 and 12),
  unit         text,                 -- 단원 (예: Ⅲ. 입체 도형)
  area         text,                 -- 내용영역 (기본개념 · 개념응용 · 응용심화 · 킬러 · 연산기본)
  score_a      numeric,              -- A레벨 배점 (5~12번)
  score_b      numeric,              -- B레벨 배점 (1~8번)
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  primary key (session_date, q_num)
);
-- RLS 없음(다른 주말 표와 동일 정책). anon 으로 읽기·쓰기.
