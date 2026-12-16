-- 교재 신청서 첨부 파일(교재·표지, hwp/hwpx/pdf) — 2026-12-16, 적용 이름 textbook_order_files_v1
create table if not exists public.textbook_order_files (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.textbook_orders(id) on delete cascade,
  kind text not null default '교재' check (kind in ('교재','표지')),
  file_name text not null,
  storage_path text not null unique,
  size_bytes bigint,
  uploaded_by uuid references public.users(id),
  created_at timestamptz not null default now()
);
create index if not exists textbook_order_files_order_idx on public.textbook_order_files(order_id, created_at);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('textbook-orders', 'textbook-orders', false, 104857600, null) on conflict (id) do nothing;
create policy textbook_orders_anon_insert on storage.objects for insert to anon, authenticated with check (bucket_id = 'textbook-orders');
create policy textbook_orders_anon_update on storage.objects for update to anon, authenticated using (bucket_id = 'textbook-orders') with check (bucket_id = 'textbook-orders');
-- 되돌리기: drop policy textbook_orders_anon_update / textbook_orders_anon_insert on storage.objects; delete from storage.buckets where id='textbook-orders' (파일 비운 뒤); drop table public.textbook_order_files;
