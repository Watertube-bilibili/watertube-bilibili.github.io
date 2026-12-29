import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import { inflate } from '../portable.js'

const read = path => readFileSync(new URL('../' + path, import.meta.url))
const page = read('Web-Zip.html')
const html = page.toString()
const packed = Object.fromEntries([...html.matchAll(/id="wz-([a-z]+)">([^<]+)<\/script>/g)].map(m => [m[1], m[2]]))

test('single HTML stays below the Windows x86 7-Zip 26.06 installer, all automatic assets are local', () => {
  assert.ok(page.length < 1_359_350)
  assert.doesNotMatch(html, /<(?:link|script|img)\b[^>]*(?:src|href)="(?!data:)/)
  assert.doesNotMatch(html, /url\(["']?(?:https?:|\.\/)/i)
  const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)[1]
  assert.match(policy, /default-src 'none'/)
  assert.match(policy, /connect-src data:;/)
  assert.doesNotMatch(policy, /'unsafe-(?:eval|inline)'/)
  for (const match of html.matchAll(/<(script|style)>([\s\S]*?)<\/\1>/g)) {
    assert.ok(policy.includes(createHash('sha256').update(match[2]).digest('base64')))
  }
})

test('the embedded 7-Zip decoder restores identical WASM, worker and license bytes', async () => {
  globalThis.__webZipPacked = packed
  try {
    assert.ok(Buffer.from(packed.bootstrap, 'base64').equals(read('vendor/bootstrap.wasm')))
    for (const name of ['seven', 'deflate', 'archive']) {
      const data = await inflate(packed[name])
      assert.ok(read('vendor/' + name + '.wasm').equals(data))
      assert.ok(WebAssembly.validate(data))
    }
    const video = new TextDecoder().decode(await inflate(packed.video))
    assert.match(video, /VideoEncoder/)
    assert.match(video, /VideoDecoder/)
    const worker = new TextDecoder().decode(await inflate(packed.worker))
    assert.match(worker, /__webZipWorkers/)
    assert.ok(!worker.includes("import('../vendor/"))
    assert.ok(read('NOTICES.txt').equals(await inflate(packed.license)))
    await assert.rejects(inflate(packed.seven.slice(0, -12)), /离线版数据损坏/)
  } finally {
    delete globalThis.__webZipPacked
  }
})

test('hosted shell does not precache heavy engines, saved files or media', () => {
  const script = read('sw.js').toString()
  const shell = JSON.parse(/const shell = (\[[^\]]+\])/.exec(script)[1])
  assert.ok(shell.every(path => !/\.wasm|job\.js|zip\.min|Web-Zip\.html|\.mp4/.test(path)))
  const size = shell.reduce((n, path) => n + read(path === './' ? 'index.html' : path).length, 0)
  assert.ok(size < 320_000)
  assert.match(script, /!assets\.has\(key\)/)
})
