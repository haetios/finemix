-- Finemix : synchronisation chiffrée de bout en bout entre appareils (cf. docs/plan.md, phase 5).
-- À exécuter une fois dans l'éditeur SQL du projet Supabase.
--
-- Le serveur ne stocke que des enregistrements chiffrés (AES-GCM, clé dérivée de la
-- phrase secrète, jamais transmise) : nom de table, identifiant, dates et contenu chiffré.
-- Chaque utilisateur ne voit que ses propres lignes (RLS).

-- Enregistrements chiffrés --------------------------------------------------------
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  tbl        text        not null check (char_length(tbl) between 1 and 64),
  id         text        not null check (char_length(id) between 1 and 512),
  updated_at timestamptz not null,
  deleted    boolean     not null default false,
  iv         text        not null check (char_length(iv) <= 64),
  ciphertext text        not null check (char_length(ciphertext) <= 1000000),
  -- Horodatage serveur de la dernière écriture : curseur de réception des autres appareils.
  synced_at  timestamptz not null default clock_timestamp(),
  primary key (user_id, tbl, id)
);

create index if not exists records_user_synced_at on public.records (user_id, synced_at);

create or replace function public.finemix_touch_synced_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end;
$$;

drop trigger if exists records_touch_synced_at on public.records;
create trigger records_touch_synced_at
  before insert or update on public.records
  for each row execute function public.finemix_touch_synced_at();

-- En-tête du coffre (sel et témoin chiffré, aucune clé) partagé par les appareils ----
create table if not exists public.sync_meta (
  user_id    uuid        primary key default auth.uid() references auth.users (id) on delete cascade,
  vault      jsonb       not null,
  updated_at timestamptz not null default now()
);

-- Accès : utilisateur connecté, uniquement ses lignes ------------------------------
alter table public.records enable row level security;
alter table public.sync_meta enable row level security;

revoke all on public.records, public.sync_meta from anon, authenticated;
grant select, insert, update, delete on public.records, public.sync_meta to authenticated;

drop policy if exists records_own on public.records;
create policy records_own on public.records
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists sync_meta_own on public.sync_meta;
create policy sync_meta_own on public.sync_meta
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
