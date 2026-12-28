// Browser and worker share these limits and path rules.
export const MAX_FILES = 5000
export const MAX_INPUT = 256 * 1024 * 1024
export const MAX_OUTPUT = 512 * 1024 * 1024
export const formats = ['zip', '7z', 'tar', 'tar.gz', 'tar.zst', 'tar.bz2', 'tar.xz', 'gz']
export const archiveTypes = '.zip,.7z,.tar,.tgz,.tbz,.tbz2,.txz,.gz,.bz2,.xz,.zst,.tzst,.rar'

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
  return items.reduce((total, item) => total + item.file.size, 0)
}

export function checkInput(count, size) {
  if (count > MAX_FILES) throw new Error('文件超过 5,000 个，请分批处理。')
  if (size > MAX_INPUT) throw new Error('所选文件合计超过 256 MiB，请分批处理。')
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
