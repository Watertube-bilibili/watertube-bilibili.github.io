import { Paths, archiveTypes, checkInput, safePart, sizeOf, stripExtension, totalSize } from './files.js'
import { collect, download, downloadMany, droppedItems, saveFolder } from './io.js'

const $ = id => document.getElementById(id)
const all = selector => [...document.querySelectorAll(selector)]
const hasFolderSave = typeof window.showDirectoryPicker === 'function' && window.isSecureContext
const stages = ['empty', 'selection', 'running', 'complete', 'unlock', 'extracted']
const pack = { stage: 'empty', files: [], result: null, title: '' }
const unpack = { stage: 'empty', source: null, files: [] }
let mode = 'pack'
let active = pack
let job = null

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => { $('offline-status').textContent = '已缓存网页和压缩引擎，可以离线使用。' })
    .catch(() => { /* Compression still works without persistent caching. */ })
}

function theme() {
  const dark = document.documentElement.dataset.theme === 'dark'
  $('theme').querySelector('use').setAttribute('href', dark ? '#ico-sun' : '#ico-moon')
  $('theme').title = dark ? '切换浅色模式' : '切换深色模式'
  $('theme').setAttribute('aria-label', $('theme').title)
  document.querySelector('meta[name="theme-color"]').content = dark ? '#1e2026' : '#faf9f3'
}
theme()
$('theme').onclick = () => {
  const root = document.documentElement
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
  theme()
  try { localStorage.setItem('web-zip.theme', root.dataset.theme) } catch { /* optional */ }
}

for (const btn of all('[data-dialog]')) btn.onclick = () => $(btn.dataset.dialog).showModal()
for (const dialog of all('dialog')) {
  dialog.querySelector('[data-close]').onclick = () => dialog.close()
  dialog.onclick = event => {
    if (event.target !== dialog) return
    const box = dialog.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) dialog.close()
  }
}

function notice(message = '') {
  $('alert').textContent = message
  $('alert').hidden = !message
}

function stage(name) {
  notice()
  for (const id of stages) $(id).hidden = id !== name
  for (const id of ['pack', 'unpack']) $(id).disabled = name === 'running'
  if (name !== 'running') active.stage = name
}

function changeMode(next) {
  if (job) return
  const packing = next === 'pack'
  active = packing ? pack : unpack
  mode = next
  $('pack').setAttribute('aria-pressed', String(packing))
  $('unpack').setAttribute('aria-pressed', String(!packing))
  $('invitation').textContent = packing ? '拖放文件或文件夹到这里' : '拖放压缩包到这里'
  $('formats').textContent = packing ? '支持 ZIP、7Z、TAR、GZ 等格式' : '支持 ZIP、7Z、RAR、TAR、GZ 等格式'
  $('choose-label').textContent = packing ? '选择文件' : '选择压缩包'
  $('empty').querySelector('[data-folder]').hidden = !packing
  $('file-picker').multiple = packing
  $('file-picker').accept = packing ? '' : archiveTypes
  stage(active.stage)
}

$('pack').onclick = () => changeMode('pack')
$('unpack').onclick = () => changeMode('unpack')
for (const btn of all('[data-pick]')) btn.onclick = () => $('file-picker').click()
for (const btn of all('[data-folder]')) btn.onclick = () => $('folder-picker').click()
$('empty').onclick = e => {
  if (!e.target.closest('button')) $('file-picker').click()
}
for (const id of ['file-picker', 'folder-picker']) {
  $(id).onchange = event => {
    const files = Array.from(event.target.files)
    event.target.value = ''
    if (files.length) addItems(files)
  }
}

const dragMessage = document.querySelector('.drag-message')
const canDrop = () => !job && !document.querySelector('dialog[open]') &&
  (active.stage === 'empty' || active.stage === 'selection')
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  const can = canDrop()
  event.dataTransfer.dropEffect = can ? 'copy' : 'none'
  dragMessage.hidden = !can
  dragMessage.textContent = mode === 'pack' ? '松开鼠标以添加文件' : '松开鼠标以解压文件'
})
document.addEventListener('dragleave', event => {
  if (!event.relatedTarget) dragMessage.hidden = true
})
document.addEventListener('drop', event => {
  event.preventDefault()
  dragMessage.hidden = true
  if (canDrop()) addItems(droppedItems(event.dataTransfer))
})

function begin(label) {
  const current = { controller: new AbortController(), worker: null }
  job = current
  $('task-name').textContent = label
  $('task-detail').textContent = ''
  $('progress').removeAttribute('value')
  stage('running')
  return current
}
function stop() {
  job?.controller.abort()
  job?.worker?.terminate()
  job = null
}
function failed(error) {
  stop()
  stage(active.stage)
  if (error.name === 'AbortError') return
  notice(/[\u4e00-\u9fff]/.test(error.message) ? error.message : '操作失败，请确认文件仍可访问，或换一个浏览器重试。')
}
$('cancel').onclick = () => {
  stop()
  stage(active.stage)
}

function reset() {
  if (mode === 'pack') {
    pack.files = []
    pack.result = null
    pack.title = ''
    $('queue').replaceChildren()
    $('archive-name').textContent = ''
    $('name').value = ''
    $('encrypt').checked = false
    $('password').value = ''
    $('format').value = 'zip'
    $('level').value = 'normal'
    settings()
  } else {
    unpack.source = null
    unpack.files = []
    $('entries').replaceChildren()
    $('key').value = ''
    $('source-name').textContent = ''
    $('locked-file').textContent = ''
  }
  $('task-detail').textContent = ''
  stage('empty')
}
for (const btn of all('[data-reset]')) btn.onclick = reset
$('another').onclick = () => $('file-picker').click()

function settings() {
  const format = $('format').value
  const oldFormat = $('suffix').textContent.slice(1)
  if (pack.files.length === 1 && $('name').value === defaultName(pack.files, oldFormat))
    $('name').value = defaultName(pack.files, format)
  const zip = format === 'zip'
  $('suffix').textContent = '.' + format
  $('format').disabled = $('encrypt').checked
  $('encryption').hidden = !zip
  $('password').hidden = !zip || !$('encrypt').checked
  $('level-label').hidden = format === 'tar'
  $('level').querySelector('[value=store]').disabled = !zip
  if (!zip && $('level').value === 'store') $('level').value = 'normal'
  const multiple = pack.files.length > 1
  $('format').querySelector('[value=gz]').disabled = multiple
  if (multiple && format === 'gz') {
    $('format').value = 'tar.gz'
    $('suffix').textContent = '.tar.gz'
    notice('GZ 只能压缩一个文件，已切换为 TAR.GZ。')
  }
  formatHint()
}

// File extensions only inform the hint. The encoder samples the actual data.
function formatHint() {
  const format = $('format').value
  const level = $('level').value
  const button = $('suggestion')
  button.hidden = true
  let tip = ''
  if ($('encrypt').checked) {
    tip = '密码保护仅支持 ZIP。取消「设置密码」后可切换格式。'
  } else if (format === 'tar.zst') {
    tip = '整包压缩，适合相似文件。请用 Web Zip 或支持 Zstandard 的工具解压。'
  } else if (format === 'tar' || level === 'store') {
    tip = '仅打包速度快，文件体积会略有增加。'
  } else if (format === 'zip' && pack.files.length && pack.files.every(({ path }) =>
    /\.(jpe?g|png|webp|heic|avif|mp[34]|webm|mkv|mov|zip|7z|rar|gz|xz|zst)$/i.test(path))) {
    tip = '这类文件通常很难再缩小。'
    button.dataset.action = 'store'
    button.textContent = '改为仅打包'
    button.hidden = false
  } else if (format === 'zip' && pack.files.length > 1) {
    tip = '如果文件内容相似，整包压缩通常更小。'
    button.dataset.action = 'tar.zst'
    button.textContent = '改用 TAR.ZST'
    button.hidden = false
  } else if (level === 'high') {
    tip = '高压缩需要更多时间，实际节省的空间取决于文件内容。'
  }
  $('format-tip').textContent = tip
  $('format-hint').hidden = !tip
}
$('suggestion').onclick = () => {
  const action = $('suggestion').dataset.action
  const control = action === 'store' ? $('level') : $('format')
  control.value = action
  settings()
  control.focus()
}
$('level').onchange = formatHint
$('format').onchange = () => { notice(); settings() }
$('encrypt').onchange = () => {
  settings()
  if ($('encrypt').checked) $('password').focus()
  else $('password').value = ''
}

function icon(id) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#ico-' + id)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
}

function renderFiles(list, items, remove) {
  const rows = document.createDocumentFragment()
  for (const [index, { path, file }] of items.entries()) {
    const row = document.createElement('li')
    const name = document.createElement('span')
    name.textContent = name.title = path
    name.dir = 'auto'
    const size = document.createElement('small')
    size.textContent = sizeOf(file.size)
    const button = document.createElement('button')
    button.className = 'icon-button' + (remove ? '' : ' subtle')
    button.title = (remove ? '移除 ' : '下载 ') + path
    button.setAttribute('aria-label', button.title)
    button.append(icon(remove ? 'close' : 'download'))
    button.onclick = () => {
      if (!remove) return download(file, path.split('/').pop())
      pack.files.splice(index, 1)
      if (pack.files.length) showSelection()
      else reset()
    }
    row.append(icon('file'), name, size, button)
    rows.append(row)
  }
  list.replaceChildren(rows)
}

function count(items) {
  return items.length + ' 个文件 · ' + sizeOf(totalSize(items))
}
function showSelection() {
  stage('selection')
  $('summary').textContent = count(pack.files)
  renderFiles($('queue'), pack.files, true)
  settings()
}
function defaultName(files, format = $('format').value) {
  const path = files[0].path
  if (files.length === 1 && format === 'gz') return files[0].file.name
  const top = path.split('/')[0]
  if (path.includes('/') && files.every(item => item.path.startsWith(top + '/'))) return top
  return files.length === 1 ? stripExtension(path) : 'Archive'
}

async function addItems(roots) {
  if (job) return
  const current = begin('正在读取文件')
  try {
    if (mode === 'unpack' && (roots.length !== 1 || roots[0].isDirectory))
      throw new Error('一次只能打开一个压缩包。')
    const additions = await collect(roots, current.controller.signal)
    if (job !== current) return
    if (mode === 'unpack') {
      if (unpack.stage === 'extracted') reset()
      unpack.source = additions[0].file
      stop()
      run({ mode, file: unpack.source })
    } else {
      const allFiles = pack.files.concat(additions)
      checkInput(allFiles.length, totalSize(allFiles))
      const names = new Paths()
      for (const item of allFiles) item.path = names.add(item.path)
      if (!pack.files.length || $('name').value === defaultName(pack.files))
        $('name').value = defaultName(allFiles)
      pack.files = allFiles
      stop()
      showSelection()
    }
  } catch (error) {
    if (job === current) failed(error)
  }
}

$('start').onclick = () => {
  const format = $('format').value
  const encrypted = format === 'zip' && $('encrypt').checked
  if (encrypted && !$('password').value) {
    $('password').focus()
    return notice('请输入压缩密码，或取消勾选「设置密码」。')
  }
  try {
    let base = safePart($('name').value.trim() || 'Archive')
    if (base.toLowerCase().endsWith('.' + format)) base = base.slice(0, -format.length - 1) || 'Archive'
    pack.title = safePart(base + '.' + format)
    run({ mode, files: pack.files, level: $('level').value, format, password: encrypted ? $('password').value : '' })
  } catch (error) { failed(error) }
}

function unlock() {
  if (!$('key').value) return notice('请输入解压密码。')
  const password = $('key').value
  $('key').value = ''
  run({ mode, file: unpack.source, password })
}
$('unlock-button').onclick = unlock
$('key').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) unlock() }

function run(task) {
  const current = begin(task.mode === 'pack' ? '正在压缩' : '正在解压')
  const started = performance.now()
  try {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    current.worker = worker
    worker.onmessage = ({ data }) => {
      if (job !== current) return
      if (data.type === 'progress') {
        if (data.percent != null) $('progress').value = data.percent
        $('task-detail').textContent = data.path
      } else if (data.type === 'error') {
        failed(new Error(data.message))
      } else {
        stop()
        if (mode === 'pack') packed(data.result, performance.now() - started)
        else extracted(data.result)
      }
    }
    worker.onerror = () => {
      if (job === current) failed(new Error('压缩引擎未能运行，请刷新页面后重试。'))
    }
    worker.postMessage(task)
  } catch (error) { failed(error) }
}

function packed(result, duration) {
  pack.result = result
  $('archive-name').textContent = pack.title
  const before = totalSize(pack.files)
  const saved = before - result.size
  const ratio = before ? Math.abs(saved) * 100 / before : 0
  const change = !before ? '' : !saved ? '大小不变 · ' :
    (saved > 0 ? '节省' : '增加') + (ratio < 0.1 ? '不足 0.1' : ' ' + ratio.toFixed(1)) + '% · '
  const elapsed = duration < 1000 ? Math.round(duration) + ' 毫秒' : (duration / 1000).toFixed(2) + ' 秒'
  $('size-change').textContent = sizeOf(before) + ' → ' + sizeOf(result.size)
  $('timing').textContent = change + '用时 ' + elapsed
  const stored = $('format').value === 'tar' || $('level').value === 'store'
  $('size-note').hidden = !stored && saved > before * 0.02
  $('size-note').textContent = stored ? '仅打包保留原始数据，目录信息会占用少量空间。'
    : '小文件和已压缩的内容通常很难再缩小，压缩包本身也需要少量空间。'
  $('password').value = ''
  stage('complete')
}
$('download').onclick = () => download(pack.result, pack.title)
$('adjust').onclick = () => { pack.result = null; showSelection() }

function extracted(result) {
  if (result.locked) {
    $('locked-file').textContent = unpack.source.name
    stage('unlock')
    if (result.wrong) notice('密码错误，请重试。')
    $('key').focus()
    return
  }
  unpack.files = result
  $('source-name').textContent = unpack.source.name
  $('result-count').textContent = count(result)
  $('save-note').textContent = ''
  $('save-all').querySelector('span').textContent = result.length === 1 ? '下载文件' :
    hasFolderSave ? '保存到文件夹' : '逐个下载全部'
  renderFiles($('entries'), result, false)
  stage('extracted')
}

$('save-all').onclick = async () => {
  const entries = unpack.files
  if (entries.length === 1) return download(entries[0].file, entries[0].path.split('/').pop())
  const current = begin('正在保存')
  const update = i => {
    if (job !== current) return
    $('progress').value = i / entries.length * 100
    $('task-detail').textContent = i + ' / ' + entries.length
  }
  try {
    const signal = current.controller.signal
    let note
    if (hasFolderSave) {
      const dir = await saveFolder(entries, unpack.source.name, update, signal)
      note = '已保存到新文件夹「' + dir + '」。'
    } else {
      await downloadMany(entries, update, signal)
      note = '已发起下载。若有遗漏，请允许浏览器下载多个文件，或使用列表逐个保存。'
    }
    if (job !== current) return
    stop()
    stage('extracted')
    $('save-note').textContent = note
  } catch (error) {
    if (job !== current) return
    failed(error.name === 'AbortError' ? error : new Error('未能保存全部文件，请检查权限和可用空间，或从列表逐个下载。'))
  }
}
