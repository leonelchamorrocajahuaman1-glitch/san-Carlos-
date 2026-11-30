// San Carlos AI — chat widget. Talks only to the Edge Function `san-carlos-ai` (the model and its API key
// live on the server). Cart changes go through window.SCStore (js/store.js), which validates them.
(function () {
  'use strict';
  const SC = window.SC, cfg = window.SC_CONFIG || {};
  if (!SC || !cfg.supabaseUrl) return;
  const FN = cfg.supabaseUrl.replace(/\/$/, '') + '/functions/v1/san-carlos-ai';
  const K_SESSION = 'sc-ai-session', K_LOG = 'sc-ai-log';
  const $ = (s, r = document) => r.querySelector(s);
  const esc = SC.esc;

  const ICON_AI = '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><circle cx="14" cy="17" r="10.5" fill="currentColor" opacity=".14"/><circle cx="14" cy="17" r="10.5" stroke="currentColor" stroke-width="2"/><circle cx="10.5" cy="14.5" r="1.6" fill="currentColor"/><circle cx="16.5" cy="20.5" r="1.6" fill="currentColor"/><circle cx="11.5" cy="21" r="1.2" fill="currentColor"/><circle cx="17" cy="13.5" r="1.2" fill="currentColor"/><path d="M25 2.5l1.3 3.2 3.2 1.3-3.2 1.3L25 11.5l-1.3-3.2-3.2-1.3 3.2-1.3z" fill="#C8873A"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13M12 5l7 7-7 7"/></svg>';
  const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  const ICON_NEW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';

  const state = { conf: null, open: false, busy: false, session: null, log: [] };

  function safeGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (_) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  async function call(body) {
    const res = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    let data = {};
    try { data = await res.json(); } catch (_) {}
    return { ok: res.ok, status: res.status, data };
  }

  // Minimal, safe formatting: escape first, then **bold**, "- " lists and paragraphs.
  function format(text) {
    const lines = esc(text).split(/\n/);
    let html = '', list = false;
    for (const raw of lines) {
      const line = raw.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      if (/^\s*[-•]\s+/.test(line)) { if (!list) { html += '<ul>'; list = true; } html += '<li>' + line.replace(/^\s*[-•]\s+/, '') + '</li>'; continue; }
      if (list) { html += '</ul>'; list = false; }
      if (line.trim()) html += '<p>' + line + '</p>';
    }
    if (list) html += '</ul>';
    return html;
  }

  /* ---------------------------------------------------------------- DOM */
  function build() {
    const fab = document.createElement('div');
    fab.className = 'ai-fab'; fab.id = 'aiFab';
    fab.innerHTML = `<button type="button" class="ai-fab-btn" id="aiFabBtn" aria-label="Abrir ${esc(state.conf.name)}, asistente con inteligencia artificial" aria-controls="aiPanel" aria-expanded="false">${ICON_AI}</button>
      <span class="ai-fab-tip" aria-hidden="true">Pregúntale a ${esc(state.conf.name)}</span>`;
    const panel = document.createElement('section');
    panel.className = 'ai-panel'; panel.id = 'aiPanel';
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', state.conf.name); panel.setAttribute('aria-hidden', 'true');
    panel.innerHTML = `
      <header class="ai-head">
        <div class="ai-avatar">${ICON_AI}</div>
        <div class="ai-title"><strong>${esc(state.conf.name)}</strong><span>Asistente con inteligencia artificial</span></div>
        <button type="button" class="ai-icon-btn" id="aiNew" aria-label="Nueva conversación" title="Nueva conversación">${ICON_NEW}</button>
        <button type="button" class="ai-icon-btn" id="aiClose" aria-label="Cerrar chat">${ICON_X}</button>
      </header>
      <div class="ai-body" id="aiBody" data-lenis-prevent aria-live="polite"></div>
      <div class="ai-foot">
        <form class="ai-form" id="aiForm">
          <label class="sr-only" for="aiInput">Escribe tu mensaje</label>
          <textarea id="aiInput" rows="1" maxlength="${state.conf.max_chars || 600}" placeholder="Escribe tu pregunta…" autocomplete="off"></textarea>
          <span class="ai-count" id="aiCount" hidden></span>
          <button type="submit" class="ai-send" id="aiSend" aria-label="Enviar">${ICON_SEND}</button>
        </form>
        <p class="ai-legal">Respuestas generadas por IA. Confirma tu pedido en el carrito.</p>
      </div>`;
    document.body.append(fab, panel);

    $('#aiFabBtn').addEventListener('click', () => toggle(true));
    $('#aiClose').addEventListener('click', () => toggle(false));
    $('#aiNew').addEventListener('click', resetConversation);
    $('#aiForm').addEventListener('submit', e => { e.preventDefault(); send($('#aiInput').value); });
    const input = $('#aiInput');
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input.value); } });
    input.addEventListener('input', () => {
      input.style.height = 'auto'; input.style.height = Math.min(110, input.scrollHeight) + 'px';
      const left = (state.conf.max_chars || 600) - input.value.length, c = $('#aiCount');
      c.hidden = left > 60; c.textContent = left;
    });
    $('#aiBody').addEventListener('click', onBodyClick);
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && state.open) toggle(false); });
    addEventListener('scroll', updateFab, { passive: true });
    addEventListener('resize', updateFab);
    setTimeout(() => { fabReady = true; updateFab(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 2400);
  }

  // Show the button once the opening animation ends, and never on top of the hero's own controls
  // (thumbnails / review sit in the same corner while the hero is in view).
  let fabReady = false;
  function overlaps(a, b) { return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom); }
  function updateFab() {
    const fab = $('#aiFab'); if (!fab) return;
    let show = fabReady;
    if (show && window.scrollY < innerHeight * 0.9) {
      const r = fab.getBoundingClientRect();
      const box = { left: r.left - 8, right: r.left + 64 + 8, top: r.bottom - 64 - 8, bottom: r.bottom + 8 };
      for (const sel of ['.review', '.thumbs', '#hero .price', '.stepper']) {
        const el = $(sel); if (!el) continue;
        const b = el.getBoundingClientRect();
        if (b.width && b.bottom > 0 && overlaps(box, b)) { show = false; break; }
      }
    }
    fab.classList.toggle('show', show);
  }

  function toggle(open) {
    state.open = open;
    const p = $('#aiPanel');
    p.classList.toggle('open', open); p.setAttribute('aria-hidden', String(!open));
    $('#aiFabBtn').setAttribute('aria-expanded', String(open));
    document.documentElement.classList.toggle('ai-open', open);
    if (open) {
      if (!state.log.length) greet();
      render();
      setTimeout(() => $('#aiInput').focus({ preventScroll: true }), 120);
    } else {
      $('#aiFabBtn').focus({ preventScroll: true });
    }
  }

  function greet() {
    state.log.push({ role: 'ai', text: state.conf.welcome, welcome: true });
    save();
  }
  function resetConversation() {
    state.session = uuid(); safeSet(K_SESSION, state.session);
    state.log = []; greet(); render();
    $('#aiInput').focus();
  }
  function save() { safeSet(K_LOG, { session: state.session, log: state.log.slice(-60) }); }

  /* ---------------------------------------------------------------- render */
  function render() {
    const body = $('#aiBody');
    let html = `<p class="ai-note">Conversas con una inteligencia artificial: puede equivocarse. No compartas aquí datos personales; los precios y el stock salen de la tienda en tiempo real.</p>`;
    for (const m of state.log) {
      if (m.role === 'user') { html += `<div class="ai-msg user">${format(m.text)}</div>`; continue; }
      if (m.text) html += `<div class="ai-msg ai${m.error ? ' err' : ''}">${format(m.text)}</div>`;
      if (m.cards && m.cards.length) {
        html += `<div class="ai-cards">${m.cards.map(c => {
          const inCart = window.SCStore && window.SCStore.cart().some(x => x.variant_id === c.variant_id);
          return `<div class="ai-card"><img src="${esc(c.image_url || 'assets/products/lata-san-carlos.webp')}" alt="" loading="lazy">
            <div><b>${esc(c.product)}</b><span class="meta">${esc(c.presentation)} · <span class="ai-price">${esc(c.price)}</span></span>${c.reason ? `<div class="why">${esc(c.reason)}</div>` : ''}</div>
            <button type="button" class="ai-add${inCart ? ' is-added' : ''}" data-add="${esc(c.variant_id)}"${c.available ? '' : ' disabled'}>${c.available ? (inCart ? 'En carrito ✓' : 'Agregar') : 'Agotado'}</button></div>`;
        }).join('')}</div>`;
      }
      for (const a of m.actions || []) {
        if (a.type === 'whatsapp' && /^https:\/\/wa\.me\//.test(a.url || '')) html += `<a class="ai-action ai-act-wa" href="${esc(a.url)}" target="_blank" rel="noopener">${SC.waIcon}${esc(a.label || 'Escribir por WhatsApp')}</a>`;
        if (a.type === 'cart') html += `<button type="button" class="ai-action ai-act-cart" data-open="cart">🛒 ${esc(a.product)} ${esc(a.presentation)} × ${a.quantity} · Ver carrito</button>`;
        if (a.type === 'open_checkout') html += `<button type="button" class="ai-action ai-act-link" data-open="checkout">Abrir el formulario de compra</button>`;
      }
    }
    const onlyWelcome = state.log.length === 1 && state.log[0].welcome;
    if (onlyWelcome) html += `<div class="ai-chip-row">${(state.conf.suggestions || []).map(s => `<button type="button" class="ai-chip" data-say="${esc(s)}">${esc(s)}</button>`).join('')}
      ${state.conf.whatsapp_available ? '<button type="button" class="ai-chip" data-human>Hablar con una persona</button>' : ''}</div>`;
    if (state.busy) html += '<div class="ai-typing" aria-label="Escribiendo"><i></i><i></i><i></i></div>';
    body.innerHTML = html;
    body.scrollTop = body.scrollHeight;
    $('#aiSend').disabled = state.busy;
  }

  function onBodyClick(e) {
    const say = e.target.closest('[data-say]'); if (say) return send(say.dataset.say);
    if (e.target.closest('[data-human]')) {
      const url = window.SCStore && window.SCStore.whatsapp('Hola, San Carlos Cookies. Vengo del asistente San Carlos AI y quisiera hablar con una persona.');
      if (url) window.open(url, '_blank', 'noopener');
      return;
    }
    const add = e.target.closest('[data-add]');
    if (add && !add.disabled && window.SCStore) {
      if (window.SCStore.add(add.dataset.add, 1)) { add.classList.add('is-added'); add.textContent = 'En carrito ✓'; }
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open && window.SCStore) { toggle(false); window.SCStore.open(open.dataset.open); }
  }

  /* ---------------------------------------------------------------- conversation */
  function applyActions(actions) {
    const S = window.SCStore; if (!S) return;
    let openView = null;
    for (const a of actions || []) {
      if (a.type === 'cart') S.setQuantity(a.variant_id, a.quantity);
      if (a.type === 'show_cart') openView = 'cart';
      if (a.type === 'open_checkout') openView = 'checkout';
    }
    if (openView) setTimeout(() => { toggle(false); S.open(openView); }, 900);
  }

  async function send(text) {
    text = String(text || '').trim();
    if (!text || state.busy) return;
    const input = $('#aiInput'); input.value = ''; input.style.height = 'auto'; $('#aiCount').hidden = true;
    state.log.push({ role: 'user', text }); state.busy = true; save(); render();
    let r;
    try {
      r = await call({ action: 'chat', session_id: state.session, message: text, cart: window.SCStore ? window.SCStore.cart() : [] });
    } catch (_) {
      r = { ok: false, data: { message: 'No hay conexión. Revisa tu internet e inténtalo otra vez.' } };
    }
    state.busy = false;
    if (r.ok && r.data.reply) {
      state.log.push({ role: 'ai', text: r.data.reply, cards: r.data.cards || [], actions: (r.data.actions || []).filter(a => a.type === 'whatsapp' || a.type === 'cart' || a.type === 'open_checkout') });
      applyActions(r.data.actions);
    } else {
      state.log.push({ role: 'ai', error: true, text: r.data.message || 'No pude responder en este momento. Inténtalo de nuevo.', actions: r.data.actions || [] });
      if (r.data.error === 'not_configured' || r.data.error === 'disabled') { $('#aiFab').remove(); }
    }
    save(); render();
    input.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------------- public hook (conversion tracking) */
  window.SCAI = {
    orderPlaced(code) {
      if (!state.session || state.log.length < 2) return;
      call({ action: 'order_placed', session_id: state.session, order_code: code }).catch(() => {});
    }
  };

  /* ---------------------------------------------------------------- boot */
  async function boot() {
    let r;
    try { r = await call({ action: 'config' }); } catch (_) { return; }
    if (!r.ok || !r.data.enabled || !r.data.ready) return; // no key or switched off: no button at all
    state.conf = r.data;
    const saved = safeGet(K_LOG);
    state.session = safeGet(K_SESSION) || uuid();
    safeSet(K_SESSION, state.session);
    state.log = saved && saved.session === state.session && Array.isArray(saved.log) ? saved.log : [];
    build();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
