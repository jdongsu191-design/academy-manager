-- 교재 신청(분원 → 접수자) 1단계 — 2026-12-16
-- 신청서 1장 = 분원·희망일 + 여러 교재 행(교재명·학년·내용/레벨·주차·부수·비고). 접수자는 users.permissions.textbook_receiver = true (관리자가 textbook.html 에서 지정)
create table if not exists public.textbook_orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches(id),
  requested_by uuid not null references public.users(id),
  wanted_date date,
  memo text,
  status text not null default 'requested' check (status in ('requested','accepted','rejected','shipped','received')),
  reject_reason text,
  accepted_by uuid references public.users(id), accepted_at timestamptz,
  shipped_at timestamptz,
  received_by uuid references public.users(id), received_at timestamptz, received_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists textbook_orders_branch_idx on public.textbook_orders(branch_id, created_at desc);
create index if not exists textbook_orders_status_idx on public.textbook_orders(status, created_at desc);

create table if not exists public.textbook_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.textbook_orders(id) on delete cascade,
  seq int not null default 1,
  book text not null check (char_length(book) between 1 and 80),   -- 교재명 (일일n제 등)
  grade text,            -- 학년 (중3, 예비고1)
  level text,            -- 내용/레벨 (A2, N제 공통수학1)
  week text,             -- 주차 (1주차)
  qty int not null check (qty > 0),           -- 신청 부수
  qty_final int check (qty_final >= 0),       -- 접수자가 수정한 부수 (null = 신청 그대로)
  note text,             -- 확인 칸 (학생 명단 등 자유 기재)
  created_at timestamptz not null default now()
);
create index if not exists textbook_order_items_order_idx on public.textbook_order_items(order_id, seq);

-- 되돌리기:
-- drop table if exists public.textbook_order_items; drop table if exists public.textbook_orders;
-- update public.users set permissions = permissions - 'textbook_receiver' where permissions ? 'textbook_receiver';
