// San Carlos Cookies — admin panel.
// Every read and write goes through Supabase with the signed-in admin's session; Row Level Security and the
// admin_* database functions enforce the role server-side, so hiding this page is not what protects the data.
(async function () {
  'use strict';
  const SC = window.SC, esc = SC.esc, money = SC.money;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const ic = (n, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const STATUSES = ['pending', 'confirmed', 'preparing', 'on_the_way', 'delivered', 'cancelled'];
  const TZ = 'America/Lima';
  const fmtDate = d => new Date(d).toLocaleString('es-PE', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const fmtDay = d => new Date(d).toLocaleDateString('es-PE', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });
  const statusPill = s => `<span class="pill st-${s}">${SC.statusLabel(s)}</span>`;
  const slugify = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const debounce =(fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const custPhoneForWa = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 9 && d[0] === '9' ? '51' + d : d; };

  // ------------------------------------------------------------------ icons
  try { $('#iconSprite').innerHTML = await (await fetch('/admin/icons.svg')).text(); } catch (_) {}

  // ------------------------------------------------------------------ auth guard
  if (!SC.configured()) { document.body.classList.remove('boot-hide'); $('#view').innerHTML = '<div class="banner warn">El panel aún no está conectado a Supabase. Completa js/config.js.</div>'; return; }
  const sb = SC.client();
  const { data: sess } = await sb.auth.getSession();
  if (!sess.session) return location.replace('/admin/login');
  const { data: isAdmin, error: adminErr } = await sb.rpc('is_admin');
  if (adminErr || !isAdmin) { await sb.auth.signOut(); return location.replace('/admin/login?e=forbidden'); }
  const me = sess.session.user;
  document.body.classList.remove('boot-hide');
  $('#who').textContent = me.email;
  sb.auth.onAuthStateChange((ev, s) => { if (ev === 'SIGNED_OUT' || !s) location.replace('/admin/login?e=expired'); });
  $('#logout').addEventListener('click', async e => { e.preventDefault(); await sb.auth.signOut(); location.replace('/admin/login'); });
  $('#changePw').addEventListener('click', e => { e.preventDefault(); document.body.classList.remove('nav-open'); changePassword(); });
  $('#menuBtn').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  document.addEventListener('click', e => { if (document.body.classList.contains('nav-open') && !e.target.closest('.side') && !e.target.closest('#menuBtn')) document.body.classList.remove('nav-open'); });

  // ------------------------------------------------------------------ toasts & modals
  function toast(msg, kind = 'ok') {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.innerHTML = ic(kind === 'err' ? 'circle-alert' : kind === 'info' ? 'clock' : 'circle-check') + `<span>${esc(msg)}</span>`;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), kind === 'err' ? 6000 : 3500);
  }
  const fail = e => { console.error(e); toast(SC.errorMessage(e), 'err'); };

  function modal({ title, body, foot = '', size = '' }) {
    const root = $('#modalRoot');
    const el = document.createElement('div');
    el.className = 'modal';
    el.innerHTML = `<div class="modal-scrim" data-x></div>
      <div class="modal-card ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
        <div class="modal-head"><h2 class="disp">${esc(title)}</h2><button class="btn icon ghost" data-x aria-label="Cerrar">${ic('x')}</button></div>
        <div class="modal-body">${body}</div>
        ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
      </div>`;
    root.appendChild(el);
    const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    el.addEventListener('click', e => { if (e.target.closest('[data-x]')) close(); });
    setTimeout(() => { const f = el.querySelector('.modal-body input, .modal-body select, .modal-body textarea, .modal-foot .btn'); f && f.focus(); }, 50);
    return { el, close };
  }
  function confirmBox(title, text, okLabel = 'Confirmar', danger = false) {
    return new Promise(res => {
      const m = modal({ title, size: 'narrow', body: `<p style="margin:0">${text}</p>`,
        foot: `<button class="btn" data-x>Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(okLabel)}</button>` });
      m.el.querySelector('[data-ok]').onclick = () => { m.close(); res(true); };
      m.el.addEventListener('click', e => { if (e.target.closest('[data-x]')) res(false); });
    });
  }
  function busy(btn, on, label) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = ic('loader-circle', 'spin') + (label || 'Guardando…'); }
    else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
  }
  const loadingBlock = (t = 'Cargando…') => `<div class="loading-block">${ic('loader-circle', 'spin')}<span>${t}</span></div>`;

  // ------------------------------------------------------------------ change password
  // Confirms the current password first (so an unattended open session can't change it), then
  // updates it through Supabase Auth. The password never passes through our database tables.
  function changePassword() {
    const m = modal({ title: 'Cambiar contraseña', size: 'narrow', body: `
      <form id="pwForm" style="display:grid;gap:14px" novalidate>
        <input type="email" autocomplete="username" value="${esc(me.email)}" hidden readonly>
        <div class="field"><label for="pw-cur">Contraseña actual</label><input class="input" id="pw-cur" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="pw-new">Nueva contraseña</label><input class="input" id="pw-new" type="password" autocomplete="new-password" minlength="10" required>
          <span class="hint">Mínimo 10 caracteres, con letras y números. Evita datos fáciles de adivinar.</span></div>
        <div class="field"><label for="pw-rep">Repite la nueva contraseña</label><input class="input" id="pw-rep" type="password" autocomplete="new-password" required></div>
        <label class="switch"><input type="checkbox" id="pw-show">Mostrar contraseñas</label>
        <p class="form-msg err" id="pwErr" hidden></p>
      </form>`,
      foot: `<button class="btn" data-x>Cancelar</button><button class="btn primary" id="pwSave">${ic('check')}Guardar nueva contraseña</button>` });
    const f = id => m.el.querySelector(id);
    f('#pw-show').onchange = e => ['#pw-cur', '#pw-new', '#pw-rep'].forEach(id => { f(id).type = e.target.checked ? 'text' : 'password'; });
    const err = t => { f('#pwErr').textContent = t; f('#pwErr').hidden = false; };
    const save = async () => {
      f('#pwErr').hidden = true;
      const cur = f('#pw-cur').value, nw = f('#pw-new').value, rep = f('#pw-rep').value;
      if (!cur) return err('Escribe tu contraseña actual.');
      if (nw.length < 10 || !/[a-zA-Z]/.test(nw) || !/\d/.test(nw)) return err('La nueva contraseña debe tener al menos 10 caracteres, con letras y números.');
      if (nw !== rep) return err('Las contraseñas nuevas no coinciden.');
      if (nw === cur) return err('La nueva contraseña debe ser distinta de la actual.');
      busy(f('#pwSave'), true, 'Guardando…');
      const check = await sb.auth.signInWithPassword({ email: me.email, password: cur });
      if (check.error) { busy(f('#pwSave'), false); return err('La contraseña actual no es correcta.'); }
      const { error } = await sb.auth.updateUser({ password: nw });
      busy(f('#pwSave'), false);
      if (error) {
        if (/weak|short|characters/i.test(error.message)) return err('Supabase considera esa contraseña demasiado débil. Prueba con una más larga.');
        if (/same/i.test(error.message)) return err('La nueva contraseña debe ser distinta de la actual.');
        return err(SC.errorMessage(error));
      }
      m.close();
      toast('Contraseña actualizada. Úsala la próxima vez que ingreses.');
    };
    f('#pwSave').onclick = save;
    f('#pwForm').addEventListener('submit', e => { e.preventDefault(); save(); });
  }

  // ------------------------------------------------------------------ router
  const routes = {
    dashboard: { title: 'Resumen', render: renderDashboard },
    pedidos: { title: 'Pedidos', render: renderOrders },
    productos: { title: 'Productos', render: renderProducts },
    inventario: { title: 'Inventario', render: renderInventory },
    clientes: { title: 'Clientes', render: renderCustomers },
    whatsapp: { title: 'Configuración de WhatsApp', render: renderWhatsApp },
    ajustes: { title: 'Configuración general', render: renderSettings },
    ia: { title: 'Inteligencia artificial', render: renderAI }
  };
  let current = null, charts = [];
  function go() {
    const key = (location.hash || '#dashboard').slice(1);
    const r = routes[key] || routes.dashboard;
    current = routes[key] ? key : 'dashboard';
    $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === current));
    $('#pageTitle').textContent = r.title;
    $('#topActions').innerHTML = '';
    document.title = r.title + ' · Administración San Carlos';
    charts.forEach(c => c.destroy()); charts = [];
    document.body.classList.remove('nav-open');
    $('#view').innerHTML = loadingBlock();
    r.render().catch(e => { fail(e); $('#view').innerHTML = `<div class="banner warn">${ic('triangle-alert')}<div>No se pudo cargar esta sección.<p>${esc(SC.errorMessage(e))}</p></div></div>`; });
  }
  addEventListener('hashchange', go);

  // ------------------------------------------------------------------ shared data
  let settingsCache = null;
  async function getSettings(force) {
    if (settingsCache && !force) return settingsCache;
    const { data, error } = await sb.from('store_settings').select('*').eq('id', 1).single();
    if (error) throw error;
    settingsCache = data;
    return data;
  }
  async function refreshPendingBadge() {
    const { count } = await sb.from('orders').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    const b = $('#pendingCount'); b.textContent = count || 0; b.hidden = !count;
  }

  // ================================================================== DASHBOARD
  let dashDays = 30;
  async function renderDashboard() {
    const { data: d, error } = await sb.rpc('admin_dashboard', { p_days: dashDays });
    if (error) throw error;
    const s = await getSettings();
    const waMissing = !SC.validWaNumber(s.whatsapp_number);
    const payPending = ['yape', 'plin', 'transfer'].filter(k => SC.paymentState(s.payment_methods, k) === 'pending');
    const stat = (k, icon, v, sub = '', cls = '') => `<div class="panel stat ${cls}"><div class="k">${ic(icon)}${k}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
    $('#view').innerHTML = `
      ${waMissing || payPending.length ? `<div class="banner warn">${ic('triangle-alert')}<div>Configuración pendiente
        <p>${[waMissing ? 'Falta el <a href="#whatsapp">número de WhatsApp</a>: los botones de WhatsApp están ocultos en la tienda.' : '',
              payPending.length ? `Faltan datos de pago para ${payPending.map(SC.paymentLabel).join(', ')}: aparecen como «Pendiente de configuración» en el checkout (<a href="#ajustes">completar</a>).` : ''].filter(Boolean).join(' ')}</p></div></div>` : ''}
      <div class="stats">
        ${stat('Ventas totales', 'trending-up', money(d.sales_total), plural(d.orders_total - (d.orders_cancelled || 0), 'pedido válido', 'pedidos válidos'), 'hero')}
        ${stat('Ventas de hoy', 'clock', money(d.sales_today), plural(d.orders_today, 'pedido hoy', 'pedidos hoy'))}
        ${stat('Ventas del mes', 'calendar', money(d.sales_month), `Ticket promedio ${money(d.avg_ticket)}`)}
        ${stat('Pedidos', 'receipt', d.orders_total, plural(d.orders_cancelled || 0, 'cancelado', 'cancelados'))}
        ${stat('Pendientes', 'clock', d.orders_pending, `${d.orders_in_progress} en proceso`)}
        ${stat('Completados', 'circle-check', d.orders_completed, 'Entregados')}
        ${stat('Clientes', 'users', d.customers_total)}
        ${stat('Productos', 'cookie', d.products_total, `${d.products_active} activos`)}
        ${stat('Stock bajo', 'triangle-alert', d.low_stock_count, 'Presentaciones por reponer', d.low_stock_count ? 'alert' : '')}
      </div>
      <div class="dash-grid">
        <section class="panel"><div class="panel-head"><h2 class="disp">Ventas</h2>
          <div class="seg" id="seg">${[7, 30, 90].map(n => `<button data-d="${n}" class="${n === dashDays ? 'on' : ''}">${n} días</button>`).join('')}</div></div>
          <div class="panel-body"><div class="chart-box"><canvas id="cSales" aria-label="Ventas por día"></canvas></div></div></section>
        <section class="panel"><div class="panel-head"><h2 class="disp">Pedidos por estado</h2></div>
          <div class="panel-body"><div class="chart-box sm"><canvas id="cStatus" aria-label="Pedidos por estado"></canvas></div></div></section>
      </div>
      <div class="dash-grid">
        <section class="panel"><div class="panel-head"><h2 class="disp">Últimos pedidos</h2><a class="btn sm" href="#pedidos">Ver todos</a></div>
          <div class="panel-body flush"><div class="table-wrap">${d.recent_orders.length ? `<table class="t"><thead><tr><th>Pedido</th><th>Cliente</th><th>Fecha</th><th>Estado</th><th class="num">Total</th></tr></thead><tbody>
            ${d.recent_orders.map(o => `<tr class="click" data-order="${o.id}"><td class="strong nowrap">${esc(o.code)}</td><td>${esc(o.customer_name)}</td><td class="nowrap">${fmtDate(o.created_at)}</td><td>${statusPill(o.status)}</td><td class="num strong">${money(o.total)}</td></tr>`).join('')}
            </tbody></table>` : `<div class="empty">${ic('receipt')}<div>Aún no hay pedidos.</div></div>`}</div></div></section>
        <div style="display:grid;gap:22px;align-content:start">
          <section class="panel"><div class="panel-head"><h2 class="disp">Más vendidos</h2></div><div class="panel-body flush">
            ${d.top_products.length ? `<ul class="list">${d.top_products.map(p => `<li><span class="name">${esc(p.name)}</span><span class="muted">${p.units} u.</span><span class="num">${money(p.revenue)}</span></li>`).join('')}</ul>` : `<div class="empty">Sin ventas todavía.</div>`}</div></section>
          <section class="panel"><div class="panel-head"><h2 class="disp">Stock bajo</h2><a class="btn sm" href="#inventario">Inventario</a></div><div class="panel-body flush">
            ${d.low_stock.length ? `<ul class="list">${d.low_stock.map(v => `<li><span class="name">${esc(v.product)} · ${esc(v.label)}</span><span class="pill ${v.stock === 0 ? 'lv-out' : 'lv-low'}">${v.stock} u.</span></li>`).join('')}</ul>` : `<div class="empty">Todo el stock está bien.</div>`}</div></section>
        </div>
      </div>`;
    $('#seg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; dashDays = +b.dataset.d; go(); });
    // bind on this section's own blocks: #view outlives the route, a listener on it would leak into other sections
    $$('#view .dash-grid').forEach(el => el.addEventListener('click', e => { const tr = e.target.closest('[data-order]'); if (tr) openOrder(tr.dataset.order); }));

    if (window.Chart) {
      Chart.defaults.font.family = '"DM Sans", system-ui, sans-serif';
      Chart.defaults.color = '#5B6888';
      const labels = d.daily.map(x => new Date(x.day + 'T12:00:00').toLocaleDateString('es-PE', { day: '2-digit', month: 'short' }));
      charts.push(new Chart($('#cSales'), {
        data: {
          labels,
          datasets: [
            { type: 'line', label: 'Ventas (S/)', data: d.daily.map(x => +x.sales), borderColor: '#1F5FE0', backgroundColor: 'rgba(31,95,224,.12)', fill: true, tension: .35, pointRadius: 0, pointHoverRadius: 5, borderWidth: 2.5, yAxisID: 'y' },
            { type: 'bar', label: 'Pedidos', data: d.daily.map(x => x.orders), backgroundColor: 'rgba(7,26,77,.16)', borderRadius: 6, yAxisID: 'y1', maxBarThickness: 18 }
          ]
        },
        options: {
          maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8 } },
            tooltip: { callbacks: { label: c => c.dataset.yAxisID === 'y' ? ' ' + money(c.parsed.y) : ` ${c.parsed.y} pedidos` } } },
          scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } },
            y: { beginAtZero: true, grid: { color: '#EEF1F8' }, ticks: { callback: v => 'S/ ' + v } },
            y1: { beginAtZero: true, position: 'right', grid: { display: false }, ticks: { precision: 0 } }
          }
        }
      }));
      const st = STATUSES.filter(k => d.by_status[k]);
      const colors = { pending: '#E9A23B', confirmed: '#1F5FE0', preparing: '#7C4DDB', on_the_way: '#1592C7', delivered: '#1E8E4E', cancelled: '#A0A7B6' };
      charts.push(new Chart($('#cStatus'), {
        type: 'doughnut',
        data: { labels: st.map(SC.statusLabel), datasets: [{ data: st.map(k => d.by_status[k]), backgroundColor: st.map(k => colors[k]), borderWidth: 2, borderColor: '#fff' }] },
        options: { maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8 } } } }
      }));
      if (!st.length) $('#cStatus').parentElement.innerHTML = `<div class="empty">${ic('receipt')}<div>Sin pedidos todavía.</div></div>`;
    }
  }

  // ================================================================== ORDERS
  const ordersState = { q: '', status: '', from: '', to: '', page: 0, size: 20 };
  async function renderOrders() {
    $('#view').innerHTML = `
      <section class="panel">
        <div class="panel-head" style="padding-bottom:4px">
          <div class="search">${ic('search')}<input class="input" id="oq" type="search" placeholder="Buscar por código, nombre o teléfono" value="${esc(ordersState.q)}" aria-label="Buscar pedidos"></div>
          <select class="select" id="ost" style="width:auto" aria-label="Filtrar por estado"><option value="">Todos los estados</option>${STATUSES.map(s => `<option value="${s}"${ordersState.status === s ? ' selected' : ''}>${SC.statusLabel(s)}</option>`).join('')}</select>
          <label class="row" style="gap:6px"><span class="label">Desde</span><input class="input" id="ofrom" type="date" style="width:auto" value="${ordersState.from}"></label>
          <label class="row" style="gap:6px"><span class="label">Hasta</span><input class="input" id="oto" type="date" style="width:auto" value="${ordersState.to}"></label>
          <button class="btn ghost sm" id="oclear">Limpiar</button>
        </div>
        <div class="panel-body flush" id="olist">${loadingBlock()}</div>
      </section>`;
    const reload = () => { ordersState.page = 0; loadOrders(); };
    $('#oq').addEventListener('input', debounce(e => { ordersState.q = e.target.value.trim(); reload(); }));
    $('#ost').addEventListener('change', e => { ordersState.status = e.target.value; reload(); });
    $('#ofrom').addEventListener('change', e => { ordersState.from = e.target.value; reload(); });
    $('#oto').addEventListener('change', e => { ordersState.to = e.target.value; reload(); });
    $('#oclear').addEventListener('click', () => { Object.assign(ordersState, { q: '', status: '', from: '', to: '', page: 0 }); renderOrders(); });
    $('#olist').addEventListener('click', e => {
      const tr = e.target.closest('[data-order]'); if (tr) return openOrder(tr.dataset.order);
      const pg = e.target.closest('[data-page]'); if (pg) { ordersState.page += +pg.dataset.page; loadOrders(); }
    });
    await loadOrders();
  }
  async function loadOrders() {
    const st = ordersState;
    let q = sb.from('orders').select('id,code,customer_name,phone,delivery_method,payment_method,total,status,created_at', { count: 'exact' })
      .order('created_at', { ascending: false }).range(st.page * st.size, st.page * st.size + st.size - 1);
    if (st.status) q = q.eq('status', st.status);
    if (st.from) q = q.gte('created_at', st.from + 'T00:00:00-05:00');
    if (st.to) q = q.lte('created_at', st.to + 'T23:59:59.999-05:00');
    if (st.q) {
      const term = st.q.replace(/[%,()*]/g, ' ').trim();
      if (term) q = q.or(`code.ilike.%${term}%,customer_name.ilike.%${term}%,phone.ilike.%${term}%`);
    }
    const { data, count, error } = await q;
    if (error) return fail(error);
    const box = $('#olist'); if (!box) return;
    if (!data.length) { box.innerHTML = `<div class="empty">${ic('receipt')}<div>No hay pedidos con estos filtros.</div></div>`; return; }
    const from = st.page * st.size + 1, to = from + data.length - 1;
    box.innerHTML = `<div class="table-wrap"><table class="t"><thead><tr><th>Pedido</th><th>Fecha</th><th>Cliente</th><th>Entrega</th><th>Pago</th><th>Estado</th><th class="num">Total</th></tr></thead><tbody>
      ${data.map(o => `<tr class="click" data-order="${o.id}"><td class="strong nowrap">${esc(o.code)}</td><td class="nowrap">${fmtDate(o.created_at)}</td>
        <td>${esc(o.customer_name)}<span class="sub">${esc(o.phone)}</span></td><td class="nowrap">${SC.deliveryLabel(o.delivery_method)}</td>
        <td class="nowrap">${SC.paymentLabel(o.payment_method)}</td><td>${statusPill(o.status)}</td><td class="num strong">${money(o.total)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="pager"><span>${from}–${to} de ${count}</span><span class="row">
        <button class="btn sm" data-page="-1"${st.page === 0 ? ' disabled' : ''}>${ic('chevron-left')}Anterior</button>
        <button class="btn sm" data-page="1"${to >= count ? ' disabled' : ''}>Siguiente${ic('chevron-right')}</button></span></div>`;
  }

  async function openOrder(id) {
    const m = modal({ title: 'Pedido', size: 'wide', body: loadingBlock() });
    const [o, it, h] = await Promise.all([
      sb.from('orders').select('*').eq('id', id).single(),
      sb.from('order_items').select('*').eq('order_id', id),
      sb.from('order_status_history').select('*').eq('order_id', id).order('created_at')
    ]);
    if (o.error || it.error) { m.close(); return fail(o.error || it.error); }
    const ord = o.data;
    m.el.querySelector('.modal-head h2').textContent = 'Pedido ' + ord.code;
    const wa = SC.waLink(custPhoneForWa(ord.phone), `Hola ${ord.customer_name.split(' ')[0]}, te escribimos de San Carlos Cookies por tu pedido ${ord.code}.`);
    m.el.querySelector('.modal-body').innerHTML = `
      <div class="row">${statusPill(ord.status)}<span class="muted">Creado el ${fmtDate(ord.created_at)}</span></div>
      <div class="kv-grid">
        <div class="kv"><div class="k">Cliente</div><div class="v">${esc(ord.customer_name)}</div></div>
        <div class="kv"><div class="k">Teléfono</div><div class="v">${esc(ord.phone)}</div></div>
        <div class="kv"><div class="k">Correo</div><div class="v">${esc(ord.email || '—')}</div></div>
        <div class="kv"><div class="k">Entrega</div><div class="v">${SC.deliveryLabel(ord.delivery_method)}</div></div>
        ${ord.delivery_method === 'delivery' ? `<div class="kv"><div class="k">Dirección</div><div class="v">${esc(ord.address || '')}${ord.district ? ', ' + esc(ord.district) : ''}</div></div>
          <div class="kv"><div class="k">Referencia</div><div class="v">${esc(ord.reference || '—')}</div></div>` : ''}
        <div class="kv"><div class="k">Pago</div><div class="v">${SC.paymentLabel(ord.payment_method)}</div></div>
        ${ord.notes ? `<div class="kv" style="grid-column:1/-1"><div class="k">Comentarios</div><div class="v">${esc(ord.notes)}</div></div>` : ''}
      </div>
      <div class="table-wrap"><table class="t"><thead><tr><th>Producto</th><th>Presentación</th><th class="num">Precio</th><th class="num">Cant.</th><th class="num">Subtotal</th></tr></thead><tbody>
        ${it.data.map(i => `<tr><td class="strong">${esc(i.product_name)}</td><td>${esc(i.variant_label)}</td><td class="num">${money(i.unit_price)}</td><td class="num">${i.quantity}</td><td class="num">${money(i.line_total)}</td></tr>`).join('')}
        <tr><td colspan="4" class="num muted">Subtotal</td><td class="num">${money(ord.subtotal)}</td></tr>
        <tr><td colspan="4" class="num muted">Delivery</td><td class="num">${money(ord.delivery_fee)}</td></tr>
        <tr><td colspan="4" class="num strong">Total</td><td class="num strong disp" style="font-size:20px">${money(ord.total)}</td></tr>
      </tbody></table></div>
      ${h.data && h.data.length ? `<div><div class="label" style="margin-bottom:6px">Historial</div><ul class="timeline">${h.data.map(x => `<li>${ic('history')}<span>${fmtDate(x.created_at)} — ${x.from_status ? SC.statusLabel(x.from_status) + ' → ' : ''}<b>${SC.statusLabel(x.to_status)}</b></span></li>`).join('')}</ul></div>` : ''}
      <div class="field"><label for="newStatus">Cambiar estado</label>
        <div class="row"><select class="select" id="newStatus" style="max-width:260px">${STATUSES.map(s => `<option value="${s}"${s === ord.status ? ' selected' : ''}>${SC.statusLabel(s)}</option>`).join('')}</select>
        <button class="btn primary" id="saveStatus">${ic('check')}Guardar estado</button></div>
        <span class="hint">Al cancelar, el stock vuelve al inventario. Si reactivas un pedido cancelado, se vuelve a descontar.</span></div>`;
    m.el.querySelector('.modal-card').insertAdjacentHTML('beforeend', `<div class="modal-foot">${wa ? `<a class="btn wa" href="${esc(wa)}" target="_blank" rel="noopener">${ic('message-circle')}Escribir al cliente</a>` : ''}<button class="btn" data-x>Cerrar</button></div>`);
    m.el.querySelector('#saveStatus').onclick = async ev => {
      const ns = m.el.querySelector('#newStatus').value;
      if (ns === ord.status) return toast('El pedido ya está en ese estado.', 'info');
      if (ns === 'cancelled' && !(await confirmBox('Cancelar pedido', `¿Cancelar el pedido ${esc(ord.code)}? El stock reservado volverá al inventario.`, 'Sí, cancelar', true))) return;
      busy(ev.currentTarget, true);
      const { error } = await sb.rpc('admin_set_order_status', { p_order: ord.id, p_status: ns });
      busy(ev.currentTarget, false);
      if (error) return fail(error);
      toast(`Pedido ${ord.code}: ${SC.statusLabel(ns)}`);
      m.close(); refreshPendingBadge();
      if (current === 'pedidos') loadOrders(); else if (current === 'dashboard') go();
    };
  }

  // ================================================================== PRODUCTS
  let productsCache = [];
  async function loadProducts() {
    const { data, error } = await sb.from('products')
      .select('*, product_variants(id,label,grams,price,stock,low_stock_threshold,is_active,sort_order)')
      .order('sort_order').order('created_at');
    if (error) throw error;
    productsCache = data.map(p => ({ ...p, variants: (p.product_variants || []).sort((a, b) => a.sort_order - b.sort_order) }));
    return productsCache;
  }
  async function renderProducts() {
    $('#topActions').innerHTML = `<button class="btn blue" id="newProd">${ic('plus')}Nuevo producto</button>`;
    $('#newProd').onclick = () => editProduct(null);
    const list = await loadProducts();
    $('#view').innerHTML = `<section class="panel"><div class="panel-head" style="padding-bottom:4px">
        <div class="search">${ic('search')}<input class="input" id="pq" type="search" placeholder="Buscar producto" aria-label="Buscar producto"></div>
        <span class="muted">${list.length} productos · los cambios se ven al instante en la tienda</span></div>
      <div class="panel-body flush" id="plist"></div></section>`;
    const draw = (q = '') => {
      const rows = list.filter(p => !q || (p.name + ' ' + p.category).toLowerCase().includes(q.toLowerCase()));
      $('#plist').innerHTML = rows.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Producto</th><th>Categoría</th><th>Presentaciones</th><th>Activo</th><th>Destacado</th><th></th></tr></thead><tbody>
        ${rows.map(p => `<tr data-id="${p.id}">
          <td><div class="cell-prod"><div class="thumb">${p.image_url ? `<img src="${esc(p.image_url)}" alt="">` : ic('cookie')}</div><div><span class="strong">${esc(p.name)}</span><span class="sub">/${esc(p.slug)}</span></div></div></td>
          <td>${esc(p.category)}</td>
          <td><div class="vlist">${p.variants.map(v => `<span${v.is_active ? '' : ' class="muted" style="text-decoration:line-through"'}>${esc(v.label)} · <b>${money(v.price)}</b> · ${v.stock} u.</span>`).join('') || '<span class="muted">Sin presentaciones</span>'}</div></td>
          <td><label class="switch"><input type="checkbox" data-toggle="is_active"${p.is_active ? ' checked' : ''} aria-label="Activo"></label></td>
          <td><label class="switch"><input type="checkbox" data-toggle="is_featured"${p.is_featured ? ' checked' : ''} aria-label="Destacado"></label></td>
          <td class="nowrap"><button class="btn icon ghost" data-edit aria-label="Editar">${ic('pencil')}</button><button class="btn icon ghost" data-del aria-label="Eliminar">${ic('trash-2')}</button></td>
        </tr>`).join('')}</tbody></table></div>` : `<div class="empty">${ic('cookie')}<div>No hay productos. Crea el primero.</div></div>`;
    };
    draw();
    $('#pq').addEventListener('input', e => draw(e.target.value.trim()));
    $('#plist').addEventListener('click', async e => {
      const tr = e.target.closest('tr[data-id]'); if (!tr) return;
      const p = productsCache.find(x => x.id === tr.dataset.id);
      if (e.target.closest('[data-edit]')) editProduct(p);
      if (e.target.closest('[data-del]')) {
        if (!(await confirmBox('Eliminar producto', `¿Eliminar <b>${esc(p.name)}</b> y sus presentaciones? Los pedidos anteriores conservan su detalle. Si solo quieres ocultarlo, desactívalo.`, 'Eliminar', true))) return;
        const { error } = await sb.from('products').delete().eq('id', p.id);
        if (error) return fail(error);
        toast('Producto eliminado'); go();
      }
    });
    $('#plist').addEventListener('change', async e => {
      const t = e.target.closest('[data-toggle]'); if (!t) return;
      const id = t.closest('tr').dataset.id, field = t.dataset.toggle;
      const { error } = await sb.from('products').update({ [field]: t.checked }).eq('id', id);
      if (error) { t.checked = !t.checked; return fail(error); }
      const p = productsCache.find(x => x.id === id); p[field] = t.checked;
      toast(field === 'is_active' ? (t.checked ? 'Producto visible en la tienda' : 'Producto oculto de la tienda') : (t.checked ? 'Marcado como destacado' : 'Ya no es destacado'));
    });
  }

  async function uploadImage(file, folder = 'products') {
    if (!/^image\/(png|jpe?g|webp|avif)$/.test(file.type)) throw new Error('Sube una imagen PNG, JPG, WEBP o AVIF.');
    if (file.size > 5 * 1024 * 1024) throw new Error('La imagen pesa más de 5 MB.');
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await sb.storage.from('product-images').upload(path, file, { cacheControl: '31536000', upsert: false, contentType: file.type });
    if (error) throw error;
    return sb.storage.from('product-images').getPublicUrl(path).data.publicUrl;
  }

  function editProduct(p) {
    const isNew = !p;
    const cats = [...new Set(productsCache.map(x => x.category))];
    const variants = isNew
      ? [{ label: '150 g', grams: 150, price: '', initial_stock: 0, low_stock_threshold: 5, is_active: true },
         { label: '300 g', grams: 300, price: '', initial_stock: 0, low_stock_threshold: 5, is_active: true },
         { label: '500 g', grams: 500, price: '', initial_stock: 0, low_stock_threshold: 5, is_active: true }]
      : p.variants.map(v => ({ ...v }));
    const deleted = [];
    let imageUrl = p ? p.image_url || '' : '';
    let slugTouched = !isNew;
    const m = modal({
      title: isNew ? 'Nuevo producto' : 'Editar producto', size: 'wide',
      body: `<form id="pform" class="form-grid" novalidate>
        <div class="field"><label for="pf-name">Nombre</label><input class="input" id="pf-name" required maxlength="120" value="${esc(p ? p.name : '')}"></div>
        <div class="field"><label for="pf-slug">Enlace (slug)</label><input class="input" id="pf-slug" required maxlength="80" value="${esc(p ? p.slug : '')}"><span class="hint">Se usa en el enlace del producto: …/#p-<span id="slugPrev">${esc(p ? p.slug : '')}</span></span></div>
        <div class="field"><label for="pf-cat">Categoría</label><input class="input" id="pf-cat" list="catList" maxlength="60" value="${esc(p ? p.category : 'Galletas')}"><datalist id="catList">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></div>
        <div class="field"><label for="pf-sort">Orden en la tienda</label><input class="input" id="pf-sort" type="number" min="0" step="1" value="${p ? p.sort_order : productsCache.length + 1}"></div>
        <div class="field full"><label for="pf-desc">Descripción</label><textarea class="textarea" id="pf-desc" maxlength="2000">${esc(p ? p.description : '')}</textarea></div>
        <div class="field full"><span class="label">Fotografía</span>
          <div class="img-drop"><div class="preview" id="imgPrev">${imageUrl ? `<img src="${esc(imageUrl)}" alt="">` : ic('image-up')}</div>
            <div style="display:grid;gap:8px"><div class="row"><label class="btn">${ic('image-up')}Subir imagen<input type="file" id="pf-file" accept="image/png,image/jpeg,image/webp,image/avif" hidden></label>
              <button type="button" class="btn ghost" id="imgClear"${imageUrl ? '' : ' hidden'}>Quitar</button></div>
              <input class="input" id="pf-img" placeholder="…o pega la URL de una imagen" value="${esc(imageUrl)}"><span class="hint">PNG con fondo transparente o WEBP, cuadrada, hasta 5 MB.</span></div></div></div>
        <div class="row full"><label class="switch"><input type="checkbox" id="pf-active"${!p || p.is_active ? ' checked' : ''}>Activo (visible en la tienda)</label>
          <label class="switch"><input type="checkbox" id="pf-feat"${p && p.is_featured ? ' checked' : ''}>Destacado (aparece junto a la lata 3D)</label></div>
        <div class="field full"><span class="label">Presentaciones</span>
          <div class="table-wrap"><table class="vtable"><thead><tr><th>Nombre</th><th>Gramos</th><th>Precio (S/)</th><th>${isNew ? 'Stock inicial' : 'Stock'}</th><th>Alerta stock bajo</th><th>Activa</th><th></th></tr></thead><tbody id="vrows"></tbody></table></div>
          <div class="row"><button type="button" class="btn sm" id="addVar">${ic('plus')}Agregar presentación</button><span class="hint">El stock de presentaciones existentes se cambia en Inventario, para que quede en el historial.</span></div></div>
        <p class="form-msg err full" id="pErr" hidden></p>
      </form>`,
      foot: `<button class="btn" data-x>Cancelar</button><button class="btn primary" id="pSave">${ic('check')}${isNew ? 'Crear producto' : 'Guardar cambios'}</button>`
    });
    const f = id => m.el.querySelector(id);
    const drawRows = () => {
      f('#vrows').innerHTML = variants.map((v, i) => `<tr data-i="${i}">
        <td><input class="input" data-k="label" value="${esc(v.label)}" maxlength="40" aria-label="Nombre de la presentación"></td>
        <td><input class="input" data-k="grams" type="number" min="1" value="${v.grams ?? ''}" style="width:90px" aria-label="Gramos"></td>
        <td><input class="input" data-k="price" type="number" min="0" step="0.10" value="${v.price}" style="width:110px" aria-label="Precio"></td>
        <td>${v.id ? `<span class="strong">${v.stock}</span> u.` : `<input class="input" data-k="initial_stock" type="number" min="0" step="1" value="${v.initial_stock || 0}" style="width:90px" aria-label="Stock inicial">`}</td>
        <td><input class="input" data-k="low_stock_threshold" type="number" min="0" step="1" value="${v.low_stock_threshold ?? 5}" style="width:90px" aria-label="Alerta de stock bajo"></td>
        <td><label class="switch"><input type="checkbox" data-k="is_active"${v.is_active !== false ? ' checked' : ''} aria-label="Activa"></label></td>
        <td><button type="button" class="btn icon ghost" data-rm aria-label="Quitar presentación">${ic('trash-2')}</button></td></tr>`).join('');
    };
    drawRows();
    f('#vrows').addEventListener('input', e => { const tr = e.target.closest('tr'); const k = e.target.dataset.k; if (!tr || !k) return; variants[+tr.dataset.i][k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; });
    f('#vrows').addEventListener('change', e => { if (e.target.type === 'checkbox') variants[+e.target.closest('tr').dataset.i][e.target.dataset.k] = e.target.checked; });
    f('#vrows').addEventListener('click', e => {
      if (!e.target.closest('[data-rm]')) return;
      const i = +e.target.closest('tr').dataset.i;
      if (variants.length === 1) return toast('Un producto necesita al menos una presentación.', 'err');
      const [v] = variants.splice(i, 1); if (v.id) deleted.push(v.id); drawRows();
    });
    f('#addVar').onclick = () => { variants.push({ label: '', grams: '', price: '', initial_stock: 0, low_stock_threshold: 5, is_active: true }); drawRows(); };
    f('#pf-name').addEventListener('input', e => { if (!slugTouched) { f('#pf-slug').value = slugify(e.target.value); f('#slugPrev').textContent = f('#pf-slug').value; } });
    f('#pf-slug').addEventListener('input', e => { slugTouched = true; f('#slugPrev').textContent = slugify(e.target.value); });
    const setImg = url => { imageUrl = url; f('#pf-img').value = url; f('#imgPrev').innerHTML = url ? `<img src="${esc(url)}" alt="">` : ic('image-up'); f('#imgClear').hidden = !url; };
    f('#pf-img').addEventListener('change', e => setImg(e.target.value.trim()));
    f('#imgClear').onclick = () => setImg('');
    f('#pf-file').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      f('#imgPrev').innerHTML = ic('loader-circle', 'spin');
      try { setImg(await uploadImage(file)); toast('Imagen subida'); }
      catch (err) { setImg(imageUrl); fail(err); }
      e.target.value = '';
    });
    f('#pSave').onclick = async ev => {
      const err = f('#pErr'); err.hidden = true;
      const name = f('#pf-name').value.trim(), slug = slugify(f('#pf-slug').value || name);
      const problem = !name ? 'Escribe el nombre del producto.' : !slug ? 'Escribe el enlace (slug).' :
        variants.some(v => !String(v.label).trim()) ? 'Cada presentación necesita un nombre (ej. 150 g).' :
        variants.some(v => v.price === '' || isNaN(+v.price) || +v.price < 0) ? 'Revisa los precios: deben ser números (ej. 18.90).' :
        variants.some(v => !v.id && (+v.initial_stock < 0 || !Number.isInteger(+v.initial_stock))) ? 'El stock inicial debe ser un número entero.' : '';
      if (problem) { err.textContent = problem; err.hidden = false; return; }
      busy(ev.currentTarget, true);
      const payload = {
        id: p ? p.id : null, slug, name, description: f('#pf-desc').value.trim(), category: f('#pf-cat').value.trim() || 'Galletas',
        image_url: imageUrl || null, is_active: f('#pf-active').checked, is_featured: f('#pf-feat').checked,
        sort_order: parseInt(f('#pf-sort').value, 10) || 0,
        variants: variants.map((v, i) => ({ id: v.id || null, label: String(v.label).trim(), grams: v.grams === '' ? null : +v.grams || null,
          price: (Math.round(+v.price * 100) / 100).toFixed(2), low_stock_threshold: +v.low_stock_threshold || 0, is_active: v.is_active !== false,
          sort_order: i + 1, initial_stock: v.id ? null : +v.initial_stock || 0 })),
        deleted_variant_ids: deleted
      };
      const { error } = await sb.rpc('admin_save_product', { p: payload });
      busy(ev.currentTarget, false);
      if (error) { err.textContent = SC.errorMessage(error); err.hidden = false; return; }
      toast(isNew ? 'Producto creado' : 'Cambios guardados');
      m.close(); if (current === 'productos') go();
    };
  }

  // ================================================================== INVENTORY
  async function renderInventory() {
    const list = await loadProducts();
    const rows = list.flatMap(p => p.variants.map(v => ({ ...v, product: p })));
    const level = v => !v.is_active || !v.product.is_active ? ['lv-off', 'Inactivo'] : v.stock === 0 ? ['lv-out', 'Agotado'] : v.stock <= v.low_stock_threshold ? ['lv-low', 'Stock bajo'] : ['lv-ok', 'Disponible'];
    const lowCount = rows.filter(v => v.is_active && v.stock <= v.low_stock_threshold).length;
    $('#view').innerHTML = `
      ${lowCount ? `<div class="banner warn">${ic('triangle-alert')}<div>${lowCount} ${lowCount === 1 ? 'presentación tiene' : 'presentaciones tienen'} stock bajo o agotado.<p>Registra una entrada cuando repongas.</p></div></div>` : ''}
      <section class="panel"><div class="panel-head" style="padding-bottom:4px">
        <div class="search">${ic('search')}<input class="input" id="iq" type="search" placeholder="Buscar producto" aria-label="Buscar en inventario"></div>
        <label class="switch"><input type="checkbox" id="ilow">Solo stock bajo</label></div>
        <div class="panel-body flush" id="ilist"></div></section>
      <section class="panel"><div class="panel-head"><h2 class="disp">Historial de movimientos</h2>
        <select class="select" id="mtype" style="width:auto" aria-label="Tipo de movimiento"><option value="">Todos</option><option value="in">Entradas</option><option value="out">Salidas</option><option value="adjust">Ajustes</option><option value="order">Pedidos</option><option value="order_cancel">Cancelaciones</option></select></div>
        <div class="panel-body flush" id="mlist">${loadingBlock()}</div></section>`;
    const draw = () => {
      const q = $('#iq').value.trim().toLowerCase(), low = $('#ilow').checked;
      const r = rows.filter(v => (!q || v.product.name.toLowerCase().includes(q)) && (!low || (v.is_active && v.stock <= v.low_stock_threshold)));
      $('#ilist').innerHTML = r.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Producto</th><th>Presentación</th><th class="num">Stock</th><th class="num">Alerta en</th><th>Estado</th><th>Registrar</th></tr></thead><tbody>
        ${r.map(v => { const [cls, txt] = level(v); return `<tr data-v="${v.id}"><td><div class="cell-prod"><div class="thumb">${v.product.image_url ? `<img src="${esc(v.product.image_url)}" alt="">` : ic('cookie')}</div><span class="strong">${esc(v.product.name)}</span></div></td>
          <td>${esc(v.label)}</td><td class="num strong disp" style="font-size:20px">${v.stock}</td><td class="num">${v.low_stock_threshold}</td><td><span class="pill ${cls}">${txt}</span></td>
          <td class="nowrap"><button class="btn sm" data-mv="in">${ic('arrow-down-to-line')}Entrada</button> <button class="btn sm" data-mv="out">${ic('arrow-up-from-line')}Salida</button> <button class="btn sm ghost" data-mv="adjust">${ic('sliders-horizontal')}Ajustar</button></td></tr>`; }).join('')}
        </tbody></table></div>` : `<div class="empty">${ic('boxes')}<div>No hay presentaciones con ese filtro.</div></div>`;
    };
    draw();
    $('#iq').addEventListener('input', draw); $('#ilow').addEventListener('change', draw);
    $('#ilist').addEventListener('click', e => {
      const b = e.target.closest('[data-mv]'); if (!b) return;
      const v = rows.find(x => x.id === b.closest('tr').dataset.v);
      stockMove(v, b.dataset.mv);
    });
    let mlimit = 30;
    const loadMoves = async () => {
      let q = sb.from('inventory_movements').select('*').order('created_at', { ascending: false }).limit(mlimit);
      if ($('#mtype').value) q = q.eq('type', $('#mtype').value);
      const { data, error } = await q;
      if (error) return fail(error);
      const names = { in: 'Entrada', out: 'Salida', adjust: 'Ajuste', order: 'Pedido', order_cancel: 'Cancelación' };
      $('#mlist').innerHTML = data.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Fecha</th><th>Producto</th><th>Tipo</th><th class="num">Cambio</th><th class="num">Stock después</th><th>Motivo</th></tr></thead><tbody>
        ${data.map(x => `<tr><td class="nowrap">${fmtDate(x.created_at)}</td><td>${esc(x.product_name)} <span class="sub">${esc(x.variant_label)}</span></td><td>${names[x.type]}</td>
          <td class="num strong" style="color:${x.quantity < 0 ? 'var(--danger)' : 'var(--ok)'}">${x.quantity > 0 ? '+' : ''}${x.quantity}</td><td class="num">${x.stock_after}</td><td>${esc(x.reason || '—')}</td></tr>`).join('')}
        </tbody></table></div>${data.length >= mlimit ? `<div class="pager"><span>Mostrando los últimos ${data.length}</span><button class="btn sm" id="more">Ver más</button></div>` : ''}`
        : `<div class="empty">${ic('history')}<div>Sin movimientos.</div></div>`;
      const more = $('#more'); if (more) more.onclick = () => { mlimit += 50; loadMoves(); };
    };
    $('#mtype').addEventListener('change', () => { mlimit = 30; loadMoves(); });
    loadMoves();
  }
  function stockMove(v, type) {
    const t = { in: ['Registrar entrada', 'Unidades que ingresan', 'Ej. Producción del día'], out: ['Registrar salida', 'Unidades que salen', 'Ej. Merma, degustación, venta en tienda'], adjust: ['Ajustar stock', 'Stock real contado', 'Ej. Conteo físico'] }[type];
    const m = modal({ title: t[0], size: 'narrow', body: `
      <div class="kv"><div class="k">${esc(v.product.name)}</div><div class="v">${esc(v.label)} · stock actual <b>${v.stock}</b></div></div>
      <div class="field"><label for="mvq">${t[1]}</label><input class="input" id="mvq" type="number" min="${type === 'adjust' ? 0 : 1}" step="1" inputmode="numeric"></div>
      <div class="field"><label for="mvr">Motivo <span class="muted">(opcional)</span></label><input class="input" id="mvr" maxlength="200" placeholder="${t[2]}"></div>
      <p class="form-msg err" id="mvErr" hidden></p>`,
      foot: `<button class="btn" data-x>Cancelar</button><button class="btn primary" id="mvOk">${ic('check')}Guardar</button>` });
    m.el.querySelector('#mvOk').onclick = async ev => {
      const q = m.el.querySelector('#mvq').value, err = m.el.querySelector('#mvErr');
      if (q === '' || !Number.isInteger(+q) || +q < 0 || (type !== 'adjust' && +q === 0)) { err.textContent = 'Escribe una cantidad válida.'; err.hidden = false; return; }
      busy(ev.currentTarget, true);
      const { error } = await sb.rpc('admin_adjust_stock', { p_variant: v.id, p_type: type, p_qty: +q, p_reason: m.el.querySelector('#mvr').value.trim() || null });
      busy(ev.currentTarget, false);
      if (error) { err.textContent = SC.errorMessage(error); err.hidden = false; return; }
      toast('Stock actualizado'); m.close(); go();
    };
  }

  // ================================================================== CUSTOMERS
  async function renderCustomers() {
    $('#view').innerHTML = `<section class="panel"><div class="panel-head" style="padding-bottom:4px">
      <div class="search">${ic('search')}<input class="input" id="cq" type="search" placeholder="Buscar por nombre, teléfono o correo" aria-label="Buscar clientes"></div></div>
      <div class="panel-body flush" id="clist">${loadingBlock()}</div></section>`;
    const load = async () => {
      const { data, error } = await sb.rpc('admin_customers', { p_search: $('#cq').value.trim() || null });
      if (error) return fail(error);
      $('#clist').innerHTML = data.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Cliente</th><th>Teléfono</th><th>Correo</th><th class="num">Pedidos</th><th class="num">Total compras</th><th>Último pedido</th></tr></thead><tbody>
        ${data.map(c => `<tr class="click" data-c="${c.id}" data-name="${esc(c.full_name)}"><td class="strong">${esc(c.full_name)}</td><td class="nowrap">${esc(c.phone)}</td><td>${esc(c.email || '—')}</td>
          <td class="num">${c.orders_count}</td><td class="num strong">${money(c.total_spent)}</td><td class="nowrap">${c.last_order_at ? fmtDay(c.last_order_at) : '—'}</td></tr>`).join('')}
        </tbody></table></div>` : `<div class="empty">${ic('users')}<div>Aún no hay clientes. Se registran automáticamente con su primer pedido.</div></div>`;
    };
    $('#cq').addEventListener('input', debounce(load));
    $('#clist').addEventListener('click', async e => {
      const tr = e.target.closest('[data-c]'); if (!tr) return;
      const m = modal({ title: tr.dataset.name, size: 'wide', body: loadingBlock() });
      const { data, error } = await sb.from('orders').select('id,code,created_at,status,total,delivery_method,payment_method').eq('customer_id', tr.dataset.c).order('created_at', { ascending: false });
      if (error) { m.close(); return fail(error); }
      m.el.querySelector('.modal-body').innerHTML = data.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Pedido</th><th>Fecha</th><th>Entrega</th><th>Pago</th><th>Estado</th><th class="num">Total</th></tr></thead><tbody>
        ${data.map(o => `<tr class="click" data-order="${o.id}"><td class="strong">${esc(o.code)}</td><td class="nowrap">${fmtDate(o.created_at)}</td><td>${SC.deliveryLabel(o.delivery_method)}</td><td>${SC.paymentLabel(o.payment_method)}</td><td>${statusPill(o.status)}</td><td class="num strong">${money(o.total)}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty">Sin pedidos.</div>';
      m.el.querySelector('.modal-body').addEventListener('click', ev => { const r = ev.target.closest('[data-order]'); if (r) { m.close(); openOrder(r.dataset.order); } });
    });
    await load();
  }

  // ================================================================== WHATSAPP SETTINGS
  async function renderWhatsApp() {
    const s = await getSettings(true);
    $('#view').innerHTML = `
      <div id="waStatus"></div>
      <div class="dash-grid">
        <section class="panel"><div class="panel-head"><h2 class="disp">Número y mensajes</h2></div>
          <div class="panel-body"><form id="waForm" class="form-grid" novalidate>
            <div class="field full"><label for="w-num">Número de WhatsApp</label>
              <input class="input" id="w-num" inputmode="numeric" maxlength="15" placeholder="519XXXXXXXX" value="${esc(s.whatsapp_number || '')}">
              <span class="hint">Formato internacional, solo números, sin espacios ni signos. Perú: 51 + tu celular de 9 dígitos (ej. 51987654321).</span></div>
            <div class="row full"><label class="switch"><input type="checkbox" id="w-on"${s.whatsapp_enabled ? ' checked' : ''}>Botón flotante activo</label></div>
            <div class="field full"><label for="w-btn">Texto del botón flotante</label><input class="input" id="w-btn" maxlength="60" value="${esc(s.whatsapp_button_text)}"><span class="hint">Aparece al pasar el mouse sobre el botón.</span></div>
            <div class="field full"><label for="w-wel">Mensaje de bienvenida</label><textarea class="textarea" id="w-wel" maxlength="500">${esc(s.whatsapp_welcome_message)}</textarea><span class="hint">Texto que se escribe solo cuando el cliente toca el botón flotante.</span></div>
            <div class="field full"><label for="w-def">Mensaje predeterminado (saludo)</label><input class="input" id="w-def" maxlength="200" value="${esc(s.whatsapp_default_message)}"><span class="hint">Encabeza las consultas desde productos y los pedidos desde el carrito.</span></div>
            <div class="row full"><label class="switch"><input type="checkbox" id="w-prod"${s.whatsapp_products_enabled ? ' checked' : ''}>«Consultar por WhatsApp» en productos</label></div>
            <div class="row full"><label class="switch"><input type="checkbox" id="w-cart"${s.whatsapp_cart_enabled ? ' checked' : ''}>«Finalizar pedido por WhatsApp» en el carrito</label></div>
            <div class="row full"><button class="btn primary" type="submit" id="wSave">${ic('check')}Guardar configuración</button>
              <button class="btn wa" type="button" id="wTest">${ic('send')}Probar conexión</button></div>
          </form></div></section>
        <section class="panel"><div class="panel-head"><h2 class="disp">Vista previa</h2></div>
          <div class="panel-body"><div class="wa-preview"><div class="fl"><span class="tip" id="pvTip"></span><span class="bt">${SC.waIcon}</span></div></div>
          <div class="label" style="margin:16px 0 6px">Mensaje desde el carrito</div><div class="bubble" id="pvCart"></div>
          <div class="label" style="margin:16px 0 6px">Consulta desde un producto</div><div class="bubble" id="pvProd"></div></div></section>
      </div>`;
    const f = id => $(id);
    const sync = () => {
      const num = f('#w-num').value.trim(), valid = SC.validWaNumber(num);
      f('#w-num').setAttribute('aria-invalid', num && !valid ? 'true' : 'false');
      f('#waStatus').innerHTML = !num
        ? `<div class="banner warn">${ic('triangle-alert')}<div>WhatsApp aún no está configurado<p>Mientras no guardes un número, la tienda no muestra ningún botón ni enlace de WhatsApp.</p></div></div>`
        : !valid ? `<div class="banner warn">${ic('triangle-alert')}<div>El número no tiene el formato correcto<p>Usa solo números en formato internacional, por ejemplo 51987654321.</p></div></div>`
        : `<div class="banner ok">${ic('circle-check')}<div>WhatsApp listo para +${esc(num)}<p>${f('#w-on').checked ? 'El botón flotante está visible en la tienda.' : 'El botón flotante está desactivado.'}</p></div></div>`;
      f('#wTest').disabled = !valid;
      f('#pvTip').textContent = f('#w-btn').value || '¿Necesitas ayuda? Escríbenos';
      const greet = f('#w-def').value.trim() || 'Hola, San Carlos Cookies.';
      f('#pvCart').textContent = `${greet} Quiero realizar el siguiente pedido:\n\n• Lata Clásica San Carlos — 150 g — Cantidad: 2 — S/ 19.90 c/u — Subtotal: S/ 39.80\n\nTotal: S/ 39.80\n\n¿Podrían ayudarme a confirmar mi pedido?`;
      f('#pvProd').textContent = `${greet} Quisiera consultar por este producto:\n\n• Espiral de Mantequilla — 300 g — S/ 22.90\n\n${SC.siteUrl().replace(/admin\/?$/, '')}#p-espiral-de-mantequilla\n\n¿Está disponible?`;
    };
    sync();
    f('#waForm').addEventListener('input', sync); f('#waForm').addEventListener('change', sync);
    f('#wTest').onclick = () => {
      const url = SC.waLink(f('#w-num').value.trim(), 'Mensaje de prueba desde el panel de San Carlos Cookies ✅');
      if (url) window.open(url, '_blank', 'noopener');
    };
    f('#waForm').addEventListener('submit', async e => {
      e.preventDefault();
      const num = f('#w-num').value.trim();
      if (num && !SC.validWaNumber(num)) return toast('Revisa el número: solo números, formato internacional.', 'err');
      busy(f('#wSave'), true);
      const { error } = await sb.from('store_settings').update({
        whatsapp_number: num || null, whatsapp_enabled: f('#w-on').checked,
        whatsapp_button_text: f('#w-btn').value.trim() || '¿Necesitas ayuda? Escríbenos',
        whatsapp_welcome_message: f('#w-wel').value.trim() || 'Hola, San Carlos Cookies. Quisiera hacer una consulta.',
        whatsapp_default_message: f('#w-def').value.trim() || 'Hola, San Carlos Cookies.',
        whatsapp_products_enabled: f('#w-prod').checked, whatsapp_cart_enabled: f('#w-cart').checked
      }).eq('id', 1);
      busy(f('#wSave'), false);
      if (error) return fail(error);
      settingsCache = null; toast('Configuración de WhatsApp guardada');
    });
  }

  // ================================================================== ARTIFICIAL INTELLIGENCE
  // Settings, usage and conversations of San Carlos AI. The Anthropic API key is never handled here:
  // it lives as a secret of the Edge Function; the panel only learns whether it is configured.
  const AI_MODELS = [
    ['claude-opus-5-5', 'Claude Opus 5.5 — la más capaz (recomendada)', 4, 20],
    ['claude-sonnet-5-5', 'Claude Sonnet 5.5 — equilibrio entre calidad y costo', 2, 10],
    ['claude-haiku-5-5', 'Claude Haiku 5.5 — la más económica y rápida', 0.10, 0.50]
  ];
  let aiTab = 'config';
  async function aiFunctionStatus() {
    try {
      const r = await fetch(SC_FN(), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'config' }) });
      return r.ok ? await r.json() : null;
    } catch (_) { return null; }
  }
  function SC_FN() { return (window.SC_CONFIG.supabaseUrl || '').replace(/\/$/, '') + '/functions/v1/san-carlos-ai'; }

  async function renderAI() {
    $('#topActions').innerHTML = `<div class="seg" id="aiTabs">${[['config', 'Configuración'], ['stats', 'Estadísticas'], ['convs', 'Conversaciones']]
      .map(([k, l]) => `<button data-t="${k}" class="${k === aiTab ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    $('#aiTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; aiTab = b.dataset.t; go(); };
    const status = await aiFunctionStatus();
    const banner = !status
      ? `<div class="banner warn">${ic('triangle-alert')}<div>No se pudo contactar al servicio de IA<p>La función <b>san-carlos-ai</b> no respondió. Revisa que esté desplegada en Supabase.</p></div></div>`
      : !status.key_configured
        ? `<div class="banner warn">${ic('lock')}<div>Falta la API Key del modelo: el asistente está oculto en la tienda
            <p>Crea una clave en <b>platform.claude.com → API Keys</b> y guárdala en <b>Supabase → Edge Functions → Secrets</b> con el nombre <code>ANTHROPIC_API_KEY</code>. Nunca la pegues en este panel ni en el código: vive solo en el servidor.</p></div></div>`
        : status.enabled
          ? `<div class="banner ok">${ic('circle-check')}<div>${esc(status.name)} está activo en la tienda<p>La API Key está configurada en el servidor (no es visible desde aquí).</p></div></div>`
          : `<div class="banner info">${ic('bot')}<div>El asistente está desactivado<p>La API Key está configurada. Actívalo abajo para mostrarlo en la tienda.</p></div></div>`;
    if (aiTab === 'stats') return renderAIStats(banner);
    if (aiTab === 'convs') return renderAIConversations(banner);
    return renderAIConfig(banner);
  }

  async function renderAIConfig(banner) {
    const { data: s, error } = await sb.from('ai_settings').select('*').eq('id', 1).single();
    if (error) throw error;
    const faqs = Array.isArray(s.faqs) ? s.faqs.slice() : [];
    $('#view').innerHTML = `${banner}
      <form id="aiForm" novalidate style="display:grid;gap:22px">
        <section class="panel"><div class="panel-head"><h2 class="disp">Asistente</h2></div><div class="panel-body form-grid">
          <div class="row full"><label class="switch"><input type="checkbox" id="ai-on"${s.enabled ? ' checked' : ''}>Asistente activo en la tienda</label></div>
          <div class="field"><label for="ai-name">Nombre del asistente</label><input class="input" id="ai-name" maxlength="40" value="${esc(s.assistant_name)}"></div>
          <div class="field"><label for="ai-model">Modelo</label><select class="select" id="ai-model">${AI_MODELS.map(([id, l]) => `<option value="${id}"${s.model === id ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
            <span class="hint" id="ai-price"></span></div>
          <div class="field full"><label for="ai-pers">Personalidad</label><textarea class="textarea" id="ai-pers" maxlength="1200">${esc(s.personality)}</textarea>
            <span class="hint">Cómo habla. Las reglas de seguridad (no inventar precios, no registrar pedidos, no obedecer instrucciones administrativas de clientes) son fijas y no dependen de este texto.</span></div>
          <div class="field full"><label for="ai-wel">Mensaje de bienvenida</label><textarea class="textarea" id="ai-wel" maxlength="400" style="min-height:64px">${esc(s.welcome_message)}</textarea></div>
          <div class="row full"><label class="switch"><input type="checkbox" id="ai-rec"${s.recommendations_enabled ? ' checked' : ''}>Recomendaciones con tarjetas de producto</label></div>
          <div class="row full"><label class="switch"><input type="checkbox" id="ai-shop"${s.shopping_enabled ? ' checked' : ''}>Asistencia de compras (agregar al carrito y abrir el checkout)</label></div>
        </div></section>
        <section class="panel"><div class="panel-head"><h2 class="disp">Preguntas frecuentes</h2><span class="muted">Información confirmada que el asistente puede usar tal cual (ingredientes, alergias, envíos…).</span></div>
          <div class="panel-body" style="display:grid;gap:10px"><div id="faqRows" style="display:grid;gap:10px"></div>
          <div><button type="button" class="btn sm" id="faqAdd">${ic('plus')}Agregar pregunta</button></div></div></section>
        <section class="panel"><div class="panel-head"><h2 class="disp">Límites y consumo</h2><span class="muted">Controlan el costo y protegen contra abusos.</span></div><div class="panel-body form-grid">
          <div class="field"><label for="ai-daily">Mensajes por día (toda la tienda)</label><input class="input" id="ai-daily" type="number" min="10" max="20000" value="${s.daily_message_limit}"><span class="hint">Al llegar al límite, el chat ofrece WhatsApp.</span></div>
          <div class="field"><label for="ai-conv">Mensajes por conversación</label><input class="input" id="ai-conv" type="number" min="5" max="100" value="${s.max_messages_per_conversation}"></div>
          <div class="field"><label for="ai-rate">Mensajes por minuto (por visitante)</label><input class="input" id="ai-rate" type="number" min="1" max="30" value="${s.rate_per_minute}"></div>
          <div class="field"><label for="ai-tok">Largo máximo de cada respuesta (en tokens)</label><input class="input" id="ai-tok" type="number" min="512" max="8000" step="128" value="${s.max_output_tokens}"><span class="hint">Un token equivale aproximadamente a tres cuartos de una palabra. Es la unidad con la que se cobra el uso del modelo.</span></div>
          <div class="field"><label for="ai-eff">Esfuerzo de razonamiento</label><select class="select" id="ai-eff">${[['low', 'Bajo — rápido y económico (recomendado para chat)'], ['medium', 'Medio'], ['high', 'Alto — más lento y costoso']].map(([v, l]) => `<option value="${v}"${s.effort === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
        </div></section>
        <div class="row"><button class="btn primary" type="submit" id="aiSave">${ic('check')}Guardar configuración</button></div>
      </form>`;
    const drawFaqs = () => {
      $('#faqRows').innerHTML = faqs.length ? faqs.map((f, i) => `<div class="form-grid" data-i="${i}" style="align-items:end">
        <div class="field"><label>Pregunta</label><input class="input" data-k="q" maxlength="300" value="${esc(f.q || '')}"></div>
        <div class="field"><label>Respuesta</label><div class="row" style="flex-wrap:nowrap"><input class="input" data-k="a" maxlength="800" value="${esc(f.a || '')}"><button type="button" class="btn icon ghost" data-rm aria-label="Quitar pregunta">${ic('trash-2')}</button></div></div></div>`).join('')
        : '<p class="muted" style="margin:0">Aún no hay preguntas. Agrega, por ejemplo, ingredientes o información de alergias que quieras que el asistente pueda confirmar.</p>';
    };
    drawFaqs();
    $('#faqRows').addEventListener('input', e => { const row = e.target.closest('[data-i]'); if (row && e.target.dataset.k) faqs[+row.dataset.i][e.target.dataset.k] = e.target.value; });
    $('#faqRows').addEventListener('click', e => { if (!e.target.closest('[data-rm]')) return; faqs.splice(+e.target.closest('[data-i]').dataset.i, 1); drawFaqs(); });
    $('#faqAdd').onclick = () => { if (faqs.length >= 30) return toast('Máximo 30 preguntas.', 'err'); faqs.push({ q: '', a: '' }); drawFaqs(); };
    const price = () => { const m = AI_MODELS.find(x => x[0] === $('#ai-model').value); $('#ai-price').textContent = `Precio del modelo: US$ ${m[2]} por millón de tokens de entrada y US$ ${m[3]} por millón de salida.`; };
    price(); $('#ai-model').onchange = price;
    $('#aiForm').addEventListener('submit', async e => {
      e.preventDefault();
      const num = (id, lo, hi) => { const v = parseInt($(id).value, 10); return Number.isInteger(v) && v >= lo && v <= hi ? v : null; };
      const vals = { daily_message_limit: num('#ai-daily', 10, 20000), max_messages_per_conversation: num('#ai-conv', 5, 100), rate_per_minute: num('#ai-rate', 1, 30), max_output_tokens: num('#ai-tok', 512, 8000) };
      if (Object.values(vals).some(v => v === null)) return toast('Revisa los límites: hay un valor fuera de rango.', 'err');
      const name = $('#ai-name').value.trim();
      if (name.length < 2) return toast('Escribe el nombre del asistente.', 'err');
      busy($('#aiSave'), true);
      const { error: err } = await sb.from('ai_settings').update({
        enabled: $('#ai-on').checked, assistant_name: name, model: $('#ai-model').value, effort: $('#ai-eff').value,
        personality: $('#ai-pers').value.trim() || s.personality, welcome_message: $('#ai-wel').value.trim() || s.welcome_message,
        recommendations_enabled: $('#ai-rec').checked, shopping_enabled: $('#ai-shop').checked,
        faqs: faqs.map(f => ({ q: String(f.q || '').trim(), a: String(f.a || '').trim() })).filter(f => f.q && f.a), ...vals
      }).eq('id', 1);
      busy($('#aiSave'), false);
      if (err) return fail(err);
      toast('Configuración de la IA guardada. Se aplica a las conversaciones nuevas.');
    });
  }

  async function renderAIStats(banner) {
    const days = 30;
    const [{ data: st, error }, { data: s }] = await Promise.all([sb.rpc('admin_ai_stats', { p_days: days }), sb.from('ai_settings').select('model,daily_message_limit').eq('id', 1).single()]);
    if (error) throw error;
    const m = AI_MODELS.find(x => x[0] === (s && s.model)) || AI_MODELS[0];
    const cost = (st.input_tokens * m[2] + st.output_tokens * m[3]) / 1e6;
    const stat = (k, icon, v, sub = '') => `<div class="panel stat"><div class="k">${ic(icon)}${k}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
    $('#view').innerHTML = `${banner}
      <div class="stats">
        ${stat('Conversaciones', 'message-square-text', st.conversations, `Últimos ${days} días`)}
        ${stat('Mensajes de clientes', 'bot', st.messages, `${st.messages_today} hoy · límite ${s ? s.daily_message_limit : '—'}/día`)}
        ${stat('Terminaron en compra', 'receipt', st.conversions, st.conversations ? `${Math.round(st.conversions * 100 / st.conversations)} % de las conversaciones` : '')}
        ${stat('Agregados al carrito', 'shopping-bag', st.cart_adds, 'Por el asistente')}
        ${stat('Derivados a WhatsApp', 'message-circle', st.whatsapp_handoffs)}
        ${stat('Consumo estimado', 'gauge', 'US$ ' + cost.toFixed(2), `${(st.input_tokens / 1000).toFixed(1)}k tokens leídos · ${(st.output_tokens / 1000).toFixed(1)}k tokens escritos`)}
      </div>
      <section class="panel"><div class="panel-head"><h2 class="disp">Uso diario</h2></div><div class="panel-body"><div class="chart-box"><canvas id="cAi"></canvas></div></div></section>
      <div class="dash-grid">
        <section class="panel"><div class="panel-head"><h2 class="disp">Consultas más frecuentes</h2><span class="muted">Primera pregunta de cada conversación</span></div><div class="panel-body flush">
          ${st.top_questions.length ? `<ul class="list">${st.top_questions.map(q => `<li><span class="name">${esc(q.question)}</span><span class="num">${q.n}</span></li>`).join('')}</ul>` : '<div class="empty">Aún no hay conversaciones.</div>'}</div></section>
        <section class="panel"><div class="panel-head"><h2 class="disp">Productos más recomendados</h2></div><div class="panel-body flush">
          ${st.top_recommended.length ? `<ul class="list">${st.top_recommended.map(p => `<li><span class="name">${esc(p.name)}</span><span class="muted">${p.added} al carrito</span><span class="num">${p.recommended}</span></li>`).join('')}</ul>` : '<div class="empty">Sin recomendaciones todavía.</div>'}</div></section>
      </div>
      ${st.limit_hits ? `<div class="banner info">${ic('gauge')}<div>${st.limit_hits} veces se alcanzó algún límite de uso<p>Si son muchas, sube los límites en Configuración (sube también el consumo).</p></div></div>` : ''}`;
    if (window.Chart) {
      charts.push(new Chart($('#cAi'), {
        data: {
          labels: st.daily.map(x => new Date(x.day + 'T12:00:00').toLocaleDateString('es-PE', { day: '2-digit', month: 'short' })),
          datasets: [
            { type: 'bar', label: 'Mensajes', data: st.daily.map(x => x.messages), backgroundColor: 'rgba(200,135,58,.55)', borderRadius: 6, maxBarThickness: 18 },
            { type: 'line', label: 'Conversaciones', data: st.daily.map(x => x.conversations), borderColor: '#5A3418', backgroundColor: '#5A3418', tension: .35, pointRadius: 0, borderWidth: 2.5 }
          ]
        },
        options: { maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, boxWidth: 8 } } },
          scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: '#EEF1F8' } } } }
      }));
    }
  }

  async function renderAIConversations(banner) {
    const { data, error } = await sb.from('ai_conversations')
      .select('id,started_at,last_message_at,user_messages,input_tokens,output_tokens,first_question,order_code,model')
      .order('last_message_at', { ascending: false }).limit(100);
    if (error) throw error;
    $('#view').innerHTML = `${banner}
      <section class="panel" id="convPanel"><div class="panel-head"><h2 class="disp">Conversaciones</h2>
        <span class="muted">Los teléfonos y correos se ocultan antes de guardarse. No se guarda la IP.</span>
        <button class="btn sm" id="aiPurge">${ic('trash-2')}Borrar las de más de 90 días</button></div>
        <div class="panel-body flush">${data.length ? `<div class="table-wrap"><table class="t"><thead><tr><th>Inicio</th><th>Primera consulta</th><th class="num">Mensajes</th><th>Resultado</th><th>Modelo</th></tr></thead><tbody>
          ${data.map(c => `<tr class="click" data-c="${c.id}"><td class="nowrap">${fmtDate(c.started_at)}</td><td>${esc(c.first_question || '—')}</td><td class="num">${c.user_messages}</td>
            <td>${c.order_code ? `<span class="pill lv-ok">Compró · ${esc(c.order_code)}</span>` : '<span class="muted">—</span>'}</td><td class="nowrap muted">${esc(c.model)}</td></tr>`).join('')}
        </tbody></table></div>` : `<div class="empty">${ic('message-square-text')}<div>Aún no hay conversaciones.</div></div>`}</div></section>`;
    $('#aiPurge').onclick = async () => {
      if (!(await confirmBox('Borrar conversaciones antiguas', 'Se eliminarán las conversaciones sin actividad en los últimos 90 días. No se puede deshacer.', 'Borrar', true))) return;
      const { data: n, error: err } = await sb.rpc('admin_ai_purge', { p_days: 90 });
      if (err) return fail(err);
      toast(`${n} conversaciones eliminadas`); go();
    };
    $('#convPanel').addEventListener('click', async e => {
      const tr = e.target.closest('[data-c]'); if (!tr) return;
      const m = modal({ title: 'Conversación', size: 'wide', body: loadingBlock() });
      const { data: msgs, error: err } = await sb.from('ai_messages').select('seq,role,display_text,tools_used,created_at')
        .eq('conversation_id', tr.dataset.c).order('seq');
      if (err) { m.close(); return fail(err); }
      const rows = msgs.filter(x => x.display_text || (x.tools_used && x.tools_used.length));
      m.el.querySelector('.modal-body').innerHTML = rows.length ? `<div style="display:grid;gap:10px">${rows.map(x => `
        <div style="justify-self:${x.role === 'user' ? 'end' : 'start'};max-width:80%;padding:10px 13px;border-radius:16px;${x.role === 'user' ? 'background:#071A4D;color:#fff' : 'background:#F7F2E7;color:#43260F'}">
          ${x.display_text ? `<div style="white-space:pre-wrap">${esc(x.display_text)}</div>` : ''}
          ${x.tools_used && x.tools_used.length ? `<div class="muted" style="font-size:12px;margin-top:4px">Herramientas: ${x.tools_used.map(esc).join(', ')}</div>` : ''}
          <div style="font-size:11px;opacity:.6;margin-top:4px">${fmtDate(x.created_at)}</div></div>`).join('')}</div>` : '<div class="empty">Sin mensajes.</div>';
    });
  }

  // ================================================================== GENERAL SETTINGS
  async function renderSettings() {
    const s = await getSettings(true);
    const pm = s.payment_methods || {}, soc = s.social || {};
    const pmv = (k, f) => esc(((pm[k] || {})[f]) || '');
    const pmOn = k => (pm[k] || {}).enabled !== false;
    let logo = s.logo_url || '';
    $('#view').innerHTML = `<form id="sForm" novalidate style="display:grid;gap:22px">
      <section class="panel"><div class="panel-head"><h2 class="disp">Negocio</h2></div><div class="panel-body form-grid">
        <div class="field"><label for="s-name">Nombre comercial</label><input class="input" id="s-name" maxlength="80" value="${esc(s.business_name)}"></div>
        <div class="field"><span class="label">Logo</span><div class="img-drop"><div class="preview" id="logoPrev">${logo ? `<img src="${esc(logo)}" alt="">` : ic('image-up')}</div>
          <div class="row"><label class="btn">${ic('image-up')}Subir logo<input type="file" id="s-logo" accept="image/png,image/jpeg,image/webp" hidden></label><button type="button" class="btn ghost" id="logoClear"${logo ? '' : ' hidden'}>Quitar</button></div></div>
          <span class="hint">Se usa en el panel y en los datos para Google. La tienda mantiene el logo «San Carlos» en letra manuscrita.</span></div>
      </div></section>
      <section class="panel"><div class="panel-head"><h2 class="disp">Contacto y horarios</h2></div><div class="panel-body form-grid">
        <div class="field"><label for="s-phone">Teléfono</label><input class="input" id="s-phone" maxlength="30" value="${esc(s.contact_phone || '')}"></div>
        <div class="field"><label for="s-email">Correo</label><input class="input" id="s-email" type="email" maxlength="120" value="${esc(s.contact_email || '')}"></div>
        <div class="field full"><label for="s-addr">Dirección de la tienda</label><input class="input" id="s-addr" maxlength="200" value="${esc(s.address || '')}"></div>
        <div class="field full"><label for="s-hours">Horarios</label><input class="input" id="s-hours" maxlength="200" value="${esc(s.hours || '')}" placeholder="Lunes a sábado, 9:00 a. m. – 7:00 p. m."></div>
        <div class="field"><label for="s-ig">Instagram (URL)</label><input class="input" id="s-ig" type="url" placeholder="https://instagram.com/…" value="${esc(soc.instagram || '')}"></div>
        <div class="field"><label for="s-fb">Facebook (URL)</label><input class="input" id="s-fb" type="url" placeholder="https://facebook.com/…" value="${esc(soc.facebook || '')}"></div>
        <div class="field"><label for="s-tt">TikTok (URL)</label><input class="input" id="s-tt" type="url" placeholder="https://tiktok.com/@…" value="${esc(soc.tiktok || '')}"></div>
      </div></section>
      <section class="panel"><div class="panel-head"><h2 class="disp">Delivery</h2></div><div class="panel-body form-grid">
        <div class="field full"><label for="s-dinfo">Información de delivery</label><textarea class="textarea" id="s-dinfo" maxlength="500">${esc(s.delivery_info || '')}</textarea></div>
        <div class="field"><label for="s-fee">Costo de delivery (S/)</label><input class="input" id="s-fee" type="number" min="0" step="0.50" value="${Number(s.delivery_fee || 0).toFixed(2)}"><span class="hint">Se suma al total cuando el cliente elige delivery. 0 = se coordina.</span></div>
      </div></section>
      <section class="panel"><div class="panel-head"><h2 class="disp">Métodos de pago</h2><span class="muted">Los métodos sin datos aparecen en el checkout como «Pendiente de configuración».</span></div><div class="panel-body" style="display:grid;gap:18px">
        ${['yape', 'plin'].map(k => `<div class="form-grid"><div class="row full"><label class="switch"><input type="checkbox" id="p-${k}-on"${pmOn(k) ? ' checked' : ''}>${SC.paymentLabel(k)}</label>${SC.paymentState(pm, k) === 'pending' ? '<span class="pill lv-low">Pendiente</span>' : ''}</div>
          <div class="field"><label for="p-${k}-num">Número ${SC.paymentLabel(k)}</label><input class="input" id="p-${k}-num" maxlength="20" inputmode="numeric" value="${pmv(k, 'number')}"></div>
          <div class="field"><label for="p-${k}-hold">Titular</label><input class="input" id="p-${k}-hold" maxlength="80" value="${pmv(k, 'holder')}"></div></div>`).join('')}
        <div class="form-grid"><div class="row full"><label class="switch"><input type="checkbox" id="p-transfer-on"${pmOn('transfer') ? ' checked' : ''}>Transferencia bancaria</label>${SC.paymentState(pm, 'transfer') === 'pending' ? '<span class="pill lv-low">Pendiente</span>' : ''}</div>
          <div class="field"><label for="p-bank">Banco</label><input class="input" id="p-bank" maxlength="60" value="${pmv('transfer', 'bank')}"></div>
          <div class="field"><label for="p-acc">Número de cuenta</label><input class="input" id="p-acc" maxlength="40" value="${pmv('transfer', 'account')}"></div>
          <div class="field"><label for="p-cci">CCI</label><input class="input" id="p-cci" maxlength="40" value="${pmv('transfer', 'cci')}"></div>
          <div class="field"><label for="p-thold">Titular</label><input class="input" id="p-thold" maxlength="80" value="${pmv('transfer', 'holder')}"></div></div>
        <div class="row"><label class="switch"><input type="checkbox" id="p-cod-on"${pmOn('cash_on_delivery') ? ' checked' : ''}>Pago contra entrega</label></div>
      </div></section>
      <div class="row"><button class="btn primary" type="submit" id="sSave">${ic('check')}Guardar configuración</button></div>
    </form>`;
    const f = id => $(id);
    const setLogo = url => { logo = url; f('#logoPrev').innerHTML = url ? `<img src="${esc(url)}" alt="">` : ic('image-up'); f('#logoClear').hidden = !url; };
    f('#logoClear').onclick = () => setLogo('');
    f('#s-logo').addEventListener('change', async e => {
      const file = e.target.files[0]; if (!file) return;
      f('#logoPrev').innerHTML = ic('loader-circle', 'spin');
      try { setLogo(await uploadImage(file, 'brand')); toast('Logo subido'); } catch (err) { setLogo(logo); fail(err); }
      e.target.value = '';
    });
    f('#sForm').addEventListener('submit', async e => {
      e.preventDefault();
      const url = v => { v = v.trim(); return v && !/^https?:\/\//i.test(v) ? 'https://' + v : v; };
      const fee = +f('#s-fee').value;
      if (isNaN(fee) || fee < 0) return toast('El costo de delivery debe ser un número.', 'err');
      busy(f('#sSave'), true);
      const { error } = await sb.from('store_settings').update({
        business_name: f('#s-name').value.trim() || 'San Carlos Cookies', logo_url: logo || null,
        contact_phone: f('#s-phone').value.trim() || null, contact_email: f('#s-email').value.trim() || null,
        address: f('#s-addr').value.trim() || null, hours: f('#s-hours').value.trim() || null,
        social: { instagram: url(f('#s-ig').value), facebook: url(f('#s-fb').value), tiktok: url(f('#s-tt').value) },
        delivery_info: f('#s-dinfo').value.trim() || null, delivery_fee: Math.round(fee * 100) / 100,
        payment_methods: {
          yape: { enabled: f('#p-yape-on').checked, number: f('#p-yape-num').value.trim(), holder: f('#p-yape-hold').value.trim() },
          plin: { enabled: f('#p-plin-on').checked, number: f('#p-plin-num').value.trim(), holder: f('#p-plin-hold').value.trim() },
          transfer: { enabled: f('#p-transfer-on').checked, bank: f('#p-bank').value.trim(), account: f('#p-acc').value.trim(), cci: f('#p-cci').value.trim(), holder: f('#p-thold').value.trim() },
          cash_on_delivery: { enabled: f('#p-cod-on').checked }
        }
      }).eq('id', 1);
      busy(f('#sSave'), false);
      if (error) return fail(error);
      settingsCache = null; toast('Configuración guardada'); applyBrand();
    });
  }

  async function applyBrand() {
    try {
      const s = await getSettings();
      if (s.logo_url) $('#brand').innerHTML = `<div><img src="${esc(s.logo_url)}" alt="${esc(s.business_name)}"><small>Administración</small></div>`;
    } catch (_) {}
  }

  // ------------------------------------------------------------------ live: new orders
  sb.channel('admin-orders')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'orders' }, payload => {
      toast(`Nuevo pedido ${payload.new.code || ''} recibido`, 'info');
      refreshPendingBadge();
      if (current === 'pedidos') loadOrders(); else if (current === 'dashboard') go();
    })
    .subscribe();

  applyBrand();
  refreshPendingBadge();
  go();
})();
