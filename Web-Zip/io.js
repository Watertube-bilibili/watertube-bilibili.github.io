import { Paths, checkInput, safePart, safePath, stripExtension } from './files.js'

// Take a snapshot while the drop event still grants access to its DataTransfer.
export function droppedItems(transfer) {
  const items = Array.from(transfer.items || []).filter(item => item.kind === 'file')
  if (items.length && items.every(item => item.webkitGetAsEntry)) {
    const roots = items.map(item => item.webkitGetAsEntry() || item.getAsFile())
    if (roots.every(Boolean)) return roots
  }
  return Array.from(transfer.files)
}

export async function collect(roots, signal, reading = false) {
  const files = []
  let size = 0
  // Batch adjacent file handles, keeping traversal order and just one
  // outstanding directory reader. Chrome may return only 100 entries at once.
  async function visit(items, prefix) {
    for (let index = 0; index < items.length;) {
      signal.throwIfAborted()
      const item = items[index]
      if (item.isDirectory) {
        index++
        const subdir = safePath(prefix + item.name) + '/'
        const reader = item.createReader()
        for (;;) {
          const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail))
          signal.throwIfAborted()
          if (!batch.length) break
          await visit(batch, subdir)
        }
        continue
      }
      const batch = []
      while (index < items.length && !items[index].isDirectory && batch.length < 48) {
        const entry = items[index++]
        batch.push(entry.isFile ? new Promise((ok, fail) => entry.file(ok, fail)) : entry)
      }
      const results = await Promise.all(batch)
      signal.throwIfAborted()
      for (const file of results) {
        size += file.size
        checkInput(files.length + 1, size, reading)
        files.push({ file, path: safePath(file.webkitRelativePath || prefix + file.name) })
      }
    }
  }
  await visit(roots, '')
  if (!files.length) throw new Error('没有找到可处理的文件，请检查文件夹是否为空。')
  return files
}

export function download(file, name) {
  const link = document.createElement('a')
  const url = URL.createObjectURL(file)
  link.href = url
  link.download = safePart(name)
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

async function newFolder(parent, title) {
  // Create a fresh destination, never merge with an existing user's directory.
  for (let i = 1; i <= 9999; i++) {
    const name = i === 1 ? title : title + ' (' + i + ')'
    try {
      await parent.getDirectoryHandle(name)
    } catch (e) {
      if (e.name === 'NotFoundError') return parent.getDirectoryHandle(name, { create: true })
      if (e.name !== 'TypeMismatchError') throw e
    }
  }
  throw new Error('请选择其他保存位置。')
}

export async function saveFolder(entries, archiveName, progress, signal) {
  const parent = await window.showDirectoryPicker({ mode: 'readwrite' })
  signal.throwIfAborted()
  const title = safePart(stripExtension(archiveName).replace(/\.tar$/i, '') || 'Web Zip')
  const root = await newFolder(parent, title)
  for (const [i, entry] of entries.entries()) {
    signal.throwIfAborted()
    const parts = safePath(entry.path).split('/')
    const name = parts.pop()
    let dir = root
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true })
    const target = await dir.getFileHandle(name, { create: true })
    const stream = await target.createWritable()
    await entry.file.stream().pipeTo(stream, { signal })
    progress(i + 1)
  }
  return root.name
}

export async function downloadMany(entries, progress, signal) {
  const names = new Paths()
  for (const [i, { file, path }] of entries.entries()) {
    signal.throwIfAborted()
    download(file, names.add(path.split('/').pop()))
    progress(i + 1)
    if (i + 1 < entries.length) await new Promise(done => setTimeout(done, 280))
  }
}
