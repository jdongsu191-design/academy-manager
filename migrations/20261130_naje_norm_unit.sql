-- 고등 N제 답 비교 — 정답에 단위가 붙어 있어도 숫자만 적으면 정답 (2026-11-30)
-- 문제: 빠른정답을 "13명" 으로 읽어 두면 학생이 13 을 적어도 오답(naje_norm 이 공백·동그라미 숫자만 정리).
-- 고침: 숫자 뒤에 붙은 단위(한글 단위·%·°·cm/mm/km/m/kg/g/mL/L·㎠㎡㎤㎥)를 양쪽 모두에서 떼고 비교한다.
--       채점 4곳(naje_submit·요일 과제·단계별 제출·재채점)이 전부 이 함수를 부르므로 함수 하나만 바꾸면 된다.
-- 규칙: 앞이 숫자로 시작하는 답(분수 16/3·소수 0.25 포함)의 '끝에 붙은 단위'만 뗀다.
--       2x+1·a+b·3√2·(2,3)·①②③④⑤ 는 그대로. "13명"=13=13 명, "1개"=1, "50%"=50, "12cm"=12=12㎝.
--       단위가 다른 두 답("13명" vs "13개")도 둘 다 13 으로 같아지지만, 한 문항에 두 단위가 함께 나올 일은 없다.

create or replace function public.naje_norm(p text) returns text
language sql immutable as $$
  select regexp_replace(
           lower(translate(regexp_replace(coalesce(p,''), '\s+', '', 'g'), '①②③④⑤', '12345')),
           '^(-?[0-9][0-9./]*)(([가-힣]+|%|°|cm|mm|km|m|kg|g|ml|l)[²³23]?|㎝|㎜|㎞|㎠|㎡|㎤|㎥)$',
           '\1')
$$;

-- 확인 (전부 t 가 나와야 한다)
select naje_norm('13명') = naje_norm('13')      as 명,
       naje_norm('13 명') = naje_norm('13')     as 명_공백,
       naje_norm('1개') = naje_norm('1')        as 개,
       naje_norm('50%') = naje_norm('50')       as 퍼센트,
       naje_norm('12cm') = naje_norm('12')      as cm,
       naje_norm('12㎝') = naje_norm('12')      as cm_특수문자,
       naje_norm('4cm²') = naje_norm('4')       as cm제곱,
       naje_norm('16/3') = '16/3'               as 분수_그대로,
       naje_norm('0.25') = '0.25'               as 소수_그대로,
       naje_norm('2x+1') = '2x+1'               as 식_그대로,
       naje_norm('3√2') = '3√2'                 as 근호_그대로,
       naje_norm('③') = '3'                     as 동그라미,
       naje_norm('13명') <> naje_norm('14')     as 다른수_오답;

-- 이미 오답 처리된 응시를 되살리려면 (단위 붙은 정답이 있는 N제·번호만): 문항 번호를 적어 재채점
-- select naje_regrade('<관리자 id>'::uuid, '<set_id>'::uuid, array[<번호>]);
-- 단위 붙은 정답 찾기:
-- select set_id, problem_number, correct_answer from naje_problems
--  where correct_answer ~ '^-?[0-9][0-9./]*\s*([가-힣]+|%|°)$' order by set_id, problem_number;
