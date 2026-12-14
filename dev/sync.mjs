/* npm run sync: copy the game client (index.html, css/, js/, lib/, icons/, manifest.webmanifest) from ../brickbattle (or
 * CLIENT_DIR) into public/. Each of the four items is replaced wholesale (deleted files disappear);
 * public/admin/ is left alone. The copy of index.html gets <meta name="bb-server" content="1">
 * right after the claude:search meta: that tag is what tells js/store.js it is on its own website
 * and may ask /api/me. The source index.html stays without it, so the Claude artifact and any
 * plain static copy never make an /api request. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.resolve(process.env.CLIENT_DIR || path.join(ROOT, '..', 'brickbattle'));
const dst = path.join(ROOT, 'public');
const ITEMS = ['index.html', 'css', 'js', 'lib', 'icons', 'manifest.webmanifest'];
export const MARKER = '<meta name="bb-server" content="1">';

export function addMarker(html) {
  if (html.includes('name="bb-server"')) return html;
  const m = /<meta name="claude:search"[^>]*>/i.exec(html);
  if (m) return html.slice(0, m.index + m[0].length) + '\n' + MARKER + html.slice(m.index + m[0].length);
  return html.replace(/<head>/i, '<head>\n' + MARKER);
}

function copy(from, to, count) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const name of fs.readdirSync(from)) if (!name.startsWith('.')) copy(path.join(from, name), path.join(to, name), count);
  } else if (st.isFile()) { fs.copyFileSync(from, to); count.n++; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const it of ITEMS) {
    if (!fs.existsSync(path.join(src, it))) { console.error('sync: missing ' + path.join(src, it)); process.exit(1); }
  }
  fs.mkdirSync(dst, { recursive: true });
  const count = { n: 0 };
  for (const it of ITEMS) {
    const tmp = path.join(dst, '.tmp-' + it + '-' + process.pid);
    fs.rmSync(tmp, { recursive: true, force: true });
    copy(path.join(src, it), tmp, count);
    if (it === 'index.html') fs.writeFileSync(tmp, addMarker(fs.readFileSync(tmp, 'utf8')));
    fs.rmSync(path.join(dst, it), { recursive: true, force: true });
    fs.renameSync(tmp, path.join(dst, it));
  }
  console.log('sync: copied ' + count.n + ' files from ' + src + ' to ' + dst + ' (index.html marked bb-server)');
}
