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

export async function collect(roots, signal) {
  const files = []
  let size = 0
  async function visit(item, prefix) {
    signal.throwIfAborted()
    if (item.isDirectory) {
      const reader = item.createReader()
      for (;;) {
        const batch = await new Promise((ok, fail) => reader.readEntries(ok, fail))
        if (!batch.length) break
        for (const child of batch) await visit(child, prefix + item.name + '/')
      }
    } else {
      const file = item.isFile ? await new Promise((ok, fail) => item.file(ok, fail)) : item
      size += file.size
      checkInput(files.length + 1, size)
      files.push({ file, path: safePath(file.webkitRelativePath || prefix + file.name) })
    }
  }
  for (const root of roots) await visit(root, '')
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
    await entry.file.stream().pipeTo(stream)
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
