-- 청라관 수학집중 명단 코드번호(kiosk_code) — 2026-12-29 (사용자 승인 12/29, 카드번호.xlsx 36명 반영)
-- 되돌리기: update cr_math_targets set kiosk_code=null; alter table cr_math_targets drop column kiosk_code;
--           update cr_members set kiosk_code='4048' where student_id='ef7e8428-39ec-4dc3-b51a-73629749baf3';  -- 김지웅 멘토링 코드 원복
alter table public.cr_math_targets add column if not exists kiosk_code text unique;
update public.cr_math_targets t set kiosk_code = v.code
from (values
('92e92ad0-53a6-43af-b1fc-86ec6341c84f','9425'),
('4ab24d36-2ef8-4e9a-9ee0-20406847b961','2875'),
('aa222865-42f1-4a71-a6d7-b32a409ad245','5877'),
('8e19924d-574c-4a02-9ecf-464dccb352f4','7658'),
('6680c2c9-12be-44f9-aa43-f7e9b7144479','8668'),
('f4899a0c-b309-4e42-8e17-85ff8e02910c','9250'),
('39081f4c-ed87-42e7-9406-ae05df5943b8','1126'),
('aa302011-9ef7-4639-925e-0145de88fa0d','7497'),
('37315018-c6d2-4da7-8e02-9203f7c84f0c','9587'),
('bba0c81c-3e92-4794-8237-60de15149d22','5566'),
('cfd3c0dc-60bd-4bf3-ab5d-43e3c3f4f9f6','5834'),
('51222737-0930-4cb3-a825-836831a5997e','0362'),
('e4fcb6b6-137c-4dc8-a881-36ed505fa453','9211'),
('029c1a40-2ad0-4bde-8431-8cf708989f52','8675'),
('ffb53086-e0a7-430d-9039-8bdde2ce87b4','0486'),
('f285238c-ad0e-449b-9a8f-69b5831a64c2','1145'),
('c8f7754c-607b-4928-9ce7-4182d515534b','2581'),
('8ff71fee-2657-4cbb-9713-5b9296ea3dc3','0383'),
('a415af53-90ba-4306-98c5-26948fb82a99','1107'),
('0a20de51-c84b-44fe-801a-52f785c56c98','3302'),
('2cf1fc00-1a59-45e6-8b71-59cd1cb0f261','5951'),
('88f27aff-aa16-4c2b-af58-6e2d208fb2f5','4936'),
('f9f96257-880e-41e2-b48b-63549dbe5491','3829'),
('13e77973-24c1-4083-b94d-02b3cfd13ca2','9052'),
('5a49fa81-a1fc-4dd9-a442-539c5846719d','1502'),
('a16b725e-7254-4b8f-82d1-556554c674f5','8958'),
('7bb6634b-b90d-40e0-bde4-5bd8e52aae88','0766'),
('0cd44e14-a8c1-4eb1-8457-30e04799e2ac','4887'),
('90a1d35b-b598-4080-bc49-013c6e2246a8','2979'),
('abe5c794-c6bc-4236-985a-f2f021ab6d0c','0977'),
('bda5833e-11a5-40b6-91a6-42d40c5ab661','3665'),
('00d3273c-c209-4800-9f72-9fbcd947d531','2435'),
('d5091a23-b821-4491-9e96-eb48ec05f39d','2885'),
('ca6bd76c-13a4-4b8e-9458-b30823d47aa2','9994'),
('c5234033-3293-47ec-9805-6fdd5bc47dfb','0512'),
('d465f972-1603-4917-917e-59488e9db48d','97931')
) as v(sid, code) where t.student_id = v.sid::uuid;
-- 멘토링 명단 코드 정정(사용자 지시 12/29): 4048 → 4848
update public.cr_members set kiosk_code = '4848' where student_id = 'ef7e8428-39ec-4dc3-b51a-73629749baf3' and kiosk_code = '4048';
