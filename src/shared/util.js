/* Small helpers shared by both views. */
const U = (() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function size(n) {
    if (n == null) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0, v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${i === 0 ? v : v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
  }

  const pad = n => String(n).padStart(2, '0');
  function time(ms) {
    if (!ms) return '';
    const d = new Date(ms), now = new Date(), diff = (now - d) / 1000;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`;
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (d.getTime() >= day) return `今天 ${hm}`;
    if (d.getTime() >= day - 86400000) return `昨天 ${hm}`;
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** Windows / POSIX path → file:// URI with every segment percent-encoded (中文、空格、#、% 都安全). */
  function fileUri(p) {
    if (!p) return '';
    let s = String(p).replace(/\\/g, '/');
    if (s.startsWith('//')) { // UNC
      const [host, ...rest] = s.slice(2).split('/');
      return `file://${host}/${rest.map(encodeURIComponent).join('/')}`;
    }
    const segs = s.split('/');
    const out = segs.map((seg, i) => (i === 0 && /^[a-zA-Z]:$/.test(seg) ? seg.toUpperCase() : encodeURIComponent(seg))).join('/');
    return /^[a-zA-Z]:/.test(s) ? `file:///${out}` : `file://${out.startsWith('/') ? '' : '/'}${out}`;
  }

  function basename(p) {
    const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : String(p || '');
  }

  let toastTimer;
  function toast(msg, isErr = false) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.title = msg;
    el.classList.toggle('err', !!isErr);
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), isErr ? 4200 : 2200);
  }

  function flash(row) {
    if (!row) return;
    row.classList.remove('flash');
    void row.offsetWidth; // restart the animation
    row.classList.add('flash');
  }

  return { esc, size, time, fileUri, basename, toast, flash };
})();
