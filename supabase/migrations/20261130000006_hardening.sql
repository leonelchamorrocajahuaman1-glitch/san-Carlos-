-- San Carlos Cookies — 6: tighten function and table privileges.
-- Supabase grants EXECUTE on new public functions to anon/authenticated explicitly,
-- so "revoke from public" alone is not enough.
-- Admin functions: signed-in users only (each one also checks is_admin() inside).
revoke execute on function public.admin_set_order_status(uuid, text) from anon;
revoke execute on function public.admin_adjust_stock(uuid, text, integer, text) from anon;
revoke execute on function public.admin_save_product(jsonb) from anon;
revoke execute on function public.admin_dashboard(integer) from anon;
revoke execute on function public.admin_customers(text) from anon;
-- Internal helpers are not part of the API.
revoke execute on function public.assert_admin() from anon, authenticated;
revoke execute on function public.handle_new_user() from anon, authenticated;
revoke execute on function public.touch_updated_at() from anon, authenticated;
-- Variant writes only through admin_save_product / admin_adjust_stock, so stock always has history.
revoke insert, update, delete on public.product_variants from authenticated;
revoke insert, delete on public.store_settings from anon, authenticated;
-- Intentionally public (reported by the Supabase linter, by design):
--   place_order(jsonb)  — the checkout; validates everything and prices from the DB.
--   is_admin()          — used by RLS policies; returns false for visitors.
