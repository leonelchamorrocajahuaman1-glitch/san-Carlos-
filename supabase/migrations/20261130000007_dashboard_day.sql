-- San Carlos Cookies — 7: admin_dashboard returns plain dates (YYYY-MM-DD) for the daily chart.
-- No-op on databases created from the current 0002 file (already fixed there).
do $$
declare d text;
begin
  d := pg_get_functiondef('public.admin_dashboard(integer)'::regprocedure);
  d := replace(d, $q$'day', d.day,$q$, $q$'day', d.day::date,$q$);
  execute d;
end $$;
