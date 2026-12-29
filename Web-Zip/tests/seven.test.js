import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { crc32, gzipSync, gunzipSync } from 'node:zlib'
import { joinVolumes, splitVolumes, safePart, sizeOf, totalSize } from '../files.js'
import { pack, unpack } from '../engine/codec.js'
import { checksumFile } from '../engine/seven/index.js'

const MiB = 1024 * 1024
const input = (path, data) => ({ path, file: new File([data], path.split('/').pop(), { lastModified: 1731240000000 }) })
const originals = () => [
  input('数据/README😀.txt', '压缩 文件 12345\n'.repeat(1200)),
  input('空.log', ''),
  input('图像/☕.bin', new Uint8Array([1, 2, 128, 255, 72])),
  input('目录/notes🎸.md', '压缩 文件 12345\n'.repeat(900)),
]
const archive = (file, name = 'sample.7z') => new File([file], name)
const write = async (files, options = {}) => archive(await pack({ format: '7z', level: 'normal', files, ...options }),
  'sample.' + (options.format || '7z'))
async function compare(entries, files) {
  assert.equal(entries.length, files.length)
  for (const { path, file } of files) {
    const got = entries.find(e => e.path === path)
    assert.ok(got, path)
    assert.equal(got.size, file.size)
    assert.deepEqual(await got.file.bytes(), await file.bytes())
  }
}

for (const method of ['lzma2','lzma','ppmd']) {
  for (const solid of [true, false]) {
    test('7-Zip ' + method + ', solid=' + solid + ', list, extract and test', async () => {
      const files = originals()
      const file = await write(files, { seven: { method, solid, dict: 2 } })
      const list = await unpack({ file, action: 'list' })
      assert.equal(list.length, files.length)
      assert.ok(list.every(entry => !entry.file))
      const subset = list.filter(entry => /README|notes/.test(entry.path))
      await compare(await unpack({ file, selected: subset.map(item => item.id) }), [files[0], files[3]])
      await compare(await unpack({ file }), files)
      assert.deepEqual(await unpack({ file, action: 'test' }), list)
    })
  }
}

for (const hide of [true, false]) {
  test('7z AES-256 with encrypted names=' + hide, async () => {
    const files = originals()
    const password = '剧本 ➐ 🐳 !'
    const file = await write(files, { password, seven: { hide } })
    assert.equal((await unpack({ file })).locked, true)
    const list = await unpack({ file, action: 'list' })
    if (hide) assert.ok(list.locked)
    else assert.ok(list.some(item => item.encrypted))
    assert.ok((await unpack({ file, password: 'other' })).wrong)
    await compare(await unpack({ file, password }), files)
    const tested = await unpack({ file, password, action: 'test' })
    assert.ok(tested.every(entry => !entry.file))
    assert.equal(totalSize(tested), totalSize(files))
  })
}

for (const zipMethod of ['deflate64', 'bzip2', 'lzma', 'ppmd']) {
  test('7-Zip ZIP writer ' + zipMethod, async () => {
    const files = originals()
    const file = await write(files, { format: 'zip', zipMethod })
    await compare(await unpack({ file }), files)
    const list = await unpack({ file, action: 'test' })
    assert.equal(list.length, 4)
  })
}

test('parallel LZMA2 with empty files, BCJ across boundaries, media and ordinary files', async () => {
  const code = Buffer.alloc(8 * MiB + 9, Buffer.from('i\0\0\x12labels\n'))
  for (let pos = 33; pos < code.length - 4; pos += 65) {
    code[pos] = 0xe8
    code.writeInt32LE(-pos, pos + 1)
  }
  const files = [input('empty', ''), input('模拟.exe', code), input('程序.dll', code.subarray(328, 76296)),
    input('image.jpg', randomBytes(350000)), input('video.mp4', 'repeat'.repeat(31244)), ...originals()]
  for (const level of ['fast', 'normal']) {
    const file = await write(files, { level, seven: { parallel: true, dict: 2 } })
    assert.ok(file.size < totalSize(files))
    await compare(await unpack({ file }), files)
    const checked = await unpack({ file, action: 'test' })
    const subset = checked.filter(x => /\.dll|\.jpg|\.txt/.test(x.path))
    assert.equal(subset.length, 3)
    await compare(await unpack({ file, selected: subset.map(i => i.id) }), files.filter(x => /\.dll|\.jpg|\.txt/.test(x.path)))
  }
})

test('store-only 7z and ZIP test report altered data and incomplete input', async () => {
  const value = Buffer.from('Plain stored data 12345'.repeat(50))
  for (const format of ['zip', '7z']) {
    const files = [input('data.txt', value)]
    const file = await write(files, { level: 'store', format })
    await compare(await unpack({ file }), files)
    const bytes = Buffer.from(await file.arrayBuffer())
    const textAt = bytes.indexOf(value)
    assert.ok(textAt >= 0)
    bytes[textAt + 2] ^= 1
    await assert.rejects(unpack({ file: archive(bytes, file.name), action: 'test' }))
    await assert.rejects(unpack({ file: archive(file.slice(0, 26), file.name) }))
  }
})

test('byte-wise volumes rejoin in any order, reject gaps, duplicate names and mixed sets', async () => {
  const files = originals()
  const file = await write(files)
  const volumes = splitVolumes(file, '组.7z', 80).map(({ file, path }) => archive(file, path))
  assert.equal(volumes[0].name, '组.7z.001')
  assert.ok(volumes.length > 2)
  assert.equal(splitVolumes(file, '组.7z', 0).length, 1)
  assert.throws(() => joinVolumes(volumes.slice(1)))
  assert.throws(() => joinVolumes([volumes[0], volumes[0]]))
  assert.throws(() => joinVolumes([volumes[0], archive(file, '另一个.7z.002')]))
  const joined = joinVolumes(volumes.reverse())
  assert.equal(joined.name, '组.7z')
  assert.deepEqual(await joined.bytes(), await file.bytes())
  await compare(await unpack({ file: joined }), files)
})

test('incremental SHA-256 and CRC32 agree with Node on empty and multiple pages', async () => {
  for (const data of [Buffer.alloc(0), randomBytes(2 * MiB + 189)]) {
    const expected = 'SHA-256\n' + createHash('sha256').update(data).digest('hex') +
      '\n\nCRC32\n' + crc32(data).toString(16).toUpperCase().padStart(8, '0')
    assert.equal(await checksumFile({ file: archive(data) }, () => {}), expected)
  }
})

test('empty raw streams and single files with zero data preserve every byte', async () => {
  for (const format of ['gz','zst','xz','bz2']) {
    for (const length of [0, 512, MiB + 5]) {
      const files = [input('sample', new Uint8Array(length))]
      const file = await write(files, { format })
      await compare(await unpack({ file }), files)
    }
  }
})

test('GZIP name is derived from the outer file, and raw data preserves a TAR payload', async () => {
  const tar = await pack({ format: 'tar', files: originals() })
  const gz = gzipSync(await tar.bytes())
  const [raw] = await unpack({ file: archive(gz, 'raw.gz') })
  assert.equal(raw.path, 'raw')
  assert.deepEqual(await raw.file.bytes(), await tar.bytes())
  assert.ok(gunzipSync(gz).equals(await raw.file.bytes()))
  await compare(await unpack({ file: archive(gz, 'raw.tar.gz') }), originals())
})

test('names and displayed sizes stay portable', () => {
  assert.equal(safePart('aux.txt'), '_aux.txt')
  assert.equal(safePart('name\u202E.mp4...  '), 'name_.mp4')
  assert.equal(sizeOf(1024 * MiB), '1 GiB')
})
