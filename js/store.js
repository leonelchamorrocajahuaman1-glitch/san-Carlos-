// San Carlos Cookies — public store: catalog, hero product, cart, checkout and WhatsApp.
// Prices, stock and settings come from Supabase. The cart lives in localStorage (only variant ids + quantities);
// the order total is always recalculated by the database function place_order().
(function () {
  'use strict';
  const SC = window.SC;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = SC.esc, money = SC.money;
  const CART_KEY = 'sc-cart-v1';
  const FORM_KEY = 'sc-checkout-v1';
  const ICON_BAG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1.2 12.2a1 1 0 0 1-1 .8H7.2a1 1 0 0 1-1-.8z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/></svg>';

  const state = {
    products: [],
    variants: new Map(),   // variant id -> variant (with .product)
    settings: null,
    loaded: false,
    filter: 'Todos',
    cart: [],              // [{ v: variantId, q: qty }]
    hero: { product: null, variantId: null, qty: 2 },
    cardSel: new Map(),    // product id -> { variantId, qty }
    view: 'cart'
  };

  /* ------------------------------------------------------------------ storage */
  function safeGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
  state.cart = (safeGet(CART_KEY) || []).filter(x => x && typeof x.v === 'string' && Number.isInteger(x.q) && x.q > 0);

  /* ------------------------------------------------------------------ toast */
  let toastT;
  function toast(msg, opts = {}) {
    const t = $('#toast');
    t.className = 'toast' + (opts.error ? ' error' : '');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (opts.action ? '<button type="button">' + esc(opts.action) + '</button>' : '');
    if (opts.action) t.querySelector('button').onclick = () => { opts.onAction && opts.onAction(); t.classList.remove('show'); };
    requestAnimationFrame(() => t.classList.add('show'));
    clearTimeout(toastT);
    toastT = setTimeout(() => t.classList.remove('show'), opts.ms || 3200);
  }

  /* ------------------------------------------------------------------ scrolling helper (Lenis-aware) */
  function scrollToEl(el) {
    if (!el) return;
    if (window.__lenis) window.__lenis.scrollTo(el, { duration: 1.6, offset: -20 });
    else el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  /* ------------------------------------------------------------------ data */
  async function load() {
    const sb = SC.client();
    if (!sb) throw new Error('La tienda aún no está conectada a la base de datos.');
    const [pr, st] = await Promise.all([
      sb.from('products')
        .select('id,slug,name,description,category,image_url,is_featured,sort_order,product_variants(id,label,grams,price,stock,low_stock_threshold,sort_order)')
        .order('sort_order', { ascending: true })
        .order('created_at', { ascending: true }),
      sb.from('store_settings').select('*').eq('id', 1).maybeSingle()
    ]);
    if (pr.error) throw pr.error;
    if (st.error) throw st.error;
    state.settings = st.data || {};
    state.variants.clear();
    state.products = (pr.data || []).map(p => {
      p.variants = (p.product_variants || []).slice().sort((a, b) => a.sort_order - b.sort_order || a.price - b.price);
      delete p.product_variants;
      p.variants.forEach(v => { v.price = Number(v.price); v.product = p; state.variants.set(v.id, v); });
      return p;
    }).filter(p => p.variants.length);
    state.loaded = true;
  }

  function imgUrl(p) { return p.image_url || 'assets/products/lata-san-carlos.webp'; }
  function inStock(v) { return v && v.stock > 0; }

  /* ------------------------------------------------------------------ hero (the 3D tin's product) */
  function setupHero() {
    const p = state.products.find(x => x.is_featured) || state.products[0];
    const priceEl = $('#heroPrice'), chips = $('#heroChips'), addBtn = $('#heroAdd');
    priceEl.classList.remove('loading');
    if (!p) { priceEl.textContent = 'S/ —'; addBtn.disabled = true; return; }
    const h = state.hero;
    const keep = h.product && h.product.id === p.id && p.variants.some(v => v.id === h.variantId);
    h.product = p;
    if (!keep) {
      const pref = p.variants[1] && inStock(p.variants[1]) ? p.variants[1] : (p.variants.find(inStock) || p.variants[0]);
      h.variantId = pref.id;
    }
    chips.innerHTML = p.variants.map(v =>
      `<button type="button" class="chip${v.id === h.variantId ? ' active' : ''}" data-v="${v.id}" aria-pressed="${v.id === h.variantId}"${inStock(v) ? '' : ' disabled title="Agotado"'}>${esc(v.label.replace(/\s+/g, ''))}</button>`
    ).join('');
    renderHero();
  }
  function renderHero() {
    const h = state.hero, v = state.variants.get(h.variantId);
    if (!v) return;
    const max = Math.max(1, Math.min(9, v.stock));
    h.qty = Math.min(Math.max(1, h.qty), max);
    $('#heroPrice').textContent = money(v.price);
    $('#qty').textContent = h.qty;
    $('#minus').disabled = h.qty <= 1;
    $('#plus').disabled = h.qty >= max || !inStock(v);
    const add = $('#heroAdd');
    add.disabled = !inStock(v);
    add.textContent = inStock(v) ? 'Comprar' : 'Agotado';
    $$('#heroChips .chip').forEach(c => { const on = c.dataset.v === h.variantId; c.classList.toggle('active', on); c.setAttribute('aria-pressed', on); });
  }
  function bindHero() {
    $('#heroChips').addEventListener('click', e => {
      const c = e.target.closest('.chip'); if (!c || c.disabled || !c.dataset.v) return;
      state.hero.variantId = c.dataset.v; renderHero();
    });
    $('#minus').addEventListener('click', () => { state.hero.qty--; renderHero(); });
    $('#plus').addEventListener('click', () => { state.hero.qty++; renderHero(); });
    $('#heroAdd').addEventListener('click', () => {
      if (!state.hero.variantId) return;
      if (addToCart(state.hero.variantId, state.hero.qty)) openDrawer('cart');
    });
  }

  /* ------------------------------------------------------------------ catalog */
  function categories() {
    const set = [...new Set(state.products.map(p => p.category))];
    return set.length > 1 ? ['Todos', ...set] : [];
  }
  function cardSel(p) {
    let s = state.cardSel.get(p.id);
    if (!s || !p.variants.some(v => v.id === s.variantId)) {
      s = { variantId: (p.variants.find(inStock) || p.variants[0]).id, qty: 1 };
      state.cardSel.set(p.id, s);
    }
    return s;
  }
  function waEnabled(kind) {
    const s = state.settings || {};
    if (!SC.validWaNumber(s.whatsapp_number)) return false;
    if (kind === 'float') return s.whatsapp_enabled !== false;
    if (kind === 'products') return s.whatsapp_products_enabled !== false;
    if (kind === 'cart') return s.whatsapp_cart_enabled !== false;
    return false;
  }
  function productWaLink(p, v) {
    const s = state.settings;
    const greet = (s.whatsapp_default_message || 'Hola, San Carlos Cookies.').trim();
    const url = SC.siteUrl() + '#p-' + p.slug;
    const text = `${greet} Quisiera consultar por este producto:\n\n• ${p.name} — ${v.label} — ${money(v.price)}\n\n${url}\n\n¿Está disponible?`;
    return SC.waLink(s.whatsapp_number, text);
  }

  function renderFilters() {
    const cats = categories();
    if (!cats.includes(state.filter)) state.filter = 'Todos';
    $('#filters').innerHTML = cats.map(c =>
      `<button type="button" class="filter${c === state.filter ? ' active' : ''}" data-cat="${esc(c)}" aria-pressed="${c === state.filter}">${esc(c)}</button>`).join('');
  }
  function cardHTML(p) {
    const s = cardSel(p), v = state.variants.get(s.variantId);
    const soldOut = !p.variants.some(inStock);
    const max = Math.max(1, Math.min(99, v.stock));
    s.qty = Math.min(Math.max(1, s.qty), max);
    const low = inStock(v) && v.stock <= v.low_stock_threshold;
    const wa = waEnabled('products') ? productWaLink(p, v) : null;
    return `
      <article class="card" id="p-${esc(p.slug)}" data-id="${p.id}">
        <div class="card-media">
          <img src="${esc(imgUrl(p))}" alt="${esc(p.name)}" loading="lazy" decoding="async" width="640" height="640">
          ${p.is_featured ? '<span class="tag">Destacado</span>' : ''}
          ${soldOut ? '<span class="tag soldout">Agotado</span>' : ''}
        </div>
        <div class="card-body">
          <p class="card-cat">${esc(p.category)}</p>
          <h3 class="disp">${esc(p.name)}</h3>
          <p class="card-desc">${esc(p.description)}</p>
          <div class="card-chips" role="group" aria-label="Presentación">
            ${p.variants.map(x => `<button type="button" class="vchip${x.id === v.id ? ' active' : ''}" data-v="${x.id}" aria-pressed="${x.id === v.id}"${inStock(x) ? '' : ' disabled title="Agotado"'}>${esc(x.label)}</button>`).join('')}
          </div>
          <div class="card-row">
            <span class="card-price disp">${money(v.price)}</span>
            <span class="stock-note${low ? ' low' : ''}">${inStock(v) ? (low ? `¡Quedan ${v.stock}!` : 'Disponible') : 'Agotado'}</span>
          </div>
          <div class="card-actions">
            <div class="mini-step" role="group" aria-label="Cantidad">
              <button type="button" data-act="dec" aria-label="Quitar uno"${s.qty <= 1 ? ' disabled' : ''}>−</button>
              <span aria-live="polite">${s.qty}</span>
              <button type="button" data-act="inc" aria-label="Agregar uno"${s.qty >= max || !inStock(v) ? ' disabled' : ''}>+</button>
            </div>
            <button type="button" class="add disp" data-act="add"${inStock(v) ? '' : ' disabled'}>${ICON_BAG}${inStock(v) ? 'Agregar' : 'Agotado'}</button>
          </div>
          ${wa ? `<a class="wa-link" href="${esc(wa)}" target="_blank" rel="noopener">${SC.waIcon}Consultar por WhatsApp</a>` : ''}
        </div>
      </article>`;
  }
  function renderGrid() {
    const grid = $('#grid');
    const list = state.products.filter(p => state.filter === 'Todos' || p.category === state.filter);
    grid.innerHTML = list.length ? list.map(cardHTML).join('') :
      `<div class="state-msg"><h3 class="disp">Pronto tendremos más galletas</h3><p>Todavía no hay productos en esta categoría.</p></div>`;
  }
  function rerenderCard(id) {
    const p = state.products.find(x => x.id === id), el = $(`.card[data-id="${id}"]`);
    if (p && el) { el.outerHTML = cardHTML(p); }
  }
  function bindGrid() {
    $('#filters').addEventListener('click', e => {
      const b = e.target.closest('.filter'); if (!b) return;
      state.filter = b.dataset.cat; renderFilters(); renderGrid();
    });
    $('#grid').addEventListener('click', e => {
      const card = e.target.closest('.card'); if (!card || !card.dataset.id) return;
      const p = state.products.find(x => x.id === card.dataset.id); if (!p) return;
      const s = cardSel(p);
      const chip = e.target.closest('.vchip');
      if (chip && !chip.disabled) { s.variantId = chip.dataset.v; s.qty = 1; return rerenderCard(p.id); }
      const act = e.target.closest('[data-act]'); if (!act) return;
      if (act.dataset.act === 'dec') { s.qty--; rerenderCard(p.id); }
      if (act.dataset.act === 'inc') { s.qty++; rerenderCard(p.id); }
      if (act.dataset.act === 'add') {
        if (addToCart(s.variantId, s.qty)) {
          const v = state.variants.get(s.variantId);
          toast(`${p.name} (${v.label}) agregado al carrito`, { action: 'Ver carrito', onAction: () => openDrawer('cart') });
        }
      }
    });
  }
  function skeletonGrid() {
    $('#grid').innerHTML = Array.from({ length: 3 }, () =>
      `<div class="card skeleton" aria-hidden="true"><div class="card-media"></div><div class="card-body">
        <div class="sk" style="height:12px;width:30%"></div><div class="sk" style="height:28px;width:70%"></div>
        <div class="sk" style="height:46px"></div><div class="sk" style="height:34px;width:60%"></div>
        <div class="sk" style="height:48px;margin-top:auto"></div></div></div>`).join('');
  }
  function errorGrid(msg) {
    $('#grid').innerHTML = `<div class="state-msg"><h3 class="disp">No pudimos cargar los productos</h3><p>${esc(msg)}</p>
      <button type="button" class="pill-btn light disp" id="retry">Reintentar</button></div>`;
    $('#retry').onclick = () => boot();
  }

  /* ------------------------------------------------------------------ cart */
  function saveCart() { safeSet(CART_KEY, state.cart); updateBadge(); }
  function cartCount() { return state.cart.reduce((n, x) => n + x.q, 0); }
  function updateBadge(bump) {
    const n = cartCount(), b = $('#cartCount');
    b.textContent = n > 99 ? '99+' : n;
    b.hidden = n === 0;
    $('#cartBtn').setAttribute('aria-label', n ? `Carrito, ${n} ${n === 1 ? 'artículo' : 'artículos'}` : 'Carrito vacío');
    if (bump) { b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
  }
  function addToCart(variantId, qty) {
    const v = state.variants.get(variantId);
    if (!v || !inStock(v)) { toast('Esa presentación está agotada.', { error: true }); return false; }
    const line = state.cart.find(x => x.v === variantId);
    const have = line ? line.q : 0;
    const allowed = Math.min(qty, v.stock - have);
    if (allowed <= 0) { toast(`Ya tienes en el carrito todo el stock disponible (${v.stock}).`, { error: true }); return false; }
    if (line) line.q += allowed; else state.cart.push({ v: variantId, q: allowed });
    if (allowed < qty) toast(`Solo quedaban ${v.stock} unidades; agregamos ${allowed}.`);
    saveCart(); updateBadge(true);
    if (state.view === 'cart') renderDrawer();
    return true;
  }
  // Align the stored cart with the latest catalog: drop removed items, clamp to stock.
  function reconcileCart() {
    if (!state.loaded) return [];
    const notes = [];
    state.cart = state.cart.filter(x => {
      const v = state.variants.get(x.v);
      if (!v) { notes.push('Un producto ya no está disponible y lo quitamos del carrito.'); return false; }
      if (v.stock <= 0) { notes.push(`${v.product.name} (${v.label}) se agotó y lo quitamos del carrito.`); return false; }
      if (x.q > v.stock) { notes.push(`Ajustamos ${v.product.name} (${v.label}) a ${v.stock} unidades disponibles.`); x.q = v.stock; }
      return true;
    });
    saveCart();
    return notes;
  }
  function cartLines() {
    return state.cart.map(x => {
      const v = state.variants.get(x.v);
      return v ? { v, q: x.q, total: v.price * x.q } : null;
    }).filter(Boolean);
  }
  function cartSubtotal() { return cartLines().reduce((s, l) => s + l.total, 0); }

  function cartWaMessage() {
    const s = state.settings || {};
    const greet = (s.whatsapp_default_message || 'Hola, San Carlos Cookies.').trim();
    const lines = cartLines();
    const body = lines.map(l => `• ${l.v.product.name} — ${l.v.label} — Cantidad: ${l.q} — ${money(l.v.price)} c/u — Subtotal: ${money(l.total)}`).join('\n');
    return `${greet} Quiero realizar el siguiente pedido:\n\n${body}\n\nTotal: ${money(cartSubtotal())}\n\n¿Podrían ayudarme a confirmar mi pedido?`;
  }

  /* ------------------------------------------------------------------ drawer */
  let lastFocus = null;
  function openDrawer(view) {
    state.view = view || 'cart';
    const d = $('#drawer');
    lastFocus = document.activeElement;
    const notes = reconcileCart();
    renderDrawer();
    d.classList.add('open'); d.setAttribute('aria-hidden', 'false');
    document.documentElement.classList.add('drawer-open');
    if (window.__lenis) window.__lenis.stop();
    setTimeout(() => { const f = $('#drawer .drawer-panel button, #drawer .drawer-panel input'); f && f.focus({ preventScroll: true }); }, 80);
    if (notes.length) toast(notes[0], { ms: 5000 });
  }
  function closeDrawer() {
    const d = $('#drawer');
    d.classList.remove('open'); d.setAttribute('aria-hidden', 'true');
    document.documentElement.classList.remove('drawer-open');
    if (window.__lenis) window.__lenis.start();
    if (state.view === 'done') state.view = 'cart';
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }

  function renderDrawer() {
    const view = state.view;
    $('#drawerTitle').textContent = view === 'checkout' ? 'Tus datos' : view === 'done' ? '¡Gracias!' : 'Tu carrito';
    $('#drawerBack').hidden = view !== 'checkout';
    const n = cartCount();
    const cp = $('#drawerCount'); cp.textContent = n + (n === 1 ? ' artículo' : ' artículos'); cp.hidden = view !== 'cart' || !n;
    if (view === 'cart') renderCartView();
    else if (view === 'checkout') renderCheckoutView();
  }

  function renderCartView() {
    const body = $('#drawerBody'), foot = $('#drawerFoot');
    const lines = cartLines();
    if (!state.loaded) {
      body.innerHTML = `<div class="cart-empty"><p>Cargando productos…</p></div>`; foot.hidden = true; return;
    }
    if (!lines.length) {
      body.innerHTML = `<div class="cart-empty"><div class="ill" aria-hidden="true"></div><h3 class="disp">Tu carrito está vacío</h3>
        <p>Elige tus galletas favoritas y su presentación.</p><button type="button" class="pill-btn disp" data-go="shop">Ver productos</button></div>`;
      foot.hidden = true; return;
    }
    body.innerHTML = lines.map(l => {
      const p = l.v.product, max = Math.min(99, l.v.stock);
      const opts = p.variants.map(x => `<option value="${x.id}"${x.id === l.v.id ? ' selected' : ''}${inStock(x) ? '' : ' disabled'}>${esc(x.label)} · ${money(x.price)}${inStock(x) ? '' : ' (agotado)'}</option>`).join('');
      return `<div class="line" data-v="${l.v.id}">
        <div class="line-img"><img src="${esc(imgUrl(p))}" alt="" loading="lazy"></div>
        <div>
          <div class="line-top"><div><h3 class="disp">${esc(p.name)}</h3><p class="line-unit">${money(l.v.price)} c/u</p></div>
            <span class="line-total disp">${money(l.total)}</span></div>
          <div class="line-ctrls">
            <label class="sr-only" for="sel-${l.v.id}">Presentación</label>
            <select class="select" id="sel-${l.v.id}" data-act="variant">${opts}</select>
            <div class="mini-step" role="group" aria-label="Cantidad">
              <button type="button" data-act="dec" aria-label="Quitar uno"${l.q <= 1 ? ' disabled' : ''}>−</button>
              <span>${l.q}</span>
              <button type="button" data-act="inc" aria-label="Agregar uno"${l.q >= max ? ' disabled' : ''}>+</button>
            </div>
            <button type="button" class="remove" data-act="remove">Eliminar</button>
          </div>
        </div>
        ${l.q >= l.v.stock ? `<p class="line-warn">Máximo disponible: ${l.v.stock}</p>` : ''}
      </div>`;
    }).join('');
    const sub = cartSubtotal(), fee = Number((state.settings || {}).delivery_fee || 0);
    foot.hidden = false;
    foot.innerHTML = `
      <div class="totals">
        <div><span>Subtotal</span><span>${money(sub)}</span></div>
        <div class="muted"><span>Delivery</span><span>${fee > 0 ? money(fee) + ' (si eliges delivery)' : 'Se coordina al confirmar'}</span></div>
        <div class="grand disp"><span>Total</span><span>${money(sub)}</span></div>
      </div>
      <button type="button" class="btn-primary disp" data-go="checkout">Continuar compra</button>
      ${waEnabled('cart') ? `<a class="btn-wa" href="${esc(SC.waLink(state.settings.whatsapp_number, cartWaMessage()))}" target="_blank" rel="noopener" id="waCart">${SC.waIcon}Finalizar pedido por WhatsApp</a>` : ''}`;
  }

  function checkoutDraft() { return safeGet(FORM_KEY) || {}; }
  function renderCheckoutView() {
    const body = $('#drawerBody'), foot = $('#drawerFoot');
    const s = state.settings || {}, pm = s.payment_methods || {};
    const d = checkoutDraft();
    const fee = Number(s.delivery_fee || 0);
    const pays = ['yape', 'plin', 'transfer', 'cash_on_delivery'].map(k => ({ k, st: SC.paymentState(pm, k) })).filter(x => x.st !== 'off');
    const firstOk = (pays.find(x => x.st === 'ok') || {}).k;
    const paySel = pays.some(x => x.k === d.payment_method && x.st === 'ok') ? d.payment_method : firstOk;
    const delSel = d.delivery_method === 'pickup' ? 'pickup' : 'delivery';
    const paySub = { yape: 'Paga con tu celular al número de la tienda', plin: 'Paga con tu celular al número de la tienda', transfer: 'Te mostramos la cuenta al confirmar', cash_on_delivery: 'Pagas al recibir o al recoger' };
    body.innerHTML = `
      <form class="form" id="checkoutForm" novalidate>
        <fieldset>
          <legend>Contacto</legend>
          <div class="field"><label for="f-name">Nombre completo</label><input id="f-name" name="full_name" autocomplete="name" required maxlength="120" value="${esc(d.full_name || '')}"></div>
          <div class="row2">
            <div class="field"><label for="f-phone">Teléfono</label><input id="f-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="16" placeholder="987654321" value="${esc(d.phone || '')}"></div>
            <div class="field"><label for="f-email">Correo <span class="opt">(opcional)</span></label><input id="f-email" name="email" type="email" autocomplete="email" maxlength="160" value="${esc(d.email || '')}"></div>
          </div>
        </fieldset>
        <fieldset>
          <legend>Entrega</legend>
          <div class="opts">
            <label class="opt-card"><input type="radio" name="delivery_method" value="delivery"${delSel === 'delivery' ? ' checked' : ''}>
              <span class="o-main"><span class="o-title">Delivery</span><span class="o-sub">${fee > 0 ? 'Costo de envío: ' + money(fee) : 'El costo se coordina al confirmar'}${s.delivery_info ? ' · ' + esc(s.delivery_info) : ''}</span></span></label>
            <label class="opt-card"><input type="radio" name="delivery_method" value="pickup"${delSel === 'pickup' ? ' checked' : ''}>
              <span class="o-main"><span class="o-title">Recojo en tienda</span><span class="o-sub">${s.address ? esc(s.address) : 'Te enviamos la dirección al confirmar'}${s.hours ? ' · ' + esc(s.hours) : ''}</span></span></label>
          </div>
          <div id="addrBlock" class="form" style="gap:10px;padding:0">
            <div class="field"><label for="f-address">Dirección</label><input id="f-address" name="address" autocomplete="street-address" maxlength="240" value="${esc(d.address || '')}"></div>
            <div class="row2">
              <div class="field"><label for="f-district">Distrito</label><input id="f-district" name="district" autocomplete="address-level2" maxlength="80" value="${esc(d.district || '')}"></div>
              <div class="field"><label for="f-reference">Referencia <span class="opt">(opcional)</span></label><input id="f-reference" name="reference" maxlength="240" value="${esc(d.reference || '')}"></div>
            </div>
          </div>
        </fieldset>
        <fieldset>
          <legend>Pago</legend>
          <div class="opts">
            ${pays.length ? pays.map(x => `<label class="opt-card"><input type="radio" name="payment_method" value="${x.k}"${x.k === paySel ? ' checked' : ''}${x.st === 'ok' ? '' : ' disabled'}>
              <span class="o-main"><span class="o-title">${SC.paymentLabel(x.k)}</span><span class="o-sub">${x.st === 'ok' ? paySub[x.k] : 'La tienda aún no configuró este método'}</span></span>
              ${x.st === 'pending' ? '<span class="o-tag">Pendiente de configuración</span>' : ''}</label>`).join('') : '<p class="form-error">La tienda aún no tiene métodos de pago activos.</p>'}
          </div>
          <p style="margin:0;font-size:13px;color:var(--ink-60)">No cobramos en línea: confirmas el pago con la tienda después de enviar tu pedido.</p>
        </fieldset>
        <div class="field"><label for="f-notes">Comentarios <span class="opt">(opcional)</span></label><textarea id="f-notes" name="notes" maxlength="600" placeholder="Ej. Es para regalo, dejar en recepción…">${esc(d.notes || '')}</textarea></div>
        <p class="form-error" id="formError" role="alert" hidden></p>
      </form>`;
    const sub = cartSubtotal();
    foot.hidden = false;
    foot.innerHTML = `
      <div class="summary-mini" id="sumMini"></div>
      <button type="submit" form="checkoutForm" class="btn-primary disp" id="placeBtn"${firstOk && cartLines().length ? '' : ' disabled'}>Confirmar pedido</button>`;
    const form = $('#checkoutForm');
    const syncDelivery = () => {
      const del = form.delivery_method.value;
      $('#addrBlock').hidden = del !== 'delivery';
      const f = del === 'delivery' ? fee : 0;
      $('#sumMini').innerHTML = cartLines().map(l => `<div><span>${l.q} × ${esc(l.v.product.name)} (${esc(l.v.label)})</span><span>${money(l.total)}</span></div>`).join('') +
        `<div><span>Delivery</span><span>${del === 'delivery' ? (fee > 0 ? money(fee) : 'Por coordinar') : 'Gratis'}</span></div>` +
        `<div class="disp" style="font-size:20px"><span>Total</span><span>${money(sub + f)}</span></div>`;
    };
    form.addEventListener('change', e => { if (e.target.name === 'delivery_method') syncDelivery(); saveDraft(form); });
    form.addEventListener('input', () => saveDraft(form));
    form.addEventListener('submit', e => { e.preventDefault(); placeOrder(form); });
    syncDelivery();
  }
  function saveDraft(form) {
    const fd = new FormData(form), o = {};
    for (const [k, v] of fd.entries()) o[k] = String(v);
    safeSet(FORM_KEY, o);
  }

  async function placeOrder(form) {
    const err = $('#formError'), btn = $('#placeBtn');
    err.hidden = true;
    $$('input', form).forEach(i => i.removeAttribute('aria-invalid'));
    const val = n => (form[n] ? String(form[n].value || '').trim() : '');
    const del = form.delivery_method.value, pay = (form.payment_method && form.payment_method.value) || '';
    const fail = (msg, field) => {
      err.textContent = msg; err.hidden = false;
      if (field && form[field]) { form[field].setAttribute('aria-invalid', 'true'); form[field].focus(); }
      else err.scrollIntoView({ block: 'nearest' });
    };
    if (val('full_name').length < 3) return fail('Escribe tu nombre completo.', 'full_name');
    if (!/^\+?[0-9]{7,15}$/.test(val('phone').replace(/[\s-]/g, ''))) return fail('Escribe un teléfono válido (solo números).', 'phone');
    if (val('email') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val('email'))) return fail('El correo no es válido.', 'email');
    if (del === 'delivery' && !val('address')) return fail('Escribe tu dirección para el delivery.', 'address');
    if (del === 'delivery' && !val('district')) return fail('Escribe tu distrito.', 'district');
    if (!pay) return fail('Elige un método de pago.');
    const items = state.cart.map(x => ({ variant_id: x.v, quantity: x.q }));
    if (!items.length) return fail('Tu carrito está vacío.');

    btn.disabled = true; btn.textContent = 'Enviando pedido…';
    try {
      const { data, error } = await SC.client().rpc('place_order', {
        p: {
          full_name: val('full_name'), phone: val('phone').replace(/[\s-]/g, ''), email: val('email'),
          address: val('address'), district: val('district'), reference: val('reference'),
          delivery_method: del, payment_method: pay, notes: val('notes'), items
        }
      });
      if (error) throw error;
      // Saved in the database: now clear the cart and show the confirmation.
      const lines = cartLines();
      state.cart = []; saveCart();
      state.view = 'done';
      renderDone(data, lines, val('full_name'));
      try { if (window.SCAI) window.SCAI.orderPlaced(data.code); } catch (_) {}
      refresh();
    } catch (e) {
      fail(SC.errorMessage(e));
      btn.disabled = false; btn.textContent = 'Confirmar pedido';
      refresh(); // stock may have changed
    }
  }

  function renderDone(order, lines, name) {
    $('#drawerTitle').textContent = '¡Gracias!';
    $('#drawerBack').hidden = true; $('#drawerCount').hidden = true;
    const s = state.settings || {}, pm = s.payment_methods || {}, k = order.payment_method;
    let pay = '';
    if (k === 'yape' || k === 'plin') {
      pay = `<div class="pay-box"><strong>Paga con ${SC.paymentLabel(k)}</strong>
        <div class="kv"><span>Número</span><span>${esc(pm[k].number)}</span></div>
        ${pm[k].holder ? `<div class="kv"><span>Titular</span><span>${esc(pm[k].holder)}</span></div>` : ''}
        <div class="kv"><span>Monto</span><span>${money(order.total)}</span></div></div>`;
    } else if (k === 'transfer') {
      const t = pm.transfer || {};
      pay = `<div class="pay-box"><strong>Datos para la transferencia</strong>
        ${t.bank ? `<div class="kv"><span>Banco</span><span>${esc(t.bank)}</span></div>` : ''}
        ${t.account ? `<div class="kv"><span>Cuenta</span><span>${esc(t.account)}</span></div>` : ''}
        ${t.cci ? `<div class="kv"><span>CCI</span><span>${esc(t.cci)}</span></div>` : ''}
        ${t.holder ? `<div class="kv"><span>Titular</span><span>${esc(t.holder)}</span></div>` : ''}
        <div class="kv"><span>Monto</span><span>${money(order.total)}</span></div></div>`;
    } else {
      pay = `<div class="pay-box"><strong>Pago contra entrega</strong><span>Pagas ${money(order.total)} ${order.delivery_method === 'delivery' ? 'al recibir tu pedido' : 'al recoger en tienda'}.</span></div>`;
    }
    const waText = `${(s.whatsapp_default_message || 'Hola, San Carlos Cookies.').trim()} Acabo de hacer el pedido ${order.code} a nombre de ${name} por ${money(order.total)}.` +
      (k === 'cash_on_delivery' ? ' ¿Me confirman, por favor?' : ' Les envío el comprobante de pago.');
    const wa = waEnabled('cart') ? SC.waLink(s.whatsapp_number, waText) : null;
    $('#drawerBody').innerHTML = `
      <div class="done">
        <div class="check"><svg viewBox="0 0 24 24" fill="none" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5 10 17l9-10"/></svg></div>
        <h3 class="disp">¡Pedido recibido!</h3>
        <span class="code">Pedido ${esc(order.code)}</span>
        <p>Guardamos tu pedido de ${lines.reduce((n, l) => n + l.q, 0)} ${lines.length === 1 && lines[0].q === 1 ? 'artículo' : 'artículos'} por <strong>${money(order.total)}</strong>. Te contactaremos al teléfono que nos diste para confirmarlo.</p>
        ${pay}
      </div>`;
    const foot = $('#drawerFoot'); foot.hidden = false;
    foot.innerHTML = `${wa ? `<a class="btn-wa" href="${esc(wa)}" target="_blank" rel="noopener">${SC.waIcon}${k === 'cash_on_delivery' ? 'Avisar por WhatsApp' : 'Enviar comprobante por WhatsApp'}</a>` : ''}
      <button type="button" class="btn-primary disp" data-go="close">Seguir comprando</button>`;
    updateBadge();
  }

  function bindDrawer() {
    const d = $('#drawer');
    $('#cartBtn').addEventListener('click', () => openDrawer('cart'));
    d.addEventListener('click', e => {
      if (e.target.closest('[data-close]')) return closeDrawer();
      const go = e.target.closest('[data-go]');
      if (go) {
        const g = go.dataset.go;
        if (g === 'checkout') { const notes = reconcileCart(); if (notes.length) { toast(notes[0], { ms: 5000 }); renderDrawer(); return; } state.view = 'checkout'; renderDrawer(); $('#drawerBody').scrollTop = 0; }
        if (g === 'shop') { closeDrawer(); scrollToEl($('#tienda')); }
        if (g === 'close') closeDrawer();
        return;
      }
      const line = e.target.closest('.line'); if (!line) return;
      const act = e.target.closest('[data-act]'); if (!act) return;
      const item = state.cart.find(x => x.v === line.dataset.v); if (!item) return;
      const v = state.variants.get(item.v);
      if (act.dataset.act === 'dec' && item.q > 1) item.q--;
      if (act.dataset.act === 'inc' && v && item.q < Math.min(99, v.stock)) item.q++;
      if (act.dataset.act === 'remove') state.cart = state.cart.filter(x => x !== item);
      saveCart(); renderDrawer();
    });
    d.addEventListener('change', e => {
      if (e.target.dataset.act !== 'variant') return;
      const line = e.target.closest('.line');
      const item = state.cart.find(x => x.v === line.dataset.v);
      const nv = state.variants.get(e.target.value);
      if (!item || !nv) return;
      const other = state.cart.find(x => x.v === nv.id);
      if (other && other !== item) { other.q = Math.min(nv.stock, other.q + item.q); state.cart = state.cart.filter(x => x !== item); }
      else { item.v = nv.id; item.q = Math.min(item.q, nv.stock); }
      saveCart(); renderDrawer();
    });
    $('#drawerBack').addEventListener('click', () => { state.view = 'cart'; renderDrawer(); });
    document.addEventListener('keydown', e => {
      if (!d.classList.contains('open')) return;
      if (e.key === 'Escape') closeDrawer();
      if (e.key === 'Tab') { // keep focus inside the panel
        const f = $$('#drawer .drawer-panel a[href], #drawer .drawer-panel button:not([disabled]), #drawer .drawer-panel input:not([disabled]), #drawer .drawer-panel select, #drawer .drawer-panel textarea').filter(x => x.offsetParent);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    });
  }

  /* ------------------------------------------------------------------ WhatsApp floating button */
  function renderWaFloat() {
    const wrap = $('#waFloat'), s = state.settings || {};
    if (!waEnabled('float')) { wrap.hidden = true; return; }
    wrap.hidden = false;
    const a = $('#waFloatBtn');
    if (!a.firstChild) a.innerHTML = SC.waIcon;
    a.href = SC.waLink(s.whatsapp_number, s.whatsapp_welcome_message || '');
    const label = s.whatsapp_button_text || '¿Necesitas ayuda? Escríbenos';
    $('#waTip').textContent = label;
    a.setAttribute('aria-label', label + ' por WhatsApp');
    updateWaVisibility();
  }
  // Appears after the opening animation; on small screens it waits until the hero's own buttons scroll away,
  // so it never sits on top of "Comprar".
  let introDone = false;
  function updateWaVisibility() {
    const wrap = $('#waFloat'); if (wrap.hidden) return;
    const small = matchMedia('(max-width: 819.98px), (max-aspect-ratio: 4/5)').matches;
    const y = window.scrollY; // Lenis scrolls the window itself, so this is always current
    const show = introDone && (!small || y > innerHeight * 0.45);
    wrap.classList.toggle('show', show);
  }

  /* ------------------------------------------------------------------ footer / store info */
  function renderFooter() {
    const s = state.settings || {}, pm = s.payment_methods || {};
    const visit = [s.address && `<li>${esc(s.address)}</li>`, s.hours && `<li>${esc(s.hours)}</li>`].filter(Boolean).join('') || '<li>Pronto publicaremos nuestra dirección.</li>';
    const wa = waEnabled('float') ? SC.waLink(s.whatsapp_number, s.whatsapp_welcome_message || '') : null;
    const contact = [
      s.contact_phone && `<li><a href="tel:${esc(s.contact_phone.replace(/[^0-9+]/g, ''))}">${esc(s.contact_phone)}</a></li>`,
      s.contact_email && `<li><a href="mailto:${esc(s.contact_email)}">${esc(s.contact_email)}</a></li>`,
      wa && `<li><a href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a></li>`
    ].filter(Boolean).join('') || '<li>Escríbenos desde el carrito.</li>';
    const soc = s.social || {};
    const socials = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']]
      .filter(([k]) => /^https?:\/\//.test(soc[k] || '')).map(([k, n]) => `<li><a href="${esc(soc[k])}" target="_blank" rel="noopener">${n}</a></li>`).join('');
    const pays = ['yape', 'plin', 'transfer', 'cash_on_delivery'].filter(k => SC.paymentState(pm, k) === 'ok').map(k => `<span>${SC.paymentLabel(k)}</span>`).join('');
    $('#footVisit').innerHTML = visit;
    $('#footContact').innerHTML = contact + socials;
    $('#footDelivery').innerHTML = `<p>${esc(s.delivery_info || 'Delivery y recojo en tienda.')}</p>${Number(s.delivery_fee) > 0 ? `<p>Costo de envío: ${money(s.delivery_fee)}</p>` : ''}${pays ? `<div class="pay-chips" aria-label="Métodos de pago">${pays}</div>` : ''}`;
    if (s.business_name) $('#footName').textContent = s.business_name;
    $('#footYear').textContent = new Date().getFullYear();
  }

  /* ------------------------------------------------------------------ SEO: structured data */
  function renderJsonLd() {
    const s = state.settings || {};
    const base = SC.siteUrl();
    const data = {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Bakery', name: s.business_name || 'San Carlos Cookies', url: base, image: base + 'assets/products/lata-san-carlos.webp',
          telephone: s.contact_phone || undefined, email: s.contact_email || undefined,
          address: s.address ? { '@type': 'PostalAddress', streetAddress: s.address, addressCountry: 'PE' } : undefined,
          priceRange: 'S/', currenciesAccepted: 'PEN' },
        ...state.products.map(p => ({
          '@type': 'Product', name: p.name, description: p.description, category: p.category,
          image: new URL(imgUrl(p), base).href, url: base + '#p-' + p.slug, brand: { '@type': 'Brand', name: 'San Carlos Cookies' },
          offers: p.variants.map(v => ({ '@type': 'Offer', name: v.label, price: v.price.toFixed(2), priceCurrency: 'PEN',
            availability: inStock(v) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' }))
        }))
      ]
    };
    $('#jsonld').textContent = JSON.stringify(data);
  }

  /* ------------------------------------------------------------------ render all */
  function renderAll() {
    setupHero(); renderFilters(); renderGrid(); renderFooter(); renderWaFloat(); renderJsonLd();
    if ($('#drawer').classList.contains('open') && state.view === 'cart') renderDrawer();
    updateBadge();
  }

  let refreshing = null;
  async function refresh() {
    if (refreshing) return refreshing;
    refreshing = (async () => {
      try { await load(); renderAll(); } catch (e) { console.warn('refresh failed', e); }
      finally { refreshing = null; }
    })();
    return refreshing;
  }

  function subscribeLive() {
    const sb = SC.client(); if (!sb || !sb.channel) return;
    let t;
    const ping = () => { clearTimeout(t); t = setTimeout(refresh, 400); };
    sb.channel('store-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, ping)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'product_variants' }, ping)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'store_settings' }, ping)
      .subscribe();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }

  /* ------------------------------------------------------------------ bridge for San Carlos AI (js/ai.js)
     The assistant can only touch the visitor's own cart through these calls; every one is validated
     against the live catalog and stock here, and placing an order still requires the checkout form. */
  window.SCStore = {
    ready: () => state.loaded,
    cart: () => state.cart.map(x => ({ variant_id: x.v, quantity: x.q })),
    variant(id) {
      const v = state.variants.get(id);
      return v ? { id: v.id, product: v.product.name, slug: v.product.slug, label: v.label, price: v.price, stock: v.stock, image: imgUrl(v.product) } : null;
    },
    add: (variantId, qty) => addToCart(variantId, Math.max(1, Math.min(99, parseInt(qty, 10) || 1))),
    setQuantity(variantId, qty) {
      const v = state.variants.get(variantId);
      if (!v) return { ok: false };
      const q = Math.max(0, Math.min(99, v.stock, parseInt(qty, 10) || 0));
      state.cart = state.cart.filter(x => x.v !== variantId);
      if (q > 0) state.cart.push({ v: variantId, q });
      saveCart(); updateBadge(true);
      if ($('#drawer').classList.contains('open') && state.view === 'cart') renderDrawer();
      return { ok: true, quantity: q };
    },
    open(view) {
      if (view === 'checkout' && !state.cart.length) view = 'cart';
      openDrawer(view === 'checkout' ? 'checkout' : 'cart');
    },
    // WhatsApp link with the number configured in the panel (null when there is none)
    whatsapp(text) { const s = state.settings || {}; return SC.waLink(s.whatsapp_number, text); },
    money
  };

  let booted = false;
  async function boot() {
    if (!booted) {
      booted = true;
      bindHero(); bindGrid(); bindDrawer(); updateBadge();
      addEventListener('scroll', updateWaVisibility, { passive: true });
      addEventListener('resize', updateWaVisibility);
      setTimeout(() => { introDone = true; updateWaVisibility(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 2200);
      // in-page links added by the store (and the footer) scroll with Lenis too
      document.addEventListener('click', e => {
        const a = e.target.closest('a[href^="#"]');
        if (!a || a.dataset.bound) return;
        const el = document.getElementById(a.getAttribute('href').slice(1));
        if (!el) return;
        e.preventDefault(); scrollToEl(el);
      });
    }
    skeletonGrid();
    $('#heroPrice').classList.add('loading');
    try {
      await load();
      renderAll();
      const notes = reconcileCart();
      if (notes.length) toast(notes[0], { ms: 5000 });
      if (location.hash.startsWith('#p-')) {
        const el = document.getElementById(location.hash.slice(1));
        if (el) setTimeout(() => { scrollToEl(el); el.classList.add('flash'); }, 600);
      }
      subscribeLive();
    } catch (e) {
      console.error(e);
      $('#heroPrice').textContent = 'S/ —';
      $('#heroPrice').classList.remove('loading');
      $('#heroAdd').disabled = true;
      errorGrid(SC.errorMessage(e));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
