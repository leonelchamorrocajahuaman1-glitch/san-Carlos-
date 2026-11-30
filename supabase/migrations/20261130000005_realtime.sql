-- San Carlos Cookies — 5: live updates. The store listens to catalog and settings changes
-- and the admin panel listens to new orders.
-- (Realtime respects RLS, so visitors only receive rows they are allowed to read; orders reach admins only).
do $$
declare t text;
begin
  foreach t in array array['products', 'product_variants', 'store_settings', 'orders'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
