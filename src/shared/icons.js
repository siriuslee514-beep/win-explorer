/* File-type icons (inline SVG, no external assets) and UI glyphs. */
const Icons = (() => {
  const GROUPS = {
    md: ['md', 'markdown', 'mdx', 'rst', 'adoc'],
    text: ['txt', 'text', 'log', 'nfo', 'srt', 'vtt', 'diff', 'patch'],
    code: ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'pyw', 'java', 'kt', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'swift', 'dart', 'lua', 'r', 'scala', 'sql', 'sh', 'bash', 'zsh', 'vue', 'svelte', 'css', 'scss', 'less', 'tex', 'bib', 'm', 'pl', 'zig', 'jl', 'graphql', 'proto'],
    web: ['html', 'htm', 'xhtml', 'mhtml'],
    config: ['json', 'jsonc', 'jsonl', 'ndjson', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'lock', 'properties', 'gitignore', 'editorconfig'],
    data: ['csv', 'tsv', 'parquet', 'db', 'sqlite', 'feather', 'arrow'],
    sheet: ['xls', 'xlsx', 'xlsm', 'ods', 'numbers'],
    doc: ['doc', 'docx', 'rtf', 'odt', 'pages', 'epub'],
    slides: ['ppt', 'pptx', 'odp', 'key'],
    pdf: ['pdf'],
    image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg', 'tif', 'tiff', 'heic', 'avif'],
    media: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg'],
    archive: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst'],
    exec: ['exe', 'msi', 'bat', 'cmd', 'ps1', 'psm1', 'com', 'lnk', 'appx', 'msix', 'dll'],
    notebook: ['ipynb'],
  };
  const KIND = {};
  for (const [k, exts] of Object.entries(GROUPS)) for (const e of exts) KIND[e] = k;

  const COLORS = {
    md: '#3b78e7', text: '#6e7781', code: '#7c5cd6', web: '#0f9fb8', config: '#d97b1f', data: '#1e8e3e',
    sheet: '#1d7044', doc: '#2b5fb4', slides: '#d0461f', pdf: '#d93025', image: '#2f9e44', media: '#c2378a',
    archive: '#a0723b', exec: '#57606a', notebook: '#f37626', file: '#8b949e', missing: '#9aa0a6',
  };

  function kindOf(f) {
    if (!f) return 'file';
    if (f.isDir) return 'folder';
    if (f.exists === false) return 'missing';
    return KIND[(f.ext || '').toLowerCase()] || 'file';
  }

  const page = (c, dashed) =>
    `<path d="M6.2 2.75h7.3l5.75 5.6v11.4c0 .83-.67 1.5-1.5 1.5H6.2c-.83 0-1.5-.67-1.5-1.5V4.25c0-.83.67-1.5 1.5-1.5Z" fill="${c}" fill-opacity=".1" stroke="${c}" stroke-width="1.35"${dashed ? ' stroke-dasharray="2.2 1.8"' : ''}/>` +
    `<path d="M13.4 2.9v4.2c0 .66.54 1.2 1.2 1.2h4.5" fill="none" stroke="${c}" stroke-width="1.35"/>`;

  const GLYPH = {
    md: c => `<path d="M8 12.6v4.8l2-2.2 2 2.2v-4.8M14.6 12.6v4.6m-1.6-1.6 1.6 1.7 1.6-1.7" fill="none" stroke="${c}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`,
    text: c => `<path d="M8 12.5h8M8 15.2h8M8 17.9h5" stroke="${c}" stroke-width="1.4" stroke-linecap="round"/>`,
    code: c => `<path d="m10.2 12.4-2.4 2.6 2.4 2.6m3.6-5.2 2.4 2.6-2.4 2.6" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    config: c => `<path d="M10.4 11.6c-1.3 0-1.3.8-1.3 1.5v.6c0 .6-.4 1-1 1 .6 0 1 .4 1 1v.6c0 .7 0 1.5 1.3 1.5m3.2-6.2c1.3 0 1.3.8 1.3 1.5v.6c0 .6.4 1 1 1-.6 0-1 .4-1 1v.6c0 .7 0 1.5-1.3 1.5" fill="none" stroke="${c}" stroke-width="1.35" stroke-linecap="round"/>`,
    data: c => `<path d="M7.7 12h8.6v6.4H7.7zM7.7 15.2h8.6M12 12v6.4" fill="none" stroke="${c}" stroke-width="1.25"/>`,
    sheet: c => `<rect x="7.4" y="11.6" width="9.2" height="6.8" rx="1" fill="${c}"/><path d="M9.6 13.2l2.6 3.6m0-3.6-2.6 3.6" stroke="#fff" stroke-width="1.2" stroke-linecap="round"/>`,
    doc: c => `<rect x="7.4" y="11.6" width="9.2" height="6.8" rx="1" fill="${c}"/><path d="m9.2 13.3.9 3.4.9-2.4.9 2.4.9-3.4" fill="none" stroke="#fff" stroke-width="1" stroke-linejoin="round"/>`,
    slides: c => `<rect x="7.4" y="11.6" width="9.2" height="6.8" rx="1" fill="${c}"/><path d="M10.5 16.8v-3.6h1.5a1.1 1.1 0 0 1 0 2.2h-1.5" fill="none" stroke="#fff" stroke-width="1.1"/>`,
    pdf: c => `<rect x="7.2" y="12.4" width="9.6" height="5.2" rx="1.1" fill="${c}"/><path d="M9 16.2v-2.4h.8a.75.75 0 0 1 0 1.5H9m3-1.5v2.4h.6c.7 0 1.1-.5 1.1-1.2s-.4-1.2-1.1-1.2zm3 2.4v-2.4h1.3m-1.3 1.1h1" fill="none" stroke="#fff" stroke-width=".8"/>`,
    archive: c => `<path d="M11.2 3.2v1.4h1.6v1.4h-1.6v1.4h1.6v1.4h-1.6v1.4h1.6" fill="none" stroke="${c}" stroke-width="1.2"/><rect x="10.4" y="12" width="3.2" height="4" rx=".8" fill="none" stroke="${c}" stroke-width="1.3"/>`,
    media: c => `<path d="M10.2 12.2v5.6l4.6-2.8z" fill="${c}"/>`,
    exec: c => `<rect x="7.2" y="11.6" width="9.6" height="6.8" rx="1.2" fill="none" stroke="${c}" stroke-width="1.3"/><path d="m9.2 13.8 1.5 1.3-1.5 1.3m2.6.2h2.4" fill="none" stroke="${c}" stroke-width="1.2" stroke-linecap="round"/>`,
    notebook: c => `<circle cx="12" cy="15" r="2.6" fill="none" stroke="${c}" stroke-width="1.35"/><circle cx="12" cy="15" r=".9" fill="${c}"/>`,
    file: () => '',
    missing: c => `<path d="M10.3 13.3a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.6-.8 1.1v.3" fill="none" stroke="${c}" stroke-width="1.3" stroke-linecap="round"/><circle cx="12" cy="18.1" r=".8" fill="${c}"/>`,
  };

  function file(kind, size = 20) {
    const c = COLORS[kind] || COLORS.file;
    let body;
    if (kind === 'folder') {
      body = '<path d="M3.2 6.6c0-1 .8-1.85 1.85-1.85h4.1l2.1 2.1h7.7c1 0 1.85.83 1.85 1.85v8.95c0 1-.83 1.85-1.85 1.85H5.05c-1.02 0-1.85-.83-1.85-1.85Z" fill="#f2c14e" stroke="#d6a32a" stroke-width="1.1"/>' +
        '<path d="M3.2 9.4h17.6" stroke="#d6a32a" stroke-width="1.1" opacity=".55"/>';
    } else if (kind === 'web') {
      body = `<circle cx="12" cy="12" r="8.4" fill="${c}" fill-opacity=".1" stroke="${c}" stroke-width="1.4"/><path d="M3.8 12h16.4M12 3.7c2.5 2.4 2.5 14.2 0 16.6M12 3.7c-2.5 2.4-2.5 14.2 0 16.6" fill="none" stroke="${c}" stroke-width="1.25"/>`;
    } else if (kind === 'image') {
      body = `<rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2.2" fill="${c}" fill-opacity=".1" stroke="${c}" stroke-width="1.4"/><circle cx="8.6" cy="9.3" r="1.6" fill="${c}"/><path d="m4.4 17.6 4.8-4.8 3.1 3.1 2.6-2.6 4.6 4.4" fill="none" stroke="${c}" stroke-width="1.4" stroke-linejoin="round"/>`;
    } else {
      body = page(c, kind === 'missing') + (GLYPH[kind] || GLYPH.file)(c);
    }
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  }

  const s = (d, extra = '') => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;
  const ui = {
    back: s('<path d="M15 18l-6-6 6-6"/>'),
    forward: s('<path d="M9 18l6-6-6-6"/>'),
    up: s('<path d="M12 19V5M6 11l6-6 6 6"/>'),
    refresh: s('<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'),
    gear: s('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
    star: s('<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z"/>'),
    starOn: s('<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8Z" fill="currentColor"/>'),
    search: s('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
    sparkle: s('<path d="M12 3.5l1.9 5.1 5.1 1.9-5.1 1.9-1.9 5.1-1.9-5.1L5 10.5l5.1-1.9Z"/><path d="M18.5 16.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z"/>'),
    folder: s('<path d="M3.5 7.2c0-1 .8-1.7 1.7-1.7h4l2 2h7.6c1 0 1.7.8 1.7 1.7v8.6c0 1-.8 1.7-1.7 1.7H5.2c-1 0-1.7-.8-1.7-1.7Z"/>'),
    external: s('<path d="M14 4h6v6M20 4l-9 9M18 14v4.5c0 .8-.7 1.5-1.5 1.5h-11c-.8 0-1.5-.7-1.5-1.5v-11C4 6.7 4.7 6 5.5 6H10"/>'),
    close: s('<path d="M6 6l12 12M18 6 6 18"/>'),
    chevron: s('<path d="M9 6l6 6-6 6"/>'),
    drive: s('<rect x="3.5" y="7" width="17" height="10" rx="2"/><path d="M7 13.5h.01M10.5 13.5h3"/>'),
    home: s('<path d="M4 11 12 4.5 20 11M6.5 9.5V19h11V9.5"/>'),
    attach: s('<path d="M20.5 11.5 12.4 19.6a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/>'),
    edit: s('<path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z"/><path d="m13.5 6.5 4 4"/>'),
    openFolder: s('<path d="M3.5 18.5V7.2c0-1 .8-1.7 1.7-1.7h4l2 2h7.6c1 0 1.7.8 1.7 1.7V11"/><path d="M14 20h7m0 0v-7m0 7-7.5-7.5"/>'),
    workspace: s('<rect x="3.5" y="7" width="17" height="12.5" rx="2"/><path d="M9 7V5.5c0-.8.7-1.5 1.5-1.5h3c.8 0 1.5.7 1.5 1.5V7M3.5 12.5h17"/>'),
    clock: s('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
    copy: s('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>'),
  };

  return { kindOf, file, ui, COLORS };
})();
