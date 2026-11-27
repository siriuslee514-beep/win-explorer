/*
 * Minimal MCP Apps (SEP-1865) view-side bridge — JSON-RPC 2.0 over window.parent.postMessage.
 *   view → host : ui/initialize (request) · ui/notifications/initialized · tools/call · ui/update-model-context
 *                 ui/notifications/size-changed · com.google.antigravity/toggle-aux-pane (Antigravity extension)
 *   host → view : ui/notifications/tool-input · tool-result · tool-cancelled · host-context-changed · ping
 * Register listeners with Host.on() BEFORE Host.connect() so the first tool-result is never missed.
 */
const Host = (() => {
  const PROTOCOL_VERSION = '2026-01-26';
  const inFrame = window.parent && window.parent !== window;
  let seq = 0;
  const pending = new Map();
  const listeners = Object.create(null);
  let caps = {}, ctx = {}, info = null, connected = false;

  function post(msg) { if (inFrame) window.parent.postMessage(msg, '*'); }

  function request(method, params, timeout = 30000) {
    if (!inFrame) return Promise.reject(Object.assign(new Error('不在 Antigravity 宿主中运行'), { code: -32000 }));
    const id = `wx-${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(Object.assign(new Error(`${method} 超时`), { code: -32001 })); }, timeout);
      pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject: e => { clearTimeout(timer); reject(e); },
      });
      post({ jsonrpc: '2.0', id, method, params: params || {} });
    });
  }

  function notify(method, params) { post({ jsonrpc: '2.0', method, params: params || {} }); }

  function on(method, fn) { (listeners[method] ||= []).push(fn); }
  function emit(method, params) {
    for (const fn of listeners[method] || []) { try { fn(params); } catch (e) { console.error(e); } }
  }

  window.addEventListener('message', ev => {
    if (ev.source !== window.parent) return;
    const m = ev.data;
    if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0') return;
    if (m.method === undefined) {                          // response to one of our requests
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.error) p.reject(Object.assign(new Error(m.error.message || 'RPC error'), { code: m.error.code, data: m.error.data }));
      else p.resolve(m.result);
      return;
    }
    if (m.id !== undefined && m.id !== null) {             // request from the host
      if (m.method === 'ping' || m.method === 'ui/resource-teardown') post({ jsonrpc: '2.0', id: m.id, result: {} });
      else post({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
      emit(m.method, m.params || {});
      return;
    }
    if (m.method === 'ui/notifications/host-context-changed') { ctx = { ...ctx, ...(m.params || {}) }; applyTheme(ctx); }
    emit(m.method, m.params || {});
  });

  function applyTheme(c) {
    const root = document.documentElement;
    if (c.theme === 'dark' || c.theme === 'light') root.dataset.theme = c.theme;
    const vars = c.styles && c.styles.variables;
    if (vars && typeof vars === 'object') {
      for (const [k, v] of Object.entries(vars)) if (k.startsWith('--') && v != null && v !== '') root.style.setProperty(k, String(v));
    }
    const fonts = c.styles && c.styles.css && c.styles.css.fonts;
    if (fonts && !document.getElementById('host-fonts')) {
      const st = document.createElement('style');
      st.id = 'host-fonts';
      st.textContent = fonts;
      document.head.appendChild(st);
    }
  }

  async function connect(appInfo) {
    if (!inFrame) return false;
    const res = await request('ui/initialize', { protocolVersion: PROTOCOL_VERSION, appInfo, appCapabilities: {} }, 15000);
    caps = (res && res.hostCapabilities) || {};
    ctx = (res && res.hostContext) || {};
    info = (res && res.hostInfo) || null;
    applyTheme(ctx);
    notify('ui/notifications/initialized', {});
    connected = true;
    return true;
  }

  const textOf = r => ((r && r.content) || []).filter(c => c && c.type === 'text').map(c => c.text).join('\n').replace(/^错误:\s*/, '');

  async function callTool(name, args) {
    const r = await request('tools/call', { name, arguments: args || {} }, 60000);
    if (r && r.isError) throw new Error(textOf(r) || `${name} 调用失败`);
    return r;
  }

  /**
   * Inline frames grow to the reported height (Antigravity caps at 800px); pane/global views ignore it.
   * Measuring is synchronous (forces layout), so resizeNow() works even while Chromium throttles rendering of an
   * off-screen or background frame — when ResizeObserver and requestAnimationFrame callbacks stall.
   */
  let resizeTarget = null, lastHeight = 0, resizeTimer = 0;
  function resizeNow() {
    if (!inFrame || !resizeTarget) return;
    const h = Math.ceil(resizeTarget.getBoundingClientRect().bottom + parseFloat(getComputedStyle(document.body).marginBottom || 0) + 2);
    if (h < 30 || Math.abs(h - lastHeight) < 1) return; // ignore pre-layout measurements (would collapse the frame)
    lastHeight = h;
    notify('ui/notifications/size-changed', { height: h });
  }
  function autoResize(el) {
    if (!inFrame) return;
    resizeTarget = el;
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resizeNow, 16); }).observe(el);
    }
    resizeNow();
  }

  return {
    inFrame, connect, request, notify, on, callTool, textOf, autoResize, resizeNow,
    get caps() { return caps; },
    get context() { return ctx; },
    get hostInfo() { return info; },
    get connected() { return connected; },
  };
})();
