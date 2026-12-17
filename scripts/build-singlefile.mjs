/* RBTimer — single-file build: concatenates ES modules into ONE self-contained HTML.
 * The source modules follow strict rules that make naive bundling safe:
 *   - named exports only (`export const|function|class`), no default/re-exports
 *   - named imports only, no side-effect imports, no circular deps
 *   - unique top-level identifier names across all modules
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const ROOT = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'dist');
const DOWNLOAD_DIR = '/home/z/my-project/download';

const ORDER = [
  'js/core/util.js',
  'js/core/time.js',
  'js/core/store.js',
  'js/core/logger.js',
  'js/data/defaults.js',
  'js/core/engine.js',
  'js/core/analytics.js',
  'js/core/alarm.js',
  'js/state.js',
  'js/i18n.js',
  'js/ui/icons.js',
  'js/ui/components.js',
  'js/ui/charts.js',
  'js/runtime.js',
  'js/ui/shell.js',
  'js/ui/views/history.js',
  'js/ui/views/home.js',
  'js/ui/views/cycles.js',
  'js/ui/views/dashboard.js',
  'js/ui/views/analytics.js',
  'js/ui/views/settings.js',
  'js/main.js',
];

function read(p) { return fs.readFileSync(path.join(ROOT, p), 'utf8'); }

function stripModule(code) {
  return code
    // remove import statements (incl. multi-line named imports)
    .replace(/^[ \t]*import\s+[\s\S]*?from\s*['"][^'"]+['"];?[ \t]*$/gm, '')
    // remove export keyword (named exports only in this codebase)
    .replace(/^[ \t]*export\s+/gm, '');
}

function inlineFonts(css) {
  return css.replace(/url\('\.\.\/assets\/fonts\/([^']+)'\)/g, (_, file) => {
    const b64 = fs.readFileSync(path.join(ROOT, 'assets/fonts', file)).toString('base64');
    return `url(data:font/woff2;base64,${b64})`;
  });
}

/* build bundle */
const parts = [];
for (const f of ORDER) {
  let code = stripModule(read(f));
  if (/^export\s/m.test(code) || /(^|\n)\s*import[\s(]/.test(code)) {
    console.error('WARN: possible leftover module syntax in', f);
  }
  parts.push(`/* ══════════ ${f} ══════════ */\n${code.trim()}\n`);
}
const bundle = parts.join('\n');

/* syntax sanity check via node parser */
const tmp = path.join(OUT_DIR, '.bundle-check.mjs');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(tmp, bundle);
const { execFileSync } = await import('node:child_process');
try {
  execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
  console.log('bundle syntax OK');
} catch (e) {
  console.error('BUNDLE SYNTAX ERROR:\n', e.stderr.toString().slice(0, 4000));
  process.exit(1);
}
fs.rmSync(tmp);

/* assemble html */
const html = read('index.html');
const css = inlineFonts(read('css/styles.css'));
const fontsPreload = html.match(/^[ \t]*<link rel="preload"[^>]*>\s*$/gm) || [];
let out = html
  .replace(/^[ \t]*<link rel="preload"[^>]*>\s*$/gm, '')
  .replace(/<link rel="stylesheet"[^>]*>/, `<style>\n${css}\n</style>`)
  .replace(/<script type="module" src="js\/main\.js"><\/script>/, `<script>\n${bundle}\n</script>`)
  .replace(/<link rel="manifest"[^>]*>/, '')
  .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(read('assets/icons/favicon.svg')).toString('base64')}">`)
  .replace(/<link rel="apple-touch-icon"[^>]*>/, '');
// remove icon links that may remain
out = out.replace(/<link rel="apple-touch-icon"[^>]*>\s*/g, '');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'rbtimer.html'), out);
const kb = Math.round(out.length / 1024);
// optional convenience copy into the local sandbox download dir (skipped elsewhere, e.g. CI)
try {
  fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
  fs.writeFileSync(path.join(DOWNLOAD_DIR, 'rbtimer.html'), out);
  console.log(`dist/rbtimer.html written (${kb} KB) → also copied to ${DOWNLOAD_DIR}/rbtimer.html`);
} catch {
  console.log(`dist/rbtimer.html written (${kb} KB)`);
}
