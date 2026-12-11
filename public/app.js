/* Peppol invoicing — single-page UI (FR / NL). Vanilla JS, no build step. */
'use strict';
(() => {
  // ---------- state ----------
  // Installed on the home screen (PWA) → stay signed in like a mobile app; in a browser tab → session only.
  const INSTALLED = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const TOKSTORE = INSTALLED ? localStorage : sessionStorage;
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  const S = {
    token: TOKSTORE.getItem('token') || '',
    companyId: Number(localStorage.getItem('companyId')) || null,
    lang: localStorage.getItem('lang') || ((navigator.language || 'fr').startsWith('nl') ? 'nl' : 'fr'),
    meta: null, session: null, company: null,
  };
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const t = (k) => (I18N[S.lang] && I18N[S.lang][k]) || I18N.fr[k] || k;

  // ---------- safe HTML templating ----------
  const RAW = Symbol('raw');
  const raw = (s) => ({ [RAW]: String(s) });
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const render1 = (v) => (v == null || v === false ? '' : Array.isArray(v) ? v.map(render1).join('') : v[RAW] !== undefined ? v[RAW] : esc(v));
  const html = (strings, ...vals) => raw(strings.reduce((a, s, i) => a + s + (i < vals.length ? render1(vals[i]) : ''), ''));
  const mount = (tpl) => { $('#view').innerHTML = tpl[RAW]; labelTables($('#view')); };
  // lists filled later (search, filters) get their card labels too
  new MutationObserver(() => labelTables($('#view'))).observe(document.getElementById('view'), { childList: true, subtree: true });
  // Phones show each table row as a card: every cell gets its column name as a label.
  function labelTables(root) {
    $$('table', root).forEach((tb) => {
      if (tb.classList.contains('totals') || tb.classList.contains('meta') || tb.closest('.paper')) return;
      const heads = $$('thead th', tb).map((th) => th.textContent.trim());
      if (!heads.length || tb.dataset.labelled === String(tb.rows.length)) return;
      tb.dataset.labelled = String(tb.rows.length);
      tb.classList.add('mlist');
      $$('tbody tr', tb).forEach((tr) => [...tr.children].forEach((td, k) => { if (heads[k]) td.dataset.label = heads[k]; }));
    });
  }

  // ---------- formatting ----------
  const locale = () => (S.lang === 'nl' ? 'nl-BE' : 'fr-BE');
  const money = (v, l) => (v == null ? '' : new Intl.NumberFormat(l || locale(), { style: 'currency', currency: 'EUR' }).format(v));
  const date = (d, l) => (d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString(l || locale()) : '');
  const badge = (prefix, v) => html`<span class="badge b-${v}">${t(prefix + v)}</span>`;
  const msg = (m) => (m && typeof m === 'object' ? m[S.lang] || m.fr || m.en : m);
  const r2 = (x) => { const n = Number(x) || 0; const s = n < 0 ? -1 : 1; return (s * Math.round(Number((Math.abs(n) * 100).toPrecision(15)) + 1e-9)) / 100; };

  function toast(text, isErr) {
    const el = $('#toast');
    el.textContent = text;
    el.className = 'show' + (isErr ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.className = ''; }, isErr ? 6000 : 2500);
  }

  // ---------- API ----------
  async function api(method, path, body, { rawBody, text } = {}) {
    const headers = { Authorization: `Bearer ${S.token}`, 'Accept-Language': S.lang };
    if (S.companyId) headers['X-Company-Id'] = String(S.companyId);
    if (body !== undefined && !rawBody) headers['Content-Type'] = 'application/json';
    const res = await fetch('/api/v1' + path, { method, headers, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    if (res.status === 401) { logout(); throw new Error(t('login')); }
    if (text) { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.text(); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(j.error?.message || `HTTP ${res.status}`);
      e.details = j.error?.details;
      throw e;
    }
    return j;
  }
  const fail = (e) => toast(`${t('error')} : ${e.message}`, true);

  async function download(path, filename) {
    const headers = { Authorization: `Bearer ${S.token}` };
    if (S.companyId) headers['X-Company-Id'] = String(S.companyId);
    const res = await fetch('/api/v1' + path, { headers });
    if (!res.ok) return fail(new Error(`HTTP ${res.status}`));
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- shell ----------
  const NAV = [['dashboard', '#/'], ['sales', '#/sales'], ['purchases', '#/purchases'], ['customers', '#/customers'], ['products', '#/products'], ['settings', '#/settings']];
  function shell() {
    document.documentElement.lang = S.lang;
    $('#appName').textContent = t('app');
    $('#logoutBtn').textContent = t('logout');
    $$('.lang button').forEach((b) => b.classList.toggle('on', b.dataset.lang === S.lang));
    const route = location.hash || '#/';
    const nav = S.session?.platform_admin ? [...NAV, ['admin', '#/admin']] : NAV;
    $('#nav').innerHTML = S.token ? nav.map(([k, h]) => `<a href="${h}" class="${(h === '#/' ? route === '#/' || route === '' : route.startsWith(h)) ? 'active' : ''}">${esc(t(k))}</a>`).join('') : '';
    const sel = $('#companySel');
    const list = S.session?.companies || [];
    sel.style.display = S.token && list.length ? '' : 'none';
    sel.innerHTML = list.map((c) => `<option value="${c.id}" ${c.id === S.companyId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    $('#logoutBtn').style.display = S.token ? '' : 'none';
    // bottom tab bar (phones)
    const ic = {
      home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
      sales: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7M9 8h3"/>',
      purchases: '<path d="M4 7h16l-1.5 12a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
      more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    };
    const svg = (p) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
    const on = (h) => (h === '#/' ? route === '#/' || route === '' : route.startsWith(h));
    const moreOn = ['#/more', '#/customer', '#/products', '#/settings', '#/account', '#/admin'].some((h) => route.startsWith(h));
    const tab = (h, k, i, active) => `<a href="${h}" class="${active ? 'on' : ''}">${svg(ic[i])}<span>${esc(t(k))}</span></a>`;
    $('#tabbar').innerHTML = S.token && S.session ? [
      tab('#/', 'dashboard_short', 'home', on('#/')),
      tab('#/sales', 'sales', 'sales', on('#/sales') || (route.startsWith('#/doc') && !route.startsWith('#/doc/new'))),
      `<a href="#/doc/new/invoice" class="plus" aria-label="${esc(t('new_invoice'))}"><span>+</span></a>`,
      tab('#/purchases', 'purchases', 'purchases', on('#/purchases')),
      tab('#/more', 'more', 'more', moreOn),
    ].join('') : '';
    document.body.classList.toggle('signed-in', !!(S.token && S.session));
  }
  // "More" page on phones: everything that is not in the tab bar
  function viewMore() {
    const item = (h, k, sub = '') => html`<a class="more-item" href="${h}"><span>${t(k)}</span><span class="muted">${sub}</span><b>›</b></a>`;
    const list = S.session?.companies || [];
    mount(html`<h1>${t('more')}</h1>
      <div class="card more-list">
        ${item('#/customers', 'customers')}${item('#/products', 'products')}${item('#/settings', 'settings')}
        ${S.session?.user ? item('#/account', 'my_account', S.session.user.email) : ''}
        ${S.session?.platform_admin ? item('#/admin', 'admin') : ''}
      </div>
      ${list.length > 1 ? html`<div class="card"><label>${t('company')}</label><select id="mCo">${list.map((c) => html`<option value="${c.id}" ${c.id === S.companyId ? raw('selected') : ''}>${c.name}</option>`)}</select></div>` : ''}
      <div class="card"><label>${t('language')}</label><div class="seg"><button data-ml="fr" class="${S.lang === 'fr' ? 'on' : ''}">Français</button><button data-ml="nl" class="${S.lang === 'nl' ? 'on' : ''}">Nederlands</button></div></div>
      ${INSTALLED ? '' : html`<div class="card muted" style="font-size:13px">${t('install_hint')}</div>`}
      <button class="danger" id="mOut" style="width:100%">${t('logout')}</button>`);
    $('#mCo')?.addEventListener('change', (e) => { S.companyId = Number(e.target.value); localStorage.setItem('companyId', S.companyId); location.hash = '#/'; });
    $$('[data-ml]').forEach((b) => b.addEventListener('click', () => { S.lang = b.dataset.ml; localStorage.setItem('lang', S.lang); route(); }));
    $('#mOut').addEventListener('click', logout);
  }
  $$('.lang button').forEach((b) => b.addEventListener('click', () => { S.lang = b.dataset.lang; localStorage.setItem('lang', S.lang); route(); }));
  $('#companySel').addEventListener('change', (e) => { S.companyId = Number(e.target.value); localStorage.setItem('companyId', S.companyId); location.hash = '#/'; route(); });
  $('#logoutBtn').addEventListener('click', logout);
  function logout() {
    if (S.token.startsWith('ses_')) fetch('/api/v1/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${S.token}` } }).catch(() => {});
    S.token = ''; S.session = null; TOKSTORE.removeItem('token'); location.hash = '#/'; route();
  }
  const role = () => (S.session?.companies || []).find((c) => c.id === S.companyId)?.role || S.session?.role;
  const isOwner = () => ['owner', 'admin'].includes(role());

  async function loadSession() {
    if (!S.meta) S.meta = await fetch('/api/v1/meta').then((r) => r.json());
    try {
      S.session = await api('GET', '/session');
    } catch (e) { // remembered company not accessible for this user → retry without it
      if (!S.companyId) throw e;
      S.companyId = null; localStorage.removeItem('companyId');
      S.session = await api('GET', '/session');
    }
    if (S.session.role !== 'admin') S.companyId = S.session.company_id;
    if (!S.session.companies.some((c) => c.id === S.companyId)) S.companyId = S.session.companies[0]?.id || null;
    if (S.companyId) localStorage.setItem('companyId', S.companyId);
    if (S.session.user?.language && !localStorage.getItem('lang')) S.lang = S.session.user.language;
  }

  // ---------- router ----------
  async function route() {
    shell();
    if (!S.token) return viewLogin();
    try {
      if (!S.session) await loadSession();
      shell();
      if (S.session.user?.must_change_password) return viewChangePassword(true);
      const h = (location.hash || '#/').slice(1);
      const parts = h.split('/').filter(Boolean);
      if (parts[0] === 'admin') return S.session.platform_admin ? viewAdmin(parts[1] || 'overview') : mount(html`<div class="alert err">403</div>`);
      if (!S.companyId && parts[0] !== 'settings') return mount(html`<div class="card"><p>${t('no_company')}</p><a class="btn primary" href="#/settings">${t('settings')}</a></div>`);
      if (S.companyId) S.company = await api('GET', '/company');
      switch (parts[0]) {
        case undefined: return viewDashboard();
        case 'sales': return viewDocList('out');
        case 'purchases': return viewDocList('in');
        case 'doc': return parts[1] === 'new' ? newDoc(parts[2] || 'invoice') : viewDoc(Number(parts[1]));
        case 'customers': return viewCustomers();
        case 'customer': return viewCustomerForm(parts[1] === 'new' ? null : Number(parts[1]));
        case 'products': return viewProducts();
        case 'settings': return viewSettings();
        case 'account': return viewChangePassword(false);
        case 'more': return viewMore();
        default: return viewDashboard();
      }
    } catch (e) { mount(html`<div class="alert err">${e.message}</div>`); }
  }
  window.addEventListener('hashchange', route);

  // ---------- login / signup (each client has its own account) ----------
  async function postPublic(p, body) {
    const r = await fetch('/api/v1' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept-Language': S.lang }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || `HTTP ${r.status}`);
    return j;
  }
  function signedIn(res) {
    S.token = res.token; TOKSTORE.setItem('token', S.token);
    S.companyId = res.company_id || null;
    if (S.companyId) localStorage.setItem('companyId', S.companyId); else localStorage.removeItem('companyId');
    S.session = null; location.hash = '#/'; route();
  }

  async function viewLogin() {
    if (!S.meta) S.meta = await fetch('/api/v1/meta').then((r) => r.json()).catch(() => ({}));
    if (location.hash === '#/signup' && S.meta.signup_enabled) return viewSignup();
    mount(html`<div class="card login"><h1>${t('app')}</h1>
      <form id="lf">${field('email', t('email'), '', 'type="email" required autocomplete="username"')}
        <div style="margin-top:10px">${field('password', t('password'), '', 'type="password" required autocomplete="current-password"')}</div>
        <div class="toolbar" style="margin-top:14px"><button class="primary">${t('signin')}</button><span class="sp"></span>
          <a href="#" id="forgot">${t('forgot_pw')}</a>
          ${S.meta.signup_enabled ? html`<a href="#/signup">${t('create_account')}</a>` : ''}</div></form>
      <div id="forgotBox"></div>
      ${location.hash === '#/operator' ? html`<form id="af" style="margin-top:16px"><label>${t('admin_access')}</label><input id="tok" type="password" autocomplete="off" placeholder="adt_… / adm_…">
        <div style="margin-top:8px"><button>${t('signin')}</button></div></form>` : ''}</div>`);
    $('#lf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      try { signedIn(await postPublic('/auth/login', { email: f.email.value, password: f.password.value })); } catch (err) { fail(err); }
    });
    $('#af')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      S.token = $('#tok').value.trim();
      try { await loadSession(); TOKSTORE.setItem('token', S.token); route(); } catch (err) { S.token = ''; fail(err); }
    });
    $('#forgot').addEventListener('click', (e) => {
      e.preventDefault();
      $('#forgotBox').innerHTML = html`<form id="ff" class="card" style="margin-top:12px"><p class="muted">${t('forgot_help')}</p>
        ${field('email', t('email'), $('#lf').elements.email.value, 'type="email" required')}
        <div class="toolbar" style="margin-top:10px"><button class="primary">${t('send_request')}</button></div></form>`[RAW];
      $('#ff').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        try { await postPublic('/requests/password-reset', { email: ev.target.elements.email.value }); $('#forgotBox').innerHTML = html`<div class="alert ok">${t('forgot_done')}</div>`[RAW]; } catch (err) { fail(err); }
      });
    });
  }

  // ---------- platform admin panel ----------
  async function viewAdmin(tab) {
    const TABS = ['overview', 'requests', 'companies', 'users', 'tokens', 'audit'];
    if (!TABS.includes(tab)) tab = 'overview';
    const tabs = html`<h1>${t('admin')}</h1><div class="toolbar" style="margin-bottom:14px">${TABS.map((x) => html`<a class="btn ${x === tab ? 'primary' : ''}" href="#/admin/${x}">${t('adm_' + x)}</a>`)}</div>`;
    const once = (label, who, secret) => html`<div class="alert ok">${label}<br>${who ? html`<b>${who}</b> — ` : ''}<span class="mono">${secret}</span></div>`;
    const yes = (b) => (b ? '✔' : '');

    if (tab === 'overview') {
      const o = await api('GET', '/admin/overview');
      const k = (label, v, href) => html`<a class="card stat" href="${href}"><div class="l">${label}</div><div class="v">${v}</div></a>`;
      return mount(html`${tabs}<div class="grid">
        ${k(t('adm_requests_open'), o.requests_open, '#/admin/requests')}${k(t('adm_companies'), `${o.companies}${o.companies_suspended ? ` (${o.companies_suspended} ${t('adm_suspended')})` : ''}`, '#/admin/companies')}
        ${k(t('adm_users'), o.users, '#/admin/users')}${k(t('adm_admins'), o.admins, '#/admin/users')}${k(t('adm_sessions'), o.active_sessions, '#/admin/users')}
        ${k(t('adm_sent30'), o.docs_sent_30d, '#/admin/companies')}${k(t('adm_received30'), o.docs_received_30d, '#/admin/companies')}${k(t('adm_failed'), o.docs_failed, '#/admin/companies')}
        ${k(t('adm_tokens_active'), o.admin_tokens_active, '#/admin/tokens')}</div>
        <div class="card"><b>${t('connector')}</b><table><tbody>${o.by_adapter.map((a) => html`<tr><td>${a.adapter}</td><td>${a.n}</td></tr>`)}</tbody></table></div>`);
    }

    if (tab === 'requests') {
      const st = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || 'open';
      const rows = await api('GET', `/admin/requests${st === 'all' ? '' : `?status=${st}`}`);
      mount(html`${tabs}<div class="toolbar">${['open', 'in_progress', 'done', 'rejected', 'all'].map((s) => html`<a class="btn ${s === st ? 'primary' : ''}" href="#/admin/requests?status=${s}">${t('req_' + s)}</a>`)}</div>
        <div id="rqOut"></div>
        ${rows.length ? '' : html`<p class="muted">${t('adm_none')}</p>`}
        ${rows.map((r) => html`<div class="card"><div class="toolbar"><b>#${r.id} · ${t('req_type_' + r.type)}</b><span class="badge b-${r.status === 'done' ? 'paid' : r.status === 'rejected' ? 'rejected' : r.status === 'open' ? 'failed' : 'issued'}">${t('req_' + r.status)}</span>
            <span class="sp"></span><span class="muted">${r.created_at}</span></div>
          <p>${r.company_name ? html`<b>${r.company_name}</b> · ` : ''}${r.email || ''}</p>
          ${r.subject ? html`<p><b>${r.subject}</b></p>` : ''}<p style="white-space:pre-wrap">${r.message || ''}</p>
          <div class="toolbar"><select data-rqs="${r.id}" style="max-width:180px">${['open', 'in_progress', 'done', 'rejected'].map((s) => opt(s, t('req_' + s), r.status))}</select>
            <input data-rqn="${r.id}" value="${r.admin_note || ''}" placeholder="${t('adm_note')}" style="max-width:420px">
            <button data-rqsave="${r.id}">${t('save')}</button>
            ${r.type === 'password_reset' && r.user_id ? html`<button class="primary" data-rqpw="${r.user_id}" data-rqid="${r.id}">${t('adm_reset_pw')}</button>` : ''}</div>
          ${r.handled_by ? html`<p class="muted">${t('adm_handled_by')} ${r.handled_by} · ${r.updated_at}</p>` : ''}</div>`)}`);
      $$('[data-rqsave]').forEach((b) => b.addEventListener('click', async () => {
        const id = b.dataset.rqsave;
        try { await api('PUT', `/admin/requests/${id}`, { status: $(`[data-rqs="${id}"]`).value, admin_note: $(`[data-rqn="${id}"]`).value }); toast(t('saved')); route(); } catch (err) { fail(err); }
      }));
      $$('[data-rqpw]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm(t('adm_reset_confirm'))) return;
        try {
          const r = await api('POST', `/admin/users/${b.dataset.rqpw}/reset-password`, {});
          await api('PUT', `/admin/requests/${b.dataset.rqid}`, { status: 'in_progress', admin_note: t('adm_temp_given') });
          $('#rqOut').innerHTML = once(t('temp_pw'), r.email, r.temporary_password)[RAW];
        } catch (err) { fail(err); }
      }));
      return;
    }

    if (tab === 'companies') {
      const rows = await api('GET', '/admin/companies');
      mount(html`${tabs}<div id="coOut"></div><div class="card"><table><thead><tr><th>${t('name')}</th><th>${t('enterprise_number')}</th><th>${t('adm_users')}</th>
          <th>${t('connector')}</th><th>${t('adm_sent')}</th><th>${t('adm_received')}</th><th>${t('adm_failed')}</th><th>API</th><th>${t('adm_last_login')}</th><th></th></tr></thead><tbody>
        ${rows.map((c) => html`<tr${c.disabled ? raw(' style="opacity:.55"') : ''}><td><b>${c.name}</b>${c.disabled ? html` <span class="badge b-rejected">${t('adm_suspended')}</span>` : ''}</td>
          <td class="mono">${c.enterprise_number || ''}</td><td>${c.users}</td><td>${c.ap_provider !== 'none' ? c.ap_provider : ''} <span class="muted">${c.ap_adapter}</span></td>
          <td>${c.sent_docs}</td><td>${c.received_docs}</td><td>${c.failed_docs || ''}</td><td>${c.api_keys}</td><td class="muted">${c.last_login_at || ''}</td>
          <td style="white-space:nowrap"><button data-cokey="${c.id}" data-coname="${c.name}">${t('create_key')}</button>
            <button class="${c.disabled ? '' : 'danger'}" data-cosus="${c.id}" data-dis="${c.disabled ? '0' : '1'}">${c.disabled ? t('adm_reactivate') : t('adm_suspend')}</button>
            <button data-coopen="${c.id}">${t('open')}</button></td></tr>`)}</tbody></table></div>
        ${companyFormAdmin()}`);
      $$('[data-cokey]').forEach((b) => b.addEventListener('click', async () => {
        const name = prompt(t('adm_key_name'), 'ERP'); if (name === null) return;
        try { const k = await api('POST', `/admin/companies/${b.dataset.cokey}/api-keys`, { name }); $('#coOut').innerHTML = once(t('key_once'), b.dataset.coname, k.key)[RAW]; } catch (err) { fail(err); }
      }));
      $$('[data-cosus]').forEach((b) => b.addEventListener('click', async () => {
        if (b.dataset.dis === '1' && !confirm(t('adm_suspend_confirm'))) return;
        try { await api('PUT', `/admin/companies/${b.dataset.cosus}`, { disabled: b.dataset.dis === '1' }); route(); } catch (err) { fail(err); }
      }));
      $$('[data-coopen]').forEach((b) => b.addEventListener('click', () => { S.companyId = Number(b.dataset.coopen); localStorage.setItem('companyId', S.companyId); location.hash = '#/'; route(); }));
      bindCompanyFormAdmin();
      return;
    }

    if (tab === 'users') {
      const q = new URLSearchParams(location.hash.split('?')[1] || '').get('q') || '';
      const [rows, cos] = await Promise.all([api('GET', `/admin/users?q=${encodeURIComponent(q)}`), api('GET', '/admin/companies')]);
      const me = S.session.user?.id;
      mount(html`${tabs}<div id="usOut"></div>
        <form id="nu" class="card"><h2 style="margin-top:0">${t('adm_new_user')}</h2><div class="form">
          ${field('email', t('email'), '', 'type="email" required')}${field('name', t('your_name'), '')}
          <div><label>${t('language')}</label><select name="language">${['fr', 'nl', 'de'].map((l) => opt(l, t('lang_' + l), S.lang))}</select></div>
          <div><label>${t('company')}</label><select name="company_id"><option value="">—</option>${cos.map((c) => opt(String(c.id), c.name, ''))}</select></div>
          <div><label>${t('role')}</label><select name="role">${['owner', 'member', 'viewer'].map((r) => opt(r, t('role_' + r), 'member'))}</select></div>
          <div class="check"><input type="checkbox" name="is_platform_admin" id="npa"><label for="npa" style="margin:0">${t('adm_platform_admin')}</label></div>
        </div><div class="toolbar" style="margin-top:12px"><button class="primary">${t('add_member')}</button></div></form>
        <div class="card"><form id="uq" class="toolbar"><input name="q" value="${q}" placeholder="${t('search')}" style="max-width:300px"><button>${t('search')}</button></form>
        <table><thead><tr><th>${t('email')}</th><th>${t('name')}</th><th>${t('adm_companies')}</th><th>Admin</th><th>${t('adm_last_login')}</th><th></th></tr></thead><tbody>
        ${rows.map((u) => html`<tr${u.disabled ? raw(' style="opacity:.55"') : ''}><td>${u.email}${u.disabled ? html` <span class="badge b-rejected">${t('adm_disabled')}</span>` : ''}${u.must_change_password ? html` <span class="badge b-issued">${t('adm_temp')}</span>` : ''}</td>
          <td>${u.name || ''}</td><td>${u.memberships.map((m) => `${m.company_name} (${t('role_' + m.role)})`).join(', ')}</td><td>${yes(u.is_platform_admin)}</td><td class="muted">${u.last_login_at || ''}</td>
          <td style="white-space:nowrap">${u.id === me ? html`<span class="muted">${t('adm_you')}</span>` : html`
            <button data-upw="${u.id}">${t('adm_reset_pw')}</button>
            <button data-uses="${u.id}">${t('adm_logout_all')}</button>
            <button data-uadm="${u.id}" data-v="${u.is_platform_admin ? '0' : '1'}">${u.is_platform_admin ? t('adm_remove_admin') : t('adm_make_admin')}</button>
            <button class="${u.disabled ? '' : 'danger'}" data-udis="${u.id}" data-v="${u.disabled ? '0' : '1'}">${u.disabled ? t('adm_enable') : t('adm_disable')}</button>`}</td></tr>`)}
        </tbody></table></div>`);
      $('#uq').addEventListener('submit', (e) => { e.preventDefault(); location.hash = `#/admin/users?q=${encodeURIComponent(e.target.elements.q.value)}`; });
      $('#nu').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target.elements;
        try {
          const r = await api('POST', '/admin/users', { email: f.email.value, name: f.name.value || undefined, language: f.language.value, company_id: f.company_id.value ? Number(f.company_id.value) : undefined, role: f.role.value, is_platform_admin: f.is_platform_admin.checked });
          await route(); $('#usOut').innerHTML = once(t('temp_pw'), r.email, r.temporary_password)[RAW];
        } catch (err) { fail(err); }
      });
      const act2 = (sel, fn) => $$(sel).forEach((b) => b.addEventListener('click', async () => { try { await fn(b); } catch (err) { fail(err); } }));
      act2('[data-upw]', async (b) => { if (!confirm(t('adm_reset_confirm'))) return; const r = await api('POST', `/admin/users/${b.dataset.upw}/reset-password`, {}); await route(); $('#usOut').innerHTML = once(t('temp_pw'), r.email, r.temporary_password)[RAW]; });
      act2('[data-uses]', async (b) => { const r = await api('POST', `/admin/users/${b.dataset.uses}/revoke-sessions`, {}); toast(`${t('adm_logout_all')}: ${r.revoked}`); });
      act2('[data-uadm]', async (b) => { await api('PUT', `/admin/users/${b.dataset.uadm}`, { is_platform_admin: b.dataset.v === '1' }); route(); });
      act2('[data-udis]', async (b) => { await api('PUT', `/admin/users/${b.dataset.udis}`, { disabled: b.dataset.v === '1' }); route(); });
      return;
    }

    if (tab === 'tokens') {
      const rows = await api('GET', '/admin/tokens');
      mount(html`${tabs}<div class="card"><h2 style="margin-top:0">${t('adm_new_token')}</h2><p class="muted">${t('adm_token_help')}</p>
          <form id="nt" class="toolbar"><input name="name" placeholder="${t('name')}" required style="max-width:260px">
          <select name="expires_days" style="max-width:200px">${[['30', '30 j'], ['90', '90 j'], ['365', '1 an'], ['', t('adm_never')]].map(([v, l]) => opt(v, l, '90'))}</select>
          <button class="primary">${t('adm_generate')}</button></form><div id="ntOut"></div></div>
        <div class="card"><table><thead><tr><th>${t('name')}</th><th>Prefix</th><th>${t('adm_created_by')}</th><th>${t('adm_created')}</th><th>${t('adm_expires')}</th><th>${t('adm_last_used')}</th><th></th></tr></thead><tbody>
        ${rows.map((x) => html`<tr${x.revoked_at ? raw(' style="opacity:.55"') : ''}><td>${x.name}</td><td class="mono">${x.prefix}…</td><td>${x.created_by || ''}</td><td>${x.created_at}</td><td>${x.expires_at || t('adm_never')}</td><td>${x.last_used_at || ''}</td>
          <td>${x.revoked_at ? t('revoked') : html`<button class="danger" data-rt="${x.id}">${t('revoke')}</button>`}</td></tr>`)}</tbody></table></div>`);
      $('#nt').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target.elements;
        try {
          const r = await api('POST', '/admin/tokens', { name: f.name.value, expires_days: f.expires_days.value ? Number(f.expires_days.value) : null });
          await route(); $('#ntOut').innerHTML = once(t('key_once'), r.name, r.token)[RAW];
        } catch (err) { fail(err); }
      });
      $$('[data-rt]').forEach((b) => b.addEventListener('click', async () => { if (!confirm(t('revoke') + ' ?')) return; try { await api('DELETE', `/admin/tokens/${b.dataset.rt}`); route(); } catch (err) { fail(err); } }));
      return;
    }

    // audit
    const rows = await api('GET', '/admin/audit?limit=300');
    mount(html`${tabs}<div class="card"><table><thead><tr><th>${t('date')}</th><th>${t('adm_actor')}</th><th>${t('adm_action')}</th><th>${t('adm_target')}</th><th>${t('adm_detail')}</th></tr></thead><tbody>
      ${rows.map((a) => html`<tr><td class="muted">${a.at}</td><td>${a.actor || ''}</td><td class="mono">${a.action}</td><td>${a.target || ''}</td><td class="mono" style="font-size:12px">${a.detail || ''}</td></tr>`)}</tbody></table></div>`);
  }

  /** Onboard a client from the admin panel: company + owner account (temporary password). */
  function companyFormAdmin() {
    return html`<form id="acf" class="card"><h2 style="margin-top:0">${t('new_company')}</h2><div class="form">
      ${field('name', t('name'), '', 'required')}${field('enterprise_number', t('enterprise_number'), '', 'placeholder="0123.456.789" required')}
      ${field('street', t('street'), '', 'required')}${field('postal_code', t('postal_code'), '', 'required')}${field('city', t('city'), '', 'required')}
      <div><label>${t('language')}</label><select name="language">${['fr', 'nl', 'de'].map((l) => opt(l, t('lang_' + l), S.lang))}</select></div>
      ${field('owner_email', t('role_owner') + ' – ' + t('email'), '', 'type="email"')}${field('owner_name', t('your_name'), '')}
    </div><div class="toolbar" style="margin-top:12px"><button class="primary">${t('new_company')}</button></div></form>`;
  }
  function bindCompanyFormAdmin() {
    $('#acf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      const company = { name: f.name.value, enterprise_number: f.enterprise_number.value, vat_number: f.enterprise_number.value, street: f.street.value, postal_code: f.postal_code.value, city: f.city.value, language: f.language.value, ap_adapter: 'manual' };
      try {
        const r = await api('POST', '/companies', { company, owner: f.owner_email.value ? { email: f.owner_email.value, name: f.owner_name.value || undefined, language: f.language.value } : null });
        S.session = null; await route();
        $('#coOut').innerHTML = (r.owner?.temporary_password ? html`<div class="alert ok">${t('temp_pw')}<br><b>${r.owner.email}</b> — <span class="mono">${r.owner.temporary_password}</span></div>` : html`<div class="alert ok">${t('created')}</div>`)[RAW];
      } catch (err) { fail(err); }
    });
  }

  function viewSignup() {
    mount(html`<div class="card login" style="max-width:680px"><h1>${t('create_account')}</h1><p class="muted">${t('signup_intro')}</p>
      <form id="sf"><div class="form">
        ${field('company_name', t('company'), '', 'required')}${field('enterprise_number', t('enterprise_number'), '', 'placeholder="0123.456.789" required')}
        ${field('street', t('street'), '', 'required')}${field('postal_code', t('postal_code'), '', 'required')}${field('city', t('city'), '', 'required')}
        <div><label>${t('language')}</label><select name="language">${['fr', 'nl', 'de'].map((l) => opt(l, t('lang_' + l), S.lang))}</select></div>
        ${field('name', t('your_name'), '')}${field('email', t('email'), '', 'type="email" required autocomplete="username"')}
        ${field('password', t('new_password'), '', 'type="password" minlength="10" required autocomplete="new-password"')}
      </div><div class="toolbar" style="margin-top:14px"><button class="primary">${t('create_account')}</button><span class="sp"></span><a href="#/">${t('have_account')}</a></div></form></div>`);
    $('#sf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      try {
        signedIn(await postPublic('/auth/signup', {
          email: f.email.value, password: f.password.value, name: f.name.value, language: f.language.value,
          company: { name: f.company_name.value, enterprise_number: f.enterprise_number.value, vat_number: f.enterprise_number.value, street: f.street.value, postal_code: f.postal_code.value, city: f.city.value, language: f.language.value },
        }));
      } catch (err) { fail(err); }
    });
  }

  function viewChangePassword(forced) {
    mount(html`<div class="card login"><h1>${forced ? t('change_pw_title') : t('my_account')}</h1>
      ${S.session?.user ? html`<p class="muted">${S.session.user.email}</p>` : ''}
      <form id="pw">${field('current_password', t('current_password'), '', 'type="password" required autocomplete="current-password"')}
      <div style="margin-top:10px">${field('new_password', t('new_password'), '', 'type="password" minlength="10" required autocomplete="new-password"')}</div>
      <div class="toolbar" style="margin-top:14px"><button class="primary">${t('change_pw')}</button></div></form></div>`);
    $('#pw').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      try {
        const r = await api('POST', '/auth/password', { current_password: f.current_password.value, new_password: f.new_password.value });
        S.token = r.token; TOKSTORE.setItem('token', S.token); S.session = null; toast(t('saved')); location.hash = '#/'; route();
      } catch (err) { fail(err); }
    });
  }

  // ---------- dashboard ----------
  async function viewDashboard() {
    const s = await api('GET', '/stats');
    const stat = (label, v, cls = '', href = '') => html`<a class="card stat ${cls}" href="${href}"><div class="l">${label}</div><div class="v">${v}</div></a>`;
    mount(html`<h1>${S.company.name}</h1>
      <div class="grid">
        ${stat(t('issued_year'), money(s.issued_this_year.s), '', '#/sales')}
        ${stat(t('receivable') + ` (${s.receivable.n})`, money(s.receivable.s), '', '#/sales')}
        ${stat(t('overdue') + ` (${s.overdue.n})`, money(s.overdue.s), s.overdue.n ? 'bad' : '', '#/sales')}
        ${stat(t('drafts'), s.drafts, '', '#/sales')}
        ${stat(t('failed'), s.failed, s.failed ? 'bad' : '', '#/sales')}
        ${stat(t('to_review') + ` (${s.inbound_to_review.n})`, money(s.inbound_to_review.s), s.inbound_to_review.n ? 'warn' : '', '#/purchases')}
        ${stat(t('payable') + ` (${s.payable.n})`, money(s.payable.s), '', '#/purchases')}
      </div>
      <div class="toolbar"><a class="btn primary" href="#/doc/new/invoice">${t('new_invoice')}</a><a class="btn" href="#/purchases">${t('purchases')}</a></div>
      <div class="alert info">Peppol BIS Billing 3.0 · EN 16931 · ${S.company.peppol ? html`<span class="mono">${S.company.peppol.scheme}:${S.company.peppol.id}</span>` : ''}</div>`);
  }

  // ---------- document lists ----------
  async function viewDocList(direction) {
    const out = direction === 'out';
    const statuses = out ? ['draft', 'issued', 'sent', 'delivered', 'failed'] : ['received', 'approved', 'rejected'];
    mount(html`<h1>${t(out ? 'sales' : 'purchases')}</h1>
      <div class="toolbar">
        <input id="q" placeholder="${t('search')}" style="max-width:260px">
        <select id="st" style="max-width:180px"><option value="">${t('status')}: ${t('all')}</option>${statuses.map((s) => html`<option value="${s}">${t('st_' + s)}</option>`)}</select>
        <span class="sp"></span>
        ${out ? html`<a class="btn primary" href="#/doc/new/invoice">${t('new_invoice')}</a><a class="btn" href="#/doc/new/credit_note">${t('new_credit_note')}</a>`
        : html`<label class="btn" style="margin:0;color:var(--ink)">${t('import_xml')}<input id="file" type="file" accept=".xml,application/xml,text/xml" multiple hidden></label><button id="fetch">${t('fetch_ap')}</button>`}
        <button id="csv">CSV</button>
      </div>
      <div id="list"><p class="muted">${t('loading')}</p></div>`);
    const load = async () => {
      const p = new URLSearchParams({ direction });
      if ($('#q').value) p.set('q', $('#q').value);
      if ($('#st').value) p.set('status', $('#st').value);
      const rows = await api('GET', '/documents?' + p);
      $('#list').innerHTML = !rows.length ? `<p class="muted">${esc(t('empty'))}</p>` : html`<table><thead><tr>
        <th>${t('number')}</th><th>${t('type')}</th><th>${t('date')}</th><th>${t('due_date')}</th><th>${t(out ? 'customer' : 'supplier')}</th>
        <th class="n">${t('total_excl')}</th><th class="n">${t('total_incl')}</th><th>${t('status')}</th><th>${t('payment')}</th></tr></thead><tbody>
        ${rows.map((r) => html`<tr class="click" data-id="${r.id}"><td>${r.number || '—'}</td><td>${t(r.type)}</td><td>${date(r.issue_date)}</td><td>${date(r.due_date)}</td>
          <td>${r.counterparty_name}</td><td class="n">${money(r.total_excl)}</td><td class="n">${money(r.total_incl)}</td>
          <td>${badge('st_', r.status)}</td><td>${r.status === 'draft' ? '' : badge('ps_', r.payment_status)}</td></tr>`)}
        </tbody></table>`[RAW];
      $$('#list tr.click').forEach((tr) => tr.addEventListener('click', () => { location.hash = `#/doc/${tr.dataset.id}`; }));
    };
    let deb;
    $('#q').addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(load, 250); });
    $('#st').addEventListener('change', load);
    $('#csv').addEventListener('click', () => download(`/documents/export.csv?direction=${direction}`, `${direction === 'out' ? 'ventes-verkoop' : 'achats-aankoop'}.csv`));
    if (!out) {
      $('#file').addEventListener('change', async (e) => {
        for (const f of e.target.files) {
          try { const d = await api('POST', '/inbound/import', undefined, { rawBody: await f.text() }); toast(d.duplicate ? `${f.name}: duplicate` : `${f.name}: ${d.number}`); } catch (err) { fail(err); }
        }
        load();
      });
      $('#fetch').addEventListener('click', async () => {
        try { const r = await api('POST', '/inbound/fetch', {}); toast(`${t('fetched')} : ${r.fetched}`); load(); } catch (err) { fail(err); }
      });
    }
    load().catch(fail);
  }

  // ---------- new document / editor ----------
  async function newDoc(type) {
    try {
      const d = await api('POST', '/documents', { type, lines: [{ description: '', quantity: 1, unit_code: 'C62', unit_price: 0, vat_category: 'S', vat_rate: 21 }] });
      location.replace(`#/doc/${d.id}`);
    } catch (e) { fail(e); }
  }

  async function viewDoc(id) {
    const d = await api('GET', `/documents/${id}`);
    if (d.direction === 'in') return viewInbound(d);
    if (d.status === 'draft') return viewEditor(d);
    return viewIssued(d);
  }

  function opt(value, label, sel) { return html`<option value="${value}" ${String(value) === String(sel ?? '') ? raw('selected') : ''}>${label}</option>`; }
  function catOptions(sel) { return Object.entries(S.meta.vat_categories).map(([k, v]) => opt(k, `${k} – ${v.label[S.lang] || v.label.fr}`, sel)); }
  function reasonOptions(cat, sel) {
    return [opt('', '—', sel), ...Object.entries(S.meta.exemption_reasons).filter(([, v]) => v.category === cat).map(([k, v]) => opt(k, (v.text[S.lang] || v.text.fr).slice(0, 70) + '…', sel))];
  }
  function unitOptions(sel) { return Object.entries(S.meta.unit_codes).map(([k, v]) => opt(k, `${v[S.lang] || v.fr} (${k})`, sel)); }

  async function viewEditor(d) {
    const [customers, products] = await Promise.all([api('GET', '/customers'), api('GET', '/products')]);
    const p = d.document;
    const franchise = S.company.franchise;
    const lineRow = (l, i) => html`<tr data-i="${i}">
      <td><select class="prod"><option value="">…</option>${products.map((pr) => opt(pr.id, pr.name, l.product_id))}</select></td>
      <td class="desc"><input name="description" value="${l.description || ''}" required></td>
      <td><input name="quantity" type="number" step="any" value="${l.quantity ?? 1}" style="width:80px"></td>
      <td><select name="unit_code" style="width:110px">${unitOptions(l.unit_code || 'C62')}</select></td>
      <td><input name="unit_price" type="number" step="any" min="0" value="${l.unit_price ?? 0}" style="width:100px"></td>
      <td><input name="discount_percent" type="number" step="any" min="0" max="100" value="${l.discount_percent || ''}" style="width:70px"></td>
      <td><select name="vat_category" style="width:150px" ${franchise ? raw('disabled') : ''}>${catOptions(franchise ? 'E' : (l.vat_category || 'S'))}</select></td>
      <td><select name="vat_rate" style="width:75px">${[21, 12, 6, 0].map((r) => opt(r, r + ' %', l.vat_rate ?? 21))}</select></td>
      <td><select name="exemption_reason" style="width:160px">${reasonOptions(franchise ? 'E' : (l.vat_category || 'S'), l.exemption_reason)}</select></td>
      <td class="n lt"></td><td><button type="button" class="danger del" title="${t('delete')}">✕</button></td></tr>`;

    mount(html`<div class="toolbar"><a href="#/sales">← ${t('back')}</a><span class="sp"></span><span class="badge b-draft">${t('st_draft')}</span></div>
      <h1>${t(d.type)} — ${t('st_draft')}</h1>
      <div id="obl"></div><div id="vres"></div>
      <form id="ef">
      <div class="card"><div class="form">
        <div class="wide"><label>${t('customer')}</label><div style="display:flex;gap:8px">
          <select name="customer_id" required><option value="">—</option>${customers.map((c) => opt(c.id, `${c.name}${c.vat_number ? ' · ' + c.vat_number : ''}`, d.customer_id))}</select>
          <a class="btn" href="#/customer/new">+</a></div></div>
        <div><label>${t('date')}</label><input name="issue_date" type="date" value="${p.issue_date || ''}" required></div>
        ${d.type === 'invoice' ? html`<div><label>${t('due_date')}</label><input name="due_date" type="date" value="${p.due_date || ''}"></div>` : ''}
        <div><label>${t('delivery_date')}</label><input name="delivery_date" type="date" value="${p.delivery_date || ''}"></div>
        <div><label>${t('language_doc')}</label><select name="language">${opt('', 'auto (' + (p.language || '').toUpperCase() + ')', d.draft_language)}${['fr', 'nl', 'en', 'de'].map((l) => opt(l, t('lang_' + l), d.draft_language))}</select></div>
        <div><label>${t('buyer_reference')}</label><input name="buyer_reference" value="${p.buyer_reference || ''}"></div>
        <div><label>${t('order_reference')}</label><input name="order_reference" value="${p.order_reference || ''}"></div>
        ${d.type === 'credit_note' ? html`<div><label>${t('preceding')}</label><input name="preceding_number" value="${p.preceding_invoice?.number || ''}"></div>
          <div><label>${t('preceding')} – ${t('date')}</label><input name="preceding_date" type="date" value="${p.preceding_invoice?.issue_date || ''}"></div>` : ''}
        <div><label>${t('prepaid')}</label><input name="prepaid_amount" type="number" step="0.01" min="0" value="${p.prepaid_amount || ''}"></div>
        <div class="wide"><label>${t('note')}</label><textarea name="note">${p.note || ''}</textarea></div>
      </div></div>
      <div class="card" style="overflow-x:auto"><table class="lines"><thead><tr><th>${t('product')}</th><th>${t('description')}</th><th>${t('quantity')}</th><th>${t('unit')}</th><th>${t('unit_price')}</th><th>${t('discount')}</th><th>${t('vat_category')}</th><th>${t('vat_rate')}</th><th>${t('exemption')}</th><th class="n">${t('line_total')}</th><th></th></tr></thead>
        <tbody id="lines">${(p.lines || []).map(lineRow)}</tbody></table>
        <button type="button" id="addl">+ ${t('add_line')}</button>
        <table class="totals" id="tot"></table></div>
      <div class="card"><b>${t('attachments')}</b> <span class="muted">— ${t('attach_hint')}</span>
        <ul id="atts" class="msgs" style="margin:10px 0"></ul>
        <label class="btn" style="display:inline-block;margin:0;color:var(--ink);font-size:14px">📎 ${t('attach_pdf')}<input type="file" id="attIn" accept="application/pdf,image/png,image/jpeg" multiple hidden></label></div>
      <div class="toolbar"><button class="primary" type="submit">${t('save')}</button><button type="button" id="val">${t('validate')}</button><button type="button" id="iss">${t('issue')}</button>
        <button type="button" id="prev">${t('xml_preview')}</button><span class="sp"></span><button type="button" class="danger" id="del">${t('delete')}</button></div>
      </form>`);

    const tbody = $('#lines');
    const readLines = () => $$('#lines tr').map((tr) => {
      const g = (n) => $(`[name=${n}]`, tr).value;
      return { product_id: $('.prod', tr).value || undefined, description: g('description'), quantity: g('quantity'), unit_code: g('unit_code'), unit_price: g('unit_price'), discount_percent: g('discount_percent') || 0, vat_category: franchise ? 'E' : g('vat_category'), vat_rate: g('vat_rate'), exemption_reason: g('exemption_reason') || undefined };
    });
    const recalc = () => {
      const groups = {};
      let net = 0;
      $$('#lines tr').forEach((tr) => {
        const q = Number($('[name=quantity]', tr).value) || 0; const pu = Number($('[name=unit_price]', tr).value) || 0; const dp = Number($('[name=discount_percent]', tr).value) || 0;
        const cat = franchise ? 'E' : $('[name=vat_category]', tr).value;
        const rate = cat === 'S' ? Number($('[name=vat_rate]', tr).value) : 0;
        $('[name=vat_rate]', tr).disabled = cat !== 'S';
        $('[name=exemption_reason]', tr).style.visibility = cat === 'S' || cat === 'Z' ? 'hidden' : '';
        const gross = r2(q * pu); const ln = r2(gross - r2(gross * dp / 100));
        $('.lt', tr).textContent = money(ln);
        net = r2(net + ln);
        groups[cat + rate] = groups[cat + rate] || { cat, rate, base: 0 };
        groups[cat + rate].base = r2(groups[cat + rate].base + ln);
      });
      let vat = 0;
      const rows = Object.values(groups).map((g) => { const v = r2(g.base * g.rate / 100); vat = r2(vat + v); return html`<tr><td>${t('vat')} ${g.cat} ${g.rate} % / ${money(g.base)}</td><td class="n">${money(v)}</td></tr>`; });
      $('#tot').innerHTML = html`<tr><td>${t('total_excl')}</td><td class="n">${money(net)}</td></tr>${rows}<tr class="big"><td>${t('total_incl')}</td><td class="n">${money(r2(net + vat))}</td></tr>`[RAW];
    };
    const bindRow = (tr) => {
      $('.del', tr).addEventListener('click', () => { tr.remove(); recalc(); });
      $('[name=vat_category]', tr).addEventListener('change', (e) => { $('[name=exemption_reason]', tr).innerHTML = render1(reasonOptions(e.target.value, '')); recalc(); });
      $('.prod', tr).addEventListener('change', (e) => {
        const pr = products.find((x) => String(x.id) === e.target.value);
        if (!pr) return;
        $('[name=description]', tr).value = pr.name; $('[name=unit_price]', tr).value = pr.unit_price; $('[name=unit_code]', tr).value = pr.unit_code;
        $('[name=vat_category]', tr).value = pr.vat_category; $('[name=vat_rate]', tr).value = pr.vat_rate;
        $('[name=exemption_reason]', tr).innerHTML = render1(reasonOptions(pr.vat_category, ''));
        recalc();
      });
      tr.addEventListener('input', recalc);
    };
    $$('#lines tr').forEach(bindRow);
    $('#addl').addEventListener('click', () => {
      const tmp = document.createElement('tbody');
      tmp.innerHTML = lineRow({ quantity: 1, unit_code: 'C62', vat_category: 'S', vat_rate: 21 }, tbody.children.length)[RAW];
      const tr = tmp.firstElementChild; tbody.appendChild(tr); bindRow(tr); recalc();
    });
    recalc();

    const showObligation = () => {
      const c = customers.find((x) => String(x.id) === $('[name=customer_id]').value);
      const k = !c ? null : c.type === 'government' ? 'mandatory' : c.type === 'consumer' ? 'not_applicable' : ((c.country || 'BE') === 'BE' && c.vat_number && !c.vat_exempt_art44) ? 'mandatory' : (c.vat_number || c.peppol_id) ? 'recommended' : 'not_applicable';
      $('#obl').innerHTML = k ? `<div class="alert ${k === 'mandatory' ? 'info' : 'warn'}">${esc(t('obligation_' + k))}</div>` : '';
    };
    $('[name=customer_id]').addEventListener('change', showObligation);
    showObligation();

    // attachments (PDF of the invoice, delivery note, …) — embedded in the Peppol UBL
    let atts = (p.attachments || []).filter((a) => a.base64);
    const kb = (a) => Math.round(a.base64.length * 0.75 / 1024);
    const drawAtts = () => {
      $('#atts').innerHTML = atts.map((a, i) => html`<li>${a.filename} <span class="muted">(${kb(a)} KB)</span> <button type="button" class="danger" data-rmatt="${i}" style="padding:2px 8px">✕</button></li>`[RAW]).join('');
      $$('[data-rmatt]').forEach((b) => b.addEventListener('click', () => { atts.splice(Number(b.dataset.rmatt), 1); drawAtts(); }));
    };
    drawAtts();
    $('#attIn').addEventListener('change', async (e) => {
      for (const file of e.target.files) {
        if (!['application/pdf', 'image/png', 'image/jpeg'].includes(file.type)) { toast(t('attach_type'), true); continue; }
        const used = atts.reduce((n, a) => n + a.base64.length * 0.75, 0);
        if (used + file.size > 700 * 1024) { toast(t('attach_big'), true); continue; }
        const base64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
        atts.push({ filename: file.name, mime: file.type, description: file.name, base64 });
      }
      e.target.value = '';
      drawAtts();
    });

    const collect = () => {
      const f = $('#ef');
      const v = (n) => (f.elements[n] ? f.elements[n].value : undefined);
      const body = {
        customer_id: v('customer_id') ? Number(v('customer_id')) : undefined, issue_date: v('issue_date'), due_date: v('due_date') || undefined,
        delivery_date: v('delivery_date') || undefined, language: v('language') || undefined, buyer_reference: v('buyer_reference') || undefined,
        order_reference: v('order_reference') || undefined, prepaid_amount: v('prepaid_amount') || undefined, note: v('note') || undefined, lines: readLines(),
        attachments: atts,
      };
      if (d.type === 'credit_note') body.preceding_invoice = v('preceding_number') ? { number: v('preceding_number'), issue_date: v('preceding_date') || undefined } : undefined;
      return body;
    };
    const save = async () => api('PUT', `/documents/${d.id}`, collect());
    const showValidation = (r) => {
      const list = (arr) => html`<ul class="msgs">${arr.map((x) => html`<li><code>${x.rule}</code> ${msg(x.message)}</li>`)}</ul>`;
      $('#vres').innerHTML = [r.errors?.length ? html`<div class="alert err"><b>${t('errors')}</b>${list(r.errors)}</div>`[RAW] : '',
        r.warnings?.length ? html`<div class="alert warn"><b>${t('warnings')}</b>${list(r.warnings)}</div>`[RAW] : '',
        r.ok ? html`<div class="alert ok">${t('valid_ok')}</div>`[RAW] : ''].join('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    $('#ef').addEventListener('submit', async (e) => { e.preventDefault(); try { await save(); toast(t('saved')); } catch (err) { fail(err); } });
    $('#val').addEventListener('click', async () => { try { await save(); showValidation(await api('POST', `/documents/${d.id}/validate`, {})); } catch (err) { fail(err); } });
    $('#iss').addEventListener('click', async () => {
      try {
        await save();
        const v = await api('POST', `/documents/${d.id}/validate`, {});
        if (!v.ok) return showValidation(v);
        if (!confirm(t('confirm_issue'))) return;
        await api('POST', `/documents/${d.id}/issue`, {});
        route();
      } catch (err) { if (err.details) showValidation({ errors: err.details }); fail(err); }
    });
    $('#prev').addEventListener('click', async () => { try { await save(); await download(`/documents/${d.id}/ubl`, `draft-${d.id}.xml`); } catch (err) { fail(err); } });
    $('#del').addEventListener('click', async () => { if (confirm(t('confirm_delete'))) { try { await api('DELETE', `/documents/${d.id}`); location.hash = '#/sales'; } catch (err) { fail(err); } } });
  }

  // ---------- issued outgoing document ----------
  function paper(d) {
    const p = d.document; const c = d.calc;
    const L = DOC_LABELS[p.language] || DOC_LABELS.fr; const lc = { fr: 'fr-BE', nl: 'nl-BE', en: 'en-BE', de: 'de-BE' }[p.language] || 'fr-BE';
    const m = (v) => money(v, lc);
    const party = (x) => html`<b>${x.name}</b><br>${x.street || ''}<br>${x.postal_code || ''} ${x.city || ''} ${x.country && x.country !== 'BE' ? x.country : ''}
      ${x.enterprise_number ? html`<br>${L.ent} ${x.enterprise_number.replace(/^(\d{4})(\d{3})(\d{3})$/, '$1.$2.$3')}` : ''}${x.vat_number ? html`<br>${L.vat} ${x.vat_number}` : ''}`;
    const mentions = [...new Set([...(p.extra_notes || []), ...c.breakdown.map((b) => b.exemption_text).filter(Boolean)])];
    return html`<div class="paper">
      <div class="head"><div>${party(p.seller)}${p.seller.email ? html`<br>${p.seller.email}` : ''}</div>
        <div style="text-align:right"><div class="title">${L[d.type]}</div><table class="meta" style="margin-left:auto">
          <tr><td>${L.number}</td><td><b>${d.number}</b></td></tr><tr><td>${L.date}</td><td>${date(p.issue_date, lc)}</td></tr>
          ${p.due_date ? html`<tr><td>${L.due}</td><td>${date(p.due_date, lc)}</td></tr>` : ''}
          ${p.delivery_date ? html`<tr><td>${L.delivery}</td><td>${date(p.delivery_date, lc)}</td></tr>` : ''}
          ${p.buyer_reference ? html`<tr><td>${L.ref}</td><td>${p.buyer_reference}</td></tr>` : ''}
          ${p.order_reference ? html`<tr><td>${L.order}</td><td>${p.order_reference}</td></tr>` : ''}
          ${p.preceding_invoice?.number ? html`<tr><td>${L.preceding}</td><td>${p.preceding_invoice.number}</td></tr>` : ''}
        </table></div></div>
      <div class="parties"><div></div><div><h4>${L.buyer}</h4>${party(p.buyer)}</div></div>
      <table><thead><tr><th>${L.desc}</th><th class="n">${L.qty}</th><th class="n">${L.unit_price}</th><th class="n">${L.disc}</th><th class="n">${L.rate}</th><th class="n">${L.amount}</th></tr></thead><tbody>
        ${c.lines.map((l) => html`<tr><td>${l.description}${l.item_description ? html`<br><span class="muted">${l.item_description}</span>` : ''}</td><td class="n">${l.quantity} ${(S.meta.unit_codes[l.unit_code] || {})[p.language] || ''}</td>
          <td class="n">${m(l.unit_price)}</td><td class="n">${l.discount_percent ? l.discount_percent + ' %' : ''}</td><td class="n">${l.vat_category === 'S' ? l.vat_rate + ' %' : l.vat_category}</td><td class="n">${m(l.net_amount)}</td></tr>`)}
      </tbody></table>
      <table class="totals"><tr><td>${L.total_excl}</td><td class="n">${m(c.totals.tax_exclusive)}</td></tr>
        ${c.breakdown.map((b) => html`<tr><td>${L.tax} ${b.category === 'S' ? b.rate + ' %' : b.category} (${L.base} ${m(b.taxable_amount)})</td><td class="n">${m(b.tax_amount)}</td></tr>`)}
        <tr><td>${L.total_vat}</td><td class="n">${m(c.totals.tax_total)}</td></tr>
        <tr class="big"><td>${L.total_incl}</td><td class="n">${m(c.totals.tax_inclusive)}</td></tr>
        ${c.totals.prepaid ? html`<tr><td>${L.prepaid}</td><td class="n">− ${m(c.totals.prepaid)}</td></tr><tr class="big"><td>${L.to_pay}</td><td class="n">${m(c.totals.payable)}</td></tr>` : ''}
      </table>
      ${mentions.map((x) => html`<div class="mention">${x}</div>`)}
      ${p.note ? html`<p>${p.note}</p>` : ''}
      ${d.type === 'invoice' && p.seller.iban ? html`<div class="pay"><b>${L.to_pay}: ${m(c.totals.payable)}</b> — ${L.pay_to} <span class="mono">${p.seller.iban.replace(/(.{4})/g, '$1 ').trim()}</span>${p.seller.bic ? ` (BIC ${p.seller.bic})` : ''}
        ${d.structured_communication ? html`<br>${L.comm}: <b class="mono">${d.structured_communication}</b>` : ''}</div>` : ''}
    </div>`;
  }

  function viewIssued(d) {
    const ev = d.events.map((e) => html`<li>${new Date(e.at.replace(' ', 'T') + 'Z').toLocaleString(locale())} — <b>${e.event}</b>${e.actor ? ` (${e.actor})` : ''}</li>`);
    mount(html`<div class="toolbar no-print"><a href="#/sales">← ${t('back')}</a><span class="sp"></span>${badge('st_', d.status)} ${badge('ps_', d.payment_status)}</div>
      <div class="split"><div>${paper(d)}</div>
      <div class="no-print">
        <div class="card"><div style="display:grid;gap:8px">
          <div class="alert ${d.obligation === 'mandatory' ? 'info' : 'warn'}" style="margin:0">${t('obligation_' + d.obligation)}</div>
          ${['issued', 'failed'].includes(d.status) ? html`<button class="primary" id="send">${t(S.company.ap_adapter === 'manual' ? 'prepare_box' : 'send_peppol')}</button>` : ''}
          ${d.status === 'issued' && S.company.ap_adapter === 'manual' ? html`<div class="alert info" style="margin:0">${t('manual_ready')}</div><button id="msent">${t('mark_sent')}</button>` : ''}
          ${['sent'].includes(d.status) ? html`<button id="refresh">${t('refresh_status')}</button>` : ''}
          <button id="ubl">${t('download_ubl')}</button>
          <button id="print">${t('print')}</button>
          ${d.payment_status !== 'paid' ? html`<button id="paid">${t('mark_paid')}</button>` : ''}
          ${d.type === 'invoice' ? html`<button id="cn">${t('create_cn')}</button>` : ''}
        </div></div>
        ${d.document.attachments?.length ? html`<div class="card"><b>${t('attachments')}</b><ul class="msgs">${d.document.attachments.map((a, i) => (a.base64 ? html`<li><a href="#" data-att="${i}" data-name="${a.filename || 'attachment'}">📎 ${a.filename || a.description || 'attachment'}</a></li>` : ''))}</ul></div>` : ''}
        ${d.ap_status_detail ? html`<div class="card"><b>${t('access_point')}</b><p class="mono">${d.ap_status_detail}</p></div>` : ''}
        ${d.validation?.warnings?.length ? html`<div class="alert warn"><b>${t('warnings')}</b><ul class="msgs">${d.validation.warnings.map((w) => html`<li>${msg(w.message)}</li>`)}</ul></div>` : ''}
        <div class="card"><b>${t('history')}</b><ul class="timeline">${ev}</ul><p class="muted" style="font-size:11px">SHA-256 <span class="mono">${d.ubl_sha256}</span></p></div>
      </div></div>`);
    const act = (id, fn) => $(id) && $(id).addEventListener('click', async () => { try { await fn(); } catch (e) { fail(e); } });
    act('#send', async () => {
      const r = await api('POST', `/documents/${d.id}/send`, {});
      if (r.manual) { await download(`/documents/${d.id}/ubl`, `${d.number}.xml`); toast(t('manual_ready')); } else toast(t('st_sent'));
      route();
    });
    act('#msent', async () => {
      const ref = prompt(t('box_reference'));
      if (ref === null) return;
      await api('POST', `/documents/${d.id}/mark-sent`, { reference: ref || undefined });
      route();
    });
    act('#refresh', async () => { await api('POST', `/documents/${d.id}/refresh-status`, {}); route(); });
    act('#ubl', () => download(`/documents/${d.id}/ubl`, `${d.number}.xml`));
    // Print / save as PDF: the browser's print dialog ("Save as PDF"); the file name follows the invoice number.
    act('#print', () => {
      const title = document.title;
      document.title = `${d.number}${d.document.buyer?.name ? ' - ' + d.document.buyer.name : ''}`;
      window.addEventListener('afterprint', () => { document.title = title; }, { once: true });
      window.print();
    });
    $$('[data-att]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); download(`/documents/${d.id}/attachments/${a.dataset.att}`, a.dataset.name); }));
    act('#paid', async () => { await api('POST', `/documents/${d.id}/payments`, {}); route(); });
    act('#cn', async () => { const cn = await api('POST', `/documents/${d.id}/credit-note`, {}); location.hash = `#/doc/${cn.id}`; });
  }

  // ---------- inbound document ----------
  function viewInbound(d) {
    const p = d.document; const v = d.validation || { errors: [], warnings: [] };
    const list = (arr) => html`<ul class="msgs">${arr.map((x) => html`<li><code>${x.rule}</code> ${msg(x.message)}</li>`)}</ul>`;
    mount(html`<div class="toolbar"><a href="#/purchases">← ${t('back')}</a><span class="sp"></span>${badge('st_', d.status)} ${badge('ps_', d.payment_status)}</div>
      <h1>${t(d.type)} ${p.number} — ${p.seller.name}</h1>
      ${v.errors.length ? html`<div class="alert err"><b>${t('errors')}</b>${list(v.errors)}</div>` : ''}
      ${v.warnings.length ? html`<div class="alert warn"><b>${t('warnings')}</b>${list(v.warnings)}</div>` : ''}
      <div class="split"><div>
        <div class="card"><div class="form">
          <div><label>${t('supplier')}</label><b>${p.seller.name}</b><br>${p.seller.street || ''}<br>${p.seller.postal_code || ''} ${p.seller.city || ''} ${p.seller.country || ''}<br>${p.seller.vat_number || ''}</div>
          <div><label>${t('customer')}</label>${p.buyer.name}<br>${p.buyer.vat_number || ''}</div>
          <div><label>${t('date')} / ${t('due_date')}</label>${date(p.issue_date)} → ${date(p.due_date)}</div>
          <div><label>${t('buyer_reference')}</label>${p.buyer_reference || '—'} ${p.order_reference ? `/ ${p.order_reference}` : ''}</div>
          ${p.preceding_invoice ? html`<div><label>${t('preceding')}</label>${p.preceding_invoice.number}</div>` : ''}
          ${p.note ? html`<div class="wide"><label>${t('note')}</label>${p.note}</div>` : ''}
        </div></div>
        <table><thead><tr><th>${t('description')}</th><th class="n">${t('quantity')}</th><th class="n">${t('unit_price')}</th><th class="n">${t('vat')}</th><th class="n">${t('line_total')}</th></tr></thead><tbody>
          ${p.lines.map((l) => html`<tr><td>${l.description}${l.item_description ? html`<br><span class="muted">${l.item_description}</span>` : ''}</td><td class="n">${l.quantity} ${l.unit_code || ''}</td><td class="n">${money(l.unit_price)}</td><td class="n">${l.vat_category} ${l.vat_rate} %</td><td class="n">${money(l.net_amount)}</td></tr>`)}
        </tbody></table>
        <table class="totals"><tr><td>${t('total_excl')}</td><td class="n">${money(p.totals.tax_exclusive)}</td></tr>
          ${p.breakdown.map((b) => html`<tr><td>${t('vat')} ${b.category} ${b.rate} %${b.exemption_text ? html`<br><span class="muted" style="font-size:11px">${b.exemption_text}</span>` : ''}</td><td class="n">${money(b.tax_amount)}</td></tr>`)}
          <tr class="big"><td>${t('total_incl')}</td><td class="n">${money(p.totals.tax_inclusive)}</td></tr>
          ${p.totals.prepaid ? html`<tr><td>${t('prepaid')}</td><td class="n">${money(p.totals.prepaid)}</td></tr>` : ''}</table>
      </div><div>
        <div class="card"><div style="display:grid;gap:8px">
          ${d.status === 'received' ? html`<button class="primary" id="appr">${t('approve')}</button><button class="danger" id="rej">${t('reject')}</button>` : ''}
          ${d.payment_status !== 'paid' && d.status !== 'rejected' ? html`<button id="paid">${t('mark_paid')}</button>` : ''}
          <button id="ubl">${t('download_ubl')}</button>
        </div></div>
        ${p.payment ? html`<div class="card"><b>${t('pay_with')}</b><p>${money(p.totals.payable)}<br>IBAN <span class="mono">${p.payment.iban || '—'}</span>${p.payment.bic ? html`<br>BIC ${p.payment.bic}` : ''}
          ${p.payment.payment_id ? html`<br>${t('structured_comm')}: <b class="mono">${p.payment.payment_id}</b>` : ''}</p></div>` : ''}
        ${p.attachments?.length ? html`<div class="card"><b>${t('attachments')}</b><ul>${p.attachments.map((a, i) => (a.base64 ? html`<li><a href="#" data-att="${i}" data-name="${a.filename || 'attachment'}">${a.filename || a.description || 'attachment'}</a></li>` : ''))}</ul></div>` : ''}
        <div class="card"><b>${t('history')}</b><ul class="timeline">${d.events.map((e) => html`<li>${e.at} — ${e.event}${e.detail && e.event !== 'received' ? ` : ${e.detail}` : ''}</li>`)}</ul></div>
      </div></div>`);
    const act = (id, fn) => $(id) && $(id).addEventListener('click', async () => { try { await fn(); } catch (e) { fail(e); } });
    act('#appr', async () => { await api('POST', `/documents/${d.id}/approve`, {}); route(); });
    act('#rej', async () => { const reason = prompt(t('reject_reason')); if (reason === null) return; await api('POST', `/documents/${d.id}/reject`, { reason }); route(); });
    act('#paid', async () => { await api('POST', `/documents/${d.id}/payments`, {}); route(); });
    act('#ubl', () => download(`/documents/${d.id}/ubl`, `${p.number}.xml`));
    $$('[data-att]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); download(`/documents/${d.id}/attachments/${a.dataset.att}`, a.dataset.name); }));
  }

  // ---------- customers ----------
  async function viewCustomers() {
    const rows = await api('GET', '/customers');
    mount(html`<h1>${t('customers')}</h1><div class="toolbar"><span class="sp"></span><a class="btn primary" href="#/customer/new">${t('new_customer')}</a></div>
      ${!rows.length ? html`<p class="muted">${t('empty')}</p>` : html`<table><thead><tr><th>${t('name')}</th><th>${t('type')}</th><th>${t('vat_number')}</th><th>${t('city')}</th><th>${t('language')}</th><th>Peppol</th></tr></thead><tbody>
      ${rows.map((c) => html`<tr class="click" data-id="${c.id}"><td>${c.name}</td><td>${t('t_' + c.type)}</td><td>${c.vat_number || '—'}</td><td>${c.city || ''}</td><td>${(c.language || '').toUpperCase()}</td>
        <td>${c.peppol_registered == null ? '?' : c.peppol_registered ? '✓' : '✗'}</td></tr>`)}</tbody></table>`}`);
    $$('tr.click').forEach((tr) => tr.addEventListener('click', () => { location.hash = `#/customer/${tr.dataset.id}`; }));
  }

  function field(name, label, value, attrs = '') { return html`<div><label>${label}</label><input name="${name}" value="${value ?? ''}" ${raw(attrs)}></div>`; }

  async function viewCustomerForm(id) {
    const c = id ? await api('GET', `/customers/${id}`) : { type: 'company', country: 'BE', language: S.lang };
    mount(html`<div class="toolbar"><a href="#/customers">← ${t('back')}</a></div><h1>${id ? c.name : t('new_customer')}</h1>
      <form id="cf" class="card"><div class="form">
        <div><label>${t('type')}</label><select name="type">${['company', 'government', 'consumer'].map((x) => opt(x, t('t_' + x), c.type))}</select></div>
        ${field('name', t('name'), c.name, 'required')}
        ${field('vat_number', t('vat_number'), c.vat_number, 'placeholder="BE0123456789"')}
        ${field('enterprise_number', t('enterprise_number'), c.enterprise_number, 'placeholder="0123.456.789"')}
        ${field('street', t('street'), c.street)}${field('postal_code', t('postal_code'), c.postal_code)}${field('city', t('city'), c.city)}
        <div><label>${t('country')}</label><select name="country">${S.meta.countries.map((x) => opt(x, x, c.country))}</select></div>
        <div><label>${t('language')}</label><select name="language">${['fr', 'nl', 'en', 'de'].map((l) => opt(l, t('lang_' + l), c.language))}</select></div>
        ${field('email', t('email'), c.email, 'type="email"')}${field('phone', t('phone'), c.phone)}
        ${field('payment_days', t('payment_days'), c.payment_days, 'type="number" min="0"')}
        <div><label>${t('peppol_scheme')}</label><select name="peppol_scheme">${opt('', 'auto (0208)', c.peppol_scheme)}${Object.entries(S.meta.peppol_schemes).map(([k, v]) => opt(k, `${k} – ${v}`, c.peppol_scheme))}</select></div>
        ${field('peppol_id', t('peppol_id'), c.peppol_id)}
        <div class="check wide"><input type="checkbox" name="vat_exempt_art44" id="a44" ${c.vat_exempt_art44 ? raw('checked') : ''}><label for="a44" style="margin:0">${t('art44')}</label></div>
      </div><div class="toolbar" style="margin-top:14px"><button class="primary">${t('save')}</button>
        ${id ? html`<button type="button" id="pc">${t('peppol_check')}</button><span id="pcr"></span><span class="sp"></span><button type="button" class="danger" id="del">${t('delete')}</button>` : ''}</div>
      <div id="cerr"></div></form>`);
    $('#cf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const body = {};
      for (const el of f.elements) if (el.name) body[el.name] = el.type === 'checkbox' ? el.checked : (el.value === '' ? null : el.value);
      if (body.payment_days != null) body.payment_days = Number(body.payment_days);
      try {
        const r = await api(id ? 'PUT' : 'POST', id ? `/customers/${id}` : '/customers', body);
        toast(t('saved')); location.hash = id ? '#/customers' : `#/customer/${r.id}`;
      } catch (err) {
        $('#cerr').innerHTML = err.details ? html`<div class="alert err">${err.details.map((x) => html`<div>${msg(x.message)}</div>`)}</div>`[RAW] : '';
        fail(err);
      }
    });
    if (id) {
      $('#pc').addEventListener('click', async () => {
        $('#pcr').textContent = t('loading');
        try { const r = await api('POST', `/customers/${id}/peppol-check`, {}); $('#pcr').textContent = `${r.registered ? '✓ ' + t('registered') : '✗ ' + t('not_registered')} (${r.scheme}:${r.id})${r.name ? ' – ' + r.name : ''}`; } catch (err) { $('#pcr').textContent = ''; fail(err); }
      });
      $('#del').addEventListener('click', async () => { if (confirm(t('delete') + ' ?')) { await api('DELETE', `/customers/${id}`); location.hash = '#/customers'; } });
    }
  }

  // ---------- products ----------
  async function viewProducts() {
    const rows = await api('GET', '/products');
    mount(html`<h1>${t('products')}</h1>
      <form id="pf" class="card"><div class="form">
        ${field('sku', t('sku'), '')}${field('name', t('name'), '', 'required')}
        <div><label>${t('unit')}</label><select name="unit_code">${unitOptions('C62')}</select></div>
        ${field('unit_price', t('unit_price'), '', 'type="number" step="any" min="0" required')}
        <div><label>${t('vat_category')}</label><select name="vat_category">${catOptions('S')}</select></div>
        <div><label>${t('vat_rate')}</label><select name="vat_rate">${[21, 12, 6, 0].map((r) => opt(r, r + ' %', 21))}</select></div>
      </div><div class="toolbar" style="margin-top:12px"><button class="primary">+ ${t('new_product')}</button></div></form>
      ${!rows.length ? html`<p class="muted">${t('empty')}</p>` : html`<table><thead><tr><th>${t('sku')}</th><th>${t('name')}</th><th>${t('unit')}</th><th class="n">${t('unit_price')}</th><th>${t('vat')}</th><th></th></tr></thead><tbody>
        ${rows.map((p) => html`<tr><td>${p.sku || ''}</td><td>${p.name}</td><td>${p.unit_code}</td><td class="n">${money(p.unit_price)}</td><td>${p.vat_category} ${p.vat_category === 'S' ? p.vat_rate + ' %' : ''}</td><td><button class="danger" data-del="${p.id}">✕</button></td></tr>`)}</tbody></table>`}`);
    $('#pf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target; const body = {};
      for (const el of f.elements) if (el.name) body[el.name] = el.value;
      body.unit_price = Number(body.unit_price); body.vat_rate = Number(body.vat_rate);
      try { await api('POST', '/products', body); route(); } catch (err) { fail(err); }
    });
    $$('[data-del]').forEach((b) => b.addEventListener('click', async () => { await api('DELETE', `/products/${b.dataset.del}`); route(); }));
  }

  // ---------- settings ----------
  async function viewSettings() {
    const isAdmin = S.session.role === 'admin' || S.session.platform_admin;
    const owner = isOwner();
    const c = S.companyId ? S.company : null;
    const [keys, hooks, members, myRequests] = c
      ? await Promise.all([owner ? api('GET', '/company/api-keys') : [], owner ? api('GET', '/webhooks') : [], api('GET', '/company/members').catch(() => []), api('GET', '/company/requests').catch(() => [])])
      : [[], [], [], []];
    const ap = c?.ap_config || {};
    const prov = S.meta.providers || {};
    const cur = prov[c?.ap_provider || 'none'] || {};
    const confirmAll = (cur.confirm || []).includes('*');
    const needs = (k) => (confirmAll || (cur.confirm || []).includes(k) ? html` <span class="badge b-received" title="${t('to_confirm')}">?</span>` : '');
    const hdrs = Object.entries(ap.extra_headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
    const dis = owner ? '' : 'disabled';

    const companyForm = (x, idf) => html`<form id="${idf}" class="card"><h2 style="margin-top:0">${x ? t('company_info') : t('new_company')}</h2><div class="form">
        ${field('name', t('name'), x?.name, `required ${x ? dis : ''}`)}${field('enterprise_number', t('enterprise_number'), x?.enterprise_number, `placeholder="0123.456.789" required ${x ? dis : ''}`)}
        ${field('vat_number', t('vat_number'), x?.vat_number, `placeholder="BE0123456789" ${x ? dis : ''}`)}${field('street', t('street'), x?.street, `required ${x ? dis : ''}`)}
        ${field('postal_code', t('postal_code'), x?.postal_code, `required ${x ? dis : ''}`)}${field('city', t('city'), x?.city, `required ${x ? dis : ''}`)}
        <div><label>${t('language')}</label><select name="language" ${raw(x ? dis : '')}>${['fr', 'nl', 'de'].map((l) => opt(l, t('lang_' + l), x?.language || S.lang))}</select></div>
        ${field('email', t('email'), x?.email, `type="email" ${x ? dis : ''}`)}${field('phone', t('phone'), x?.phone, x ? dis : '')}
        ${field('iban', t('iban'), x?.iban, x ? dis : '')}${field('bic', t('bic'), x?.bic, x ? dis : '')}
        <div class="check wide"><input type="checkbox" name="franchise" id="fr_${idf}" ${x?.franchise ? raw('checked') : ''} ${raw(x ? dis : '')}><label for="fr_${idf}" style="margin:0">${t('franchise')}</label></div>
        ${x ? html`<div class="wide"><h2>${t('numbering')}</h2></div>
        ${field('invoice_prefix', t('invoice_prefix'), x.invoice_prefix, dis)}${field('credit_prefix', t('credit_prefix'), x.credit_prefix, dis)}
        ${field('default_payment_days', t('default_payment_days'), x.default_payment_days, `type="number" min="0" ${dis}`)}${field('ogm_prefix', t('ogm_prefix'), x.ogm_prefix, `type="number" min="0" max="99" ${dis}`)}`
    : html`<div class="wide"><h2>${t('role_owner')}</h2></div>${field('owner_email', t('email'), '', 'type="email"')}${field('owner_name', t('your_name'), '')}`}
      </div>${!x || owner ? html`<div class="toolbar" style="margin-top:12px"><button class="primary">${x ? t('save') : t('new_company')}</button></div>` : ''}<div id="${idf}_out"></div></form>`;

    mount(html`<h1>${t('settings')}</h1>
      <div class="toolbar">${S.session.user ? html`<a class="btn" href="#/account">${t('my_account')} · ${S.session.user.email}</a>` : ''}</div>
      ${c && !owner ? html`<div class="alert info">${t('owner_only')}</div>` : ''}
      ${c ? companyForm(c, 'cof') : ''}

      ${c && owner ? html`<form id="apf" class="card"><h2 style="margin-top:0">${t('einvoice_box')}</h2>
        <p class="muted">${t('box_help')}</p>
        <div class="form">
          <div><label>${t('provider')}</label><select name="ap_provider" id="provSel">${Object.entries(prov).map(([k, v]) => opt(k, v.name, c.ap_provider || 'none'))}</select></div>
          <div><label>${t('adapter')}</label><select name="ap_adapter" id="adSel">${opt('manual', t('adapter_manual'), c.ap_adapter)}${opt('billit', t('adapter_billit'), c.ap_adapter)}${opt('http', t('adapter_http'), c.ap_adapter)}${opt('folder', t('adapter_folder'), c.ap_adapter)}</select></div>
          ${cur.docs ? html`<div><label>${t('provider_docs')}</label><a href="${cur.docs}" target="_blank" rel="noopener noreferrer">${cur.docs}</a></div>` : ''}
        </div>
        <div id="billitCfg" data-cfg="billit" class="form" style="margin-top:12px;${c.ap_adapter === 'billit' ? '' : 'display:none'}">
          <div><label>${t('environment')}</label><select name="environment">${opt('sandbox', 'Sandbox (test)', ap.environment || 'sandbox')}${opt('production', 'Production', ap.environment)}</select></div>
          <div><label>${t('auth_mode')}</label><select name="auth_mode" id="bAuth">${opt('apikey', t('auth_apikey'), ap.auth_mode || 'apikey')}${opt('oauth', 'OAuth 2.0', ap.auth_mode)}</select></div>
          <div><label>PartyID</label><input name="party_id" value="${ap.party_id || ''}" placeholder="12345 / env:BILLIT_PARTY_ID"></div>
          <div class="b-apikey"><label>${t('api_key')}</label><input name="api_key" value="${ap.api_key || ''}" placeholder="env:BILLIT_API_KEY" autocomplete="off"></div>
          <div class="b-oauth"><label>Client ID</label><input name="client_id" value="${ap.client_id || ''}"></div>
          <div class="b-oauth"><label>Client secret</label><input name="client_secret" value="${ap.client_secret || ''}" autocomplete="off"></div>
          <div class="b-oauth"><label>Access token</label><input name="access_token" value="${ap.access_token || ''}" autocomplete="off"></div>
          <div class="b-oauth"><label>Refresh token</label><input name="refresh_token" value="${ap.refresh_token || ''}" autocomplete="off"></div>
          <div><label>${t('webhook_secret')}</label><input name="webhook_secret" value="${ap.webhook_secret || ''}" autocomplete="off"></div>
          <div><label>${t('base_url')} (${t('optional')})</label><input name="base_url" value="${c.ap_adapter === 'billit' ? ap.base_url || '' : ''}" placeholder="https://api.sandbox.billit.be"></div>
          <div class="wide alert info" style="margin:0">${t('billit_help')}<br>Webhook: <span class="mono">POST ${location.origin}/api/v1/inbound/billit/${c.id}</span></div>
          <div class="wide toolbar"><button type="button" id="apTest">${t('test_connection')}</button><span id="apTestOut"></span></div>
        </div>
        <div id="httpCfg" data-cfg="http" class="form" style="margin-top:12px;${c.ap_adapter === 'http' ? '' : 'display:none'}">
          <div><label>${t('base_url')}${needs('base_url')}</label><input name="base_url" value="${ap.base_url || ''}" placeholder="https://…"></div>
          ${ap.sandbox_url ? html`<div><label>${t('sandbox_url')}</label><input name="sandbox_url" value="${ap.sandbox_url}"></div>` : ''}
          <div><label>${t('auth_header')}${needs('auth_header')}</label><input name="auth_header" value="${ap.auth_header ?? 'Authorization'}"></div>
          <div><label>${t('auth_value')}</label><input name="auth_value" value="${ap.auth_value || ''}" placeholder="Bearer … / env:AP_TOKEN" autocomplete="off"></div>
          <div class="wide"><label>${t('extra_headers')}${needs('extra_headers')}</label><textarea name="extra_headers" placeholder="PartyID: 12345">${hdrs}</textarea></div>
          <div><label>${t('send_path')}${needs('send_path')}</label><input name="send_path" value="${ap.send_path ?? '/documents'}"></div>
          <div><label>${t('send_format')}</label><select name="send_format">${opt('xml', 'XML (application/xml)', ap.send_format || 'xml')}${opt('json', 'JSON', ap.send_format)}</select></div>
          <div><label>${t('send_json_field')}</label><input name="send_json_field" value="${ap.send_json_field || ''}" placeholder="xml"></div>
          <div><label>${t('send_json_encoding')}</label><select name="send_json_encoding">${opt('base64', 'base64', ap.send_json_encoding || 'base64')}${opt('raw', 'raw XML', ap.send_json_encoding)}</select></div>
          <div><label>${t('message_id_field')}</label><input name="message_id_field" value="${ap.message_id_field || ''}" placeholder="id"></div>
          <div><label>${t('inbox_path')}${needs('inbox_path')}</label><input name="inbox_path" value="${ap.inbox_path || ''}"></div>
          <div><label>${t('ack_path')}</label><input name="ack_path" value="${ap.ack_path || ''}"></div>
          <div><label>${t('status_path')}${needs('status_path')}</label><input name="status_path" value="${ap.status_path || ''}"></div>
          <div><label>${t('test_query')}</label><input name="test_query" value="${ap.test_query || ''}"></div>
          <div class="check"><input type="checkbox" name="test_mode" id="tm" ${ap.test_mode ? raw('checked') : ''}><label for="tm" style="margin:0">${t('test_mode')}</label></div>
        </div>
        <p class="muted">${t('inbound_push')}: <span class="mono">POST ${location.origin}${c.inbound_push_url}</span> + header <span class="mono">X-Inbound-Secret</span> <button type="button" id="sec">${t('show_secret')}</button> <span id="secv" class="mono"></span></p>
        <div class="toolbar"><button class="primary">${t('save')}</button></div></form>` : ''}

      ${c ? html`<div class="card"><h2 style="margin-top:0">${t('team')}</h2>
        ${owner ? html`<div class="toolbar"><input id="mE" type="email" placeholder="${t('email')}" style="max-width:260px"><input id="mN" placeholder="${t('your_name')}" style="max-width:200px">
          <select id="mR" style="max-width:240px">${['member', 'viewer', 'owner'].map((r) => opt(r, t('role_' + r), 'member'))}</select><button id="mAdd">${t('add_member')}</button></div><div id="mOut"></div>` : ''}
        <table><thead><tr><th>${t('email')}</th><th>${t('name')}</th><th>${t('role')}</th><th></th></tr></thead><tbody>
          ${members.map((m) => html`<tr><td>${m.email}</td><td>${m.name || ''}</td>
            <td>${owner ? html`<select data-role="${m.id}">${['owner', 'member', 'viewer'].map((r) => opt(r, t('role_' + r), m.role))}</select>` : t('role_' + m.role)}</td>
            <td>${owner ? html`<button class="danger" data-rm="${m.id}">${t('remove')}</button>` : ''}</td></tr>`)}
        </tbody></table></div>` : ''}

      ${c && S.session.role !== 'admin' && !S.session.platform_admin ? html`<div class="card"><h2 style="margin-top:0">${t('support')}</h2><p class="muted">${t('support_help')}</p>
        <form id="rqf" class="form"><div><label>${t('req_type')}</label><select name="type">${['access_point', 'account', 'invoice', 'other'].map((x) => opt(x, t('req_type_' + x), 'access_point'))}</select></div>
          ${field('subject', t('req_subject'), '', 'required')}<div class="wide"><label>${t('req_message')}</label><textarea name="message" required></textarea></div>
          <div class="wide toolbar"><button class="primary">${t('send_request')}</button></div></form>
        <table><tbody>${myRequests.map((r) => html`<tr><td class="muted">${r.created_at}</td><td>${t('req_type_' + r.type)}</td><td>${r.subject || ''}</td><td>${t('req_' + r.status)}</td><td>${r.admin_note || ''}</td></tr>`)}</tbody></table></div>` : ''}

      ${c && owner ? html`<div class="card"><h2 style="margin-top:0">${t('api_keys')}</h2>
        <div class="toolbar"><input id="kn" placeholder="${t('name')}" style="max-width:240px"><button id="kc">${t('create_key')}</button>
          <span class="sp"></span><a href="/api/v1/openapi.json" target="_blank">${t('api_docs')}</a></div><div id="kout"></div>
        <table><tbody>${keys.map((k) => html`<tr><td>${k.name}</td><td class="mono">${k.prefix}…</td><td>${k.created_at}</td><td>${k.revoked_at ? t('revoked') : html`<button class="danger" data-rk="${k.id}">${t('revoke')}</button>`}</td></tr>`)}</tbody></table></div>

      <div class="card"><h2 style="margin-top:0">${t('webhooks')}</h2>
        <div class="toolbar"><input id="wu" placeholder="https://…" style="max-width:360px"><select id="we" style="max-width:220px"><option value="">${t('events')}: ${t('all')}</option>${S.meta.webhook_events.map((e) => html`<option>${e}</option>`)}</select><button id="wc">${t('add_webhook')}</button></div><div id="wout"></div>
        <table><tbody>${hooks.map((h) => html`<tr><td class="mono">${h.url}</td><td>${h.events}</td><td><button class="danger" data-rw="${h.id}">${t('delete')}</button></td></tr>`)}</tbody></table></div>` : ''}
      ${isAdmin ? companyForm(null, 'ncf') : ''}`);

    const formBody = (f) => { const b = {}; for (const el of f.elements) if (el.name) b[el.name] = el.type === 'checkbox' ? el.checked : (el.value === '' ? null : el.value); return b; };
    const on = (sel, ev, fn) => { const el = $(sel); if (el) el.addEventListener(ev, async (e) => { try { await fn(e); } catch (err) { fail(err); } }); };

    on('#cof', 'submit', async (e) => {
      e.preventDefault();
      const b = formBody(e.target);
      for (const k of ['default_payment_days', 'ogm_prefix']) if (b[k] != null) b[k] = Number(b[k]);
      await api('PUT', '/company', b); toast(t('saved')); S.session = null; route();
    });
    // Choosing a provider applies its preset on the server, then the page reloads with the pre-filled connector.
    on('#provSel', 'change', async (e) => { await api('PUT', '/company', { ap_provider: e.target.value }); toast(t('saved')); route(); });
    const showCfg = (a) => { $('#httpCfg').style.display = a === 'http' ? '' : 'none'; $('#billitCfg').style.display = a === 'billit' ? '' : 'none'; };
    const showAuth = () => { const o = $('#bAuth')?.value === 'oauth'; $$('.b-oauth').forEach((x) => { x.style.display = o ? '' : 'none'; }); $$('.b-apikey').forEach((x) => { x.style.display = o ? 'none' : ''; }); };
    if ($('#bAuth')) showAuth();
    on('#adSel', 'change', (e) => showCfg(e.target.value));
    on('#bAuth', 'change', showAuth);
    on('#apTest', 'click', async () => {
      $('#apTestOut').textContent = '…';
      const r = await api('POST', '/company/ap/test', {});
      $('#apTestOut').innerHTML = (r.ok ? html`<span class="badge b-paid">OK · ${r.environment || r.adapter}${r.inbox_items != null ? ` · inbox ${r.inbox_items}` : ''}</span>` : html`<span class="badge b-failed">${r.error || 'KO'}</span>`)[RAW];
    });
    on('#apf', 'submit', async (e) => {
      e.preventDefault();
      const top = formBody(e.target);
      const adapter = top.ap_adapter; const provider = top.ap_provider;
      // Only keep the fields of the visible connector section.
      const sec = e.target.querySelector(`[data-cfg="${adapter}"]`);
      const b = {};
      if (sec) for (const el of sec.querySelectorAll('[name]')) b[el.name] = el.type === 'checkbox' ? el.checked : (el.value === '' ? null : el.value);
      if (adapter === 'http') {
        const extra = {};
        for (const line of String(b.extra_headers || '').split('\n')) { const i = line.indexOf(':'); if (i > 0) extra[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
        b.extra_headers = extra;
      }
      for (const k of Object.keys(b)) if (b[k] === null) delete b[k];
      await api('PUT', '/company', { ap_adapter: adapter, ap_provider: provider, ap_config: b }); toast(t('saved')); route();
    });
    on('#sec', 'click', async () => { $('#secv').textContent = (await api('GET', '/company/inbound-secret')).secret; });
    on('#mAdd', 'click', async () => {
      const r = await api('POST', '/company/members', { email: $('#mE').value, name: $('#mN').value || undefined, role: $('#mR').value, language: S.lang });
      if (r.temporary_password) {
        await route();
        $('#mOut').innerHTML = html`<div class="alert ok">${t('temp_pw')}<br><b>${r.email}</b> — <span class="mono">${r.temporary_password}</span></div>`[RAW];
      } else { toast(t('created')); route(); }
    });
    $$('[data-role]').forEach((s) => s.addEventListener('change', async () => { try { await api('PUT', `/company/members/${s.dataset.role}`, { role: s.value }); toast(t('saved')); } catch (err) { fail(err); route(); } }));
    $$('[data-rm]').forEach((b) => b.addEventListener('click', async () => { if (!confirm(t('remove') + ' ?')) return; try { await api('DELETE', `/company/members/${b.dataset.rm}`); route(); } catch (err) { fail(err); } }));
    on('#rqf', 'submit', async (e) => {
      e.preventDefault();
      const f = e.target.elements;
      await api('POST', '/company/requests', { type: f.type.value, subject: f.subject.value, message: f.message.value });
      toast(t('req_sent')); route();
    });
    on('#kc', 'click', async () => {
      const k = await api('POST', '/company/api-keys', { name: $('#kn').value || 'API' });
      $('#kout').innerHTML = html`<div class="alert ok">${t('key_once')}<br><span class="mono">${k.key}</span></div>`[RAW];
    });
    $$('[data-rk]').forEach((b) => b.addEventListener('click', async () => { await api('DELETE', `/company/api-keys/${b.dataset.rk}`); route(); }));
    on('#wc', 'click', async () => {
      const h = await api('POST', '/webhooks', { url: $('#wu').value, events: $('#we').value ? [$('#we').value] : [] });
      $('#wout').innerHTML = html`<div class="alert ok">${t('secret_once')}<br><span class="mono">${h.secret}</span></div>`[RAW];
    });
    $$('[data-rw]').forEach((b) => b.addEventListener('click', async () => { await api('DELETE', `/webhooks/${b.dataset.rw}`); route(); }));
    // Platform operator: onboard a new client (company + owner account with temporary password)
    on('#ncf', 'submit', async (e) => {
      e.preventDefault();
      const b = formBody(e.target);
      const ownerInfo = b.owner_email ? { email: b.owner_email, name: b.owner_name || undefined, language: b.language } : null;
      delete b.owner_email; delete b.owner_name;
      const r = await api('POST', '/companies', ownerInfo ? { company: b, owner: ownerInfo } : b);
      const co = r.company || r;
      S.companyId = co.id; localStorage.setItem('companyId', co.id); S.session = null;
      await route();
      if (r.owner?.temporary_password) {
        const out = $('#ncf_out') || $('#view');
        out.insertAdjacentHTML('afterbegin', html`<div class="alert ok">${t('temp_pw')}<br><b>${r.owner.email}</b> — <span class="mono">${r.owner.temporary_password}</span></div>`[RAW]);
      } else toast(t('created'));
    });
  }

  route();
})();
