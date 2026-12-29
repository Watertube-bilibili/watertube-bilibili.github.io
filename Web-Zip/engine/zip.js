import { readBuffer } from './reader.js'
// Compact ZIP32 writer for the app's bounded, unencrypted archives. ZIP AES
// is written by zip.js. The same DEFLATE stream also powers GZIP.
import { totalSize } from '../files.js'
import { buildWorker } from './resources.js'
import { batches } from './batch.js'
import { BLOCK, createEncoder } from './deflater.js'

const utf8 = new TextEncoder()
const U16 = 65535
const ZIP_HEADER = 30
const CENTRAL_HEADER = 46

function headers(path, file, method, crc, size, offset) {
  const name = utf8.encode(path)
  const date = new Date(file.lastModified)
  const year = Math.max(1980, Math.min(2107, date.getFullYear()))
  const local = new DataView(new ArrayBuffer(ZIP_HEADER + name.length))
  local.setUint32(0, 0x04034b50, true)
  local.setUint16(4, 20, true)
  local.setUint16(6, 0x800, true) // UTF-8 names
  local.setUint16(8, method, true)
  local.setUint16(10, date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1, true)
  local.setUint16(12, (year - 1980) << 9 | (date.getMonth() + 1) << 5 | date.getDate(), true)
  local.setUint32(14, crc, true)
  local.setUint32(18, size, true)
  local.setUint32(22, file.size, true)
  local.setUint16(26, name.length, true)
  new Uint8Array(local.buffer, ZIP_HEADER).set(name)
  const central = new DataView(new ArrayBuffer(CENTRAL_HEADER + name.length))
  central.setUint32(0, 0x02014b50, true)
  central.setUint16(4, 20, true)
  new Uint8Array(central.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26))
  central.setUint32(42, offset, true)
  new Uint8Array(central.buffer, CENTRAL_HEADER).set(name)
  return { local, central }
}

function endRecord(count, size, offset) {
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, count, true)
  end.setUint16(10, count, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  return end
}

// An incompressible part of an otherwise compressible file needs RFC 1951
// stored blocks. Entirely incompressible ZIP entries use method 0 instead.
function storedBlocks(file, offset, length, final) {
  const result = []
  for (let pos = 0; pos < length; pos += U16) {
    const n = Math.min(length - pos, U16)
    const head = new DataView(new ArrayBuffer(5))
    head.setUint8(0, Number(final && pos + n === length))
    head.setUint16(1, n, true)
    head.setUint16(3, ~n, true)
    result.push(head, file.slice(offset + pos, offset + pos + n))
  }
  return result
}

function gzip(chunks, crc, size) {
  const footer = new DataView(new ArrayBuffer(8))
  footer.setUint32(0, crc, true)
  footer.setUint32(4, size, true)
  const head = new Uint8Array([31, 139, 8, 0, 0, 0, 0, 0, 0, 255])
  if (!size) chunks = [new Uint8Array([3, 0])]
  return new Blob([head, ...chunks, footer], { type: 'application/gzip' })
}

// Large files can use up to three extra workers. The parent worker computes
// CRCs in order, then compresses the last block while the others are busy.
function poolFor(files, level, module) {
  const workers = []
  let unavailable = false
  const largest = Math.max(...files.map(({ file }) => file.size))
  const cores = globalThis.navigator?.hardwareConcurrency || 2
  const width = typeof Worker === 'undefined' || level === 'store' || largest < 4 * BLOCK
    ? 1 : Math.max(1, Math.min(4, cores - 1, Math.floor(largest / (2 * BLOCK))))
  async function encode(index, bytes, final, effort) {
    const first = !workers[index]
    if (first) {
      workers[index] = buildWorker('deflate', './block-worker.js', import.meta.url)
    }
    const worker = workers[index]
    return new Promise((resolve, reject) => {
      const fail = () => reject(new Error('并行压缩失败，请重试。'))
      worker.onerror = fail
      worker.onmessageerror = fail
      worker.onmessage = ({ data }) => data === false ? fail() : resolve(data)
      worker.postMessage({ bytes, level: effort, final, module: first ? module : undefined }, [bytes.buffer])
    })
  }
  return {
    width,
    get available() { return !unavailable },
    async encode(index, bytes, final, effort, retry) {
      try {
        return await encode(index, bytes, final, effort)
      } catch {
        // Some browsers support module workers but disallow nested workers.
        unavailable = true
        return retry()
      }
    },
    close() { workers.forEach(w => w.terminate()) },
  }
}

async function compressFile(item, level, encoder, pool, progress) {
  const { file, bytes } = item
  const parts = []
  let crc = 0
  let size = 0
  for (let base = 0; base < file.size; base += BLOCK * pool.width) {
    const count = Math.min(pool.width, Math.ceil((file.size - base) / BLOCK))
    const buffers = bytes ? [bytes] : await Promise.all(Array.from({ length: count }, async (_, i) => {
      const offset = base + i * BLOCK
      return new Uint8Array(await readBuffer(file.slice(offset, offset + BLOCK)))
    }))
    const encoded = await Promise.all(buffers.map((input, index) => {
      const final = base + (index + 1) * BLOCK >= file.size
      encoder.load(input)
      crc = encoder.crc(crc, input.length)
      const effort = encoder.chooseLevel(input.length, level)
      if (effort === 'store') return null
      if (index === count - 1 || !pool.available) return encoder.compress(input.length, final, effort)
      return pool.encode(index, input, final, effort, async () => {
        const pos = base + index * BLOCK
        const fresh = new Uint8Array(await readBuffer(file.slice(pos, pos + BLOCK)))
        encoder.load(fresh)
        return encoder.compress(fresh.length, final, effort)
      })
    }))
    for (const [i, block] of encoded.entries()) {
      const pos = base + BLOCK * i
      const length = Math.min(file.size - pos, BLOCK)
      size += block ? block.length : length + 5 * Math.ceil(length / U16)
      // Release encoded ArrayBuffers as we go, including a single giant member.
      parts.push({ block: block && file.size > BLOCK ? new Blob([block]) : block, pos, length })
    }
    progress(Math.min(file.size, base + pool.width * BLOCK))
  }
  return {
    crc, size,
    chunks: () => parts.flatMap(({ block, pos, length }) =>
      block || storedBlocks(file, pos, length, pos + length === file.size)),
  }
}

export async function packDeflate({ files, format, level }, progress) {
  const encoder = await createEncoder()
  const pool = poolFor(files, level, encoder.module)
  const total = totalSize(files)
  const body = []
  const directory = []
  let done = 0
  let offset = 0
  let directorySize = 0
  try {
    for await (const item of batches(files)) {
      const { file, path } = item
      const { crc, size, chunks } = await compressFile(item, level, encoder, pool,
        n => progress(done + n, total, path))
      if (format === 'gz') return gzip(chunks(), crc, file.size)
      const deflate = size < file.size
      const storedSize = deflate ? size : file.size
      const { local, central } = headers(path, file, deflate ? 8 : 0, crc, storedSize, offset)
      body.push(local, deflate ? new Blob(chunks()) : file)
      directory.push(central)
      offset += local.byteLength + storedSize
      directorySize += central.byteLength
      done += file.size
    }
    return new Blob([...body, ...directory, endRecord(files.length, directorySize, offset)],
      { type: 'application/zip' })
  } finally {
    pool.close()
  }
}
