const fs = require('fs');
const path = require('path');
const terser = require('terser');
const JavaScriptObfuscator = require('javascript-obfuscator');

async function main() {
  const root = path.resolve(__dirname, '..');
  const source = path.join(root, 'browser_test_merge_31042');
  const version = JSON.parse(fs.readFileSync(path.join(root, 'release/version.json'), 'utf8'));
  if (!Number.isInteger(version.versionCode) || version.versionCode < 31400) throw new Error('Ungültiger Release-Versioncode.');
  const excludedScripts = new Set(version.releaseExcludedScripts || []);
  if ([...excludedScripts].some(name => name !== 'sehvia-storage-service.js')) throw new Error('Unerwarteter Release-Skriptausschluss.');
  const play = process.argv.includes('--playstore');
  const releaseRoot = path.join(root, 'release');
  const destination = path.join(releaseRoot, `web-assets-${version.versionCode}`, play ? 'playstore' : 'standard');
  if (!destination.startsWith(releaseRoot + path.sep)) throw new Error('Web-Asset-Ziel liegt außerhalb des Release-Ordners.');
  if (fs.existsSync(destination)) fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });

  const html = fs.readFileSync(path.join(source, 'index.html'), 'utf8');
  const scripts = [];
  const releaseHtml = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_, attributes, inline) => {
    const src = attributes.match(/\bsrc="([^"]+)"/i);
    if (src) {
      const name = src[1].split('?')[0];
      if (excludedScripts.has(name)) return '';
      const file = play && name === 'sehvia-app-update.js'
        ? path.join(root, 'android/app/src/playAssets', name)
        : path.join(source, name);
      scripts.push(fs.readFileSync(file, 'utf8'));
    } else if (inline.trim()) scripts.push(inline);
    return '';
  }).replace(/<!-- Reparaturgrundlage bleibt aktiv:[\s\S]*?-->/, '');

  const combined = scripts.join('\n;\n');
  const minified = await terser.minify(combined, {
    compress: { passes: 2 }, mangle: { toplevel: false }, format: { comments: false },
    sourceMap: false, ecma: 2020
  });
  if (minified.error || !minified.code) throw minified.error || new Error('JavaScript-Minifizierung fehlgeschlagen.');
  const protectedCode = JavaScriptObfuscator.obfuscate(minified.code, {
    compact: true, renameGlobals: false, stringArray: true,
    stringArrayEncoding: ['base64'], stringArrayThreshold: 0.75,
    controlFlowFlattening: true, controlFlowFlatteningThreshold: 0.4,
    deadCodeInjection: false, debugProtection: false, sourceMap: false,
    seed: version.versionCode
  }).getObfuscatedCode();
  fs.writeFileSync(path.join(destination, 'sehvia-bundle.min.js'), protectedCode);
  fs.writeFileSync(path.join(destination, 'index.html'), releaseHtml.replace('</body>',
    `<script src="sehvia-bundle.min.js?v=${version.assetVersion}"></script></body>`));

  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      fs.cpSync(path.join(source, entry.name), path.join(destination, entry.name), {
        recursive: true, filter: name => !/\.map$/i.test(name) && !/\.js$/i.test(name)
      });
    } else if (!/\.(?:js|map)$/i.test(entry.name) && entry.name !== 'index.html') {
      fs.copyFileSync(path.join(source, entry.name), path.join(destination, entry.name));
    }
  }
  const cacheFiles = ['./', `./index.html?v=${version.assetVersion}`,
    ...fs.readdirSync(destination).filter(name => name !== 'index.html' && name !== 'service-worker.js')
      .map(name => `./${name}${name === 'sehvia-bundle.min.js' ? '?v=' + version.assetVersion : ''}`)];
  const worker = fs.readFileSync(path.join(source, 'service-worker.js'), 'utf8')
    .replace(/const APP_FILES = \[[\s\S]*?\];/, `const APP_FILES = ${JSON.stringify(cacheFiles)};`);
  const minWorker = await terser.minify(worker, { compress: true, mangle: true, format: { comments: false } });
  if (minWorker.error || !minWorker.code) throw minWorker.error || new Error('Service Worker-Minifizierung fehlgeschlagen.');
  fs.writeFileSync(path.join(destination, 'service-worker.js'), minWorker.code);
  const jsFiles = fs.readdirSync(destination).filter(name => name.endsWith('.js'));
  if (jsFiles.length !== 2 || !jsFiles.includes('sehvia-bundle.min.js') || !jsFiles.includes('service-worker.js'))
    throw new Error('Release enthält unerwartete JavaScript-Dateien.');
  console.log(`Web-Assets erstellt: ${destination} (${scripts.length} Skripte, ${protectedCode.length} Bundle-Bytes)`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
