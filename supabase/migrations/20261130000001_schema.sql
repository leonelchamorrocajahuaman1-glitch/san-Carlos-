-- San Carlos Cookies — 1/4: schema, roles and row level security
-- Run in order: 0001_schema → 0002_functions → 0003_storage → 0004_seed

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles & roles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text,
  role        text not null default 'customer' check (role in ('admin', 'customer')),
  created_at  timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- Every new auth user gets a 'customer' profile. Admins are promoted manually (see README).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table if not exists public.products (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name         text not null check (char_length(name) between 2 and 120),
  description  text not null default '' check (char_length(description) <= 2000),
  category     text not null default 'Galletas' check (char_length(category) between 2 and 60),
  image_url    text,
  is_active    boolean not null default true,
  is_featured  boolean not null default false,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Presentations (150 g, 300 g, 500 g …), each with its own price and stock.
create table if not exists public.product_variants (
  id                   uuid primary key default gen_random_uuid(),
  product_id           uuid not null references public.products (id) on delete cascade,
  label                text not null check (char_length(label) between 1 and 40),
  grams                integer check (grams is null or grams > 0),
  price                numeric(10, 2) not null check (price >= 0),
  stock                integer not null default 0 check (stock >= 0),
  low_stock_threshold  integer not null default 5 check (low_stock_threshold >= 0),
  is_active            boolean not null default true,
  sort_order           integer not null default 0,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (product_id, label)
);
create index if not exists product_variants_product_idx on public.product_variants (product_id);

-- ---------------------------------------------------------------------------
-- Customers & orders
-- ---------------------------------------------------------------------------
create table if not exists public.customers (
  id          uuid primary key default gen_random_uuid(),
  full_name   text not null,
  phone       text not null unique,
  email       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.orders (
  id               uuid primary key default gen_random_uuid(),
  order_number     bigint generated always as identity unique,
  code             text generated always as ('SC-' || lpad(order_number::text, 5, '0')) stored,
  customer_id      uuid references public.customers (id) on delete set null,
  customer_name    text not null,
  phone            text not null,
  email            text,
  address          text,
  district         text,
  reference        text,
  delivery_method  text not null check (delivery_method in ('pickup', 'delivery')),
  payment_method   text not null check (payment_method in ('yape', 'plin', 'transfer', 'cash_on_delivery')),
  notes            text,
  status           text not null default 'pending'
                   check (status in ('pending', 'confirmed', 'preparing', 'on_the_way', 'delivered', 'cancelled')),
  subtotal         numeric(10, 2) not null default 0,
  delivery_fee     numeric(10, 2) not null default 0,
  total            numeric(10, 2) not null default 0,
  stock_applied    boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists orders_created_idx on public.orders (created_at desc);
create index if not exists orders_status_idx on public.orders (status);
create index if not exists orders_customer_idx on public.orders (customer_id);

create table if not exists public.order_items (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders (id) on delete cascade,
  product_id     uuid references public.products (id) on delete set null,
  variant_id     uuid references public.product_variants (id) on delete set null,
  product_name   text not null,
  variant_label  text not null,
  unit_price     numeric(10, 2) not null check (unit_price >= 0),
  quantity       integer not null check (quantity > 0),
  line_total     numeric(10, 2) not null
);
create index if not exists order_items_order_idx on public.order_items (order_id);
create index if not exists order_items_variant_idx on public.order_items (variant_id);

create table if not exists public.order_status_history (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.orders (id) on delete cascade,
  from_status text,
  to_status   text not null,
  changed_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists order_status_history_order_idx on public.order_status_history (order_id);

-- ---------------------------------------------------------------------------
-- Inventory movements (history of every stock change)
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_movements (
  id             bigint generated always as identity primary key,
  variant_id     uuid references public.product_variants (id) on delete set null,
  product_name   text not null,
  variant_label  text not null,
  type           text not null check (type in ('in', 'out', 'adjust', 'order', 'order_cancel')),
  quantity       integer not null,              -- signed change applied to stock
  stock_after    integer not null check (stock_after >= 0),
  reason         text,
  order_id       uuid references public.orders (id) on delete set null,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index if not exists inventory_movements_variant_idx on public.inventory_movements (variant_id, created_at desc);
create index if not exists inventory_movements_created_idx on public.inventory_movements (created_at desc);

-- ---------------------------------------------------------------------------
-- Store settings (single row, id = 1). Public: everything here is shown on the store.
-- ---------------------------------------------------------------------------
create table if not exists public.store_settings (
  id                         integer primary key default 1 check (id = 1),
  business_name              text not null default 'San Carlos Cookies',
  logo_url                   text,
  contact_phone              text,
  contact_email              text,
  address                    text,
  hours                      text,
  social                     jsonb not null default '{}'::jsonb,
  delivery_info              text,
  delivery_fee               numeric(10, 2) not null default 0 check (delivery_fee >= 0),
  whatsapp_number            text check (whatsapp_number is null or whatsapp_number ~ '^[0-9]{8,15}$'),
  whatsapp_enabled           boolean not null default true,
  whatsapp_welcome_message   text not null default 'Hola, San Carlos Cookies. Quisiera hacer una consulta.',
  whatsapp_button_text       text not null default '¿Necesitas ayuda? Escríbenos',
  whatsapp_default_message   text not null default 'Hola, San Carlos Cookies.',
  whatsapp_products_enabled  boolean not null default true,
  whatsapp_cart_enabled      boolean not null default true,
  payment_methods            jsonb not null default '{
     "yape":  {"enabled": true, "number": "", "holder": ""},
     "plin":  {"enabled": true, "number": "", "holder": ""},
     "transfer": {"enabled": true, "bank": "", "account": "", "cci": "", "holder": ""},
     "cash_on_delivery": {"enabled": true}
  }'::jsonb,
  updated_at                 timestamptz not null default now()
);
insert into public.store_settings (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end;
$$;

do $$
declare t text;
begin
  foreach t in array array['products', 'product_variants', 'customers', 'orders', 'store_settings'] loop
    execute format('drop trigger if exists touch_%1$s on public.%1$s', t);
    execute format('create trigger touch_%1$s before update on public.%1$s for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.profiles             enable row level security;
alter table public.products             enable row level security;
alter table public.product_variants     enable row level security;
alter table public.customers            enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.order_status_history enable row level security;
alter table public.inventory_movements  enable row level security;
alter table public.store_settings       enable row level security;

-- profiles: a user reads their own row; only admins read all / change roles.
drop policy if exists "profiles self read" on public.profiles;
create policy "profiles self read" on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles admin write" on public.profiles;
create policy "profiles admin write" on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- products: the public sees active ones; admins see and manage everything.
drop policy if exists "products public read" on public.products;
create policy "products public read" on public.products for select to anon, authenticated
  using (is_active or public.is_admin());
drop policy if exists "products admin insert" on public.products;
create policy "products admin insert" on public.products for insert to authenticated with check (public.is_admin());
drop policy if exists "products admin update" on public.products;
create policy "products admin update" on public.products for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "products admin delete" on public.products;
create policy "products admin delete" on public.products for delete to authenticated using (public.is_admin());

-- variants: same rule, and the parent product must be active for the public.
drop policy if exists "variants public read" on public.product_variants;
create policy "variants public read" on public.product_variants for select to anon, authenticated
  using (
    public.is_admin()
    or (is_active and exists (select 1 from public.products p where p.id = product_id and p.is_active))
  );
-- Variant writes go through admin_save_product / admin_adjust_stock so stock always has history.

-- settings: readable by everyone (it is the store's public info), editable by admins.
drop policy if exists "settings public read" on public.store_settings;
create policy "settings public read" on public.store_settings for select to anon, authenticated using (true);
drop policy if exists "settings admin update" on public.store_settings;
create policy "settings admin update" on public.store_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- personal data and orders: admins only. Customers create orders through place_order().
drop policy if exists "customers admin read" on public.customers;
create policy "customers admin read" on public.customers for select to authenticated using (public.is_admin());
drop policy if exists "customers admin update" on public.customers;
create policy "customers admin update" on public.customers for update to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "orders admin read" on public.orders;
create policy "orders admin read" on public.orders for select to authenticated using (public.is_admin());

drop policy if exists "order items admin read" on public.order_items;
create policy "order items admin read" on public.order_items for select to authenticated using (public.is_admin());

drop policy if exists "order history admin read" on public.order_status_history;
create policy "order history admin read" on public.order_status_history for select to authenticated using (public.is_admin());

drop policy if exists "movements admin read" on public.inventory_movements;
create policy "movements admin read" on public.inventory_movements for select to authenticated using (public.is_admin());

-- Defence in depth: the anonymous role gets no direct table privileges on private tables.
revoke all on public.customers, public.orders, public.order_items, public.order_status_history,
              public.inventory_movements, public.profiles from anon;
revoke insert, update, delete on public.products, public.product_variants, public.store_settings from anon;
