-- San Carlos Cookies — 4/4: starter catalog (only when the catalog is empty).
-- Prices and stock are starting values: change them in /admin → Productos and Inventario.
-- Images point to files shipped with the site (/assets/products/…); new uploads go to Storage.

do $$
declare
  pid uuid;
  rec record;
begin
  if exists (select 1 from public.products) then
    return;
  end if;

  for rec in
    select * from (values
      ('lata-clasica-san-carlos', 'Lata Clásica San Carlos',
       'Nuestra lata azul cobalto con relieve dorado, llena de galletas de mantequilla horneadas en pequeños lotes: espirales, soles y pretzels. Para regalar o para quedártela.',
       'Latas', '/assets/products/lata-san-carlos.webp', true, 1,
       array[19.90, 34.90, 52.90]::numeric[], array[40, 30, 20]),
      ('espiral-de-mantequilla', 'Espiral de Mantequilla',
       'La clásica galleta danesa con manga: mantequilla real, una pizca de sal de mar y bordes dorados que se deshacen en la boca.',
       'Galletas', '/assets/products/espiral-de-mantequilla.webp', false, 2,
       array[12.90, 22.90, 34.90]::numeric[], array[50, 35, 20]),
      ('pretzel-azucarado', 'Pretzel Azucarado',
       'Galleta de mantequilla en forma de pretzel, cubierta con azúcar perlada. Crujiente por fuera y suave por dentro.',
       'Galletas', '/assets/products/pretzel-azucarado.webp', false, 3,
       array[11.90, 21.90, 32.90]::numeric[], array[50, 35, 20]),
      ('sol-de-mantequilla', 'Sol de Mantequilla',
       'Galleta redonda con relieve de rayos y un punto al centro. Sabor intenso a mantequilla, perfecta con café o té.',
       'Galletas', '/assets/products/sol-de-mantequilla.webp', false, 4,
       array[11.90, 21.90, 32.90]::numeric[], array[50, 35, 4]),
      ('surtido-crocante', 'Surtido Crocante',
       'Una mezcla de nuestras galletas favoritas en bolsa: pretzels, espirales y soles recién horneados.',
       'Surtidos', '/assets/products/surtido-crocante.webp', false, 5,
       array[13.90, 24.90, 37.90]::numeric[], array[30, 25, 15])
    ) as t(slug, name, description, category, image_url, featured, sort_order, prices, stocks)
  loop
    insert into public.products (slug, name, description, category, image_url, is_featured, sort_order)
    values (rec.slug, rec.name, rec.description, rec.category, rec.image_url, rec.featured, rec.sort_order)
    returning id into pid;

    insert into public.product_variants (product_id, label, grams, price, stock, sort_order)
    values (pid, '150 g', 150, rec.prices[1], rec.stocks[1], 1),
           (pid, '300 g', 300, rec.prices[2], rec.stocks[2], 2),
           (pid, '500 g', 500, rec.prices[3], rec.stocks[3], 3);

    insert into public.inventory_movements (variant_id, product_name, variant_label, type, quantity, stock_after, reason)
    select v.id, rec.name, v.label, 'in', v.stock, v.stock, 'Stock inicial'
      from public.product_variants v where v.product_id = pid;
  end loop;

  update public.store_settings
     set delivery_fee = 8.00,
         delivery_info = 'Delivery en Lima Metropolitana de lunes a sábado. Pedidos antes de las 2 p. m. se entregan el mismo día.',
         hours = 'Lunes a sábado, 9:00 a. m. – 7:00 p. m.'
   where id = 1;
end $$;
