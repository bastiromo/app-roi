-- Certificados de pago: archivos (foto o PDF) adjuntos a un payout.
-- Los archivos viven en Supabase Storage (bucket privado "certificados"), en la carpeta <user_id>/.
-- Aquí solo se guarda la referencia; cada usuario ve y borra solo lo suyo.

create table public.payout_documents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  payout_id uuid not null references public.payouts (id) on delete cascade,
  storage_path text not null unique,
  thumb_path text, -- miniatura (solo fotos), para que la galería cargue rápido
  file_name text not null check (length(file_name) between 1 and 200),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now(),
  -- la ruta debe estar en la carpeta del propio usuario
  check (storage_path like user_id::text || '/%'),
  check (thumb_path is null or thumb_path like user_id::text || '/%')
);
create index payout_documents_payout_idx on public.payout_documents (payout_id);
create index payout_documents_user_idx on public.payout_documents (user_id, created_at desc);

alter table public.payout_documents enable row level security;
create policy payout_documents_select on public.payout_documents for select to authenticated
  using (user_id = auth.uid());
create policy payout_documents_insert on public.payout_documents for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.payouts p where p.id = payout_id and p.user_id = auth.uid())
  );
create policy payout_documents_delete on public.payout_documents for delete to authenticated
  using (user_id = auth.uid());
grant select, insert, delete on public.payout_documents to authenticated;

-- Bucket privado: máx. 10 MB por archivo, solo imágenes y PDF
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificados', 'certificados', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy certificados_select on storage.objects for select to authenticated
  using (bucket_id = 'certificados' and (storage.foldername(name))[1] = auth.uid()::text);
create policy certificados_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'certificados' and (storage.foldername(name))[1] = auth.uid()::text);
create policy certificados_delete on storage.objects for delete to authenticated
  using (bucket_id = 'certificados' and (storage.foldername(name))[1] = auth.uid()::text);
