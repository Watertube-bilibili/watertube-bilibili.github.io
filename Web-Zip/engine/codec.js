import { readBuffer, canReadSync } from './reader.js'
import { MAX_FILES, MAX_OUTPUT, Paths, checkInput, formats, rawFormats, safePath, totalSize } from '../files.js'
import { batches } from './batch.js'
import { wasmOptions } from './resources.js'

const MiB = 1024 * 1024
const tooLarge = '解压结果超过 1 GiB，请分批提取文件。'
const broken = '无法读取压缩包。请检查文件是否完整，格式是否受支持。'
const invalidSize = '数据大小不符，压缩包可能已损坏。'

// Standard WinZip AES-256. zip.js also supports non-ASCII passwords when
// writing ZIP, which the desktop 7-Zip ZIP writer does not accept.
async function packEncryptedZip({ files, password, level }, progress) {
  const zip = await import('../vendor/zip.min.js')
  zip.configure({ useWebWorkers: false, useCompressionStream: true })
  class LocalReader extends zip.Reader {
    constructor(file) { super(); this.file = file; this.size = file.size }
    async readUint8Array(offset, length) {
      return new Uint8Array(await readBuffer(this.file.slice(offset, offset + length)))
    }
  }
  const output = new Chunks()
  const stream = new WritableStream({ write(chunk) { output.push(chunk) } })
  const writer = new zip.ZipWriter(stream, {
    bufferedWrite: false, dataDescriptor: true,
    level: { store: 0, fast: 1, normal: 6, high: 9 }[level],
    password, encryptionStrength: 3, extendedTimestamp: false,
    useCompressionStream: level === 'normal',
  })
  const total = totalSize(files)
  let done = 0
  for (const { path, file } of files) {
    await writer.add(path, new LocalReader(file), {
      lastModDate: new Date(file.lastModified || 0),
      onprogress: n => progress(done + n, total, path),
    })
    done += file.size
    progress(done, total, path)
  }
  await writer.close()
  return output.finish('application/zip')
}

async function loadEngine(options) {
  const { default: init } = await import('../vendor/archive.js')
  return init({ ...await wasmOptions('archive'), ...options })
}
function allocate(lib, size) {
  const ptr = lib._malloc(size)
  if (!ptr) throw new Error('设备可用内存不足，请减小文件或分批处理。')
  return ptr
}

// Commit short runs to immutable Blob parts so the JS heap never has to
// assemble another contiguous copy of the entire output.
class Chunks {
  parts = []
  buffers = []
  buffered = 0
  push(bytes) {
    this.buffers.push(bytes.slice())
    this.buffered += bytes.length
    if (this.buffered >= 4 * MiB) this.flush()
  }
  flush() {
    if (this.buffered) this.parts.push(new Blob(this.buffers))
    this.buffers = []
    this.buffered = 0
  }
  finish(type = 'application/octet-stream') {
    this.flush()
    return new Blob(this.parts, { type })
  }
}

async function packOther({ files, format, level }, progress) {
  const chunks = new Chunks()
  const lib = await loadEngine({ onChunk: data => chunks.push(data) })
  const suffix = format.split('.').pop()
  const preset = suffix === 'zst' ? { fast: '1', normal: '4', high: '12' }
    : suffix === 'xz' ? { fast: '1', normal: '4', high: '6' }
    : { fast: '1', normal: '6', high: '9' }
  const fail = () => { throw new Error('无法生成压缩包，请尝试其他格式或减小文件。') }
  if (lib.ccall('open_writer', 'number', ['string', 'string'], [format, preset[level] || '4'])) fail()
  const buf = allocate(lib, MiB)
  const total = totalSize(files)
  let done = 0
  for await (const { path, file, bytes: input } of batches(files)) {
    if (lib.ccall('start_file', 'number', ['string', 'number', 'number'],
      [path, file.size, Math.floor((file.lastModified || 0) / 1000)])) fail()
    for (let pos = 0; pos < file.size; pos += MiB) {
      const bytes = input ? input.subarray(pos, pos + MiB) : new Uint8Array(await readBuffer(file.slice(pos, pos + MiB)))
      lib.HEAPU8.set(bytes, buf)
      if (lib._write_chunk(buf, bytes.length) !== bytes.length) fail()
      done += bytes.length
      progress(done, total, path)
    }
    if (lib._finish_file()) fail()
  }
  lib._free(buf)
  if (lib._finish_writer()) fail()
  return chunks.finish()
}

async function unpackOther({ file, action = 'extract', selected }, progress) {
  const reader = !canReadSync() ? null : new FileReaderSync()
  const view = !reader && new Uint8Array(await readBuffer(file))
  let position = 0
  const lib = await loadEngine({
    onRead(bytes, offset) {
      const end = offset + bytes.length
      const data = reader ? new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, end))) : view.subarray(offset, end)
      if (data.length !== bytes.length) throw new Error(invalidSize)
      bytes.set(data)
      position = end
      return 1
    },
  })
  const page = allocate(lib, MiB)
  const buf = allocate(lib, MiB)
  const out = []
  const names = new Paths()
  const wanted = selected ? new Set(selected) : null
  const raw = /\.(gz|bz2|xz|zst)$/i.test(file.name) && !/\.tar\.(gz|bz2|xz|zst)$/i.test(file.name)
  const rawName = raw ? file.name.replace(/\.[^.]+$/, '') : ''
  const fail = () => {
    const error = lib.ccall('error_text', 'string', [], [])
    if (/encrypt|password|passphrase/i.test(error)) throw new Error('暂不支持加密的 RAR 文件。')
    throw new Error(broken)
  }
  try {
    if (lib._open_reader(page, MiB, file.size, Number(raw))) fail()
    let count = 0, total = 0
    for (;;) {
      const type = lib._next_entry()
      if (type === 0) break
      if (++count > MAX_FILES * 3) throw new Error('压缩包内的条目过多。')
      if (type === -2) throw new Error('暂不支持加密的 RAR 文件。')
      if (type < 0) fail()
      if (type === 2) continue
      const name = type === 3 ? rawName : lib.ccall('entry_name', 'string', [], []) || rawName
      const path = names.add(name)
      const size = type === 3 ? 0 : lib._entry_size()
      const id = count - 1
      if (out.length >= MAX_FILES) throw new Error('压缩包内的文件过多。')
      if (size > MAX_OUTPUT - total) throw new Error(tooLarge)
      const chunks = new Chunks()
      let length = 0
      const take = !wanted || wanted.has(id)
      if (type === 1) {
        for (;;) {
          const n = lib._read_chunk(buf, MiB)
          if (n < 0) fail()
          if (!n) break
          total += n
          length += n
          if (total > MAX_OUTPUT) throw new Error(tooLarge)
          if (take && action === 'extract') chunks.push(lib.HEAPU8.subarray(buf, buf + n))
          progress(position, file.size, path)
        }
        if (size >= 0 && length !== size) throw new Error(invalidSize)
      }
      if (take) out.push({ id, path, size: length, ...(action === 'extract' && { file: chunks.finish() }) })
      if (type === 3) break
    }
    if (!out.length) throw new Error('没有可提取的普通文件。')
    return out
  } finally {
    lib._close_reader()
    lib._free(page)
    lib._free(buf)
  }
}

export async function pack(task, progress = () => {}) {
  const { files, format } = task
  if (!files?.length || !formats.includes(format)) throw new Error('请先选择文件和压缩格式。')
  if (rawFormats.includes(format) && files.length !== 1) throw new Error('单文件格式只能压缩一个文件。')
  checkInput(files.length, totalSize(files))
  const names = new Paths()
  for (const item of files) item.path = names.add(safePath(item.path))
  if (task.password && !['zip', '7z'].includes(format)) throw new Error('只有 ZIP 和 7Z 支持设置密码。')
  if (format === '7z' || (format === 'zip' && task.zipMethod)) {
    const { createSeven } = await import('./seven/index.js')
    return createSeven(task, progress)
  }
  if (task.password) return packEncryptedZip(task, progress)
  if (format === 'zip' || format === 'gz') {
    const { packDeflate } = await import('./zip.js')
    return packDeflate(task, progress)
  }
  return packOther(task, progress)
}

export async function unpack(task, progress = () => {}) {
  const { file } = task
  checkInput(1, file.size, true)
  if (!file.size) throw new Error('所选文件为空，请选择有效的压缩包。')
  const head = new Uint8Array(await readBuffer(file.slice(0, 6)))
  const tag = String.fromCharCode(...head)
  const ext = file.name.toLowerCase().split('.').pop()
  const handler = tag.startsWith('PK') ? 'zip' : tag.startsWith('7z') ? '7z'
    : tag.startsWith('MSCF') ? 'cab' : tag.startsWith('!<arch') ? 'ar'
    : ['zip','jar','zipx','apk'].includes(ext) ? 'zip'
    : ['7z','cab','iso','ar','deb','cpio'].includes(ext) ? ext : null
  if (handler) {
    const { readSeven } = await import('./seven/index.js')
    return readSeven({ ...task, handler }, progress)
  }
  return unpackOther(task, progress)
}
