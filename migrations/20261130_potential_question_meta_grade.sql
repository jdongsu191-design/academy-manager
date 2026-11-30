-- 포텐셜 문항 메타 — 학년 열 추가 (2026-11-30). 회차 안에서 학년(1·2·3·all=공통)별로 다른 시험지 메타를 둔다.
-- 표는 아직 비어 있어(실측 행 삭제 완료) 기본값 'all' 로 채워도 무해.
alter table public.potential_question_meta add column if not exists grade text not null default 'all';
alter table public.potential_question_meta drop constraint if exists potential_question_meta_pkey;
alter table public.potential_question_meta add primary key (session_date, grade, q_num);
alter table public.potential_question_meta add constraint potential_question_meta_grade_chk check (grade in ('1','2','3','all'));
-- 확인: 열·PK
-- select column_name, data_type from information_schema.columns where table_name='potential_question_meta' order by ordinal_position;
