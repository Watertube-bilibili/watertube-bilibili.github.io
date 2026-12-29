import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { pack, unpack } from '../engine/codec.js'
import { MAX_INPUT, Paths, checkInput, formats, rawFormats, safePath } from '../files.js'

const text = '我叫水管同学。Web Zip!\n'.repeat(100)
const input = [
  { path: '目录/文本.txt', file: new File([text], '文本.txt') },
  { path: '目录/images/1.bin', file: new File([new Uint8Array([0, 1, 128, 255])], '1.bin') },
  { path: 'empty.txt', file: new File([], 'empty.txt') },
]
const archive = (blob, suffix) => new File([blob], '测试.' + suffix)

for (const format of formats) {
  test(format + ' round trip', async () => {
    const files = rawFormats.includes(format) ? input.slice(0, 1) : input
    const bytes = await pack({ files, format, level: 'normal' })
    const results = await unpack({ file: archive(bytes, format) })
    assert.equal(results.length, files.length)
    for (const item of files) {
      const path = rawFormats.includes(format) ? '测试' : item.path
      const result = results.find(entry => entry.path === path)
      assert.ok(result, path)
      assert.deepEqual(await result.file.bytes(), await item.file.bytes())
    }
    if (format === 'gz') assert.equal(gunzipSync(await bytes.bytes()).toString(), text)
  })
}

test('AES ZIP needs the original password', async () => {
  const password = '仅作测试'
  const file = archive(await pack({ files: input, format: 'zip', password, level: 'fast' }), 'zip')
  assert.equal((await unpack({ file })).locked, true)
  assert.equal((await unpack({ file, password: 'wrong' })).wrong, true)
  const result = await unpack({ file, password })
  assert.equal(await result[0].file.text(), text)
  assert.equal(result[2].file.size, 0)
})

test('paths remain relative, portable and unique', () => {
  for (const path of ['../x', 'a/../../x', '/a', 'c:\\x', '..\\a', '']) assert.throws(() => safePath(path))
  assert.equal(safePath('./a/b/c.txt'), 'a/b/c.txt')
  const names = new Paths()
  assert.equal(names.add('x.txt'), 'x.txt')
  assert.equal(names.add('X.txt'), 'X (2).txt')
  assert.equal(names.add('x.txt/a.txt'), 'x (3).txt/a.txt')
  assert.equal(names.add('x.txt/b.txt'), 'x (3).txt/b.txt')
  assert.equal(names.add('aux.png'), '_aux.png')
})

test('reject unexpected inputs and damaged archives', async () => {
  assert.throws(() => checkInput(5001, 0))
  assert.throws(() => checkInput(1, MAX_INPUT + 1))
  await assert.rejects(pack({ files: input, format: 'gz' }))
  await assert.rejects(pack({ files: input, format: 'rar' }))
  for (const format of ['zip', '7z', 'tar', 'rar', 'gz', 'tar.xz']) {
    await assert.rejects(unpack({ file: archive('not an archive', format) }))
  }
})
