// After `vite build`: gzip the big scripts and styles in dist and drop the originals. The exe
// embeds dist, and Go unpacks these on first use (internal/assets/gzfs.go), so the download is
// about two megabytes smaller. index.html stays plain: Go rewrites it on every load.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const dist = path.join(__dirname, '..', 'dist');
const EXT = new Set(['.js', '.mjs', '.css', '.svg', '.json', '.html', '.txt']);
let before = 0;
let after = 0;

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      walk(p);
      continue;
    }
    if (!EXT.has(path.extname(e.name)) || p === path.join(dist, 'index.html')) continue;
    const data = fs.readFileSync(p);
    if (data.length < 1024) continue;
    const gz = zlib.gzipSync(data, { level: 9 });
    if (gz.length > data.length * 0.9) continue;
    fs.writeFileSync(p + '.gz', gz);
    fs.unlinkSync(p);
    before += data.length;
    after += gz.length;
  }
}

walk(dist);
console.log(`compressed ${(before / 1024).toFixed(0)} KB to ${(after / 1024).toFixed(0)} KB`);
