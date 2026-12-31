-- =============================================================================
-- Invoice Generator: initial schema
--
-- Security model:
--   * Every row is owned by one auth user; RLS restricts all access to the owner.
--   * Helper and trigger functions live in the `private` schema (not exposed by
--     the Data API). Only create_invoice / update_draft_invoice are callable RPCs.
--   * Invoice numbers are allocated under a row lock on the owner's profile, so
--     they are unique and never reused.
--   * Sent/paid invoices are locked by triggers: only status changes are allowed.
-- Money: integer cents (USD). Rates: basis points (1% = 100 bps).
-- =============================================================================

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.invoice_status as enum ('draft', 'sent', 'paid');
create type public.discount_type as enum ('none', 'percent', 'fixed');

-- ---------------------------------------------------------------------------
-- Shared trigger: updated_at
-- ---------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  business_name text check (char_length(business_name) <= 200),
  full_name text check (char_length(full_name) <= 200),
  email text check (char_length(email) <= 320),
  address text check (char_length(address) <= 1000),
  phone text check (char_length(phone) <= 50),
  logo_path text check (char_length(logo_path) <= 500),
  payment_instructions text check (char_length(payment_instructions) <= 2000),
  default_notes text check (char_length(default_notes) <= 2000),
  default_tax_rate_bps integer not null default 0
    check (default_tax_rate_bps between 0 and 10000),
  default_payment_terms_days integer not null default 30
    check (default_payment_terms_days between 0 and 365),
  invoice_prefix text not null default 'INV-'
    check (char_length(invoice_prefix) <= 20),
  next_invoice_number integer not null default 1
    check (next_invoice_number >= 1),
  onboarded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- Create a profile automatically for every new auth user.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- clients
-- ---------------------------------------------------------------------------
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  company text check (char_length(company) <= 200),
  email text check (char_length(email) <= 320),
  address text check (char_length(address) <= 1000),
  notes text check (char_length(notes) <= 2000),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- target for composite FKs, so an invoice can only reference its owner's client
  unique (id, user_id)
);

create index clients_user_archived_idx on public.clients (user_id, archived_at);

create trigger clients_set_updated_at
  before update on public.clients
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- invoices
-- ---------------------------------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id uuid not null,
  number text not null,
  status public.invoice_status not null default 'draft',
  issue_date date not null,
  due_date date not null,
  client_snapshot jsonb not null,
  business_snapshot jsonb not null,
  discount_type public.discount_type not null default 'none',
  -- percent: basis points (0..10000); fixed: cents; none: 0
  discount_value bigint not null default 0 check (discount_value >= 0),
  tax_rate_bps integer not null default 0 check (tax_rate_bps between 0 and 10000),
  subtotal_cents bigint not null check (subtotal_cents >= 0),
  discount_cents bigint not null check (discount_cents >= 0),
  tax_cents bigint not null check (tax_cents >= 0),
  total_cents bigint not null check (total_cents >= 0),
  notes text check (char_length(notes) <= 2000),
  idempotency_key uuid,
  sent_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (user_id, number),
  unique (user_id, idempotency_key),
  unique (id, user_id),
  foreign key (client_id, user_id) references public.clients (id, user_id) on delete restrict,

  check (due_date >= issue_date),
  check (discount_cents <= subtotal_cents),
  check (total_cents = subtotal_cents - discount_cents + tax_cents),
  check (
    (discount_type = 'none' and discount_value = 0)
    or (discount_type = 'percent' and discount_value <= 10000)
    or discount_type = 'fixed'
  )
);

create index invoices_user_status_idx on public.invoices (user_id, status);
create index invoices_user_due_idx on public.invoices (user_id, due_date);
create index invoices_user_issue_idx on public.invoices (user_id, issue_date desc);
create index invoices_client_idx on public.invoices (client_id);

create trigger invoices_set_updated_at
  before update on public.invoices
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- invoice_items
-- ---------------------------------------------------------------------------
create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  position integer not null check (position >= 0),
  description text not null check (char_length(btrim(description)) between 1 and 500),
  quantity numeric(12, 2) not null check (quantity > 0),
  unit_price_cents bigint not null check (unit_price_cents >= 0),
  line_total_cents bigint not null,
  created_at timestamptz not null default now(),

  foreign key (invoice_id, user_id) references public.invoices (id, user_id) on delete cascade,
  -- must match lineTotal() in src/lib/money.ts (round half away from zero)
  check (line_total_cents = round(quantity * unit_price_cents))
);

create index invoice_items_invoice_idx on public.invoice_items (invoice_id, position);

-- ---------------------------------------------------------------------------
-- Snapshot helpers
-- ---------------------------------------------------------------------------
create function private.client_snapshot(p_client_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v jsonb;
begin
  select jsonb_build_object(
           'name', c.name, 'company', c.company,
           'email', c.email, 'address', c.address)
    into v
    from public.clients c
   where c.id = p_client_id and c.user_id = p_user_id;
  if v is null then
    raise exception 'Client not found' using errcode = 'P0002';
  end if;
  return v;
end;
$$;

create function private.business_snapshot(p_user_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
           'business_name', p.business_name, 'full_name', p.full_name,
           'email', p.email, 'address', p.address, 'phone', p.phone,
           'logo_path', p.logo_path, 'payment_instructions', p.payment_instructions)
    from public.profiles p
   where p.id = p_user_id;
$$;

-- Validates item payload and the invoice's arithmetic consistency.
create function private.assert_items_match(p_items jsonb, p_subtotal_cents bigint)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_sum bigint;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'An invoice needs at least one line item' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception 'Too many line items (max 100)' using errcode = '22023';
  end if;
  select coalesce(sum((i ->> 'line_total_cents')::bigint), 0)
    into v_sum
    from jsonb_array_elements(p_items) i;
  if v_sum <> p_subtotal_cents then
    raise exception 'Subtotal does not match line items' using errcode = '22023';
  end if;
end;
$$;

create function private.insert_items(p_invoice_id uuid, p_user_id uuid, p_items jsonb)
returns void
language sql
set search_path = ''
as $$
  insert into public.invoice_items
    (invoice_id, user_id, position, description, quantity, unit_price_cents, line_total_cents)
  select p_invoice_id, p_user_id, (ord - 1)::integer,
         i ->> 'description',
         (i ->> 'quantity')::numeric,
         (i ->> 'unit_price_cents')::bigint,
         (i ->> 'line_total_cents')::bigint
    from jsonb_array_elements(p_items) with ordinality as t(i, ord);
$$;

-- ---------------------------------------------------------------------------
-- Lock + lifecycle trigger on invoices
-- Allowed transitions: draft→sent, sent→paid, sent→draft, paid→sent
-- ---------------------------------------------------------------------------
create function private.invoice_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.user_id is distinct from old.user_id
     or new.number is distinct from old.number
     or new.idempotency_key is distinct from old.idempotency_key then
    raise exception 'Invoice owner, number and key cannot change' using errcode = '42501';
  end if;

  if old.status <> 'draft' and
     row(new.client_id, new.issue_date, new.due_date, new.client_snapshot,
         new.business_snapshot, new.discount_type, new.discount_value, new.tax_rate_bps,
         new.subtotal_cents, new.discount_cents, new.tax_cents, new.total_cents, new.notes)
     is distinct from
     row(old.client_id, old.issue_date, old.due_date, old.client_snapshot,
         old.business_snapshot, old.discount_type, old.discount_value, old.tax_rate_bps,
         old.subtotal_cents, old.discount_cents, old.tax_cents, old.total_cents, old.notes)
  then
    raise exception 'Invoice is locked; revert it to draft to edit' using errcode = '42501';
  end if;

  if new.status is distinct from old.status then
    if (old.status, new.status) = ('draft'::public.invoice_status, 'sent'::public.invoice_status) then
      new.sent_at := now();
      -- freeze what the client actually receives
      new.client_snapshot := private.client_snapshot(new.client_id, new.user_id);
      new.business_snapshot := private.business_snapshot(new.user_id);
    elsif (old.status, new.status) = ('sent'::public.invoice_status, 'paid'::public.invoice_status) then
      new.paid_at := now();
    elsif (old.status, new.status) = ('sent'::public.invoice_status, 'draft'::public.invoice_status) then
      new.sent_at := null;
    elsif (old.status, new.status) = ('paid'::public.invoice_status, 'sent'::public.invoice_status) then
      new.paid_at := null;
    else
      raise exception 'Cannot change status from % to %', old.status, new.status
        using errcode = '22023';
    end if;
  else
    -- timestamps only move with status
    new.sent_at := old.sent_at;
    new.paid_at := old.paid_at;
  end if;

  return new;
end;
$$;

create trigger invoices_guard
  before update on public.invoices
  for each row execute function private.invoice_guard();

-- New invoices always start as drafts.
create function private.invoice_insert_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status := 'draft';
  new.sent_at := null;
  new.paid_at := null;
  return new;
end;
$$;

create trigger invoices_insert_guard
  before insert on public.invoices
  for each row execute function private.invoice_insert_guard();

-- Items may only change while their invoice is a draft.
create function private.invoice_items_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_status public.invoice_status;
begin
  if tg_op = 'UPDATE' and new.invoice_id is distinct from old.invoice_id then
    raise exception 'Line items cannot move between invoices' using errcode = '42501';
  end if;
  select status into v_status
    from public.invoices
   where id = coalesce(new.invoice_id, old.invoice_id);
  -- not found = parent being deleted (cascade); parent delete is drafts-only
  if v_status is not null and v_status <> 'draft' then
    raise exception 'Invoice is locked; revert it to draft to edit' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create trigger invoice_items_guard
  before insert or update or delete on public.invoice_items
  for each row execute function private.invoice_items_guard();

-- ---------------------------------------------------------------------------
-- RPC: create_invoice
-- SECURITY DEFINER because it must advance profiles.next_invoice_number, which
-- users cannot update directly. Every statement is scoped to auth.uid().
-- Idempotent per (user, p_idempotency_key).
-- ---------------------------------------------------------------------------
create function public.create_invoice(
  p_client_id uuid,
  p_issue_date date,
  p_due_date date,
  p_discount_type public.discount_type,
  p_discount_value bigint,
  p_tax_rate_bps integer,
  p_subtotal_cents bigint,
  p_discount_cents bigint,
  p_tax_cents bigint,
  p_total_cents bigint,
  p_notes text,
  p_items jsonb,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_prefix text;
  v_seq integer;
  v_number text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Serialize invoice creation per user (also closes the idempotency race).
  select invoice_prefix, next_invoice_number
    into v_prefix, v_seq
    from public.profiles
   where id = v_uid
     for update;
  if not found then
    raise exception 'Profile not found' using errcode = 'P0002';
  end if;

  if p_idempotency_key is not null then
    select id into v_id
      from public.invoices
     where user_id = v_uid and idempotency_key = p_idempotency_key;
    if v_id is not null then
      return v_id;
    end if;
  end if;

  perform private.assert_items_match(p_items, p_subtotal_cents);

  v_number := v_prefix || case when v_seq >= 10000 then v_seq::text
                               else lpad(v_seq::text, 4, '0') end;

  insert into public.invoices (
    user_id, client_id, number, issue_date, due_date,
    client_snapshot, business_snapshot,
    discount_type, discount_value, tax_rate_bps,
    subtotal_cents, discount_cents, tax_cents, total_cents,
    notes, idempotency_key
  ) values (
    v_uid, p_client_id, v_number, p_issue_date, p_due_date,
    private.client_snapshot(p_client_id, v_uid), private.business_snapshot(v_uid),
    p_discount_type, p_discount_value, p_tax_rate_bps,
    p_subtotal_cents, p_discount_cents, p_tax_cents, p_total_cents,
    p_notes, p_idempotency_key
  )
  returning id into v_id;

  perform private.insert_items(v_id, v_uid, p_items);

  update public.profiles
     set next_invoice_number = v_seq + 1
   where id = v_uid;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: update_draft_invoice
-- SECURITY INVOKER: RLS + guards apply. Replaces fields and items atomically.
-- ---------------------------------------------------------------------------
create function public.update_draft_invoice(
  p_invoice_id uuid,
  p_client_id uuid,
  p_issue_date date,
  p_due_date date,
  p_discount_type public.discount_type,
  p_discount_value bigint,
  p_tax_rate_bps integer,
  p_subtotal_cents bigint,
  p_discount_cents bigint,
  p_tax_cents bigint,
  p_total_cents bigint,
  p_notes text,
  p_items jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  perform private.assert_items_match(p_items, p_subtotal_cents);

  update public.invoices
     set client_id = p_client_id,
         issue_date = p_issue_date,
         due_date = p_due_date,
         client_snapshot = private.client_snapshot(p_client_id, v_uid),
         business_snapshot = private.business_snapshot(v_uid),
         discount_type = p_discount_type,
         discount_value = p_discount_value,
         tax_rate_bps = p_tax_rate_bps,
         subtotal_cents = p_subtotal_cents,
         discount_cents = p_discount_cents,
         tax_cents = p_tax_cents,
         total_cents = p_total_cents,
         notes = p_notes
   where id = p_invoice_id
     and user_id = v_uid
     and status = 'draft';
  if not found then
    raise exception 'Draft invoice not found' using errcode = 'P0002';
  end if;

  delete from public.invoice_items where invoice_id = p_invoice_id;
  perform private.insert_items(p_invoice_id, v_uid, p_items);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;

create policy "profiles: owner can read" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: owner can update" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "clients: owner can read" on public.clients
  for select to authenticated using (user_id = (select auth.uid()));
create policy "clients: owner can insert" on public.clients
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "clients: owner can update" on public.clients
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
-- no delete policy: clients are archived, never deleted

create policy "invoices: owner can read" on public.invoices
  for select to authenticated using (user_id = (select auth.uid()));
create policy "invoices: owner can update" on public.invoices
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "invoices: owner can delete drafts" on public.invoices
  for delete to authenticated
  using (user_id = (select auth.uid()) and status = 'draft');
-- no insert policy: invoices are created only through create_invoice()

create policy "invoice_items: owner can read" on public.invoice_items
  for select to authenticated using (user_id = (select auth.uid()));
create policy "invoice_items: owner can insert" on public.invoice_items
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "invoice_items: owner can update" on public.invoice_items
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "invoice_items: owner can delete" on public.invoice_items
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Grants (explicit; anon gets nothing)
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.clients, public.invoices, public.invoice_items
  from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (
  business_name, full_name, email, address, phone, logo_path,
  payment_instructions, default_notes, default_tax_rate_bps,
  default_payment_terms_days, invoice_prefix, onboarded_at
) on public.profiles to authenticated;

grant select, insert, update on public.clients to authenticated;
grant select, update, delete on public.invoices to authenticated;
grant select, insert, update, delete on public.invoice_items to authenticated;

grant all on public.profiles, public.clients, public.invoices, public.invoice_items
  to service_role;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;
revoke execute on function private.handle_new_user() from authenticated;

revoke execute on function public.create_invoice(uuid, date, date, public.discount_type, bigint, integer, bigint, bigint, bigint, bigint, text, jsonb, uuid) from public, anon;
grant execute on function public.create_invoice(uuid, date, date, public.discount_type, bigint, integer, bigint, bigint, bigint, bigint, text, jsonb, uuid) to authenticated;
revoke execute on function public.update_draft_invoice(uuid, uuid, date, date, public.discount_type, bigint, integer, bigint, bigint, bigint, bigint, text, jsonb) from public, anon;
grant execute on function public.update_draft_invoice(uuid, uuid, date, date, public.discount_type, bigint, integer, bigint, bigint, bigint, bigint, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private `logos` bucket, files under `<user id>/...`
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', false, 2097152, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;

create policy "logos: owner can read" on storage.objects
  for select to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "logos: owner can upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'logos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "logos: owner can update" on storage.objects
  for update to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'logos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "logos: owner can delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'logos' and (storage.foldername(name))[1] = (select auth.uid())::text);
