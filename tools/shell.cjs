// Refresh integrity metadata after changing an application file.
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file));
const hash = data => createHash('sha256').update(data).digest('base64');

function integrity(data) {
  if (Buffer.isBuffer(data)) return 'sha256-' + hash(data);
  // GitHub Pages serves LF, Windows checkouts may use CRLF.
  const lf = data.replace(/\r\n/g, '\n');
  return 'sha256-' + hash(lf) + ' sha256-' + hash(lf.replace(/\n/g, '\r\n'));
}

function generate(get = read) {
  const assets = {};
  const html = get('index.html').toString().replace(
    /((?:href|src)="\.\/([^"]+\.(?:css|js))")(?: integrity="[^"]*")?/g,
    (_, attr, name) => {
      assets[name] = integrity(get(name).toString());
      return attr + ' integrity="' + assets[name] + '"';
    });
  const manifest = get('manifest.webmanifest').toString();
  assets['manifest.webmanifest'] = integrity(manifest);
  for (const icon of JSON.parse(manifest).icons) {
    const name = icon.src.replace(/^\.\//, '');
    assets[name] = integrity(get(name));
  }
  assets['index.html'] = integrity(html);
  const json = JSON.stringify(assets, null, 2);
  const worker = get('sw.js').toString().replace(/const build = [\s\S]*?\/\/ End generated/,
    "const build = '" + hash(json) + "';\nconst assets = " + json + ";\n// End generated");
  return {'index.html': html, 'sw.js': worker};
}

module.exports = generate;
if (require.main === module) {
  for (const [file, contents] of Object.entries(generate())) {
    if (read(file).toString().replace(/\r\n/g, '\n') === contents.replace(/\r\n/g, '\n')) continue;
    if (process.argv.includes('--check')) {
      console.error('Outdated integrity metadata:', file);
      process.exitCode = 1;
    } else fs.writeFileSync(path.join(root, file), contents);
  }
}
