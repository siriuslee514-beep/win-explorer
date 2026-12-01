// Dev host: a stand-in for Antigravity's MCP Apps host, for testing the views against the real server.
//  - spawns server/index.mjs over stdio (same as Antigravity's language server)
//  - serves each ui:// resource (fetched through resources/read) into a sandboxed iframe with the host's default CSP
//  - implements the host side of SEP-1865: ui/initialize, tool-input/tool-result, tools/call (visibility-checked),
//    size-changed (inline only, capped at 800px), toggle-aux-pane, update-model-context, theme changes
// Usage: node scripts/dev-host.mjs [port]   → http://localhost:5199
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.argv.slice(2).find(a => /^\d+$/.test(a)) || process.env.PORT || 5199);
const dataDir = path.join(root, '.dev-data');

// Sample files with the awkward names this plugin exists for.
const fixtures = path.join(dataDir, 'fixtures', '中文 目录 & 测试');
fs.mkdirSync(fixtures, { recursive: true });
const sample = {
  '报告 v1, 最终版.md': '# 测试报告\n\n这是一个用于测试中文路径、空格和逗号的 Markdown 文件。\n',
  'data (copy) 100%.json': '{ "ok": true }\n',
  'index.mjs': 'export const hello = () => "world";\n',
  '截图 2026-11-27.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
};
for (const [name, body] of Object.entries(sample)) {
  const p = path.join(fixtures, name);
  if (!fs.existsSync(p)) fs.writeFileSync(p, body);
}
fs.mkdirSync(path.join(fixtures, '子文件夹'), { recursive: true });

const dryRun = process.argv.includes('--dry-run');
// --simulate-conversation: pretend Antigravity spawned us for the newest brain conversation (ANTIGRAVITY_CONVERSATION_ID).
let simulatedConversation = null;
if (process.argv.includes('--simulate-conversation')) {
  const brain = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  try {
    simulatedConversation = fs.readdirSync(brain).filter(n => uuid.test(n))
      .map(n => ({ n, t: fs.statSync(path.join(brain, n)).mtimeMs })).sort((a, b) => b.t - a.t)[0]?.n || null;
  } catch {}
}
const server = spawn(process.execPath, [path.join(root, 'server', 'index.mjs'), `--data-dir=${path.join(dataDir, 'state')}`], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, ...(dryRun ? { WIN_EXPLORER_DRY_RUN: '1' } : {}), ...(simulatedConversation ? { ANTIGRAVITY_CONVERSATION_ID: simulatedConversation } : {}) },
});
let buf = '', nextId = 1;
const pending = new Map();
server.stdout.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    pending.get(m.id)?.(m); pending.delete(m.id);
  }
});
server.on('exit', c => { console.error(`MCP server exited (${c})`); process.exit(1); });
const rpc = (method, params) => new Promise(resolve => {
  const id = nextId++;
  pending.set(id, resolve);
  server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
});
await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'dev-host', version: '1' } });
server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

const VIEW_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";
const HOST_PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>win-explorer dev host</title>
<style>
  :root { --bg:#f3f4f6; --panel:#fff; --text:#1f2328; --muted:#6b7280; --line:#e5e7eb; }
  :root.dark { --bg:#141517; --panel:#1e1f22; --text:#e3e3e3; --muted:#9aa0a6; --line:#34373c; }
  * { box-sizing:border-box } body { margin:0; font:13px/1.5 "Segoe UI","Microsoft YaHei UI",sans-serif; background:var(--bg); color:var(--text); }
  header { display:flex; gap:10px; align-items:center; padding:10px 16px; border-bottom:1px solid var(--line); background:var(--panel); }
  header b { font-size:14px } header .sp { flex:1 }
  button { font:inherit; padding:4px 10px; border-radius:6px; border:1px solid var(--line); background:var(--panel); color:var(--text); cursor:pointer }
  main { display:grid; grid-template-columns: minmax(0,1fr) 380px; gap:16px; padding:16px; }
  .chat { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px; min-width:0 }
  .bubble { color:var(--muted); margin:0 0 10px } .user { text-align:right; margin-bottom:14px } .user span { display:inline-block; background:#e8f0fe; color:#174ea6; padding:6px 12px; border-radius:12px }
  :root.dark .user span { background:#28406b; color:#d2e3fc }
  textarea { width:100%; height:86px; font:12px Consolas,monospace; border:1px solid var(--line); border-radius:8px; padding:8px; background:var(--bg); color:var(--text) }
  iframe { width:100%; border:0; display:block; background:transparent }
  #inlineHost iframe { height:150px }
  .pane { background:var(--panel); border:1px solid var(--line); border-radius:12px; overflow:hidden; height:660px; display:flex; flex-direction:column }
  .pane .tab { padding:6px 12px; border-bottom:1px solid var(--line); font-size:12px; color:var(--muted) }
  .pane iframe { flex:1 }
  #log { grid-column:1 / -1; height:190px; overflow:auto; background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:8px 12px; font:11px/1.55 Consolas,monospace; white-space:pre-wrap; word-break:break-all }
  #pill { display:none; margin-top:8px; padding:4px 10px; border-radius:12px; background:#e6f4ea; color:#137333; font-size:12px }
</style></head><body>
<header><b>win-explorer · 开发宿主</b><span style="color:var(--muted)">模拟 Antigravity 的 MCP Apps 宿主（沙箱 iframe + 默认 CSP）</span><span class="sp"></span>
<button id="theme">切换深色</button><button id="rerun">重新调用 attach_file_card</button></header>
<main>
  <section class="chat">
    <div class="user"><span>把刚才生成的文件列出来</span></div>
    <p class="bubble">好的，以下是本次生成的文件：</p>
    <div id="inlineHost"></div>
    <div id="pill"></div>
    <details style="margin-top:12px"><summary style="cursor:pointer;color:var(--muted)">attach_file_card 参数（每行一个路径；行首 + 表示新建，~ 表示修改）</summary><textarea id="paths"></textarea></details>
  </section>
  <aside class="pane"><div class="tab">侧边栏 · 文件定位（open_locator_panel）</div><div id="paneHost" style="flex:1;display:flex"></div></aside>
  <div id="log"></div>
</main>
<script>
const FIXTURES = ${JSON.stringify(fixtures)};
const VIEW_CSP = ${JSON.stringify(VIEW_CSP)};
const VARS = {
  light: { '--color-background-primary':'#ffffff','--color-background-secondary':'#f8f9fa','--color-background-tertiary':'#eceef1','--color-text-primary':'#1f1f1f','--color-text-secondary':'#5f6368','--color-text-tertiary':'#80868b','--color-border-primary':'#e3e3e3','--color-text-info':'#0b57d0','--color-background-info':'#e8f0fe','--color-text-danger':'#b3261e','--font-sans':'"Segoe UI","Microsoft YaHei UI",sans-serif' },
  dark:  { '--color-background-primary':'#1e1f20','--color-background-secondary':'#282a2c','--color-background-tertiary':'#333537','--color-text-primary':'#e3e3e3','--color-text-secondary':'#c4c7c5','--color-text-tertiary':'#8e918f','--color-border-primary':'#3c4043','--color-text-info':'#a8c7fa','--color-background-info':'rgba(168,199,250,.16)','--color-text-danger':'#f2b8b5','--font-sans':'"Segoe UI","Microsoft YaHei UI",sans-serif' },
};
let theme = 'light';
const views = [];
const logEl = document.getElementById('log');
function log(dir, m) {
  const s = JSON.stringify(m); const line = document.createElement('div');
  line.textContent = new Date().toLocaleTimeString() + '  ' + dir + '  ' + (s.length > 600 ? s.slice(0, 600) + '…' : s);
  logEl.prepend(line);
}
async function rpc(method, params) {
  const r = await fetch('/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) });
  return r.json();
}
let toolsCache;
async function tools() { if (!toolsCache) toolsCache = (await rpc('tools/list', {})).result.tools; return toolsCache; }

async function mount(host, { uri, tool, args, inline }) {
  host.innerHTML = '';
  const res = await rpc('resources/read', { uri });
  const content = res.result.contents[0];
  if (content.mimeType !== 'text/html;profile=mcp-app') throw new Error('wrong MIME ' + content.mimeType);
  const iframe = document.createElement('iframe');
  // Opaque origin, like Antigravity's isolated frame. ?scriptable=1 drops the sandbox so tests can drive the view's DOM.
  if (!new URLSearchParams(location.search).has('scriptable')) iframe.setAttribute('sandbox', 'allow-scripts');
  const csp = '<meta http-equiv="Content-Security-Policy" content="' + VIEW_CSP + '">';
  iframe.srcdoc = content.text.replace(/<head([^>]*)>/i, '<head$1>' + csp);
  host.appendChild(iframe);
  const view = { iframe, inline, tool, args };
  for (let i = views.length - 1; i >= 0; i--) if (!views[i].iframe.isConnected) views.splice(i, 1); // drop replaced frames
  views.push(view);
  const post = m => { if (!iframe.isConnected) return; log('host→' + (inline ? 'inline' : 'pane'), m); iframe.contentWindow.postMessage(m, '*'); };
  const reply = (id, result) => post({ jsonrpc: '2.0', id, result });
  const replyErr = (id, code, message) => post({ jsonrpc: '2.0', id, error: { code, message } });
  view.post = post;
  window.addEventListener('message', async ev => {
    if (ev.source !== iframe.contentWindow) return;
    const m = ev.data; log((inline ? 'inline' : 'pane') + '→host', m);
    if (!m || m.jsonrpc !== '2.0') return;
    switch (m.method) {
      case 'ui/initialize':
        return reply(m.id, {
          protocolVersion: m.params.protocolVersion,
          hostInfo: { name: 'win-explorer-dev-host', version: '1.0.0' },
          hostCapabilities: { serverTools: {}, openLinks: {}, updateModelContext: { text: {} }, message: { text: {} } },
          hostContext: { theme, styles: { variables: VARS[theme] }, platform: 'web', displayMode: 'inline', locale: 'zh-CN', timeZone: 'Asia/Shanghai', ...(inline ? { containerDimensions: { maxHeight: 800 } } : {}) },
        });
      case 'ui/notifications/initialized': {
        post({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: args } });
        const r = await rpc('tools/call', { name: tool, arguments: args });
        return post({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: r.result });
      }
      case 'tools/call': {
        const t = (await tools()).find(x => x.name === m.params.name);
        const vis = t && t._meta && t._meta.ui && t._meta.ui.visibility;
        if (!t || (vis && vis.length && !vis.includes('app'))) return replyErr(m.id, -32602, 'tool not visible to app: ' + m.params.name);
        const r = await rpc('tools/call', m.params);
        return r.error ? replyErr(m.id, r.error.code, r.error.message) : reply(m.id, r.result);
      }
      case 'ui/notifications/size-changed':
        if (inline && m.params && m.params.height) iframe.style.height = Math.min(800, Math.max(40, m.params.height)) + 'px';
        return;
      case 'com.google.antigravity/toggle-aux-pane':
        log('PREVIEW', m.params);
        return reply(m.id, { isError: false });
      case 'ui/update-model-context': {
        const pill = document.getElementById('pill');
        const text = (m.params.content || []).map(c => c.text).join(' ');
        pill.style.display = text ? 'inline-block' : 'none'; pill.textContent = '📎 ' + text;
        return reply(m.id, {});
      }
      default:
        if (m.id !== undefined && m.method) return replyErr(m.id, -32601, 'Method not found');
    }
  });
}
function inlineArgs() {
  const v = document.getElementById('paths').value.split(/\\n/).map(s => s.trim()).filter(Boolean);
  const pick = mark => v.filter(s => s.startsWith(mark)).map(s => s.slice(1).trim());
  return { created: pick('+'), modified: pick('~'), paths: v.filter(s => !s.startsWith('+') && !s.startsWith('~')), title: '本次生成的文件' };
}
document.getElementById('paths').value = [
  '+ ' + FIXTURES + '\\\\报告 v1, 最终版.md',
  '~ file:///' + (FIXTURES + '\\\\data (copy) 100%.json').replace(/\\\\/g, '/').split('/').map((s, i) => i ? encodeURIComponent(s) : s).join('/'),
  '~ ' + FIXTURES.replace(/\\\\/g, '/') + '/index.mjs:3',
  FIXTURES + '\\\\截图 2026-11-27.png',
  FIXTURES + '\\\\子文件夹',
  FIXTURES + '\\\\不存在.txt',
].join('\\n');
function mountAll() {
  views.length = 0;
  mount(document.getElementById('inlineHost'), { uri: 'ui://win-explorer/file-card.html', tool: 'attach_file_card', args: inlineArgs(), inline: true });
  mount(document.getElementById('paneHost'), { uri: 'ui://win-explorer/locator-panel.html', tool: 'open_locator_panel', args: {}, inline: false });
}
document.getElementById('rerun').onclick = () => mount(document.getElementById('inlineHost'), { uri: 'ui://win-explorer/file-card.html', tool: 'attach_file_card', args: inlineArgs(), inline: true });
document.getElementById('theme').onclick = () => {
  theme = theme === 'light' ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.getElementById('theme').textContent = theme === 'light' ? '切换深色' : '切换浅色';
  for (const v of views) v.post && v.post({ jsonrpc: '2.0', method: 'ui/notifications/host-context-changed', params: { theme, styles: { variables: VARS[theme] } } });
};
mountAll();
</script></body></html>`;

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(HOST_PAGE);
    }
    if (req.method === 'GET' && url.pathname === '/view') {
      const r = await rpc('resources/read', { uri: url.searchParams.get('uri') });
      if (r.error) { res.writeHead(404); return res.end(r.error.message); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': VIEW_CSP, 'cache-control': 'no-store' });
      return res.end(r.result.contents[0].text);
    }
    if (req.method === 'POST' && url.pathname === '/rpc') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { method, params } = JSON.parse(body);
      const r = await rpc(method, params);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(r));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500); res.end(String(e.stack || e));
  }
}).listen(port, () => console.log(`win-explorer dev host → http://localhost:${port}  (fixtures: ${fixtures}, tmp ${os.tmpdir()})`));
