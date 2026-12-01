#!/usr/bin/env node
/**
 * win-explorer — Antigravity MCP App server (zero dependencies).
 *
 * Speaks MCP JSON-RPC over stdio, declares `tools` + `resources`, and serves two
 * single-file MCP App views (SEP-1865, MIME text/html;profile=mcp-app):
 *   ui://win-explorer/file-card.html  — file card rendered inside the chat stream
 *   ui://win-explorer/locator-panel.html     — side pane / global file browser
 *
 * Windows actions never go through a shell string:
 *   reveal  → explorer.exe /select,"<path>"   (spawn, verbatim args)
 *   open    → explorer.exe "<path>"  or an editor executable with the path as argv
 * so Chinese characters, spaces, commas, & and % in paths are passed through intact.
 */
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const VERSION = '1.2.0';
const SERVER_NAME = 'win-explorer';
const IS_WIN = process.platform === 'win32';
const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UI_DIR = process.env.WIN_EXPLORER_UI_DIR || path.join(PLUGIN_ROOT, 'dist');
const URI_CARD = 'ui://win-explorer/file-card.html';
const URI_PANEL = 'ui://win-explorer/locator-panel.html';
const MCP_APP_MIME = 'text/html;profile=mcp-app';
const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_LIST = 800;
const MAX_INLINE_PATHS = 200;

// ───────────────────────────── logging / args ─────────────────────────────

function log(...a) {
  try { process.stderr.write(`[${SERVER_NAME}] ${a.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`); } catch {}
}

function argValue(name) {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === `--${name}`) return argv[i + 1];
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return undefined;
}

function resolveDataDir() {
  const raw = argValue('data-dir') || process.env.WIN_EXPLORER_DATA_DIR;
  if (raw && !raw.includes('${')) return raw;
  return path.join(geminiDir(), 'antigravity', 'plugin_data', SERVER_NAME);
}

function geminiDir() {
  return process.env.WIN_EXPLORER_GEMINI_DIR || process.env.ANTIGRAVITY_GEMINI_DIR || path.join(os.homedir(), '.gemini');
}

const DATA_DIR = resolveDataDir();
const STATE_FILE = path.join(DATA_DIR, 'state.json');

// ───────────────────────────── persisted state ─────────────────────────────

const DEFAULT_STATE = {
  favorites: [],            // pinned folders / files
  showHidden: false,        // show dotfiles & system entries in the browser
  folderDblClick: 'open',   // inline card: double-click a folder → 'open' it or 'reveal' it in its parent
  openTextWith: 'auto',     // 'auto' | 'system' | 'antigravity' | 'vscode' | 'notepad' | 'custom'
  editorPath: '',           // custom editor executable when openTextWith === 'custom'
  sort: 'name',             // browser sort: 'name' | 'mtime' | 'size'
  lastPath: '',
};
const ENUMS = {
  folderDblClick: ['open', 'reveal'],
  openTextWith: ['auto', 'system', 'antigravity', 'vscode', 'notepad', 'custom'],
  sort: ['name', 'mtime', 'size'],
};

let state = { ...DEFAULT_STATE };
try {
  const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  state = sanitizeState({ ...DEFAULT_STATE, ...saved });
} catch {}

function sanitizeState(s) {
  const out = { ...DEFAULT_STATE };
  if (Array.isArray(s.favorites)) out.favorites = [...new Set(s.favorites.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()))].slice(0, 60);
  if (typeof s.showHidden === 'boolean') out.showHidden = s.showHidden;
  for (const k of Object.keys(ENUMS)) if (ENUMS[k].includes(s[k])) out[k] = s[k];
  if (typeof s.editorPath === 'string') out.editorPath = s.editorPath.trim().slice(0, 1000);
  if (typeof s.lastPath === 'string') out.lastPath = s.lastPath.slice(0, 2000);
  return out;
}

let saveChain = Promise.resolve();
let saveSeq = 0;
/** Writes are serialized and atomic (tmp + rename), so concurrent tool calls can't clobber each other. */
function saveState() {
  const run = async () => {
    await fsp.mkdir(DATA_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.${process.pid}.${++saveSeq}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
    await fsp.rename(tmp, STATE_FILE);
  };
  saveChain = saveChain.then(run, run);
  return saveChain;
}

// ───────────────────────────── path handling ─────────────────────────────

const WRAPPERS = { '"': '"', "'": "'", '`': '`', '<': '>' };

/** Turn whatever the model or user pasted into an absolute local path. */
function expandInput(raw, baseDir) {
  if (typeof raw !== 'string') throw new Error('路径必须是字符串');
  let s = raw.trim();
  const md = s.match(/^\[[^\]]*\]\((.+)\)$/); // markdown link [name](path)
  if (md) s = md[1].trim();
  while (s.length >= 2 && WRAPPERS[s[0]] && s.endsWith(WRAPPERS[s[0]])) s = s.slice(1, -1).trim();
  if (!s) throw new Error('路径为空');

  if (/^file:/i.test(s)) s = fileUriToPath(s);

  if (IS_WIN) {
    s = s.replace(/%([^%\\/:*?"<>|]+)%/g, (m, name) => {
      const key = Object.keys(process.env).find(k => k.toLowerCase() === name.toLowerCase());
      return key ? process.env[key] : m;
    });
  }
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) s = path.join(os.homedir(), s.slice(1));

  if (IS_WIN) {
    let m;
    if ((m = s.match(/^\/mnt\/([a-zA-Z])(?:\/(.*))?$/))) s = `${m[1].toUpperCase()}:\\${(m[2] || '').replace(/\//g, '\\')}`; // WSL
    else if ((m = s.match(/^[\\/]([a-zA-Z]:[\\/].*)$/))) s = m[1];                                                             // /C:/x
    else if ((m = s.match(/^\/([a-zA-Z])(\/.*)?$/))) s = `${m[1].toUpperCase()}:${(m[2] || '/').replace(/\//g, '\\')}`;        // /c/x (git-bash)
    if (/^[a-zA-Z]:$/.test(s)) s += '\\';
  }
  return path.resolve(baseDir || os.homedir(), s);
}

function fileUriToPath(uri) {
  try {
    return fileURLToPath(new URL(uri));
  } catch {
    let rest = uri.replace(/^file:\/*/i, '');
    try { rest = decodeURIComponent(rest); } catch {}
    if (IS_WIN) return /^[a-zA-Z]:/.test(rest) ? rest : `\\\\${rest}`;
    return `/${rest}`;
  }
}

async function statSafe(p) {
  try { return await fsp.stat(p); } catch { return null; }
}

/** Resolve a path, tolerating `file.ts:42`, `#L10` and stray percent-encoding. */
async function resolveFlexible(raw, baseDir) {
  const first = expandInput(raw, baseDir);
  const candidates = [first];
  const suffix = first.match(/^(.*?)(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)$/);
  if (suffix && suffix[1] && !/^[a-zA-Z]:$/.test(suffix[1])) candidates.push(suffix[1]);
  if (/%[0-9a-fA-F]{2}/.test(first)) { try { candidates.push(decodeURIComponent(first)); } catch {} }
  for (const c of candidates) {
    const st = await statSafe(c);
    if (st) return { path: c, stat: st };
  }
  return { path: first, stat: null };
}

async function nearestExistingParent(p) {
  let cur = path.dirname(p);
  for (let i = 0; i < 64; i++) {
    const st = await statSafe(cur);
    if (st?.isDirectory()) return cur;
    const up = path.dirname(cur);
    if (up === cur) return null;
    cur = up;
  }
  return null;
}

const HIDDEN_NAMES = new Set([
  'desktop.ini', 'thumbs.db', 'ehthumbs.db', '$recycle.bin', 'system volume information', 'config.msi',
  'recovery', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'dumpstack.log.tmp', 'dumpstack.log',
  'documents and settings', 'msocache', 'boot', 'bootmgr', 'bootnxt',
  // legacy profile junctions (hidden + system, not listable)
  'application data', 'cookies', 'local settings', 'my documents', 'nethood', 'printhood', 'recent',
  'sendto', 'start menu', 'templates', '「开始」菜单', '开始菜单',
]);

function isHiddenName(name) {
  const n = name.toLowerCase();
  return name.startsWith('.') || name.startsWith('$') || HIDDEN_NAMES.has(n) || /^ntuser\./i.test(name) || n.endsWith('.tmp') && n.startsWith('~$');
}

function fileInfo(p, st, extra = {}) {
  const isDir = !!st?.isDirectory();
  const name = path.basename(p) || p;
  return {
    name,
    path: p,
    dir: path.dirname(p),
    exists: !!st,
    isDir,
    size: st && !isDir ? st.size : null,
    mtime: st ? Math.round(st.mtimeMs) : null,
    ext: isDir ? '' : path.extname(name).slice(1).toLowerCase(),
    hidden: isHiddenName(name),
    ...extra,
  };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  });
  await Promise.all(workers);
  return out;
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function sortEntries(entries, sort = 'name') {
  return entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if (sort === 'mtime') return (b.mtime || 0) - (a.mtime || 0);
    if (sort === 'size' && !a.isDir) return (b.size || 0) - (a.size || 0);
    return collator.compare(a.name, b.name);
  });
}

async function listDirectory(dirPath, { showHidden = state.showHidden, sort = state.sort, limit = MAX_LIST } = {}) {
  const dirents = await fsp.readdir(dirPath, { withFileTypes: true });
  const visible = dirents.filter(d => showHidden || !isHiddenName(d.name));
  const entries = await mapLimit(visible, 32, async d => {
    const full = path.join(dirPath, d.name);
    let st = await statSafe(full);
    if (!st) { try { st = await fsp.lstat(full); } catch { st = null; } }
    return fileInfo(full, st, d.isSymbolicLink() ? { link: true } : {});
  });
  sortEntries(entries, sort);
  const parent = path.dirname(dirPath);
  return {
    path: dirPath,
    name: path.basename(dirPath) || dirPath,
    parent: parent === dirPath ? null : parent,
    total: entries.length,
    hiddenCount: dirents.length - visible.length,
    truncated: entries.length > limit,
    entries: entries.slice(0, limit),
  };
}

// ───────────────────────────── Antigravity brain (artifacts) ─────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARTIFACT_SKIP = /(\.metadata\.json|\.resolved(\.\d+)?)$/i;

function brainRoots() {
  const roots = [];
  if (process.env.WIN_EXPLORER_BRAIN_DIR) roots.push({ app: 'custom', dir: process.env.WIN_EXPLORER_BRAIN_DIR, db: null });
  // Antigravity tells its child processes where its app data lives; prefer that over the default guess.
  const appData = process.env.ANTIGRAVITY_APP_DATA_DIR;
  if (appData && !appData.includes('${')) roots.push({ app: path.basename(appData) || 'antigravity', dir: path.join(appData, 'brain'), db: path.join(appData, 'conversation_summaries.db') });
  for (const app of ['antigravity', 'antigravity-ide']) {
    const base = path.join(geminiDir(), app);
    roots.push({ app, dir: path.join(base, 'brain'), db: path.join(base, 'conversation_summaries.db') });
  }
  const seen = new Set();
  return roots.filter(r => {
    let key = path.resolve(r.dir).toLowerCase();
    try { key = fs.realpathSync.native(r.dir).toLowerCase(); } catch {}
    if (seen.has(key) || !fs.existsSync(r.dir)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Which conversation is calling us? Antigravity attaches it to every tools/call as
 * `_meta["antigravity.google/conversation_id"]`, plus `_meta["antigravity.google/artifacts_dir"]` (verified with
 * runtime.json; it passes no ANTIGRAVITY_* env vars to MCP servers). Those exact keys are trusted as-is. Other
 * conversation-like `_meta` keys are only trusted when a brain directory with that ID exists, and
 * ANTIGRAVITY_CONVERSATION_ID from the spawn environment is the last resort.
 */
const META_CONVERSATION = 'antigravity.google/conversation_id';
const META_ARTIFACTS_DIR = 'antigravity.google/artifacts_dir';

function conversationFromMeta(meta, depth = 0) {
  if (!meta || typeof meta !== 'object' || depth > 3) return null;
  const entries = Object.entries(meta);
  const pick = re => {
    for (const [k, v] of entries) if (re.test(k) && typeof v === 'string' && UUID_RE.test(v.trim())) return v.trim();
    return null;
  };
  const direct = pick(/conversation.?id|cascade.?id/i) || pick(/trajectory.?id/i);
  if (direct && brainRoots().some(r => fs.existsSync(path.join(r.dir, direct)))) return direct;
  for (const [, v] of entries) {
    const nested = v && typeof v === 'object' ? conversationFromMeta(v, depth + 1) : null;
    if (nested) return nested;
  }
  return null;
}

function metaArtifactsDir(meta) {
  const raw = meta && typeof meta[META_ARTIFACTS_DIR] === 'string' ? meta[META_ARTIFACTS_DIR].trim() : '';
  if (!raw) return null;
  try {
    const p = /^file:/i.test(raw) ? fileUriToPath(raw) : raw;
    return path.isAbsolute(p) ? path.resolve(p) : null;
  } catch { return null; }
}

function currentConversationId(ctx = {}) {
  const meta = ctx.meta && typeof ctx.meta === 'object' ? ctx.meta : null;
  const artifactsDir = metaArtifactsDir(meta);
  const exact = meta && typeof meta[META_CONVERSATION] === 'string' ? meta[META_CONVERSATION].trim() : '';
  if (UUID_RE.test(exact)) return { id: exact, source: '_meta', artifactsDir };
  const fromMeta = conversationFromMeta(meta);
  if (fromMeta) return { id: fromMeta, source: '_meta', artifactsDir };
  const env = (process.env.ANTIGRAVITY_CONVERSATION_ID || '').trim();
  if (UUID_RE.test(env)) return { id: env, source: 'env' };
  return null;
}

let sqliteModule; // undefined = not tried, null = unavailable
async function loadSqlite() {
  if (sqliteModule !== undefined) return sqliteModule;
  const origEmit = process.emitWarning;
  process.emitWarning = function (w, ...rest) {
    if (String(w?.message ?? w).includes('SQLite')) return;
    return origEmit.call(process, w, ...rest);
  };
  try { sqliteModule = await import('node:sqlite'); } catch { sqliteModule = null; } finally { process.emitWarning = origEmit; }
  return sqliteModule;
}

function parseDbTime(s) {
  if (!s) return null;
  const iso = String(s).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1');
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

let titleCache = { at: 0, map: new Map() };
async function conversationTitles() {
  if (Date.now() - titleCache.at < 15000) return titleCache.map;
  const map = new Map();
  const mod = await loadSqlite();
  if (mod?.DatabaseSync) {
    for (const r of brainRoots()) {
      if (!r.db || !fs.existsSync(r.db)) continue;
      let db;
      try {
        db = new mod.DatabaseSync(r.db, { readOnly: true });
        const rows = db.prepare('SELECT conversation_id AS id, title, last_modified_time AS lm, workspace_uris AS ws FROM conversation_summaries').all();
        for (const row of rows) map.set(row.id, { title: row.title || '', lastModified: parseDbTime(row.lm), workspaces: parseWorkspaceUris(row.ws) });
      } catch (e) {
        log('读取会话标题失败', r.db, e.message);
      } finally {
        try { db?.close(); } catch {}
      }
    }
  }
  titleCache = { at: Date.now(), map };
  return map;
}

/** `workspace_uris` column → local folder paths (accepts a JSON array or a whitespace/comma separated list). */
function parseWorkspaceUris(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  let items;
  try { const j = JSON.parse(s); items = Array.isArray(j) ? j : [j]; } catch { items = s.split(/[\s,;]+/); }
  const out = [];
  for (const it of items) {
    const v = typeof it === 'string' ? it : it && (it.uri || it.path);
    if (!v || typeof v !== 'string') continue;
    try { out.push(/^file:/i.test(v) ? fileUriToPath(v) : path.resolve(v)); } catch {}
  }
  return out;
}

/** Folders the user actually works in: workspaces of recent conversations, plus our cwd when it is meaningful. */
async function recentWorkspaces(limit = 6) {
  const titles = await conversationTitles();
  const rows = [...titles.values()].filter(t => t.workspaces.length).sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
  const seen = new Set();
  const out = [];
  const push = async (p, mtime, source) => {
    const key = p.toLowerCase();
    if (seen.has(key) || out.length >= limit) return;
    seen.add(key);
    const st = await statSafe(p);
    if (st?.isDirectory()) out.push({ name: path.basename(p) || p, path: p, mtime: mtime || Math.round(st.mtimeMs), source });
  };
  for (const r of rows) for (const w of r.workspaces) await push(w, r.lastModified, 'conversation');
  // The server's cwd counts only if it looks like a user folder — not an install, system, profile or app-data dir.
  const cwd = process.cwd();
  const env = process.env;
  const boring = [PLUGIN_ROOT, geminiDir(), path.dirname(process.execPath), env.SystemRoot || 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'],
    env.ProgramData, env.LOCALAPPDATA, env.APPDATA, env.TEMP].filter(Boolean).map(p => path.resolve(p).toLowerCase());
  const lc = cwd.toLowerCase();
  const isBoring = path.parse(cwd).root === cwd || lc === os.homedir().toLowerCase() || boring.some(b => lc === b || lc.startsWith(`${b}${path.sep}`));
  if (cwd && !isBoring) await push(cwd, null, 'cwd');
  return out;
}

async function readArtifactMeta(file) {
  try {
    const meta = JSON.parse(await fsp.readFile(`${file}.metadata.json`, 'utf8'));
    return { summary: typeof meta.summary === 'string' ? meta.summary : '', updatedAt: parseDbTime(meta.updatedAt) };
  } catch { return null; }
}

async function listFilesIn(dir, { withMeta = false } = {}) {
  let dirents;
  try { dirents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const files = dirents.filter(d => d.isFile() && !ARTIFACT_SKIP.test(d.name) && !d.name.startsWith('.'));
  const out = await mapLimit(files, 16, async d => {
    const full = path.join(dir, d.name);
    const st = await statSafe(full);
    const extra = {};
    if (withMeta) { const m = await readArtifactMeta(full); if (m?.summary) extra.summary = m.summary; }
    return fileInfo(full, st, extra);
  });
  return out.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
}

async function listConversations({ limit = 120, ctx = {}, recentLimit = 12 } = {}) {
  const titles = await conversationTitles();
  const current = currentConversationId(ctx);
  const convs = [];
  const allArtifacts = [];
  for (const root of brainRoots()) {
    let dirents;
    try { dirents = await fsp.readdir(root.dir, { withFileTypes: true }); } catch { continue; }
    const dirs = dirents.filter(d => d.isDirectory() && UUID_RE.test(d.name));
    const rows = await mapLimit(dirs, 16, async d => {
      const dir = path.join(root.dir, d.name);
      const [st, artifacts] = await Promise.all([statSafe(dir), listFilesIn(dir)]);
      const meta = titles.get(d.name);
      const newest = Math.max(st?.mtimeMs || 0, ...artifacts.map(a => a.mtime || 0));
      const title = meta?.title || '';
      for (const a of artifacts) allArtifacts.push({ ...a, conversationId: d.name, conversationTitle: title });
      return {
        id: d.name,
        app: root.app,
        dir,
        title,
        workspaces: meta?.workspaces || [],
        mtime: Math.round(Math.max(meta?.lastModified || 0, newest)),
        artifactCount: artifacts.length,
        preview: artifacts.slice(0, 3).map(a => a.name),
        current: !!current && current.id.toLowerCase() === d.name.toLowerCase(),
      };
    });
    convs.push(...rows);
  }
  convs.sort((a, b) => (b.current - a.current) || (b.mtime - a.mtime));
  // Flat "recently produced" list across every conversation, newest first, with artifact summaries.
  allArtifacts.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
  const recent = await mapLimit(allArtifacts.slice(0, recentLimit), 8, async a => {
    const m = await readArtifactMeta(a.path);
    return m?.summary ? { ...a, summary: m.summary } : a;
  });
  return {
    roots: brainRoots().map(r => ({ app: r.app, dir: r.dir })),
    conversations: convs.slice(0, limit),
    total: convs.length,
    recent,
    current: current ? { ...current, known: convs.some(c => c.current) } : null,
  };
}

/** id: explicit ID/prefix · 'latest' · undefined (= the calling conversation if known, else the latest one with artifacts). */
async function findConversation(id, ctx = {}) {
  const { conversations } = await listConversations({ limit: 10000, ctx, recentLimit: 0 });
  if (id && id !== 'latest' && id !== 'current') {
    const want = String(id).toLowerCase();
    return conversations.find(c => c.id.toLowerCase() === want) || conversations.find(c => c.id.toLowerCase().startsWith(want)) || null;
  }
  if (id !== 'latest') {
    const cur = conversations.find(c => c.current);
    if (cur) return cur;
    // The host told us which conversation this is, but it has no artifacts directory yet: say so honestly
    // instead of showing some other conversation's files.
    const info = currentConversationId(ctx);
    if (info && info.source === '_meta') {
      const meta = (await conversationTitles()).get(info.id);
      const root = brainRoots()[0]?.dir || path.join(geminiDir(), 'antigravity', 'brain');
      return {
        id: info.id, app: 'antigravity', dir: info.artifactsDir || path.join(root, info.id), title: meta?.title || '',
        workspaces: meta?.workspaces || [], mtime: Date.now(), artifactCount: 0, preview: [], current: true,
      };
    }
  }
  return conversations.find(c => c.artifactCount > 0) || conversations[0] || null;
}

async function conversationArtifacts(conv) {
  const [artifacts, uploads, scratch] = await Promise.all([
    listFilesIn(conv.dir, { withMeta: true }),
    listFilesIn(path.join(conv.dir, '.user_uploaded')),
    listFilesIn(path.join(conv.dir, 'scratch')),
  ]);
  return { conversation: conv, artifacts, uploads, scratch };
}

// ───────────────────────────── Windows integration ─────────────────────────────

/** Child env without ELECTRON_RUN_AS_NODE (set when this server itself runs on Antigravity.exe). */
function childEnv(extra) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return extra ? { ...env, ...extra } : env;
}

// WIN_EXPLORER_DRY_RUN=1: log the exact command line instead of launching anything (tests / debugging).
const DRY_RUN = /^(1|true|yes)$/i.test(process.env.WIN_EXPLORER_DRY_RUN || '');
let lastDryRun = null;

function spawnDetached(cmd, args, opts = {}) {
  if (DRY_RUN) {
    lastDryRun = { cmd, args, verbatim: !!opts.windowsVerbatimArguments, commandLine: [cmd, ...args].join(' ') };
    log('DRY-RUN', lastDryRun.commandLine);
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: false, env: childEnv(), ...opts });
    } catch (e) { reject(e); return; }
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

function run(cmd, args, { timeout = 8000, encoding = 'utf8', env } = {}) {
  return new Promise(resolve => {
    execFile(cmd, args, { timeout, windowsHide: true, encoding, env: env || process.env, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err?.code ?? 0, stdout: stdout || '', stderr: stderr || '' });
    });
  });
}

async function openFolder(dir) {
  if (IS_WIN) await spawnDetached('explorer.exe', [`"${dir}"`], { windowsVerbatimArguments: true });
  else if (process.platform === 'darwin') await spawnDetached('open', [dir]);
  else await spawnDetached('xdg-open', [dir]);
}

async function revealPath(target) {
  const st = await statSafe(target);
  if (!st) {
    const parent = await nearestExistingParent(target);
    if (!parent) throw new Error(`路径不存在: ${target}`);
    await openFolder(parent);
    return { action: 'opened-parent', target: parent, message: `文件不存在，已打开最近的上级目录: ${parent}` };
  }
  if (IS_WIN) {
    // explorer.exe has its own command-line parser: the path must be quoted *after* the comma,
    // which Node's default quoting cannot express — hence windowsVerbatimArguments.
    await spawnDetached('explorer.exe', [`/select,"${target}"`], { windowsVerbatimArguments: true });
  } else if (process.platform === 'darwin') {
    await spawnDetached('open', ['-R', target]);
  } else {
    await spawnDetached('xdg-open', [st.isDirectory() ? target : path.dirname(target)]);
  }
  return { action: 'revealed', target, message: `已在资源管理器中定位: ${target}` };
}

// Extensions whose default "open" verb executes code — never hand these to the shell.
const BLOCKED_EXTS = new Set(['exe', 'com', 'scr', 'msi', 'msp', 'msc', 'cpl', 'hta', 'pif', 'lnk', 'url', 'jar', 'application', 'appref-ms', 'gadget', 'scf', 'inf', 'sys', 'dll']);
const SCRIPT_EXTS = new Set(['js', 'jse', 'vbs', 'vbe', 'wsf', 'wsh', 'ps1', 'psm1', 'psd1', 'bat', 'cmd', 'py', 'pyw', 'reg', 'sh', 'ahk', 'au3']);
// Source code: open in an editor rather than whatever app happens to own the extension (.ts → video player…).
const CODE_EXTS = new Set(['mjs', 'cjs', 'ts', 'tsx', 'jsx', 'vue', 'svelte', 'java', 'kt', 'kts', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'dart', 'lua', 'r', 'scala', 'sql', 'graphql', 'proto', 'gradle', 'bash', 'zsh', 'fish', 'scss', 'sass', 'less', 'css', 'm', 'mm', 'pl', 'ex', 'exs', 'zig', 'nim', 'jl']);
// Plain-text documents: system default if associated, otherwise an editor (fixes ".md 没有默认应用").
const TEXT_EXTS = new Set(['md', 'markdown', 'mdx', 'txt', 'text', 'log', 'json', 'jsonc', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'csv', 'tsv', 'xml', 'svg', 'rst', 'adoc', 'tex', 'bib', 'properties', 'lock', 'gitignore', 'gitattributes', 'editorconfig', 'dockerfile', 'makefile', 'diff', 'patch', 'srt', 'vtt', 'nfo']);

const assocCache = new Map();
async function regValue(key, valueName) {
  const args = ['query', key, ...(valueName ? ['/v', valueName] : ['/ve'])];
  const r = await run('reg.exe', args, { timeout: 4000, encoding: 'latin1' });
  if (!r.ok) return null;
  const m = r.stdout.match(/REG_(?:EXPAND_)?SZ\s+(.*)$/m);
  if (!m) return null;
  const v = m[1].trim();
  if (!v || (v.startsWith('(') && v.endsWith(')'))) return null; // "(value not set)" in any locale
  return v;
}
async function regKeyExists(key) {
  return (await run('reg.exe', ['query', key], { timeout: 4000, encoding: 'latin1' })).ok;
}

async function hasAssociation(ext) {
  if (!IS_WIN || !ext) return true;
  const key = `.${ext.toLowerCase()}`;
  const cached = assocCache.get(key);
  if (cached && Date.now() - cached.at < 60000) return cached.value;
  let value = false;
  if (await regValue(`HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${key}\\UserChoice`, 'ProgId')) value = true;
  else {
    const progId = await regValue(`HKCR\\${key}`, null);
    if (progId && await regKeyExists(`HKCR\\${progId}\\shell`)) value = true;
    else if (await regKeyExists(`HKCR\\${key}\\shell`)) value = true;
  }
  assocCache.set(key, { at: Date.now(), value });
  return value;
}

async function whichOnPath(name) {
  if (!IS_WIN) return null;
  const r = await run('where.exe', [name], { timeout: 4000 });
  return r.ok ? r.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean) || null : null;
}

/** VS Code-family editors: prefer `<exe> resources/app/out/cli.js <file>` like their own .cmd shim does. */
function vscodeFamily(label, installDir, exeName) {
  const exe = path.join(installDir, exeName);
  if (!fs.existsSync(exe)) return null;
  const cli = path.join(installDir, 'resources', 'app', 'out', 'cli.js');
  if (fs.existsSync(cli)) return { label, exe, preArgs: [cli], env: { ELECTRON_RUN_AS_NODE: '1', VSCODE_DEV: '' } };
  return { label, exe, preArgs: [] };
}

async function findEditor(kind) {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const finders = {
    custom: async () => (state.editorPath && fs.existsSync(state.editorPath) ? { label: path.basename(state.editorPath), exe: state.editorPath, preArgs: [] } : null),
    antigravity: async () =>
      vscodeFamily('Antigravity IDE', path.join(local, 'Programs', 'Antigravity IDE', '_'), 'Antigravity IDE.exe') ||
      vscodeFamily('Antigravity IDE', path.join(local, 'Programs', 'Antigravity IDE'), 'Antigravity IDE.exe') ||
      vscodeFamily('Antigravity', path.join(local, 'Programs', 'Antigravity'), 'Antigravity.exe'),
    vscode: async () => {
      const shim = await whichOnPath('code.cmd') || await whichOnPath('code');
      return (shim && vscodeFamily('VS Code', path.resolve(path.dirname(shim), '..'), 'Code.exe')) ||
        vscodeFamily('VS Code', path.join(local, 'Programs', 'Microsoft VS Code'), 'Code.exe') ||
        vscodeFamily('VS Code', path.join(pf, 'Microsoft VS Code'), 'Code.exe');
    },
    notepad: async () => ({ label: '记事本', exe: 'notepad.exe', preArgs: [] }),
  };
  const order = kind && kind !== 'editor' && finders[kind] ? [kind] : ['custom', 'antigravity', 'vscode', 'notepad'];
  for (const k of order) {
    const ed = await finders[k]();
    if (ed) return ed;
  }
  return finders.notepad();
}

async function launchEditor(ed, file) {
  const env = childEnv(ed.env);
  if (env.VSCODE_DEV === '') delete env.VSCODE_DEV;
  await spawnDetached(ed.exe, [...ed.preArgs, file], { env });
}

async function openPath(target, mode = 'auto') {
  const st = await statSafe(target);
  if (!st) throw new Error(`路径不存在: ${target}`);
  if (st.isDirectory()) {
    await openFolder(target);
    return { action: 'opened-folder', target, message: `已在资源管理器中打开文件夹: ${target}` };
  }
  if (!IS_WIN) {
    await spawnDetached(process.platform === 'darwin' ? 'open' : 'xdg-open', [target]);
    return { action: 'opened', target, message: `已打开: ${target}` };
  }
  const ext = path.extname(target).slice(1).toLowerCase();
  if (BLOCKED_EXTS.has(ext)) {
    const r = await revealPath(target);
    return { ...r, action: 'blocked-revealed', message: `出于安全考虑不直接运行 .${ext} 文件，已在资源管理器中定位: ${target}` };
  }
  let how = mode === 'auto' || !mode ? state.openTextWith : mode;
  if (how === 'auto') {
    if (SCRIPT_EXTS.has(ext) || CODE_EXTS.has(ext)) how = 'editor';
    else if (TEXT_EXTS.has(ext) || !ext) how = (await hasAssociation(ext)) ? 'system' : 'editor';
    else how = 'system';
  }
  if (how === 'system' && SCRIPT_EXTS.has(ext)) how = 'editor'; // a script's default verb runs it
  if (how === 'system') {
    await spawnDetached('explorer.exe', [`"${target}"`], { windowsVerbatimArguments: true });
    return { action: 'opened-system', target, message: `已用系统默认应用打开: ${target}` };
  }
  const ed = await findEditor(how);
  await launchEditor(ed, target);
  return { action: 'opened-editor', target, editor: ed.label, message: `已用 ${ed.label} 打开: ${target}` };
}

async function copyText(text) {
  if (DRY_RUN) { lastDryRun = { cmd: 'clip.exe', args: [], commandLine: `clip.exe <- ${text}` }; log('DRY-RUN', lastDryRun.commandLine); return; }
  if (!IS_WIN) throw new Error('剪贴板写入目前只在 Windows 上实现');
  await new Promise((resolve, reject) => {
    const child = spawn('clip.exe', [], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.once('error', reject);
    child.once('close', code => (code === 0 ? resolve() : reject(new Error(`clip.exe 退出码 ${code}`))));
    // UTF-16LE (no BOM — clip.exe would keep it as a character) so Chinese text survives intact.
    child.stdin.end(Buffer.from(String(text), 'utf16le'));
  });
}

let knownFolders = null;
async function getKnownFolders() {
  if (knownFolders) return knownFolders;
  const home = os.homedir();
  const fallback = { desktop: path.join(home, 'Desktop'), downloads: path.join(home, 'Downloads'), documents: path.join(home, 'Documents'), pictures: path.join(home, 'Pictures') };
  if (!IS_WIN) return (knownFolders = fallback);
  const script = "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$s=New-Object -ComObject Shell.Application;" +
    "@{desktop=[Environment]::GetFolderPath('Desktop');documents=[Environment]::GetFolderPath('MyDocuments');" +
    "pictures=[Environment]::GetFolderPath('MyPictures');downloads=$s.NameSpace('shell:Downloads').Self.Path}|ConvertTo-Json -Compress";
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { timeout: 10000 });
  try {
    const j = JSON.parse(r.stdout.trim().replace(/^\uFEFF/, ''));
    knownFolders = Object.fromEntries(Object.entries(fallback).map(([k, v]) => [k, typeof j[k] === 'string' && j[k] ? j[k] : v]));
  } catch {
    knownFolders = fallback;
  }
  return knownFolders;
}

async function listDrives() {
  if (!IS_WIN) return [{ name: '/', path: '/' }];
  const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('');
  const probe = l => Promise.race([
    fsp.access(`${l}:\\`).then(() => true, () => false),
    new Promise(r => setTimeout(() => r(false), 800)),
  ]);
  const ok = await Promise.all(letters.map(probe));
  return letters.filter((_, i) => ok[i]).sort().map(l => ({ name: `${l}:`, path: `${l}:\\` }));
}

async function listLocations() {
  const kf = await getKnownFolders();
  const quick = [
    { id: 'home', name: '主目录', path: os.homedir() },
    { id: 'desktop', name: '桌面', path: kf.desktop },
    { id: 'downloads', name: '下载', path: kf.downloads },
    { id: 'documents', name: '文档', path: kf.documents },
  ];
  for (const r of brainRoots()) quick.push({ id: `brain-${r.app}`, name: r.app === 'antigravity' ? '产出目录 brain' : `brain (${r.app})`, path: r.dir });
  const favs = await Promise.all(state.favorites.map(async p => { const st = await statSafe(p); return { name: path.basename(p) || p, path: p, exists: !!st, isDir: !!st?.isDirectory() }; }));
  const [drives, workspaces] = await Promise.all([listDrives(), recentWorkspaces()]);
  return { quick: quick.filter(q => q.path && fs.existsSync(q.path)), workspaces, drives, favorites: favs };
}

// ───────────────────────────── tools ─────────────────────────────

const APP_ONLY = { ui: { visibility: ['app'] } };
const PATH_DESC = '绝对路径；也接受 file:// URI、正斜杠路径、~、%USERPROFILE% 等环境变量、/mnt/c/... 以及带 :行号 的路径。中文和空格无需转义。';

const TOOLS = [
  {
    name: 'attach_file_card',
    title: '在聊天中展示文件卡片',
    description:
      '在当前回复的消息流中渲染一个可交互的文件卡片：双击任意一行即在 Windows 资源管理器中弹出并高亮选中该文件；行内有「定位 / 打开 / 复制路径」操作。' +
      '在你创建或修改了用户需要查看的交付文件（报告、文档、代码、图片、Artifact 等）之后调用一次：新建的文件放进 created，修改过的放进 modified，' +
      '卡片会为它们标上「新建」「修改」；其余只需展示的文件放进 paths。' +
      '三者都不传时：传 directory 展示某个目录；都不传则展示当前会话（无法识别时为最近一次会话）在 brain 目录里的产出 (Artifacts)；' +
      "conversation_id 传 'recent' 展示所有会话里最近的产出。",
    inputSchema: {
      type: 'object',
      properties: {
        created: { type: 'array', items: { type: 'string' }, description: `本轮新建的文件，卡片上标记「新建」。${PATH_DESC}` },
        modified: { type: 'array', items: { type: 'string' }, description: '本轮修改过的已有文件，卡片上标记「修改」。路径写法同 created。' },
        paths: { type: 'array', items: { type: 'string' }, description: '其他要展示、但不标记状态的文件或文件夹。路径写法同 created。' },
        title: { type: 'string', description: '卡片标题，例如「本次生成的文件」。' },
        directory: { type: 'string', description: '展示该目录下的条目（不传 paths 时生效）。' },
        conversation_id: { type: 'string', description: "展示指定 Antigravity 会话的产出：会话 ID 或其前缀；'current' 当前会话；'latest' 最近会话；'recent' 所有会话中最近的产出文件。" },
        base_dir: { type: 'string', description: '解析相对路径时使用的基准目录（通常是工作区根目录）。' },
      },
      additionalProperties: false,
    },
    annotations: { title: '在聊天中展示文件卡片', readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: URI_CARD }, 'ui/resourceUri': URI_CARD },
  },
  {
    name: 'open_locator_panel',
    title: '文件定位',
    description:
      '打开「文件定位」面板（侧边栏 / 全局视图）：浏览 Antigravity 会话产出 (brain 目录，按会话标题列出) 和本地文件夹，双击文件即在资源管理器中定位。' +
      '传 path 时直接打开该文件夹（若是文件则打开所在目录并高亮）。',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: `要打开的文件夹或文件。${PATH_DESC}` } },
      additionalProperties: false,
    },
    annotations: { title: '文件定位', readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: URI_PANEL },
      'ui/resourceUri': URI_PANEL,
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '文件定位' },
          { type: 'global', title: '文件定位' },
        ],
      },
    },
  },
  {
    name: 'select_in_explorer',
    title: '在资源管理器中定位',
    description: '在 Windows 资源管理器中打开文件所在文件夹并高亮选中该文件（等同 explorer /select）。用户问「文件在哪」「帮我定位/打开所在文件夹」时使用。',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: PATH_DESC }, base_dir: { type: 'string', description: '解析相对路径的基准目录。' } },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: { title: '在资源管理器中定位', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'open_path',
    title: '用合适的应用打开文件',
    description:
      '打开文件或文件夹。文件夹在资源管理器中打开；.md/.txt/.json 等文本若没有默认关联应用，会自动改用编辑器（Antigravity IDE → VS Code → 记事本）打开，而不是弹出「选择应用」；' +
      '代码和脚本文件总是用编辑器打开（不会被执行）；.exe 等可执行文件只定位不运行。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: PATH_DESC },
        with: { type: 'string', enum: ['auto', 'system', 'editor', 'antigravity', 'vscode', 'notepad'], description: "打开方式，默认 'auto'。" },
        base_dir: { type: 'string', description: '解析相对路径的基准目录。' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: { title: '用合适的应用打开文件', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  // ── app-only tools (hidden from the model) ──
  {
    name: 'browse_folder',
    description: '列出目录内容（供界面使用）。',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, show_hidden: { type: 'boolean' }, sort: { type: 'string', enum: ENUMS.sort } } },
    _meta: APP_ONLY,
  },
  { name: 'list_locations', description: '常用位置、磁盘和收藏（供界面使用）。', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY },
  { name: 'list_conversations', description: '列出 brain 目录中的会话（供界面使用）。', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } }, _meta: APP_ONLY },
  {
    name: 'list_artifacts',
    description: '列出某个会话的产出文件（供界面使用）。',
    inputSchema: { type: 'object', properties: { conversation_id: { type: 'string' } } },
    _meta: APP_ONLY,
  },
  { name: 'resolve_path', description: '规范化并检查一个路径（供界面使用）。', inputSchema: { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] }, _meta: APP_ONLY },
  { name: 'copy_text', description: '把文本写入 Windows 剪贴板（供界面使用）。', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }, _meta: APP_ONLY },
  { name: 'get_state', description: '读取插件偏好（供界面使用）。', inputSchema: { type: 'object', properties: {} }, _meta: APP_ONLY },
  {
    name: 'set_state',
    description: '更新插件偏好（供界面使用）。',
    inputSchema: {
      type: 'object',
      properties: {
        favorites: { type: 'array', items: { type: 'string' } },
        showHidden: { type: 'boolean' },
        folderDblClick: { type: 'string', enum: ENUMS.folderDblClick },
        openTextWith: { type: 'string', enum: ENUMS.openTextWith },
        editorPath: { type: 'string' },
        sort: { type: 'string', enum: ENUMS.sort },
        lastPath: { type: 'string' },
      },
    },
    _meta: APP_ONLY,
  },
];

function ok(text, structuredContent) {
  const r = { content: [{ type: 'text', text }] };
  if (structuredContent !== undefined) r.structuredContent = structuredContent;
  if (DRY_RUN && lastDryRun) { r.content[0].text = `[dry-run] ${text}\n${lastDryRun.commandLine}`; r._meta = { dryRun: lastDryRun }; lastDryRun = null; }
  return r;
}
function fail(text, structuredContent) {
  return { ...ok(`错误: ${text}`, structuredContent), isError: true };
}

function fmtSize(n) {
  if (n == null) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0; let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(1)} ${u[i]}`;
}

function toPathList(v) {
  if (v == null) return [];
  const arr = Array.isArray(v) ? v : String(v).split(/\r?\n/);
  return arr.map(x => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
}

function commonDir(files) {
  const dirs = files.map(f => (f.isDir ? f.path : f.dir)).filter(Boolean);
  if (!dirs.length) return null;
  const split = d => d.split(/[\\/]+/).filter(Boolean);
  let common = split(dirs[0]);
  for (const d of dirs.slice(1)) {
    const parts = split(d);
    let i = 0;
    while (i < common.length && i < parts.length && common[i].toLowerCase() === parts[i].toLowerCase()) i++;
    common = common.slice(0, i);
  }
  if (!common.length) return null;
  let joined = common.join(path.sep);
  if (IS_WIN && /^[a-zA-Z]:$/.test(joined)) joined += '\\';
  else if (!IS_WIN) joined = `/${joined}`;
  if (files.length === 1 && files[0].isDir) return path.dirname(files[0].path);
  return joined;
}

const handlers = {
  async attach_file_card(args = {}, ctx = {}) {
    const base = args.base_dir ? expandInput(args.base_dir) : undefined;
    // created → 「新建」, modified → 「修改」, paths → no tag. A file listed twice keeps its first status.
    const entries = [
      ...toPathList(args.created).map(raw => ({ raw, status: 'new' })),
      ...toPathList(args.modified).map(raw => ({ raw, status: 'modified' })),
      ...toPathList(args.paths).map(raw => ({ raw, status: null })),
    ];
    let files = [];
    let title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : '';
    let source = 'paths';
    let conversation = null;
    let directory = null;

    if (entries.length) {
      const seen = new Set();
      for (const { raw, status } of entries.slice(0, MAX_INLINE_PATHS)) {
        let r;
        try { r = await resolveFlexible(raw, base); } catch (e) {
          files.push({ name: raw, path: raw, exists: false, isDir: false, error: e.message, ...(status ? { status } : {}) });
          continue;
        }
        const key = r.path.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const extra = {};
        if (r.path !== raw) extra.input = raw;
        if (status) extra.status = status;
        files.push(fileInfo(r.path, r.stat, extra));
      }
    } else if (args.directory) {
      const r = await resolveFlexible(args.directory, base);
      if (!r.stat) return fail(`目录不存在: ${r.path}`);
      const dirPath = r.stat.isDirectory() ? r.path : path.dirname(r.path);
      const listing = await listDirectory(dirPath, { showHidden: false });
      files = listing.entries;
      source = 'directory';
      directory = { path: dirPath, total: listing.total, truncated: listing.truncated };
      title ||= `${path.basename(dirPath) || dirPath} · ${listing.total} 项`;
    } else if (String(args.conversation_id || '').toLowerCase() === 'recent') {
      const res = await listConversations({ ctx, recentLimit: 20 });
      source = 'recent';
      files = res.recent;
      directory = res.roots[0] ? { path: res.roots[0].dir } : null;
      title ||= `最近产出（全部会话）· ${files.length} 个文件`;
    } else {
      const conv = await findConversation(args.conversation_id, ctx);
      source = 'artifacts';
      if (!conv) {
        return ok('没有在 ~/.gemini/antigravity/brain 中找到任何会话产出。', { kind: 'files', title: title || 'Antigravity 产出', source, files: [], conversation: null, folder: null, state: publicState() });
      }
      const a = await conversationArtifacts(conv);
      files = a.artifacts;
      conversation = { id: conv.id, title: conv.title, dir: conv.dir, current: conv.current };
      title ||= `${conv.current ? '本会话产出' : 'Antigravity 产出'} · ${conv.title || conv.id.slice(0, 8)}`;
    }

    if (!title) {
      const cd = commonDir(files.filter(f => f.exists));
      title = cd && files.length > 1 ? `${path.basename(cd) || cd} · ${files.length} 个文件` : files.length === 1 ? files[0].name : `${files.length} 个文件`;
    }
    const folder = conversation?.dir || directory?.path || commonDir(files.filter(f => f.exists));
    // Path relative to the card's folder, so the card can show the folder once and short paths per row.
    if (folder) {
      for (const f of files) {
        if (!f.dir) continue;
        const rel = path.relative(folder, f.dir);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) f.relDir = rel;
      }
    }
    const missing = files.filter(f => !f.exists);
    const tagText = { new: '新建', modified: '修改' };
    const lines = files.slice(0, 40).map(f =>
      `- ${f.path}${f.status ? `  [${tagText[f.status]}]` : ''}${f.exists ? (f.isDir ? '  (文件夹)' : `  (${fmtSize(f.size)})`) : '  (不存在)'}`);
    const more = files.length > 40 ? `\n…另有 ${files.length - 40} 项` : '';
    const text =
      `已在消息中展示文件卡片「${title}」，共 ${files.length} 项（用户双击即可在资源管理器中定位）：\n${lines.join('\n')}${more}` +
      (missing.length ? `\n注意：${missing.length} 个路径不存在，请检查。` : '') +
      '\n不需要再把这些路径重复成链接。';
    return ok(text, { kind: 'files', title, source, files, conversation, directory, folder, state: publicState() });
  },

  async open_locator_panel(args = {}, ctx = {}) {
    const locations = await listLocations();
    if (args.path) {
      const r = await resolveFlexible(args.path);
      if (!r.stat) {
        const parent = await nearestExistingParent(r.path);
        if (!parent) return fail(`路径不存在: ${r.path}`);
        const listing = await listDirectory(parent);
        return ok(`路径不存在，已在「文件定位」面板中打开上级目录: ${parent}`, { kind: 'browser', view: 'files', listing, highlight: null, locations, state: publicState() });
      }
      const dir = r.stat.isDirectory() ? r.path : path.dirname(r.path);
      const listing = await listDirectory(dir);
      return ok(`已在「文件定位」面板中打开: ${dir}`, { kind: 'browser', view: 'files', listing, highlight: r.stat.isDirectory() ? null : r.path, locations, state: publicState() });
    }
    const convs = await listConversations({ ctx });
    return ok(`已打开「文件定位」面板，列出 ${convs.conversations.length} 个 Antigravity 会话的产出。`, { kind: 'browser', view: 'artifacts', ...convs, locations, state: publicState() });
  },

  async select_in_explorer(args = {}) {
    if (!args.path) return fail('缺少 path 参数');
    const base = args.base_dir ? expandInput(args.base_dir) : undefined;
    const r = await resolveFlexible(args.path, base);
    const res = await revealPath(r.path);
    return ok(res.message, res);
  },

  async open_path(args = {}) {
    if (!args.path) return fail('缺少 path 参数');
    const base = args.base_dir ? expandInput(args.base_dir) : undefined;
    const r = await resolveFlexible(args.path, base);
    const res = await openPath(r.path, args.with || 'auto');
    return ok(res.message, res);
  },

  async browse_folder(args = {}) {
    let target = args.path ? (await resolveFlexible(args.path)).path : os.homedir();
    let highlight = null;
    const st = await statSafe(target);
    if (!st) {
      const parent = await nearestExistingParent(target);
      if (!parent) return fail(`路径不存在: ${target}`);
      target = parent;
    } else if (!st.isDirectory()) {
      highlight = target;
      target = path.dirname(target);
    }
    const listing = await listDirectory(target, { showHidden: args.show_hidden ?? state.showHidden, sort: args.sort || state.sort });
    if (state.lastPath !== target) { state.lastPath = target; saveState().catch(() => {}); }
    return ok(`${listing.path}: ${listing.total} 项`, { ...listing, highlight });
  },

  async list_locations() {
    const loc = await listLocations();
    return ok(`${loc.quick.length} 个常用位置，${loc.drives.length} 个磁盘，${loc.favorites.length} 个收藏`, loc);
  },

  async list_conversations(args = {}, ctx = {}) {
    const res = await listConversations({ limit: Math.min(Number(args.limit) || 120, 500), ctx });
    return ok(`${res.conversations.length} 个会话`, res);
  },

  async list_artifacts(args = {}, ctx = {}) {
    const conv = await findConversation(args.conversation_id, ctx);
    if (!conv) return fail('找不到该会话');
    const res = await conversationArtifacts(conv);
    return ok(`${conv.title || conv.id}: ${res.artifacts.length} 个产出`, res);
  },

  async resolve_path(args = {}) {
    const r = await resolveFlexible(String(args.input || ''));
    return ok(r.path, { path: r.path, exists: !!r.stat, isDir: !!r.stat?.isDirectory(), parent: path.dirname(r.path) });
  },

  async copy_text(args = {}) {
    await copyText(String(args.text ?? ''));
    return ok('已复制到剪贴板', { copied: true });
  },

  async get_state() {
    return ok('state', publicState());
  },

  async set_state(args = {}) {
    state = sanitizeState({ ...state, ...args });
    await saveState();
    return ok('已保存偏好', publicState());
  },
};

function publicState() {
  return { ...state, platform: process.platform, dataDir: DATA_DIR, version: VERSION };
}

// ───────────────────────────── resources ─────────────────────────────

const RESOURCES = [
  { uri: URI_CARD, name: 'file-card', title: '文件卡片（消息内嵌）', file: 'file-card.html', description: '消息流内嵌的文件卡片，双击文件在资源管理器中定位。', prefersBorder: false },
  { uri: URI_PANEL, name: 'locator-panel', title: '文件定位（侧边栏 / 全局）', file: 'locator-panel.html', description: '浏览 Antigravity 产出和本地文件夹。', prefersBorder: false },
];

async function readResource(uri) {
  const res = RESOURCES.find(r => r.uri === uri);
  if (!res) throw Object.assign(new Error(`Unknown resource: ${uri}`), { code: -32002 });
  // Read from disk on every request so edits to dist/*.html show up on the next view open.
  const text = await fsp.readFile(path.join(UI_DIR, res.file), 'utf8');
  return {
    contents: [{ uri: res.uri, mimeType: MCP_APP_MIME, text, _meta: { ui: { prefersBorder: res.prefersBorder } } }],
  };
}

// ───────────────────────────── runtime diagnostics ─────────────────────────────
// ${PLUGIN_DATA}/runtime.json answers "what does Antigravity actually hand an MCP server?"
// Only whitelisted, non-secret values are written; every other variable (CSRF token…) is recorded by name only,
// and _meta is recorded as key paths only.
const SAFE_ENV_VALUES = new Set([
  'ANTIGRAVITY_CONVERSATION_ID', 'ANTIGRAVITY_TRAJECTORY_ID', 'ANTIGRAVITY_PROJECT_ID', 'ANTIGRAVITY_APP_DATA_DIR',
  'ANTIGRAVITY_GEMINI_DIR', 'ANTIGRAVITY_NODE_PATH', 'ANTIGRAVITY_PLUGIN_SHIM_DIR', 'ANTIGRAVITY_EXECUTABLE_DATA_DIR',
]);
const runtimeInfo = {
  startedAt: new Date().toISOString(),
  version: VERSION,
  pid: process.pid,
  node: process.versions.node,
  electron: process.versions.electron || null,
  execPath: process.execPath,
  cwd: process.cwd(),
  dryRun: DRY_RUN,
  env: Object.fromEntries(Object.keys(process.env).filter(k => /^ANTIGRAVITY_/i.test(k)).sort()
    .map(k => [k, SAFE_ENV_VALUES.has(k.toUpperCase()) ? process.env[k] : '(set)'])),
  callMeta: null,
};
let callMetaSig = '';

function writeRuntimeInfo() {
  fsp.mkdir(DATA_DIR, { recursive: true })
    .then(() => fsp.writeFile(path.join(DATA_DIR, 'runtime.json'), JSON.stringify(runtimeInfo, null, 2), 'utf8'))
    .catch(() => {});
}

function metaKeyPaths(meta, prefix = '', depth = 0, out = []) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta) || depth > 3) return out;
  for (const [k, v] of Object.entries(meta)) {
    const p = prefix ? `${prefix}.${k}` : k;
    out.push(p);
    metaKeyPaths(v, p, depth + 1, out);
  }
  return out;
}

function noteCallMeta(meta) {
  const keys = metaKeyPaths(meta).sort();
  const conversation = conversationFromMeta(meta);
  const sig = `${keys.join('|')}#${conversation || ''}`;
  if (sig === callMetaSig) return;
  callMetaSig = sig;
  runtimeInfo.callMeta = { keys, conversation, seenAt: new Date().toISOString() };
  writeRuntimeInfo();
}

// ───────────────────────────── JSON-RPC over stdio ─────────────────────────────

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const INSTRUCTIONS =
  'win-explorer 让用户在 Windows 上直接从聊天里定位文件。产出或修改了用户要看的文件后，调用一次 attach_file_card 并传入这些文件的绝对路径；' +
  '用户问文件在哪时用 select_in_explorer；需要打开文件时用 open_path（会自动处理 .md 没有默认应用的情况）。';

async function handleRequest(msg) {
  const { method, params = {} } = msg;
  switch (method) {
    case 'initialize': {
      const requested = params.protocolVersion;
      return {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0],
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, title: 'Windows 资源管理器文件定位', version: VERSION },
        instructions: INSTRUCTIONS,
      };
    }
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: TOOLS };
    case 'tools/call': {
      const fn = handlers[params.name];
      if (!fn) throw Object.assign(new Error(`Unknown tool: ${params.name}`), { code: -32602 });
      noteCallMeta(params._meta);
      try {
        return await fn(params.arguments || {}, { meta: params._meta });
      } catch (e) {
        log('tool error', params.name, e.stack || e.message);
        return fail(e.message || String(e));
      }
    }
    case 'resources/list':
      return { resources: RESOURCES.map(({ uri, name, title, description }) => ({ uri, name, title, description, mimeType: MCP_APP_MIME })) };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
    case 'resources/read':
      return await readResource(params.uri);
    case 'prompts/list':
      return { prompts: [] };
    case 'logging/setLevel':
      return {};
    default:
      throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
  }
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  const isRequest = typeof msg.method === 'string' && msg.id !== undefined && msg.id !== null;
  if (!isRequest) return; // notifications (initialized, cancelled …) and stray responses
  try {
    const result = await handleRequest(msg);
    send({ jsonrpc: '2.0', id: msg.id, result });
  } catch (e) {
    send({ jsonrpc: '2.0', id: msg.id, error: { code: typeof e.code === 'number' ? e.code : -32603, message: e.message || String(e) } });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    return;
  }
  if (Array.isArray(msg)) msg.forEach(handleMessage);
  else handleMessage(msg);
});
rl.on('close', () => process.exit(0));
process.on('uncaughtException', e => log('uncaught', e.stack || e.message));
process.on('unhandledRejection', e => log('unhandled', e?.stack || String(e)));
log(`v${VERSION} ready · node ${process.versions.node} · data ${DATA_DIR}${DRY_RUN ? ' · DRY-RUN' : ''}`);
writeRuntimeInfo();
// Warm the slow lookups (PowerShell known-folders, node:sqlite) so the first pane open is instant.
setTimeout(() => { getKnownFolders().catch(() => {}); conversationTitles().catch(() => {}); }, 50);
