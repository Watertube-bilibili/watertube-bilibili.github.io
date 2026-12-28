import { MAX_FILES, MAX_OUTPUT, Paths, checkInput, formats, safePath, totalSize } from '../files.js'

import { batches } from './batch.js'

const MiB = 1024 * 1024
const tooLarge = '解压结果超过 512 MiB，已停止处理。'
const broken = '无法读取压缩包。请检查文件是否完整，格式是否受支持。'
const compressed = '暂不支持加密的 7Z 或 RAR 文件，请使用本地解压软件。'
const invalidSize = '数据大小不符，压缩包可能已损坏。'
const outOfMemory = '设备可用内存不足，请减小文件或分批处理。'
const zipConfig = { useWebWorkers: false, useCompressionStream: true }

function results() {
  const names = new Paths()
  const files = []
  let size = 0
  return {
    check(bytes) {
      if (files.length >= MAX_FILES) throw new Error('解压文件超过 5,000 个，已停止处理。')
      if (size + bytes > MAX_OUTPUT) throw new Error(tooLarge)
    },
    add(path, file) {
      this.check(file.size)
      size += file.size
      files.push({ path: names.add(path), file })
    },
    finish() {
      if (!files.length) throw new Error('压缩包内没有可以提取的普通文件。')
      return files
    },
  }
}

async function zipLibrary() {
  const zip = await import('../vendor/zip.min.js')
  zip.configure(zipConfig)
  return zip
}

async function packEncryptedZip({ files, password, level }, progress) {
  const zip = await zipLibrary()
  const writer = new zip.ZipWriter(new zip.BlobWriter('application/zip'), {
    level: { store: 0, fast: 1, normal: 6, high: 9 }[level],
    password, encryptionStrength: 3, extendedTimestamp: false,
    useCompressionStream: level === 'normal',
  })
  const total = totalSize(files)
  let done = 0
  for (const { path, file } of files) {
    await writer.add(path, new zip.BlobReader(file), {
      lastModDate: new Date(file.lastModified),
      onprogress: n => progress(done + n, total, path),
    })
    done += file.size
    progress(done, total, path)
  }
  return writer.close()
}

function decodeName(bytes, encoding, type) {
  // zip.js already detects Unicode. Try legacy Chinese names before falling back to CP437.
  if (type !== 'filename' || encoding !== 'cp437') return
  try { return new TextDecoder('gb18030', { fatal: true }).decode(bytes) } catch { return undefined }
}

async function unpackZip({ file, password }, progress) {
  const zip = await zipLibrary()
  const reader = new zip.ZipReader(new zip.BlobReader(file), {
    decodeText: decodeName, checkCrc32: true, checkOverlappingEntry: true,
  })
  const out = results()
  try {
    const entries = []
    let total = 0
    let seen = 0
    for await (const entry of reader.getEntriesGenerator()) {
      if (++seen > MAX_FILES * 3) throw new Error('压缩包内的条目过多。')
      if (entry.directory || entry.symlink) continue
      if (entry.encrypted && !password) return { locked: true }
      safePath(entry.filename)
      total += entry.uncompressedSize
      if (total > MAX_OUTPUT) throw new Error(tooLarge)
      checkInput(entries.length + 1, 0)
      entries.push(entry)
    }
    let done = 0
    for (const entry of entries) {
      const chunks = []
      let length = 0
      const sink = new WritableStream({
        write(bytes) {
          length += bytes.length
          if (length > entry.uncompressedSize) throw new Error(invalidSize)
          out.check(length)
          chunks.push(bytes)
          progress(done + length, total, entry.filename)
        },
      })
      await entry.getData(sink, { password })
      if (length !== entry.uncompressedSize) throw new Error(invalidSize)
      out.add(entry.filename, new Blob(chunks))
      done += length
    }
    return out.finish()
  } catch (error) {
    if (error.message === zip.ERR_INVALID_PASSWORD || error.message === zip.ERR_ENCRYPTED)
      return { locked: true, wrong: Boolean(password) }
    if (/[\u4e00-\u9fff]/.test(error.message)) throw error
    throw new Error(password ? '密码错误或压缩包已损坏，请检查后重试。' : broken)
  } finally {
    await reader.close()
  }
}

async function loadEngine(options = {}) {
  const { default: init } = await import('../vendor/archive.js')
  return init(options)
}

function allocate(lib, size) {
  const ptr = lib._malloc(size)
  if (!ptr) throw new Error(outOfMemory)
  return ptr
}

async function packOther({ files, format, level }, progress) {
  const chunks = []
  const lib = await loadEngine({ onChunk: data => chunks.push(data) })
  // LZMA levels above six can require hundreds of MiB of dictionary memory.
  const lzma = format === '7z' || format === 'tar.xz'
  const preset = format === 'tar.zst' ? { fast: '1', normal: '4', high: '12' }
    : { fast: '1', normal: lzma ? '4' : '6', high: lzma ? '6' : '9' }
  const value = preset[level] || '4'
  const fail = () => { throw new Error('无法生成压缩包，请尝试其他格式或减小文件。') }
  if (lib.ccall('open_writer', 'number', ['string', 'string'], [format, value])) fail()
  const buf = allocate(lib, MiB)
  const total = totalSize(files)
  let done = 0
  for await (const { path, file, bytes: input } of batches(files)) {
    if (lib.ccall('start_file', 'number', ['string', 'number', 'number'],
      [path, file.size, Math.floor(file.lastModified / 1000)])) fail()
    for (let pos = 0; pos < file.size; pos += MiB) {
      const bytes = input ? input.subarray(pos, pos + MiB) : new Uint8Array(await file.slice(pos, pos + MiB).arrayBuffer())
      lib.HEAPU8.set(bytes, buf)
      if (lib._write_chunk(buf, bytes.length) !== bytes.length) fail()
      done += bytes.length
      progress(done, total, path)
    }
    if (lib._finish_file()) fail()
  }
  lib._free(buf)
  if (lib._finish_writer()) fail()
  return new Blob(chunks, { type: 'application/octet-stream' })
}

async function unpackOther(file, progress) {
  const lib = await loadEngine()
  const input = allocate(lib, file.size)
  const buf = allocate(lib, MiB)
  const out = results()
  const raw = /\.(gz|bz2|xz|zst)$/i.test(file.name) && !/\.tar\.(gz|bz2|xz|zst)$/i.test(file.name)
  const rawName = raw ? file.name.replace(/\.[^.]+$/, '') : ''
  const fail = () => {
    const error = lib.ccall('error_text', 'string', [], [])
    if (/encrypt|password|passphrase/i.test(error)) throw new Error(compressed)
    throw new Error(broken)
  }
  lib.HEAPU8.set(new Uint8Array(await file.arrayBuffer()), input)
  try {
    if (lib._open_reader(input, file.size, Number(raw))) fail()
    let count = 0
    for (;;) {
      const type = lib._next_entry()
      if (type === 0) break
      if (++count > MAX_FILES * 3) throw new Error('压缩包内的条目过多。')
      if (type === -2) throw new Error(compressed)
      if (type < 0) fail()
      if (type === 3) {
        out.add(rawName, new Blob())
        break
      }
      if (type !== 1) continue
      const name = lib.ccall('entry_name', 'string', [], [])
      const path = safePath(name || rawName)
      const size = lib._entry_size()
      out.check(Math.max(0, size))
      let length = 0
      const chunks = []
      progress(0, 0, path)
      for (;;) {
        const n = lib._read_chunk(buf, MiB)
        if (n < 0) fail()
        if (!n) break
        length += n
        out.check(length)
        chunks.push(lib.HEAPU8.slice(buf, buf + n))
      }
      if (size >= 0 && length !== size) throw new Error(invalidSize)
      out.add(path, new Blob(chunks))
    }
    return out.finish()
  } finally {
    lib._close_reader()
    lib._free(input)
    lib._free(buf)
  }
}

export async function pack(task, progress = () => {}) {
  const { files, format } = task
  if (!files?.length || !formats.includes(format)) throw new Error('请先选择文件和压缩格式。')
  if (format === 'gz' && files.length !== 1) throw new Error('GZ 仅支持单个文件，多文件请选择 TAR.GZ。')
  checkInput(files.length, totalSize(files))
  for (const item of files) item.path = safePath(item.path)
  if (task.password && format !== 'zip') throw new Error('只有 ZIP 支持设置压缩密码。')
  if (task.password) return packEncryptedZip(task, progress)
  if (format === 'zip' || format === 'gz') {
    const { packDeflate } = await import('./zip.js')
    return packDeflate(task, progress)
  }
  return packOther(task, progress)
}

export async function unpack(task, progress = () => {}) {
  const { file } = task
  checkInput(1, file.size)
  if (!file.size) throw new Error('所选文件为空，请选择有效的压缩包。')
  const bytes = new Uint8Array(await file.slice(0, 4).arrayBuffer())
  return (bytes[0] === 80 && bytes[1] === 75) || /\.zip$/i.test(file.name)
    ? unpackZip(task, progress) : unpackOther(file, progress)
}
