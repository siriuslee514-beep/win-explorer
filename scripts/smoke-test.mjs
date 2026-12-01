// Smoke test: drives server/index.mjs over stdio exactly like Antigravity's language server does.
// Usage: node scripts/smoke-test.mjs [--reveal] [--clipboard]
//   --reveal     really opens an Explorer window
//   --clipboard  really writes to the Windows clipboard
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const doReveal = process.argv.includes('--reveal');
const fixtures = path.join(process.env.WIN_EXPLORER_TEST_DIR || path.join(os.tmpdir(), 'win-explorer-test'), '中文 目录 & 测试');
fs.mkdirSync(fixtures, { recursive: true });
const mdFile = path.join(fixtures, '报告 v1, 最终版.md');
const jsonFile = path.join(fixtures, 'data (copy) 100%.json');
fs.writeFileSync(mdFile, '# 测试报告\n');
fs.writeFileSync(jsonFile, '{"ok":true}\n');
const dataDir = path.join(fixtures, '..', 'plugin-data');

// Simulate Antigravity's spawn environment: a real conversation ID (if this machine has one) and a fake secret
// that must never end up in runtime.json.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const brainDir = path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
const convId = fs.existsSync(brainDir) ? fs.readdirSync(brainDir).find(n => UUID.test(n)) : undefined;
const FAKE_SECRET = 'csrf-secret-should-never-leak-7731';
fs.rmSync(path.join(dataDir, 'runtime.json'), { force: true });
const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs'), `--data-dir=${dataDir}`], {
  stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, ANTIGRAVITY_CSRF_TOKEN: FAKE_SECRET, ...(convId ? { ANTIGRAVITY_CONVERSATION_ID: convId } : {}) },
});
child.stderr.on('data', d => process.stderr.write(`  [stderr] ${d}`));
let buf = '';
const pending = new Map();
child.stdout.on('data', d => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg); pending.delete(msg.id);
  }
});
let nextId = 1;
const rpc = (method, params) => new Promise((resolve, reject) => {
  const id = nextId++;
  const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), 20000);
  pending.set(id, m => { clearTimeout(t); m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result); });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
});
const call = (name, args) => rpc('tools/call', { name, arguments: args });

let failures = 0;
function check(label, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`);
  if (!cond) failures++;
}

try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  check('initialize', init.capabilities.tools && init.capabilities.resources, `protocol ${init.protocolVersion}`);

  const { tools } = await rpc('tools/list', {});
  const byName = Object.fromEntries(tools.map(t => [t.name, t]));
  check('attach_file_card → inline ui://', byName.attach_file_card?._meta?.ui?.resourceUri === 'ui://win-explorer/file-card.html');
  check('attach_file_card has no entrypoints (renders in chat)', !byName.attach_file_card?._meta?.['com.google.antigravity/ui']);
  const eps = byName.open_locator_panel?._meta?.['com.google.antigravity/ui']?.entrypoints?.map(e => e.type).join(',');
  check('open_locator_panel entrypoints', eps === 'aux_pane,global', eps);
  const appOnly = tools.filter(t => t._meta?.ui?.visibility?.join() === 'app').map(t => t.name);
  check('app-only tools hidden from model', appOnly.length === 8, appOnly.join(', '));

  const { resources } = await rpc('resources/list', {});
  for (const r of resources) {
    const read = await rpc('resources/read', { uri: r.uri });
    const c = read.contents[0];
    check(`resources/read ${r.uri}`, c.mimeType === 'text/html;profile=mcp-app' && c.text.length > 1000, `${(c.text.length / 1024).toFixed(1)} KB`);
  }

  const inputs = [
    mdFile,                                             // plain Windows path with Chinese, space, comma, &
    pathToFileURL(jsonFile).href,                       // percent-encoded file:// URI
    mdFile.replace(/\\/g, '/') + ':12',                 // forward slashes + :line suffix
    `"${jsonFile}"`,                                    // wrapped in quotes
    path.join(fixtures, '不存在的文件.txt'),             // missing
  ];
  const res = await call('attach_file_card', { paths: inputs, title: '冒烟测试' });
  const files = res.structuredContent.files;
  check('attach_file_card resolves file:// + :line + quotes, dedupes', files.length === 3, files.map(f => `${f.name}${f.exists ? '' : '(missing)'}`).join(' | '));
  check('missing file flagged', files.some(f => !f.exists && f.name === '不存在的文件.txt'));
  check('folder = common dir', res.structuredContent.folder === fixtures, res.structuredContent.folder);

  const def = await call('attach_file_card', {});
  check('attach_file_card {} → latest artifacts', def.structuredContent.source === 'artifacts', `${def.structuredContent.title} · ${def.structuredContent.files.length} files`);

  const browser = await call('open_locator_panel', {});
  check('open_locator_panel {} → artifacts view', browser.structuredContent.view === 'artifacts', `${browser.structuredContent.conversations.length} conversations; first: ${browser.structuredContent.conversations[0]?.title || '-'}`);
  const browser2 = await call('open_locator_panel', { path: mdFile });
  check('open_locator_panel {path:file} → parent + highlight', browser2.structuredContent.highlight === mdFile && browser2.structuredContent.listing.path === fixtures);

  const loc = await call('list_locations', {});
  check('list_locations', loc.structuredContent.quick.length >= 2, loc.structuredContent.quick.map(q => `${q.name}=${q.path}`).join(' | ') + ' | drives ' + loc.structuredContent.drives.map(d => d.name).join(''));

  const listing = await call('browse_folder', { path: os.homedir() });
  check('browse_folder home', listing.structuredContent.total > 0, `${listing.structuredContent.total} entries, ${listing.structuredContent.hiddenCount} hidden`);

  const st = await call('set_state', { favorites: [fixtures], folderDblClick: 'reveal' });
  check('set_state persists', fs.existsSync(path.join(dataDir, 'state.json')) && st.structuredContent.favorites[0] === fixtures);

  const bad = await call('select_in_explorer', {});
  check('reveal without path → isError', bad.isError === true);

  // ── v1.1: current conversation, recent artifacts, workspaces, diagnostics ──
  const convs = (await call('list_conversations', {})).structuredContent;
  check('list_conversations returns recent[]', Array.isArray(convs.recent), `${convs.recent.length} recent; newest: ${convs.recent[0]?.name || '-'} (${convs.recent[0]?.conversationTitle || '-'})`);
  if (convId) {
    check('env ANTIGRAVITY_CONVERSATION_ID → current conversation first', convs.conversations[0]?.id === convId && convs.conversations[0]?.current === true && convs.current?.source === 'env');
    const cur = (await call('attach_file_card', {})).structuredContent;
    check('attach_file_card {} → current conversation', cur.conversation?.id === convId && cur.title.startsWith('本会话产出'), cur.title);
  } else {
    console.log('SKIP  current-conversation checks (no brain conversations on this machine)');
  }
  const rec = (await call('attach_file_card', { conversation_id: 'recent' })).structuredContent;
  check("attach_file_card {conversation_id:'recent'}", rec.source === 'recent' && Array.isArray(rec.files), rec.title);
  check('list_locations returns workspaces[]', Array.isArray(loc.structuredContent.workspaces), loc.structuredContent.workspaces.map(w => w.path).join(' | ') || '(none recorded yet)');

  // _meta from the host: a real conversation ID is picked up, an unknown one is ignored.
  if (convId) {
    const viaMeta = await rpc('tools/call', { name: 'list_conversations', arguments: {}, _meta: { 'com.example/ctx': { conversationId: convId } } });
    check('_meta conversationId recognized', viaMeta.structuredContent.current?.source === '_meta');
    const bogus = await rpc('tools/call', { name: 'list_conversations', arguments: {}, _meta: { conversationId: '00000000-0000-4000-8000-000000000000' } });
    check('_meta with unknown conversationId ignored', bogus.structuredContent.current?.source === 'env');
  }
  // The exact keys Antigravity really sends (observed in runtime.json).
  if (convId) {
    const real = await rpc('tools/call', { name: 'attach_file_card', arguments: {}, _meta: { 'antigravity.google/conversation_id': convId, 'antigravity.google/artifacts_dir': path.join(brainDir, convId), progressToken: 1 } });
    check('Antigravity _meta conversation_id → this conversation', real.structuredContent.conversation?.id === convId && real.structuredContent.conversation?.current === true);
  }
  const freshId = '12345678-90ab-4cde-8f01-23456789abcd';
  // created / modified → status tags; relative directory for the card's "folder once" layout.
  const tagged = (await call('attach_file_card', { created: [mdFile], modified: [jsonFile], paths: [mdFile] })).structuredContent;
  const taggedFile = n => tagged.files.find(f => f.name === n);
  check('created / modified → status tags (duplicate keeps first status)', tagged.files.length === 2 && taggedFile(path.basename(mdFile))?.status === 'new' && taggedFile(path.basename(jsonFile))?.status === 'modified');
  check('relDir relative to the card folder', tagged.files.every(f => f.relDir === ''), `folder ${tagged.folder}`);
  const fresh = await rpc('tools/call', { name: 'attach_file_card', arguments: {}, _meta: { 'antigravity.google/conversation_id': freshId, 'antigravity.google/artifacts_dir': path.join(brainDir, freshId) } });
  check('new conversation without artifacts → empty card, not another conversation', fresh.structuredContent.conversation?.id === freshId && fresh.structuredContent.files.length === 0, fresh.structuredContent.title);
  await new Promise(r => setTimeout(r, 200));
  const runtimeRaw = fs.readFileSync(path.join(dataDir, 'runtime.json'), 'utf8');
  const runtime = JSON.parse(runtimeRaw);
  check('runtime.json written', runtime.version && runtime.node, `node ${runtime.node}, cwd ${runtime.cwd}`);
  check('runtime.json records secret env by NAME only', runtime.env.ANTIGRAVITY_CSRF_TOKEN === '(set)' && !runtimeRaw.includes(FAKE_SECRET));
  if (convId) check('runtime.json keeps whitelisted conversation ID + _meta keys', runtime.env.ANTIGRAVITY_CONVERSATION_ID === convId && Array.isArray(runtime.callMeta?.keys), `callMeta keys: ${runtime.callMeta?.keys.join(', ')}`);

  if (process.argv.includes('--clipboard')) {   // overwrites the clipboard, so opt-in only
    const cp = await call('copy_text', { text: mdFile });
    check('copy_text (clipboard)', !cp.isError, cp.content[0].text);
  }

  if (doReveal) {
    const rv = await call('select_in_explorer', { path: pathToFileURL(mdFile).href });
    check('select_in_explorer (real Explorer window)', !rv.isError, rv.content[0].text);
  }
} catch (e) {
  check('unexpected error', false, e.stack);
} finally {
  child.stdin.end();
  setTimeout(() => process.exit(failures ? 1 : 0), 300);
  console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
}
