/* Optional: pack the whole dashboard into one HTML file you can double-click or email.
 *   node scripts/bundle.js dashboard-preview.html */
const fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f)), type = { '.png': 'image/png', '.woff2': 'font/woff2' };
const uri = f => 'data:' + type[path.extname(f)] + ';base64,' + read(f).toString('base64');
let h = read('index.html').toString();
h = h.replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, f) => '<style>' + read(f).toString().replace(/url\("\.\.\/([^"]+)"\)/g, (_, u) => 'url("' + uri(u) + '")') + '</style>');
h = h.replace(/<script src="([^"]+)"><\/script>/g, (_, f) => '<script>' + read(f).toString().replace(/<\/script/gi, '<\\/script') + '</script>');
type['.svg'] = 'image/svg+xml';
h = h.replace(/"(img\/[\w.-]+)"/g, (_, f) => '"' + uri(f) + '"');
fs.writeFileSync(process.argv[2] || 'dashboard-preview.html', h);
