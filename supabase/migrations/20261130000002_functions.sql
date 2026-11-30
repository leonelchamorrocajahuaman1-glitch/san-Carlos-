-- San Carlos Cookies — 2/4: server-side operations
-- All writes that touch money or stock run here, inside one transaction, with row locks.
-- The browser never sends prices or totals: they are read from the database.

-- ---------------------------------------------------------------------------
-- place_order: public checkout. Validates input, locks variants, checks stock,
-- prices from DB, saves customer + order + items, reserves stock, logs movements.
-- ---------------------------------------------------------------------------
create or replace function public.place_order(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s            public.store_settings;
  v_name       text := btrim(coalesce(p ->> 'full_name', ''));
  v_phone      text := regexp_replace(coalesce(p ->> 'phone', ''), '[^0-9+]', '', 'g');
  v_email      text := nullif(lower(btrim(coalesce(p ->> 'email', ''))), '');
  v_address    text := nullif(btrim(coalesce(p ->> 'address', '')), '');
  v_district   text := nullif(btrim(coalesce(p ->> 'district', '')), '');
  v_reference  text := nullif(btrim(coalesce(p ->> 'reference', '')), '');
  v_delivery   text := coalesce(p ->> 'delivery_method', '');
  v_payment    text := coalesce(p ->> 'payment_method', '');
  v_notes      text := nullif(btrim(coalesce(p ->> 'notes', '')), '');
  v_items      jsonb := p -> 'items';
  v_pm         jsonb;
  r            record;
  v            record;
  v_customer   uuid;
  v_order      public.orders;
  v_subtotal   numeric(10, 2) := 0;
  v_fee        numeric(10, 2) := 0;
  v_recent     integer;
  v_lines      integer := 0;
begin
  select * into s from public.store_settings where id = 1;

  -- ----- customer data -----
  if char_length(v_name) < 3 or char_length(v_name) > 120 then
    raise exception 'Escribe tu nombre completo.' using errcode = 'P0001';
  end if;
  if v_phone !~ '^\+?[0-9]{7,15}$' then
    raise exception 'Escribe un teléfono válido (solo números, 7 a 15 dígitos).' using errcode = 'P0001';
  end if;
  if v_email is not null and (char_length(v_email) > 160 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'El correo electrónico no es válido.' using errcode = 'P0001';
  end if;
  if v_delivery not in ('pickup', 'delivery') then
    raise exception 'Elige un método de entrega.' using errcode = 'P0001';
  end if;
  if v_delivery = 'delivery' and (v_address is null or v_district is null) then
    raise exception 'Para delivery necesitamos tu dirección y distrito.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(v_address, '')) > 240 or char_length(coalesce(v_district, '')) > 80
     or char_length(coalesce(v_reference, '')) > 240 or char_length(coalesce(v_notes, '')) > 600 then
    raise exception 'Alguno de los campos es demasiado largo.' using errcode = 'P0001';
  end if;

  -- ----- payment method must be enabled and configured -----
  if v_payment not in ('yape', 'plin', 'transfer', 'cash_on_delivery') then
    raise exception 'Elige un método de pago.' using errcode = 'P0001';
  end if;
  v_pm := s.payment_methods -> v_payment;
  if v_pm is null or coalesce((v_pm ->> 'enabled')::boolean, false) = false then
    raise exception 'Ese método de pago no está disponible.' using errcode = 'P0001';
  end if;
  if (v_payment in ('yape', 'plin') and coalesce(btrim(v_pm ->> 'number'), '') = '')
     or (v_payment = 'transfer' and coalesce(btrim(v_pm ->> 'account'), '') = '' and coalesce(btrim(v_pm ->> 'cci'), '') = '') then
    raise exception 'Ese método de pago aún está pendiente de configuración. Elige otro.' using errcode = 'P0001';
  end if;

  -- ----- items -----
  if v_items is null or jsonb_typeof(v_items) <> 'array'
     or jsonb_array_length(v_items) = 0 or jsonb_array_length(v_items) > 30 then
    raise exception 'Tu carrito está vacío.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_items) e
    where coalesce(e ->> 'variant_id', '') !~ '^[0-9a-fA-F-]{36}$'
       or coalesce(e ->> 'quantity', '') !~ '^[0-9]{1,3}$'
       or (e ->> 'quantity')::int not between 1 and 99
  ) then
    raise exception 'Hay un producto no válido en tu carrito.' using errcode = 'P0001';
  end if;

  -- ----- simple abuse limit: 5 orders per phone every 10 minutes -----
  select count(*) into v_recent from public.orders
   where phone = v_phone and created_at > now() - interval '10 minutes';
  if v_recent >= 5 then
    raise exception 'Recibimos varios pedidos seguidos de este número. Espera unos minutos o escríbenos.' using errcode = 'P0001';
  end if;

  -- ----- customer (one per phone) -----
  insert into public.customers (full_name, phone, email)
  values (v_name, v_phone, v_email)
  on conflict (phone) do update
     set full_name = excluded.full_name,
         email = coalesce(excluded.email, public.customers.email)
  returning id into v_customer;

  insert into public.orders (customer_id, customer_name, phone, email, address, district, reference,
                             delivery_method, payment_method, notes, stock_applied)
  values (v_customer, v_name, v_phone, v_email,
          case when v_delivery = 'delivery' then v_address end,
          case when v_delivery = 'delivery' then v_district end,
          case when v_delivery = 'delivery' then v_reference end,
          v_delivery, v_payment, v_notes, true)
  returning * into v_order;

  -- Lock every variant in a fixed order (by id) so concurrent orders cannot deadlock
  -- or both take the last units.
  for r in
    select (e ->> 'variant_id')::uuid as variant_id, sum((e ->> 'quantity')::int)::int as qty
      from jsonb_array_elements(v_items) e
     group by 1
     order by 1
  loop
    select pv.id, pv.label, pv.price, pv.stock, pv.is_active, pr.id as product_id, pr.name, pr.is_active as product_active
      into v
      from public.product_variants pv
      join public.products pr on pr.id = pv.product_id
     where pv.id = r.variant_id
       for update of pv;

    if not found or not v.is_active or not v.product_active then
      raise exception 'Un producto de tu carrito ya no está disponible.' using errcode = 'P0001';
    end if;
    if r.qty > 99 then
      raise exception 'La cantidad máxima por producto es 99.' using errcode = 'P0001';
    end if;
    if v.stock < r.qty then
      raise exception 'Solo quedan % unidades de % (%).', v.stock, v.name, v.label using errcode = 'P0001';
    end if;

    update public.product_variants set stock = stock - r.qty where id = v.id;

    insert into public.order_items (order_id, product_id, variant_id, product_name, variant_label, unit_price, quantity, line_total)
    values (v_order.id, v.product_id, v.id, v.name, v.label, v.price, r.qty, v.price * r.qty);

    insert into public.inventory_movements (variant_id, product_name, variant_label, type, quantity, stock_after, reason, order_id)
    values (v.id, v.name, v.label, 'order', -r.qty, v.stock - r.qty, 'Pedido ' || v_order.code, v_order.id);

    v_subtotal := v_subtotal + v.price * r.qty;
    v_lines := v_lines + 1;
  end loop;

  if v_delivery = 'delivery' then v_fee := coalesce(s.delivery_fee, 0); end if;

  update public.orders
     set subtotal = v_subtotal, delivery_fee = v_fee, total = v_subtotal + v_fee
   where id = v_order.id;

  insert into public.order_status_history (order_id, from_status, to_status) values (v_order.id, null, 'pending');

  return jsonb_build_object(
    'id', v_order.id,
    'code', v_order.code,
    'subtotal', v_subtotal,
    'delivery_fee', v_fee,
    'total', v_subtotal + v_fee,
    'payment_method', v_payment,
    'delivery_method', v_delivery,
    'items', v_lines
  );
end;
$$;

revoke all on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Admin guard
-- ---------------------------------------------------------------------------
create or replace function public.assert_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'No autorizado.' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_set_order_status: changes status; cancelling returns the stock,
-- reopening a cancelled order takes it again (with a stock check).
-- ---------------------------------------------------------------------------
create or replace function public.admin_set_order_status(p_order uuid, p_status text)
returns public.orders
language plpgsql
security definer
set search_path = public
as $$
declare
  o  public.orders;
  it record;
  v  record;
begin
  perform public.assert_admin();
  if p_status not in ('pending', 'confirmed', 'preparing', 'on_the_way', 'delivered', 'cancelled') then
    raise exception 'Estado no válido.' using errcode = 'P0001';
  end if;

  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Pedido no encontrado.' using errcode = 'P0001'; end if;
  if o.status = p_status then return o; end if;

  if p_status = 'cancelled' and o.stock_applied then
    for it in select * from public.order_items where order_id = o.id and variant_id is not null order by variant_id loop
      select pv.id, pv.stock into v from public.product_variants pv where pv.id = it.variant_id for update;
      if found then
        update public.product_variants set stock = stock + it.quantity where id = v.id;
        insert into public.inventory_movements (variant_id, product_name, variant_label, type, quantity, stock_after, reason, order_id, created_by)
        values (v.id, it.product_name, it.variant_label, 'order_cancel', it.quantity, v.stock + it.quantity, 'Cancelación ' || o.code, o.id, auth.uid());
      end if;
    end loop;
    o.stock_applied := false;
  elsif o.status = 'cancelled' and not o.stock_applied then
    for it in select * from public.order_items where order_id = o.id and variant_id is not null order by variant_id loop
      select pv.id, pv.stock into v from public.product_variants pv where pv.id = it.variant_id for update;
      if found then
        if v.stock < it.quantity then
          raise exception 'No hay stock para reactivar el pedido: % (%) tiene %.', it.product_name, it.variant_label, v.stock using errcode = 'P0001';
        end if;
        update public.product_variants set stock = stock - it.quantity where id = v.id;
        insert into public.inventory_movements (variant_id, product_name, variant_label, type, quantity, stock_after, reason, order_id, created_by)
        values (v.id, it.product_name, it.variant_label, 'order', -it.quantity, v.stock - it.quantity, 'Reactivación ' || o.code, o.id, auth.uid());
      end if;
    end loop;
    o.stock_applied := true;
  end if;

  insert into public.order_status_history (order_id, from_status, to_status, changed_by)
  values (o.id, o.status, p_status, auth.uid());

  update public.orders set status = p_status, stock_applied = o.stock_applied
   where id = o.id
  returning * into o;
  return o;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_adjust_stock: entradas, salidas and ajustes with history.
-- p_type: 'in' (+qty), 'out' (-qty), 'adjust' (set stock to qty)
-- ---------------------------------------------------------------------------
create or replace function public.admin_adjust_stock(p_variant uuid, p_type text, p_qty integer, p_reason text default null)
returns public.product_variants
language plpgsql
security definer
set search_path = public
as $$
declare
  pv     public.product_variants;
  pname  text;
  delta  integer;
begin
  perform public.assert_admin();
  if p_type not in ('in', 'out', 'adjust') then raise exception 'Tipo de movimiento no válido.' using errcode = 'P0001'; end if;
  if p_qty is null or p_qty < 0 or p_qty > 100000 or (p_type <> 'adjust' and p_qty = 0) then
    raise exception 'Cantidad no válida.' using errcode = 'P0001';
  end if;

  select * into pv from public.product_variants where id = p_variant for update;
  if not found then raise exception 'Presentación no encontrada.' using errcode = 'P0001'; end if;
  select name into pname from public.products where id = pv.product_id;

  delta := case p_type when 'in' then p_qty when 'out' then -p_qty else p_qty - pv.stock end;
  if pv.stock + delta < 0 then
    raise exception 'No puedes sacar más de lo que hay en stock (%).', pv.stock using errcode = 'P0001';
  end if;
  if delta = 0 then return pv; end if;

  update public.product_variants set stock = stock + delta where id = pv.id returning * into pv;
  insert into public.inventory_movements (variant_id, product_name, variant_label, type, quantity, stock_after, reason, created_by)
  values (pv.id, pname, pv.label, p_type, delta, pv.stock, nullif(btrim(coalesce(p_reason, '')), ''), auth.uid());
  return pv;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_save_product: create or update a product and its presentations in one go.
-- payload: {id?, slug, name, description, category, image_url, is_active, is_featured, sort_order,
--           variants: [{id?, label, grams, price, low_stock_threshold, is_active, sort_order, initial_stock?}],
--           deleted_variant_ids: [uuid]}
-- Stock of existing presentations is changed only through admin_adjust_stock (keeps history).
-- ---------------------------------------------------------------------------
create or replace function public.admin_save_product(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    uuid := nullif(p ->> 'id', '')::uuid;
  vr      jsonb;
  v_vid   uuid;
  v_init  integer;
  v_name  text := btrim(coalesce(p ->> 'name', ''));
  v_label text;
  pv      public.product_variants;
begin
  perform public.assert_admin();
  if char_length(v_name) < 2 then raise exception 'El nombre es obligatorio.' using errcode = 'P0001'; end if;
  if coalesce(p ->> 'slug', '') !~ '^[a-z0-9]+(-[a-z0-9]+)*$' then
    raise exception 'El enlace (slug) solo puede tener minúsculas, números y guiones.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.products where slug = p ->> 'slug' and id is distinct from v_id) then
    raise exception 'Ya existe un producto con ese enlace (slug).' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p -> 'variants') <> 'array' or jsonb_array_length(p -> 'variants') = 0 then
    raise exception 'Agrega al menos una presentación.' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.products (slug, name, description, category, image_url, is_active, is_featured, sort_order)
    values (p ->> 'slug', v_name, coalesce(p ->> 'description', ''), coalesce(nullif(btrim(p ->> 'category'), ''), 'Galletas'),
            nullif(p ->> 'image_url', ''), coalesce((p ->> 'is_active')::boolean, true),
            coalesce((p ->> 'is_featured')::boolean, false), coalesce((p ->> 'sort_order')::int, 0))
    returning id into v_id;
  else
    update public.products
       set slug = p ->> 'slug', name = v_name, description = coalesce(p ->> 'description', ''),
           category = coalesce(nullif(btrim(p ->> 'category'), ''), 'Galletas'),
           image_url = nullif(p ->> 'image_url', ''),
           is_active = coalesce((p ->> 'is_active')::boolean, true),
           is_featured = coalesce((p ->> 'is_featured')::boolean, false),
           sort_order = coalesce((p ->> 'sort_order')::int, 0)
     where id = v_id;
    if not found then raise exception 'Producto no encontrado.' using errcode = 'P0001'; end if;
  end if;

  -- removed presentations: delete if never sold, otherwise deactivate (keeps order history intact)
  if jsonb_typeof(p -> 'deleted_variant_ids') = 'array' then
    for v_vid in select (x #>> '{}')::uuid from jsonb_array_elements(p -> 'deleted_variant_ids') x loop
      if exists (select 1 from public.order_items where variant_id = v_vid) then
        update public.product_variants set is_active = false where id = v_vid and product_id = v_id;
      else
        delete from public.product_variants where id = v_vid and product_id = v_id;
      end if;
    end loop;
  end if;

  for vr in select * from jsonb_array_elements(p -> 'variants') loop
    v_label := btrim(coalesce(vr ->> 'label', ''));
    if v_label = '' then raise exception 'Cada presentación necesita un nombre (ej. 150 g).' using errcode = 'P0001'; end if;
    if coalesce(vr ->> 'price', '') !~ '^[0-9]+(\.[0-9]{1,2})?$' then
      raise exception 'Precio no válido en la presentación %.', v_label using errcode = 'P0001';
    end if;
    v_vid := nullif(vr ->> 'id', '')::uuid;
    if v_vid is null then
      v_init := coalesce(nullif(vr ->> 'initial_stock', '')::int, 0);
      if v_init < 0 then raise exception 'El stock inicial no puede ser negativo.' using errcode = 'P0001'; end if;
      insert into public.product_variants (product_id, label, grams, price, stock, low_stock_threshold, is_active, sort_order)
      values (v_id, v_label, nullif(vr ->> 'grams', '')::int, (vr ->> 'price')::numeric, v_init,
              coalesce(nullif(vr ->> 'low_stock_threshold', '')::int, 5), coalesce((vr ->> 'is_active')::boolean, true),
              coalesce(nullif(vr ->> 'sort_order', '')::int, 0))
      returning * into pv;
      if v_init > 0 then
        insert into public.inventory_movements (variant_id, product_name, variant_label, type, quantity, stock_after, reason, created_by)
        values (pv.id, v_name, pv.label, 'in', v_init, v_init, 'Stock inicial', auth.uid());
      end if;
    else
      update public.product_variants
         set label = v_label, grams = nullif(vr ->> 'grams', '')::int, price = (vr ->> 'price')::numeric,
             low_stock_threshold = coalesce(nullif(vr ->> 'low_stock_threshold', '')::int, 5),
             is_active = coalesce((vr ->> 'is_active')::boolean, true),
             sort_order = coalesce(nullif(vr ->> 'sort_order', '')::int, 0)
       where id = v_vid and product_id = v_id;
      if not found then raise exception 'Presentación no encontrada.' using errcode = 'P0001'; end if;
    end if;
  end loop;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_dashboard: every figure computed from orders/products (Lima time zone).
-- Sales exclude cancelled orders.
-- ---------------------------------------------------------------------------
create or replace function public.admin_dashboard(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tz       constant text := 'America/Lima';
  today    date := (now() at time zone tz)::date;
  result   jsonb;
begin
  perform public.assert_admin();
  p_days := least(greatest(coalesce(p_days, 30), 7), 365);

  select jsonb_build_object(
    'sales_total',   coalesce(sum(total) filter (where status <> 'cancelled'), 0),
    'sales_today',   coalesce(sum(total) filter (where status <> 'cancelled' and (created_at at time zone tz)::date = today), 0),
    'sales_month',   coalesce(sum(total) filter (where status <> 'cancelled' and date_trunc('month', created_at at time zone tz) = date_trunc('month', today::timestamp)), 0),
    'orders_total',  count(*),
    'orders_today',  count(*) filter (where (created_at at time zone tz)::date = today),
    'orders_pending',   count(*) filter (where status = 'pending'),
    'orders_in_progress', count(*) filter (where status in ('confirmed', 'preparing', 'on_the_way')),
    'orders_completed', count(*) filter (where status = 'delivered'),
    'orders_cancelled', count(*) filter (where status = 'cancelled'),
    'avg_ticket',    coalesce(round(avg(total) filter (where status <> 'cancelled'), 2), 0)
  ) into result
  from public.orders;

  result := result || jsonb_build_object(
    'customers_total', (select count(*) from public.customers),
    'products_total',  (select count(*) from public.products),
    'products_active', (select count(*) from public.products where is_active),
    'low_stock_count', (select count(*) from public.product_variants where is_active and stock <= low_stock_threshold),
    'low_stock', coalesce((
      select jsonb_agg(x order by x.stock) from (
        select pv.id, pr.name as product, pv.label, pv.stock, pv.low_stock_threshold
          from public.product_variants pv join public.products pr on pr.id = pv.product_id
         where pv.is_active and pv.stock <= pv.low_stock_threshold
         order by pv.stock limit 8) x), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day::date, 'sales', coalesce(t.sales, 0), 'orders', coalesce(t.orders, 0)) order by d.day)
        from generate_series(today - (p_days - 1), today, interval '1 day') as d(day)
        left join (
          select (created_at at time zone tz)::date as day,
                 sum(total) filter (where status <> 'cancelled') as sales,
                 count(*) as orders
            from public.orders
           where created_at >= (today - (p_days - 1))::timestamp at time zone tz
           group by 1) t on t.day = d.day::date), '[]'::jsonb),
    'by_status', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) n from public.orders group by status) s), '{}'::jsonb),
    'by_payment', coalesce((select jsonb_object_agg(payment_method, n) from (select payment_method, count(*) n from public.orders where status <> 'cancelled' group by 1) s), '{}'::jsonb),
    'top_products', coalesce((
      select jsonb_agg(x) from (
        select oi.product_name as name, sum(oi.quantity) as units, sum(oi.line_total) as revenue
          from public.order_items oi join public.orders o on o.id = oi.order_id
         where o.status <> 'cancelled'
         group by oi.product_name order by revenue desc limit 5) x), '[]'::jsonb),
    'recent_orders', coalesce((
      select jsonb_agg(x) from (
        select id, code, customer_name, total, status, created_at
          from public.orders order by created_at desc limit 6) x), '[]'::jsonb)
  );
  return result;
end;
$$;

-- ---------------------------------------------------------------------------
-- admin_customers: customers with order count, total spent and last order.
-- ---------------------------------------------------------------------------
create or replace function public.admin_customers(p_search text default null)
returns table (id uuid, full_name text, phone text, email text, created_at timestamptz,
               orders_count bigint, total_spent numeric, last_order_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.assert_admin();
  return query
    select c.id, c.full_name, c.phone, c.email, c.created_at,
           count(o.id) as orders_count,
           coalesce(sum(o.total) filter (where o.status <> 'cancelled'), 0) as total_spent,
           max(o.created_at) as last_order_at
      from public.customers c
      left join public.orders o on o.customer_id = c.id
     where p_search is null or p_search = ''
        or c.full_name ilike '%' || p_search || '%' or c.phone ilike '%' || p_search || '%'
        or coalesce(c.email, '') ilike '%' || p_search || '%'
     group by c.id
     order by max(o.created_at) desc nulls last, c.created_at desc;
end;
$$;

-- Admin functions: callable only by signed-in users (and they check is_admin inside).
revoke all on function public.assert_admin() from public;
revoke all on function public.admin_set_order_status(uuid, text) from public;
revoke all on function public.admin_adjust_stock(uuid, text, integer, text) from public;
revoke all on function public.admin_save_product(jsonb) from public;
revoke all on function public.admin_dashboard(integer) from public;
revoke all on function public.admin_customers(text) from public;
grant execute on function public.assert_admin() to authenticated;
grant execute on function public.admin_set_order_status(uuid, text) to authenticated;
grant execute on function public.admin_adjust_stock(uuid, text, integer, text) to authenticated;
grant execute on function public.admin_save_product(jsonb) to authenticated;
grant execute on function public.admin_dashboard(integer) to authenticated;
grant execute on function public.admin_customers(text) to authenticated;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;
