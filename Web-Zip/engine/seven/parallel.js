import { readBuffer } from '../reader.js'
import init from '../../vendor/seven.js'
import { totalSize } from '../../files.js'
import { buildWorker, compileCodec, compiledOptions } from '../resources.js'
import { encodeBlock } from './block.js'

const MiB = 1024 * 1024

// Classify for reversible filters and sampling only, never exclude bytes.
function folders(files) {
  const groups = new Map()
  for (const [i, item] of files.entries()) {
    const ext = item.path.split('.').pop().toLowerCase()
    const kind = !item.file.size ? 'empty'
      : /^(exe|dll|sys|ocx)$/i.test(ext) ? 'x86'
      : /^(jpe?g|png|webp|heic|avif|mp[34]|m4a|aac|mov|mkv|webm|flac|zip|7z|rar|gz|xz|bz2|zst|pck|apk)$/i.test(ext)
        ? 'media' : 'data'
    if (!groups.has(kind)) groups.set(kind, [])
    groups.get(kind).push({ ...item, ext, i, crc: 0 })
  }
  for (const group of groups.values()) group.sort((a,b) => a.ext.localeCompare(b.ext) || a.i - b.i)
  return groups
}

// Compute each original file's CRC before the BCJ filter. Keep the filter
// history and up to four unconsumed bytes across LZMA2 dictionary resets.
async function* blocks(lib, group, kind, blockSize, ptr) {
  const data = new Blob(group.map(item => item.file))
  let index = 0, used = 0, carry = 0
  for (let pos = 0; pos < data.size; pos += blockSize) {
    const input = new Uint8Array(await readBuffer(data.slice(pos, pos + blockSize)))
    lib.HEAPU8.set(input, ptr + carry)
    const item = group[index]
    for (let cursor = 0; cursor < input.length;) {
      const current = group[index]
      const n = Math.min(current.file.size - used, input.length - cursor)
      current.crc = lib._checksum(current.crc, ptr + carry + cursor, n)
      cursor += n
      used += n
      if (used === current.file.size) { index++; used = 0 }
    }
    const length = carry + input.length
    let consumed = length
    if (kind === 'x86') {
      const n = lib._bcj(ptr, length, pos - carry)
      if (pos + input.length < data.size) consumed = n
    }
    const bytes = lib.HEAPU8.slice(ptr, ptr + consumed)
    carry = length - consumed
    if (carry) lib.HEAPU8.copyWithin(ptr, ptr + consumed, ptr + length)
    yield { bytes, path: item.path }
  }
}

// A failed nested Worker is retried by the parent. Retain just one original
// block per lane until its result is available; no data goes through disk.
function pool(lib, module, count) {
  const idle = Array.from({ length: count }, () => ({}))
  const running = new Set()
  const workers = []
  let failure
  let local = count === 1
  function send(lane, bytes, options) {
    return new Promise((resolve, reject) => {
      const first = !lane.worker
      if (first) {
        lane.worker = buildWorker('lzma', './encode-worker.js', import.meta.url)
        workers.push(lane.worker)
      }
      const worker = lane.worker
      worker.onmessage = ({ data }) => data.error ? reject(new Error(data.error)) : resolve(data)
      worker.onmessageerror = worker.onerror = reject
      worker.postMessage({ module: first ? module : undefined, bytes, options })
    })
  }
  return {
    async push(bytes, options, complete) {
      if (!idle.length) await Promise.race(running)
      if (failure) throw failure
      const lane = idle.pop()
      const job = (async () => {
        if (!local) {
          try { return await send(lane, bytes, options) }
          catch { local = true }
        }
        return encodeBlock(lib, bytes, options)
      })().then(complete).catch(error => { failure = error }).finally(() => { running.delete(job); idle.push(lane) })
      running.add(job)
    },
    async drain() {
      await Promise.all(running)
      if (failure) throw failure
    },
    close() { workers.forEach(w => w.terminate()) },
  }
}

export async function parallelSeven(files, effort, dictionary, progress, register) {
  const module = await compileCodec('seven', import.meta.url)
  const total = totalSize(files)
  const prefix = new Uint8Array(32)
  const suffix = []
  let packed = 0
  const bridge = {
    write(_, position, bytes) {
      if (position < 32) prefix.set(bytes, position)
      else {
        if (position !== 32 + packed + tailSize) throw new Error('7z 索引写入失败。')
        suffix.push(bytes.slice())
        tailSize += bytes.length
      }
      return 1
    },
  }
  const lib = await init({ ...compiledOptions(module), bridge })
  register(lib)
  const dict = dictionary * MiB
  const cores = globalThis.navigator?.hardwareConcurrency || 2
  const mobile = /Android|iPhone|iPad|Mobile/.test(globalThis.navigator?.userAgent || '')
  const small = mobile || (globalThis.navigator?.deviceMemory || 4) <= 2
  const budget = small ? 108 : effort === 5 ? 360 : 260
  const target = effort === 1 ? 4 : small || total < 24 * MiB ? 8 : 16
  const blockSize = Math.max(dict, target * MiB)
  // A binary tree match finder (level 5) needs more memory than a hash chain.
  const perLane = blockSize / MiB * 3 + dictionary * (effort === 5 ? 12 : 6) + 14
  const width = typeof Worker === 'undefined' ? 1 :
    Math.max(1, Math.min(4, cores, Math.floor(budget / perLane), Math.ceil(total / blockSize)))
  const scheduler = pool(lib, module, width)
  const body = []
  let done = 0, tailSize = 0
  const ptr = lib._malloc(blockSize + 8)
  if (!ptr) throw new Error('可用内存不足，请调小字典。')
  try {
    const pending = []
    const groups = [...folders(files)].sort((a, b) => totalSize(b[1]) - totalSize(a[1]))
    progress(0, total, groups[0][1][0].path)
    for (const [kind, group] of groups) {
      const stream = []
      if (kind !== 'empty') {
        const opts = { dict, level: effort, media: kind === 'media' }
        for await (const { bytes, path } of blocks(lib, group, kind, blockSize, ptr)) {
          const index = stream.length
          const length = bytes.byteLength
          stream.push(null)
          await scheduler.push(bytes, opts, result => {
            done += length
            stream[index] = new Blob([result])
            progress(done, total, path)
          })
        }
      }
      pending.push({ kind, group, stream })
    }
    // Start the next folder without waiting for the slowest lane. Collect all
    // metadata in the original stream order once the last lane has finished.
    await scheduler.drain()
    for (const { kind, group, stream } of pending) {
      if (kind !== 'empty') {
        const folder = new Blob([...stream, new Uint8Array([0])])
        body.push(folder)
        lib._add_folder(group.length, totalSize(group), folder.size, Math.log2(dict), kind === 'x86')
        packed += folder.size
      }
      for (const { i, crc } of group) lib._add_entry(i, crc)
    }
    if (lib._write_headers(packed)) throw new Error('7z 索引生成失败。')
    return new Blob([prefix, ...body, ...suffix], { type: 'application/x-7z-compressed' })
  } finally {
    scheduler.close()
    lib._free(ptr)
  }
}
