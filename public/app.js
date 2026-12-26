/* Leadscout client: sliding page navigation, paywall, loading states. */
(() => {
  const body = document.body;
  const isDemo = body.dataset.mode === 'demo';
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let busy = false;
  let pollTimer = null;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  /* ------------------------------ toast ------------------------------ */

  let toastTimer = null;
  function toast(message, kind = '') {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.className = `show ${kind}`.trim();
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.className = '';
    }, 4200);
  }

  /* --------------------------- progress bar -------------------------- */

  function progressStart() {
    const el = $('#progress');
    if (el) el.classList.add('on');
  }
  function progressStop() {
    const el = $('#progress');
    if (el) el.classList.remove('on');
  }

  /* ----------------------------- paywall ----------------------------- */

  let paywallTimer = null;
  function openPaywall() {
    const modal = $('#paywall');
    if (!modal) return;
    clearTimeout(paywallTimer);
    modal.hidden = false;
    requestAnimationFrame(() => modal.classList.add('open'));
    setTimeout(() => {
      const first = modal.querySelector('a, button');
      if (first) first.focus();
    }, 40);
  }
  function closePaywall() {
    const modal = $('#paywall');
    if (!modal || modal.hidden) return;
    modal.classList.remove('open');
    clearTimeout(paywallTimer);
    paywallTimer = setTimeout(() => {
      modal.hidden = true;
    }, 190);
  }

  /* ------------------------------ API -------------------------------- */

  async function api(url, data, method = 'POST') {
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: method === 'GET' ? undefined : JSON.stringify(data || {}),
      });
      if (res.status === 401) {
        window.location.replace('/login');
        return { ok: false, status: 401, data: {} };
      }
      let json = {};
      try {
        json = await res.json();
      } catch {
        json = {};
      }
      return { ok: res.ok, status: res.status, data: json };
    } catch {
      return { ok: false, status: 0, data: { error: 'Cannot reach the server. Try again.' } };
    }
  }

  /* -------------------------- page navigation ------------------------ */

  function renderClientError(message) {
    const app = $('#app');
    if (!app) return;
    app.innerHTML = `<section class="center">
      <p class="code">Error</p>
      <h1>Something went wrong.</h1>
      <p class="muted">${escapeHtml(message)}</p>
      <div class="row center"><button class="btn primary" type="button" data-action="reload">Try again</button></div>
    </section>`;
  }

  async function navigate(url, { push = true, replace = false, dir = 'forward' } = {}) {
    if (busy) return;
    const app = $('#app');
    if (!app) {
      window.location.href = url;
      return;
    }
    const target = new URL(url, window.location.href);
    if (target.origin !== window.location.origin) {
      window.location.href = target.href;
      return;
    }

    busy = true;
    progressStart();
    const outClass = reduceMotion ? '' : dir === 'back' ? 'leave-right' : 'leave-left';
    app.classList.remove('enter-left', 'enter-right');
    if (outClass) app.classList.add(outClass);

    let res;
    let html = '';
    try {
      [res] = await Promise.all([
        fetch(target.href, {
          headers: { 'X-Partial': '1', Accept: 'text/html' },
          credentials: 'same-origin',
          cache: 'no-store',
        }),
        sleep(reduceMotion ? 0 : 140),
      ]);
      if (res.status === 401) {
        window.location.replace('/login');
        return;
      }
      html = await res.text();
    } catch (err) {
      console.error('[nav] request failed', err);
      app.classList.remove('enter-left', 'enter-right');
      if (outClass) app.classList.remove(outClass);
      progressStop();
      busy = false;
      renderClientError('Cannot reach the server. Check your connection and try again.');
      return;
    }

    try {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const newApp = doc.getElementById('app');
      if (!newApp) {
        // Not our HTML (proxy error page etc.). Use the normal navigation.
        window.location.href = target.href;
        return;
      }

      app.classList.remove('enter-left', 'enter-right');
      if (outClass) app.classList.remove(outClass);
      closePaywall();
      app.innerHTML = newApp.innerHTML;
      document.title = doc.title;

      const newNav = doc.getElementById('site-nav');
      const nav = $('#site-nav');
      if (newNav && nav) nav.innerHTML = newNav.innerHTML;

      const newBody = doc.body;
      body.dataset.plan = newBody.dataset.plan || body.dataset.plan;
      body.dataset.page = newBody.dataset.page || '';
      body.dataset.autoPaywall = newBody.dataset.autoPaywall || '';

      const finalUrl = new URL(res.url || target.href);
      const statePath = finalUrl.pathname + finalUrl.search;
      if (push) history.pushState({}, '', statePath);
      else if (replace) history.replaceState({}, '', statePath);

      window.scrollTo(0, 0);

      if (!reduceMotion) {
        void app.offsetWidth; // restart the CSS animation
        app.classList.add(dir === 'back' ? 'enter-left' : 'enter-right');
        setTimeout(() => app.classList.remove('enter-left', 'enter-right'), 320);
      }

      afterSwap();
    } catch (err) {
      console.error('[nav] swap failed', err);
      renderClientError('The page could not be shown. Reload and try again.');
    } finally {
      progressStop();
      busy = false;
    }
  }

  /* --------------------------- scrape state -------------------------- */

  function applyScrapeState(scrape) {
    const box = $('[data-refresh-box]');
    if (!box || !scrape) return;
    const running = Boolean(scrape.running);
    const failed = scrape.phase === 'error';
    if (!running && !failed && scrape.phase === 'idle' && !scrape.message) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.classList.toggle('running', running);
    box.classList.toggle('failed', failed);
    const fill = $('[data-refresh-fill]', box);
    const pct = scrape.total
      ? Math.min(100, Math.round((scrape.scanned / scrape.total) * 100))
      : running
        ? 8
        : 100;
    if (fill) fill.style.width = `${pct}%`;
    const text = $('[data-refresh-text]', box);
    if (text) {
      text.textContent =
        scrape.message ||
        (running
          ? `Working… ${scrape.scanned || 0}/${scrape.total || '?'}`
          : failed
            ? scrape.error || 'Refresh failed.'
            : 'Done.');
    }
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      const res = await api('/api/scrape/status', null, 'GET');
      if (!res.ok) return;
      const scrape = res.data.scrape;
      applyScrapeState(scrape);
      if (scrape && !scrape.running) {
        clearInterval(pollTimer);
        pollTimer = null;
        if (scrape.phase === 'done') {
          toast(scrape.message || 'Leads refreshed.');
          await navigate('/leads', { push: true });
        } else if (scrape.phase === 'error') {
          toast(scrape.error || 'Refresh failed.', 'error');
        }
      }
    }, 900);
  }

  async function syncScrapeBox() {
    if (isDemo || body.dataset.plan !== 'premium') return;
    const box = $('[data-refresh-box]');
    if (!box) return;
    const res = await api('/api/scrape/status', null, 'GET');
    if (!res.ok || !res.data.scrape) return;
    applyScrapeState(res.data.scrape);
    if (res.data.scrape.running) startPolling();
  }

  /* ------------------------------ actions ---------------------------- */

  async function doLogout(button) {
    if (button) button.disabled = true;
    try {
      await fetch('/logout', {
        method: 'POST',
        headers: { 'X-Partial': '1' },
        credentials: 'same-origin',
      });
    } catch {
      /* the replace below still hits the server */
    }
    // Replace the history entry so Back cannot return to a signed-in page.
    window.location.replace('/login');
  }

  async function doPlan(action, button) {
    if (button) button.disabled = true;
    const res = await api(action === 'upgrade' ? '/api/upgrade' : '/api/downgrade', {});
    if (!res.ok) {
      if (button) button.disabled = false;
      toast(res.data.error || 'Could not change the plan.', 'error');
      return;
    }
    if (action === 'upgrade') {
      toast('Premium is active (test mode — no charge).');
      await navigate('/leads', { push: true });
    } else {
      toast('You are back on the Free plan.');
      await navigate('/account', { push: true });
    }
  }

  async function handleExport() {
    if (body.dataset.plan === 'free') {
      openPaywall();
      return;
    }
    window.location.href = '/export.csv';
  }

  async function handleRefresh(button) {
    if (body.dataset.plan === 'free') {
      openPaywall();
      return;
    }
    if (button) button.disabled = true;
    const res = await api('/api/refresh', {});
    if (button) button.disabled = false;
    if (res.status === 402) {
      openPaywall();
      return;
    }
    if (!res.ok && res.status !== 409) {
      toast(res.data.error || 'Could not start the refresh.', 'error');
      return;
    }
    if (res.data.scrape) applyScrapeState(res.data.scrape);
    if (!isDemo) startPolling();
  }

  async function handleSync(action, button) {
    if (body.dataset.plan === 'free') {
      openPaywall();
      return;
    }
    const path = action === 'sync-airtable' ? '/api/sync/airtable' : '/api/sync/zapier';
    const serial = button.dataset.serial || '';
    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = 'Sending…';
    const res = await api(path, serial ? { serial } : {});
    button.disabled = false;
    button.textContent = oldText;
    if (res.status === 402) {
      openPaywall();
      return;
    }
    if (res.ok) toast(res.data.message || 'Sent.');
    else toast(res.data.error || 'Could not send. Check the MCP connection.', 'error');
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied: ${text}`);
    } catch {
      toast('Could not copy. Select the text and copy it manually.', 'error');
    }
  }

  /* --------------------------- leads list ----------------------------- */

  let rowsSeq = 0;
  let rowsTimer = null;

  function leadQueryParams() {
    const params = new URLSearchParams();
    const search = $('#lead-search');
    const cat = $('#lead-category');
    const ind = $('#lead-industry');
    const view = $('#lead-view');
    const contact = $('#lead-contact');
    if (search?.value.trim()) params.set('q', search.value.trim());
    if (cat?.value) params.set('cat', cat.value);
    if (ind?.value) params.set('ind', ind.value);
    if (view?.value) params.set('view', view.value);
    if (contact?.value && contact.value !== 'any') params.set('contact', contact.value);
    return params;
  }

  // Ask the server for rows: the first batch after a filter change, or the next
  // batch when the user presses "Load more".
  async function loadLeadRows({ append = false } = {}) {
    const wrap = $('[data-leads-list]');
    if (!wrap) return;
    const tbody = $('[data-leads-body]', wrap);
    if (!tbody) return;
    const nextOffset = wrap.dataset.nextOffset || '';
    const nextCursor = wrap.dataset.nextCursor || '';
    if (append && !nextCursor && !nextOffset) return;
    const params = leadQueryParams();
    if (append) {
      // The cursor keeps batches contiguous when new leads arrive mid-session.
      if (nextCursor) params.set('after', nextCursor);
      if (nextOffset) params.set('offset', nextOffset);
    }
    const seq = ++rowsSeq;
    wrap.classList.add('loading');
    try {
      const res = await fetch(`${wrap.dataset.rowsUrl}?${params.toString()}`, {
        headers: { 'X-Partial': '1', Accept: 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      if (seq !== rowsSeq) return;
      if (append) tbody.insertAdjacentHTML('beforeend', data.html || '');
      else tbody.innerHTML = data.html || '';
      wrap.dataset.nextOffset = data.nextOffset == null ? '' : String(data.nextOffset || '');
      wrap.dataset.nextCursor = data.nextCursor == null ? '' : String(data.nextCursor || '');
      const count = $('[data-result-count]');
      if (count && data.countText) count.textContent = data.countText;
      const more = $('[data-load-more]');
      if (more) more.hidden = data.nextOffset == null;
      const info = $('[data-load-info]');
      if (info) info.textContent = data.total ? `Showing ${data.shown} of ${data.total}` : '';
      const empty = $('[data-search-empty]');
      if (empty) empty.hidden = (data.total || 0) !== 0;
    } catch (err) {
      console.error('[leads] rows request failed', err);
    } finally {
      if (seq === rowsSeq) wrap.classList.remove('loading');
    }
  }

  function queueLeadRows() {
    clearTimeout(rowsTimer);
    rowsTimer = setTimeout(() => loadLeadRows({ append: false }), 180);
  }

  /* ------------------------------ events ----------------------------- */

  document.addEventListener('click', (e) => {
    const modal = $('#paywall');
    if (modal && !modal.hidden && e.target === modal) {
      closePaywall();
      return;
    }
    if (e.target.closest('[data-close-modal]')) {
      closePaywall();
      return;
    }

    const copyBtn = e.target.closest('[data-action="copy"]');
    if (copyBtn) {
      copyText(copyBtn.dataset.copy || '');
      return;
    }

    const loadMore = e.target.closest('[data-load-more]');
    if (loadMore) {
      loadMore.disabled = true;
      loadLeadRows({ append: true }).finally(() => {
        const btn = $('[data-load-more]');
        if (btn) btn.disabled = false;
      });
      return;
    }

    const actionEl = e.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'reload') {
        window.location.reload();
        return;
      }
      if (action === 'logout') {
        e.preventDefault();
        doLogout(actionEl);
        return;
      }
      if (action === 'upgrade' || action === 'downgrade') {
        e.preventDefault();
        doPlan(action, actionEl);
        return;
      }
      if (action === 'export') {
        e.preventDefault();
        handleExport(actionEl);
        return;
      }
      if (action === 'refresh') {
        e.preventDefault();
        handleRefresh(actionEl);
        return;
      }
      if (action === 'sync-airtable' || action === 'sync-zapier') {
        e.preventDefault();
        if (isDemo) {
          toast('This is the demo. Airtable and Zapier sync work in the full version.');
        } else {
          handleSync(action, actionEl);
        }
        return;
      }
      if (action === 'demo-note') {
        e.preventDefault();
        toast('This is the demo. Airtable and Zapier sync work in the full version.');
        return;
      }
    }

    const paywallTrigger = e.target.closest('[data-paywall]');
    if (paywallTrigger && !isDemo && body.dataset.plan === 'free') {
      e.preventDefault();
      openPaywall();
      return;
    }

    const premiumEl = e.target.closest('[data-premium]');
    if (premiumEl && !isDemo && body.dataset.plan === 'free') {
      e.preventDefault();
      openPaywall();
      return;
    }

    const link = e.target.closest('a[href]');
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    if (link.target && link.target !== '_self') return;
    if (link.hasAttribute('download') || link.dataset.external !== undefined) return;
    const href = link.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return;
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) return;
    e.preventDefault();
    if (url.pathname === window.location.pathname && url.search === window.location.search) return;
    navigate(url.pathname + url.search + url.hash, { dir: 'forward' });
  });

  document.addEventListener('submit', async (e) => {
    const form = e.target.closest('form[data-ajax]');
    if (!form) return;
    e.preventDefault();
    if (form.dataset.busy === '1') return;
    form.dataset.busy = '1';

    const button = form.querySelector('button[type="submit"]');
    const oldText = button ? button.textContent : '';
    if (button) {
      button.disabled = true;
      button.textContent = form.dataset.busyText || 'Please wait…';
    }
    const errorEl = form.querySelector('[data-form-error]') || $('[data-form-error]');
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }

    const payload = Object.fromEntries(new FormData(form).entries());
    try {
      const res = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Partial': '1', Accept: 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });
      let data = {};
      try {
        data = await res.json();
      } catch {
        data = {};
      }
      if (res.ok && data.ok) {
        const next = data.next || form.dataset.next || '/home';
        if (/^https?:/i.test(next)) {
          window.location.href = next;
          return;
        }
        await navigate(next, { replace: true });
        return;
      }
      if (errorEl) {
        errorEl.textContent = data.error || 'Something went wrong. Try again.';
        errorEl.hidden = false;
      }
    } catch (err) {
      console.error('[form] request failed', err);
      if (errorEl) {
        errorEl.textContent = 'Cannot reach the server. Try again.';
        errorEl.hidden = false;
      }
    } finally {
      form.dataset.busy = '';
      if (button) {
        button.disabled = false;
        button.textContent = oldText;
      }
    }
  });

  document.addEventListener('focusin', (e) => {
    const input = e.target.closest('[data-premium-input]');
    if (input && !isDemo && body.dataset.plan === 'free') {
      input.blur();
      openPaywall();
    }
  });

  document.addEventListener('input', (e) => {
    const input = e.target.closest('#lead-search');
    if (!input) return;
    if (!isDemo && body.dataset.plan === 'free') return;
    queueLeadRows();
  });

  document.addEventListener('change', (e) => {
    if (!e.target.closest('#lead-category, #lead-view, #lead-industry, #lead-contact')) return;
    loadLeadRows({ append: false });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePaywall();
  });

  window.addEventListener('popstate', () => {
    navigate(window.location.pathname + window.location.search, { push: false, dir: 'back' });
  });

  // If the browser restores a cached page (Back after logout), load it fresh.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) window.location.reload();
  });

  /* ------------------------------ init ------------------------------- */

  function afterSwap() {
    if (!isDemo && body.dataset.autoPaywall === '1') {
      setTimeout(openPaywall, 120);
    }
    if (isDemo) return;
    syncScrapeBox();
  }

  afterSwap();
})();
