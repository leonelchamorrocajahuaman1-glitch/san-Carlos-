-- San Carlos Cookies — 8: San Carlos AI (assistant settings, conversation log, usage stats).
-- Everything here is private: no policy for anon. The Edge Function `san-carlos-ai` writes with the
-- service role (server-side only); admins read through RLS and update settings.
-- The Anthropic API key is NOT stored in the database: it is an Edge Function secret (ANTHROPIC_API_KEY).

create table if not exists public.ai_settings (
  id                          integer primary key default 1 check (id = 1),
  enabled                     boolean not null default true,
  assistant_name              text not null default 'San Carlos AI' check (char_length(assistant_name) between 2 and 40),
  personality                 text not null default 'Amable, cercana y divertida, pero siempre profesional. Hablas como una vendedora experta en galletas de mantequilla que disfruta ayudar: frases cortas, cálidas, con algún toque de humor ligero y sin exagerar con emojis (como máximo uno por mensaje).'
                              check (char_length(personality) <= 1200),
  welcome_message             text not null default '¡Hola! Soy San Carlos AI 🍪 Te ayudo a elegir galletas, ver precios y armar tu pedido. ¿Qué se te antoja hoy?'
                              check (char_length(welcome_message) <= 400),
  faqs                        jsonb not null default '[]'::jsonb,           -- [{ "q": "...", "a": "..." }]
  model                       text not null default 'claude-opus-5-5'
                              check (model in ('claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5')),
  effort                      text not null default 'low' check (effort in ('low', 'medium', 'high')),
  recommendations_enabled     boolean not null default true,
  shopping_enabled            boolean not null default true,
  max_output_tokens           integer not null default 2048 check (max_output_tokens between 512 and 8000),
  max_messages_per_conversation integer not null default 30 check (max_messages_per_conversation between 5 and 100),
  rate_per_minute             integer not null default 6 check (rate_per_minute between 1 and 30),
  daily_message_limit         integer not null default 400 check (daily_message_limit between 10 and 20000),
  updated_at                  timestamptz not null default now()
);
insert into public.ai_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.ai_conversations (
  id                  uuid primary key default gen_random_uuid(),
  session_id          uuid not null unique,          -- random id generated in the visitor's browser
  ip_hash             text,                          -- salted hash, only for abuse limits (never the raw IP)
  system_prompt       text not null,                 -- frozen at the first message so the conversation prefix never changes
  model               text not null,
  started_at          timestamptz not null default now(),
  last_message_at     timestamptz not null default now(),
  user_messages       integer not null default 0,
  input_tokens        bigint not null default 0,
  output_tokens       bigint not null default 0,
  first_question      text,
  order_code          text,
  ordered_at          timestamptz,
  busy_until          timestamptz                    -- one request at a time per conversation
);
create index if not exists ai_conversations_started_idx on public.ai_conversations (started_at desc);
create index if not exists ai_conversations_ip_idx on public.ai_conversations (ip_hash, last_message_at desc);

-- Every message exactly as sent to / received from the model (append-only), plus a readable copy for the panel.
create table if not exists public.ai_messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.ai_conversations (id) on delete cascade,
  seq              integer not null,
  role             text not null check (role in ('user', 'assistant')),
  content          jsonb not null,
  display_text     text,
  tools_used       text[] not null default '{}',
  input_tokens     integer not null default 0,
  output_tokens    integer not null default 0,
  created_at       timestamptz not null default now(),
  unique (conversation_id, seq)
);
create index if not exists ai_messages_created_idx on public.ai_messages (created_at desc);

create table if not exists public.ai_events (
  id               bigint generated always as identity primary key,
  conversation_id  uuid references public.ai_conversations (id) on delete cascade,
  type             text not null check (type in ('recommended', 'cart_add', 'cart_update', 'checkout', 'whatsapp', 'limit_hit', 'error')),
  product_name     text,
  variant_label    text,
  variant_id       uuid,
  detail           text,
  created_at       timestamptz not null default now()
);
create index if not exists ai_events_type_idx on public.ai_events (type, created_at desc);

drop trigger if exists touch_ai_settings on public.ai_settings;
create trigger touch_ai_settings before update on public.ai_settings for each row execute function public.touch_updated_at();

alter table public.ai_settings      enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages      enable row level security;
alter table public.ai_events        enable row level security;

drop policy if exists "ai settings admin read" on public.ai_settings;
create policy "ai settings admin read" on public.ai_settings for select to authenticated using (public.is_admin());
drop policy if exists "ai settings admin update" on public.ai_settings;
create policy "ai settings admin update" on public.ai_settings for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "ai conversations admin read" on public.ai_conversations;
create policy "ai conversations admin read" on public.ai_conversations for select to authenticated using (public.is_admin());
drop policy if exists "ai conversations admin delete" on public.ai_conversations;
create policy "ai conversations admin delete" on public.ai_conversations for delete to authenticated using (public.is_admin());
drop policy if exists "ai messages admin read" on public.ai_messages;
create policy "ai messages admin read" on public.ai_messages for select to authenticated using (public.is_admin());
drop policy if exists "ai events admin read" on public.ai_events;
create policy "ai events admin read" on public.ai_events for select to authenticated using (public.is_admin());

revoke all on public.ai_settings, public.ai_conversations, public.ai_messages, public.ai_events from anon;
revoke insert, delete on public.ai_settings from authenticated;
revoke insert, update on public.ai_conversations, public.ai_messages, public.ai_events from authenticated;

-- Usage statistics for the panel (Lima time zone).
create or replace function public.admin_ai_stats(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tz    constant text := 'America/Lima';
  today date := (now() at time zone tz)::date;
  since timestamptz;
begin
  if not public.is_admin() then raise exception 'No autorizado.' using errcode = '42501'; end if;
  p_days := least(greatest(coalesce(p_days, 30), 7), 365);
  since := (today - (p_days - 1))::timestamp at time zone tz;
  return jsonb_build_object(
    'conversations', (select count(*) from ai_conversations where started_at >= since),
    'messages', (select coalesce(sum(user_messages), 0) from ai_conversations where started_at >= since),
    'messages_today', (select count(*) from ai_messages where role = 'user' and display_text is not null and (created_at at time zone tz)::date = today),
    'input_tokens', (select coalesce(sum(input_tokens), 0) from ai_conversations where started_at >= since),
    'output_tokens', (select coalesce(sum(output_tokens), 0) from ai_conversations where started_at >= since),
    'conversions', (select count(*) from ai_conversations where started_at >= since and order_code is not null),
    'cart_adds', (select count(*) from ai_events where type = 'cart_add' and created_at >= since),
    'whatsapp_handoffs', (select count(*) from ai_events where type = 'whatsapp' and created_at >= since),
    'limit_hits', (select count(*) from ai_events where type = 'limit_hit' and created_at >= since),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day::date, 'conversations', coalesce(c.n, 0), 'messages', coalesce(m.n, 0)) order by d.day)
        from generate_series(today - (p_days - 1), today, interval '1 day') d(day)
        left join (select (started_at at time zone tz)::date as day, count(*) n from ai_conversations where started_at >= since group by 1) c on c.day = d.day::date
        left join (select (created_at at time zone tz)::date as day, count(*) n from ai_messages where role = 'user' and display_text is not null and created_at >= since group by 1) m on m.day = d.day::date
    ), '[]'::jsonb),
    'top_questions', coalesce((
      select jsonb_agg(x) from (
        select lower(btrim(first_question)) as question, count(*) as n
          from ai_conversations where started_at >= since and first_question is not null
         group by 1 order by n desc, question limit 8) x), '[]'::jsonb),
    'top_recommended', coalesce((
      select jsonb_agg(x) from (
        select product_name as name, count(*) filter (where type = 'recommended') as recommended,
               count(*) filter (where type = 'cart_add') as added
          from ai_events where type in ('recommended', 'cart_add') and created_at >= since and product_name is not null
         group by product_name order by recommended desc, added desc limit 8) x), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.admin_ai_stats(integer) from public, anon;
grant execute on function public.admin_ai_stats(integer) to authenticated;

-- Privacy: delete conversations older than N days (admin button in the panel).
create or replace function public.admin_ai_purge(p_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  if not public.is_admin() then raise exception 'No autorizado.' using errcode = '42501'; end if;
  delete from ai_conversations where last_message_at < now() - make_interval(days => greatest(p_days, 7));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.admin_ai_purge(integer) from public, anon;
grant execute on function public.admin_ai_purge(integer) to authenticated;
