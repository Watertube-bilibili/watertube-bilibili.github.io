// Assemble the public site and the self-contained file from the same sources.
// No runtime downloads, temporary directory or external CDN for the HTML file.
import { build, transform } from 'esbuild'
import { existsSync, readFileSync as read, readdirSync, writeFileSync as write } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const text = path => read(path, 'utf8').replaceAll('\r\n', '\n')
const base64 = bytes => bytes.toString('base64')
const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
const packed = input => base64(execFileSync(python, ['scripts/pack.py'], { input }))
const uri = (path, type) => 'data:' + type + ';base64,' + base64(read(path))
const hash = src => "'sha256-" + createHash('sha256').update(src).digest('base64') + "'"
const data = (id, bytes) =>
  '<script type="application/octet-stream" id="wz-' + id + '">' + packed(bytes) + '</script>'
const script = source => '<script>' + source + '</script>'
const video = (await build({
  entryPoints: ['engine/transcode.js'], bundle: true, format: 'esm', platform: 'browser',
  inject: ['engine/video-encoder.js'],
  target: 'es2022', minify: true, charset: 'utf8', write: false, legalComments: 'none',
})).outputFiles[0].text
const library = packed(video)
const bootstrap = base64(read('vendor/bootstrap.wasm'))
async function bundle(path, external = [], portable = true) {
  const result = await build({
    entryPoints: [path], bundle: true, format: 'iife', platform: 'browser',
    target: 'es2022', charset: 'utf8', minify: true, write: false, external: ['node:*', ...external],
    define: {
      'import.meta.url': 'location.href', 'globalThis.process': 'undefined',
      '__PORTABLE__': String(portable),
      '__HAS_DEMO__': String(!portable && existsSync('media/web-zip.mp4')),
      ...(!portable && path === 'app.js' && {
        '__VIDEO_DATA__': JSON.stringify(library), '__VIDEO_BOOT__': JSON.stringify(bootstrap),
      }),
      ...(!portable && { 'globalThis.__webZipPacked': 'undefined' }),
    },
    legalComments: 'none', // Collected separately in NOTICES.txt in both editions.
  })
  return result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
}

const notices = [
  'Web Zip 2.0  •  Watertube',
  'Source, build scripts, changes and replacement instructions',
  'https://github.com/Watertube-bilibili/watertube-bilibili.github.io/tree/main/Web-Zip',
  'The Web Zip interface is MIT-licensed. Individual dependencies keep their own licenses.',
  'Includes a WebAssembly port of parts of 7-Zip 26.06, copyright (C) 1999-2026 Igor Pavlov.',
  '7-Zip is licensed under GNU LGPL 2.1 or later with the exceptions listed below.',
  'Mediabunny 1.66.8 by Vanilagy is licensed under the Mozilla Public License 2.0.',
  'The unmodified TypeScript source is included in the pinned npm distribution:',
  'https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz (package/src/)',
  'The port uses the in-memory code path. No 7-Zip Rar* code is linked.',
  'You can modify, debug, rebuild and replace the library in either edition.',
  'Corresponding 7-Zip source and the build adapter are provided at',
  'https://github.com/Watertube-bilibili/watertube-bilibili.github.io/tree/main/Web-Zip/vendor/source',
  'https://github.com/Watertube-bilibili/watertube-bilibili.github.io/tree/main/Web-Zip/engine/seven',
  ...['LICENSE', ...readdirSync('vendor').filter(p => p.endsWith('.txt')).sort().map(p => 'vendor/' + p)]
    .map(path => '\n============ ' + path + ' ============\n\n' + text(path)),
].join('\n')
write('NOTICES.txt', notices)

// Leave out the zip.js filesystem, UI abstractions and embedded worker.
await build({
  entryPoints: ['scripts/zip-writer.js'], bundle: true, format: 'esm', platform: 'browser',
  target: 'es2022', minify: true, outfile: 'vendor/zip.min.js', legalComments: 'none',
})
const [app, main, deflate, lzma] = await Promise.all(
  ['app.js', 'worker.js', 'engine/block-worker.js', 'engine/seven/encode-worker.js'].map(file => bundle(file)))
const sub = code => 'URL.createObjectURL(new Blob([' + JSON.stringify(code) + '],{type:"text/javascript"}))'
const workers = 'self.__webZipWorkers={deflate:' + sub(deflate) + ',lzma:' + sub(lzma) + '};\n'
const worker = workers + main
// Hosted jobs use one script and fetch only the relevant codec. The ZIP
// password writer remains a separate, rarely needed dynamic import.
write('vendor/job.js', workers + await bundle('worker.js', ['../vendor/zip.min.js'], false))
write('site.js', await bundle('app.js', [], false))

const payload = [
  '<script type="application/octet-stream" id="wz-bootstrap">' + base64(read('vendor/bootstrap.wasm')) + '</script>',
  '<script type="application/octet-stream" id="wz-video">' + library + '</script>',
  data('worker', worker),
  ...['seven','deflate','archive'].map(name => data(name, read('vendor/' + name + '.wasm'))),
  data('license', notices),
].join('\n')
const style = await transform(text('style.css'), { loader: 'css', minify: true, charset: 'utf8' })
const css = style.code.replace('./vendor/outfit.woff2', uri('vendor/outfit.woff2', 'font/woff2'))
const theme = text('theme.js')
const policy = [
  "default-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
  "font-src data:", "media-src blob:", "img-src blob: data:", "connect-src data:", "worker-src blob:",
  "style-src " + hash(css), "script-src " + hash(theme) + ' ' + hash(app) + " 'wasm-unsafe-eval' blob:",
].join('; ')
const html = text('index.html').replace(/\n[ \t]+/g, '\n')
  .replace(/(<meta http-equiv="Content-Security-Policy" content=")[^"]+/, (_, start) => start + policy)
  .replace(/ *<link rel="preload".*\n/, '')
  .replace('<link rel="stylesheet" href="./style.css">', () => '<style>' + css + '</style>')
  .replace('<script src="./theme.js"></script>', () => script(theme))
  .replace('<script defer src="./site.js"></script>', '')
  .replace(/(href|src)="(?:\.\/)?art\/([\w-]+\.svg)"/g,
    (_, key, file) => key + '="' + uri('art/' + file, 'image/svg+xml') + '"')
  .replace('href="./Web-Zip.html"', 'href="#about"')
  .replace('</body>', () => payload + '\n' + script(app) + '\n</body>')

const size = Buffer.byteLength(html)
const budget = 1_359_350 // Under 7-Zip 26.06 Windows x86 (1359350) and x64 (1659704).
if (size >= budget) throw new Error('Portable build is over budget (' + size + ' bytes).')
if (/<(?:link|script|img)\b[^>]*(?:src|href)="(?!data:)/.test(html)) throw new Error('External asset found.')
write('Web-Zip.html', html)

const shell = ['index.html', 'theme.js', 'style.css', 'site.js', 'art/web-zip.svg', 'art/folder.svg', 'vendor/outfit.woff2']
const codecs = ['vendor/job.js', 'vendor/seven.wasm', 'vendor/deflate.wasm',
  'vendor/archive.wasm', 'vendor/zip.min.js', 'NOTICES.txt']
const manifest = createHash('sha256')
const template = text('scripts/sw-template.js')
manifest.update(template)
for (const asset of [...shell, ...codecs]) manifest.update(asset).update(read(asset))
write('sw.js', template.replace('BUILD_ID', '2.0-' + manifest.digest('hex').slice(0, 12))
  .replace('SHELL_PATHS', JSON.stringify(['./', ...shell.slice(1)], null, 2))
  .replace('ENGINE_PATHS', JSON.stringify(codecs, null, 2)))

console.log('Portable Web-Zip.html', size, 'bytes')
console.log('Hosted shell', shell.reduce((n, path) => n + read(path).byteLength, 0), 'bytes before HTTP compression')
