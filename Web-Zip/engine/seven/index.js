import { Pages } from '../pages.js'
import { readBuffer, canReadSync } from '../reader.js'
import init from '../../vendor/seven.js'
import { MAX_FILES, MAX_OUTPUT, Paths, totalSize } from '../../files.js'
import { wasmOptions } from '../resources.js'

const MiB = 1024 * 1024
const broken = '压缩包损坏或使用了暂不支持的压缩方法。'
const mismatch = '文件大小或校验值不符，压缩包可能已损坏。'

// FileReaderSync is available in dedicated browser workers. Keep only one
// bounded window for the handler’s random reads, even for a large solid set.
async function openInput(sources) {
  if (!canReadSync()) {
    // Node tests and webviews without synchronous file reads.
    const arrays = []
    for (const source of sources) arrays.push(new Uint8Array(await readBuffer(source)))
    return (index, pos, dest) => dest.set(arrays[index].subarray(pos, pos + dest.length))
  }
  const reader = new FileReaderSync()
  let window, last = -1, start = 0
  return (index, pos, dest) => {
    if (last !== index || pos < start || pos + dest.length > start + window.length) {
      start = pos
      last = index
      window = new Uint8Array(reader.readAsArrayBuffer(sources[index].slice(start, start + 2 * MiB)))
    }
    const bytes = window.subarray(pos - start, pos - start + dest.length)
    if (bytes.length !== dest.length) throw new Error('文件内容已变化，请重新选择文件。')
    dest.set(bytes)
  }
}

function wide(lib, text, use, password = false) {
  if (text.includes('\0')) throw new Error('文件名或密码包含无效字符。')
  const ptr = lib._malloc((text.length + 1) * 4)
  if (!ptr) throw new Error('设备可用内存不足。')
  try {
    // 7-Zip's internal strings use UTF-16 code units on this boundary,
    // including surrogate pairs, even with 32-bit wchar_t storage.
    const buffer = new Uint32Array(lib.HEAPU8.buffer, ptr, text.length + 1)
    for (let i = 0; i < text.length; i++) buffer[i] = text.charCodeAt(i)
    buffer[text.length] = 0
    return use(ptr)
  } finally {
    if (password) lib.HEAPU8.fill(0, ptr, ptr + 4 * (text.length + 1))
    lib._free(ptr)
  }
}

async function runtime(files, password, progress, hooks) {
  const read = await openInput(files.map(item => item.file))
  let path = ''
  const bridge = {
    read(index, pos, bytes) {
      const i = index < 0 ? 0 : index
      read(i, pos, bytes)
      if (index >= 0) path = files[i].path
      return 1
    },
    progress(value, total) { progress(value, total, path) },
    ...hooks,
  }
  const lib = await init({ ...await wasmOptions('seven'), bridge })
  if (password) wide(lib, password, ptr => lib._password(ptr), true)
  return lib
}

export async function createSeven({ files, level, password, seven = {}, zipMethod }, progress) {
  const effort = { store: 0, fast: 1, normal: 3, high: 5, ultra: 9 }[level] ?? 3
  const dict = [1, 2, 4, 8, 16, 32].includes(seven.dict) ? seven.dict :
    (effort === 9 ? 32 : effort === 5 ? 8 : effort === 1 ? 1 : 4)
  const register = lib => {
    for (const { path, file } of files)
      wide(lib, path, ptr => lib._source(ptr, file.size, Math.max(0, file.lastModified || 0)))
  }
  if (!zipMethod && !password && seven.solid !== false && seven.parallel !== false &&
      (!seven.method || seven.method === 'lzma2') && [1, 3, 5].includes(effort) && totalSize(files) >= 4 * MiB) {
    const { parallelSeven } = await import('./parallel.js')
    return parallelSeven(files, effort, dict, progress, register)
  }
  const output = new Pages(totalSize(files) + 32 * MiB)
  const lib = await runtime(files, password, progress, {
    write(index, pos, bytes) { output.write(pos, bytes); return 1 },
    resize(size) { output.resize(size); return 1 },
  })
  register(lib)
  if (zipMethod) {
    const methodId = { deflate64: 9, bzip2: 12, lzma: 14, ppmd: 98, deflate: 8 }[zipMethod]
    if (!methodId || lib._create_zip({ fast: 1, normal: 5, high: 9 }[level] ?? 5, methodId))
      throw new Error('此 ZIP 算法不适用于当前选项，请更换压缩方式。')
    return output.blob('application/zip')
  }
  const method = seven.method === 'ppmd' ? 'PPMd:mem=' + dict + 'm' :
    (seven.method === 'lzma' ? 'LZMA' : 'LZMA2') + ':d=' + dict + 'm'
  const result = wide(lib, method, ptr => lib._create_archive(effort, ptr, seven.solid !== false,
    seven.hide !== false, seven.solid !== false))
  if (result) throw new Error('7-Zip 压缩失败，请减小字典或压缩等级后重试。')
  return output.blob('application/x-7z-compressed')
}

// On POSIX, 7-Zip escapes undecodable OEM bytes as U+EFxx. Restore
// legacy Chinese ZIP names without changing valid UTF-8 or UTF-16 names.
function zipName(name) {
  if (!/[\uef80-\uefff]/.test(name)) return name
  const bytes = []
  for (const char of name) {
    const n = char.codePointAt(0)
    if (n >= 0xef80 && n <= 0xefff) bytes.push(n - 0xef00)
    else bytes.push(...new TextEncoder().encode(char))
  }
  try { return new TextDecoder('gb18030', { fatal: true }).decode(new Uint8Array(bytes)) }
  catch { return name }
}

export const handlerIds = { '7z': 7, zip: 1, cab: 8, iso: 0xe7, ar: 0xec, deb: 0xec, cpio: 0xed }

export async function readSeven({ file, password, handler = '7z', action = 'extract', selected }, progress) {
  const names = new Paths()
  const entries = new Map()
  const result = []
  const wanted = selected ? new Set(selected) : null
  let size = 0
  let current
  const lib = await runtime([{ file }], password, progress, {
    entry(i, name, length, encrypted) {
      const path = names.add(handler === 'zip' ? zipName(name) : name)
      if (entries.size >= MAX_FILES) throw new Error('压缩包内文件过多，请分批处理。')
      if (!Number.isSafeInteger(length) || length < 0) throw new Error(mismatch)
      const item = { id: i, path, size: length, encrypted: Boolean(encrypted) }
      entries.set(i, item)
      if (wanted && !wanted.has(i)) return 0
      if (action !== 'list' && (size += length) > MAX_OUTPUT)
        throw new Error('解压结果过大，请缩小选择范围。')
      if (action !== 'extract') result.push(item)
      return 1
    },
    write(i, pos, bytes) {
      const item = entries.get(i)
      if (!item || pos !== (current?.length ?? 0)) throw new Error(mismatch)
      current ??= new Pages(item.size)
      current.write(pos, bytes)
      return 1
    },
    finish(i) {
      const item = entries.get(i)
      if (!item || (current?.length ?? 0) !== item.size) throw new Error(mismatch)
      result.push({ ...item, file: current?.blob() ?? new Blob() })
      current = null
      return 1
    },
  })
  const status = lib._read_archive(file.size, { extract: 0, list: 1, test: 2 }[action], MAX_FILES * 3, handlerIds[handler])
  if (status === -2) return { locked: true, wrong: Boolean(password) }
  if (status === -3) throw new Error('压缩包内条目过多。')
  if (status) throw new Error(broken)
  if (!result.length) throw new Error('没有可提取的普通文件。')
  return result
}

export async function checksumFile({ file }, progress) {
  const lib = await init(await wasmOptions('seven'))
  const ptr = lib._malloc(MiB)
  if (!ptr) throw new Error('设备内存不足。')
  try {
    lib._digest_begin()
    let crc = 0
    for (let pos = 0; pos < file.size; pos += MiB) {
      const bytes = new Uint8Array(await readBuffer(file.slice(pos, pos + MiB)))
      lib.HEAPU8.set(bytes, ptr)
      lib._digest_push(ptr, bytes.length)
      crc = lib._checksum(crc, ptr, bytes.length) >>> 0
      progress(pos + bytes.length, file.size, file.name || '')
    }
    lib._digest_end(ptr)
    const sha = Array.from(lib.HEAPU8.subarray(ptr, ptr + 32), n => n.toString(16).padStart(2, '0')).join('')
    return 'SHA-256\n' + sha + '\n\nCRC32\n' + crc.toString(16).toUpperCase().padStart(8, '0')
  } finally { lib._free(ptr) }
}
