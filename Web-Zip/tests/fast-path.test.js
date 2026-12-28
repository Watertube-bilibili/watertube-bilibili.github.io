import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { crc32, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib'
import { pack, unpack } from '../engine/codec.js'
import { BLOCK } from '../engine/deflater.js'
import { collect } from '../io.js'

const item = (input, path = '样本.bin') => ({ file: new File([input], path), path })
const read = (output, name) => unpack({ file: new File([output], name) })

// Validate the local records independently of our reader. Also check the
// central directory and names through zip.js, and the GZIP trailer via zlib.
async function roundTrip(data, level, method) {
  const files = [item(data), item('end', '目录/结尾.txt')]
  const zip = await pack({ files, format: 'zip', level })
  const view = Buffer.from(await zip.arrayBuffer())
  const start = 30 + view.readUInt16LE(26) + view.readUInt16LE(28)
  const body = view.subarray(start, start + view.readUInt32LE(18))
  assert.equal(view.readUInt16LE(8), method)
  assert.equal(view.readUInt32LE(14), crc32(data))
  assert.equal(view.readUInt32LE(22), data.length)
  assert.ok(body.length <= data.length)
  assert.ok((method === 0 ? body : inflateRawSync(body)).equals(data))
  const [first, last] = await read(zip, 'test.zip')
  assert.equal(first.path, files[0].path)
  assert.ok(data.equals(await first.file.bytes()))
  assert.equal(last.path, files[1].path)
  assert.equal(await last.file.text(), 'end')
  if (level !== 'store') {
    const gz = await pack({ files: files.slice(0, 1), format: 'gz', level })
    assert.ok(gunzipSync(await gz.bytes()).equals(data))
  }
}

test('DEFLATE keeps the order of stored, compressed and partial blocks', async () => {
  const text = Buffer.alloc(BLOCK, 'Web Zip 测试日志\n')
  const noise = randomBytes(BLOCK)
  await roundTrip(Buffer.concat([text, noise, text, noise.subarray(0, 65536)]), 'normal', 8)
  await roundTrip(Buffer.concat([noise, text, text]), 'fast', 8)
  await roundTrip(Buffer.concat([text, text, Buffer.from('x')]), 'high', 8)
})

test('ZIP stores an entry if deflating cannot reduce its size', async () => {
  await roundTrip(randomBytes(300000), 'normal', 0)
  await roundTrip(Buffer.alloc(65536), 'store', 0)
  await roundTrip(Buffer.from([0, 1, 2, 3]), 'normal', 0)
  await roundTrip(Buffer.alloc(0), 'fast', 0)
})

test('raw GZIP includes zero-filled and empty files, but rejects truncation', async () => {
  for (const length of [0, 512, 8192]) {
    const input = Buffer.alloc(length)
    const gzip = gzipSync(input)
    const [entry] = await read(gzip, 'data.gz')
    assert.equal(entry.path, 'data')
    assert.ok(input.equals(await entry.file.bytes()))
    await assert.rejects(read(gzip.subarray(0, -2), 'data.gz'))
  }
})

test('Zstandard compresses repeated content across file boundaries', async () => {
  const shared = randomBytes(32000)
  const files = Array.from({ length: 10 }, (_, n) => item(shared, n + '.bin'))
  const output = await pack({ format: 'tar.zst', level: 'normal', files })
  assert.ok(output.size < 2 * shared.length)
  const entries = await read(output, 'test.tar.zst')
  assert.deepEqual(entries.map(e => e.path), files.map(f => f.path))
  for (const e of entries) assert.ok(shared.equals(await e.file.bytes()))
  await assert.rejects(pack({ format: 'tar.zst', files, password: 'test' }))
})

test('folder drops read multiple pages in order and respect cancellation', async () => {
  const pages = [100, 34, 0]
  let index = 0
  const reader = {
    readEntries(ok) {
      ok(Array.from({ length: pages.shift() }, () => {
        const file = new File(['ok'], String(index++))
        return { isFile: true, file: done => queueMicrotask(() => done(file)) }
      }))
    },
  }
  const folder = { name: 'folder', isDirectory: true, createReader: () => reader }
  const controller = new AbortController()
  const result = await collect([folder], controller.signal)
  assert.deepEqual(result.map(e => e.path), Array.from({ length: 134 }, (_, i) => 'folder/' + i))
  controller.abort()
  await assert.rejects(collect([folder], controller.signal), { name: 'AbortError' })
})
