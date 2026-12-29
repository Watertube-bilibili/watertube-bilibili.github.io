// Browser and worker share these limits and path rules.
export const MAX_FILES = 5000
export const MAX_INPUT = 1024 * 1024 * 1024
// A valid archive of MAX_INPUT bytes can be slightly larger after headers,
// per-entry metadata, encryption, padding and a last partial compressed block.
export const MAX_ARCHIVE = MAX_INPUT + 128 * 1024 * 1024
export const MAX_OUTPUT = 1024 * 1024 * 1024
export const rawFormats = ['gz', 'xz', 'bz2', 'zst']
export const formats = ['zip', '7z', 'tar', 'tar.gz', 'tar.zst', 'tar.bz2', 'tar.xz', ...rawFormats]
export const archiveTypes = '.zip,.7z,.tar,.tgz,.tbz,.tbz2,.txz,.gz,.bz2,.xz,.zst,.tzst,.rar,.cab,.iso,.ar,.deb,.cpio,.jar,.apk,.zipx,.001'

export function sizeOf(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let i = 0
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024
    i++
  }
  return Number(bytes.toFixed(1)) + ' ' + units[i]
}

export function totalSize(items) {
  return items.reduce((total, item) => total + (item.file?.size ?? item.size ?? 0), 0)
}

export function checkInput(count, size, reading = false) {
  if (count > MAX_FILES) throw new Error('文件超过 5,000 个，请分批处理。')
  if (reading) {
    if (size > MAX_ARCHIVE) throw new Error('压缩包超过 1,152 MiB，请选择较小的文件。')
    return
  }
  if (size > MAX_INPUT) throw new Error('所选文件合计超过 1 GiB，请分批处理。')
}

export function safePart(value) {
  const name = value.normalize('NFC')
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g, '_')
    .replace(/[ .]+$/, '')
  if (!name) throw new Error('文件名无效，请更换文件或重命名。')
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name) ? '_' + name : name
}

export function safePath(path) {
  if (!path || path.length > 4096 || /^([/\\]|[a-z]:)/i.test(path))
    throw new Error('文件路径无效或包含绝对路径，已停止处理。')
  const parts = path.split(/[/\\]/).filter(p => p && p !== '.')
  if (!parts.length || parts.length > 100 || parts.includes('..'))
    throw new Error('文件路径不安全或目录层级过深，已停止处理。')
  return parts.map(safePart).join('/')
}

export function stripExtension(name) {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

// Track directory and file names together, including on case-insensitive systems.
export class Paths {
  #used = new Set()
  #folders = new Map()
  #next = new Map()

  #unique(path) {
    const key = path.toLowerCase()
    let next = this.#next.get(key) || 2
    let result = path
    if (this.#used.has(key)) {
      const start = path.lastIndexOf('/') + 1
      const dot = path.lastIndexOf('.')
      const split = dot > start ? dot : path.length
      do {
        result = path.slice(0, split) + ' (' + (next++) + ')' + path.slice(split)
      } while (this.#used.has(result.toLowerCase()))
      this.#next.set(key, next)
    }
    this.#used.add(result.toLowerCase())
    return result
  }

  add(path) {
    const parts = safePath(path).split('/')
    const file = parts.pop()
    let prefix = ''
    for (const part of parts) {
      const key = prefix + part
      if (!this.#folders.has(key)) this.#folders.set(key, this.#unique(key))
      prefix = this.#folders.get(key) + '/'
    }
    return this.#unique(prefix + file)
  }
}

// Plain, byte-wise split volumes as produced by 7-Zip -v (not spanned ZIP).
export function joinVolumes(files) {
  const first = files[0]
  if (files.length === 1 && !/\.\d{3,5}$/.test(first.name)) return first
  const volume = /^(.*)\.(\d{3,5})$/
  const parts = files.map(file => {
    const match = file.name.match(volume)
    if (!match || !match[1]) throw new Error('一次只能打开一个压缩包或同一组 .001 分卷。')
    return { file, name: match[1], index: Number(match[2]) }
  }).sort((a, b) => a.index - b.index)
  const name = parts[0].name
  for (const [i, part] of parts.entries()) {
    if (part.name !== name || part.index !== i + 1 || !part.file.size)
      throw new Error('分卷不完整、重复或名称不一致。请从 .001 起一起选择全部分卷。')
    if (i < parts.length - 1 && part.file.size !== parts[0].file.size)
      throw new Error('分卷大小不一致，请检查文件是否完整。')
  }
  return new File(parts.map(v => v.file), name, { lastModified: parts[0].file.lastModified })
}

export function splitVolumes(blob, name, size) {
  if (!size || size >= blob.size) return [{ file: blob, path: name }]
  if (size < 1 || !Number.isSafeInteger(size) || Math.ceil(blob.size / size) > MAX_FILES)
    throw new Error('分卷太多，请增大每卷大小。')
  return Array.from({ length: Math.ceil(blob.size / size) }, (_, i) => ({
    path: name + '.' + String(i + 1).padStart(3, '0'),
    file: blob.slice(i * size, (i + 1) * size),
  }))
}
