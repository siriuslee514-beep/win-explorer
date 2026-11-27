// Zero-dependency bundler: inlines src/shared/* into src/*.html and writes self-contained dist/*.html
// (the MCP App default CSP blocks external scripts/styles, so each view must be one HTML document).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src');
const dist = path.join(root, 'dist');
const version = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '')).version || '0.0.0';

fs.mkdirSync(dist, { recursive: true });
for (const page of ['file-card.html', 'locator-panel.html']) {
  let html = fs.readFileSync(path.join(src, page), 'utf8');
  html = html.replace(/\/\*\s*@include\s+([\w./-]+)\s*\*\//g, (_, rel) => {
    const code = fs.readFileSync(path.join(src, rel), 'utf8');
    if (/<\/script/i.test(code)) throw new Error(`${rel} contains "</script" and cannot be inlined`);
    return code.trim();
  });
  html = html.replaceAll('__VERSION__', version);
  if (/\b(?:src|href)\s*=\s*["']https?:/i.test(html)) throw new Error(`${page} references an external URL; the default CSP would block it`);
  fs.writeFileSync(path.join(dist, page), html, 'utf8');
  console.log(`dist/${page}  ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);
}
