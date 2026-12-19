-- Un certificado puede cubrir varios payouts (retiros pedidos el mismo día vienen sumados),
-- y puede quedar sin payout asignado (subida masiva). Se guarda la fecha y el monto del certificado.

create table public.payout_document_links (
  document_id uuid not null references public.payout_documents (id) on delete cascade,
  payout_id uuid not null references public.payouts (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  primary key (document_id, payout_id)
);
create index payout_document_links_payout_idx on public.payout_document_links (payout_id);

-- Los certificados ya subidos conservan su payout
insert into public.payout_document_links (document_id, payout_id, user_id)
select id, payout_id, user_id from public.payout_documents where payout_id is not null;

drop policy payout_documents_insert on public.payout_documents;
alter table public.payout_documents drop column payout_id;
alter table public.payout_documents
  add column doc_date date,
  add column doc_amount numeric(14, 2) check (doc_amount is null or doc_amount > 0);
create policy payout_documents_insert on public.payout_documents for insert to authenticated
  with check (user_id = auth.uid());
create policy payout_documents_update on public.payout_documents for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant update (doc_date, doc_amount) on public.payout_documents to authenticated;

alter table public.payout_document_links enable row level security;
create policy payout_document_links_select on public.payout_document_links for select to authenticated
  using (user_id = auth.uid());
create policy payout_document_links_insert on public.payout_document_links for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.payout_documents d where d.id = document_id and d.user_id = auth.uid())
    and exists (select 1 from public.payouts p where p.id = payout_id and p.user_id = auth.uid())
  );
create policy payout_document_links_delete on public.payout_document_links for delete to authenticated
  using (user_id = auth.uid());
grant select, insert, delete on public.payout_document_links to authenticated;
