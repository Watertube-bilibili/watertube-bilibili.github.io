import { videoTools } from './ui/video.js'
import { Paths, checkInput, joinVolumes, safePart, sizeOf, splitVolumes, totalSize } from './files.js'
import { collect, download, downloadMany, droppedItems, saveFolder } from './io.js'
import { createJob } from './portable.js'
import { $, all, icon, showInfo } from './ui/panels.js'
import { listView } from './ui/list.js'
import { defaultName, resetOptions, settings, taskOptions } from './ui/options.js'

const MiB = 1024 * 1024
const canSaveFolder = typeof window.showDirectoryPicker === 'function' && window.isSecureContext
const stages = ['empty', 'selection', 'running', 'complete', 'unlock', 'extracted', 'video-options', 'video-result']
const pack = { stage: 'empty', files: [], volumes: [], title: '' }
const unpack = { stage: 'empty', files: [], source: null, pending: null }
const video = videoTools({ begin, stop, failed, stage })
let active = pack
let job

function notice(message = '') {
  $('alert').textContent = message
  $('alert').hidden = !message
}
function stage(name) {
  notice()
  for (const id of stages) $(id).hidden = id !== name
  $('pack').disabled = $('unpack').disabled = $('video').disabled = name === 'running'
  if (name !== 'running') active.stage = name
}
function changeMode(next) {
  if (job) return
  if (active === video && next !== video) video.pause()
  active = next
  const packing = active === pack, movie = active === video
  $('pack').setAttribute('aria-pressed', String(packing))
  $('unpack').setAttribute('aria-pressed', String(active === unpack))
  $('video').setAttribute('aria-pressed', String(movie))
  $('invitation').textContent = movie ? '拖放视频到这里' : packing ? '拖放文件或文件夹到这里' : '拖放压缩包到这里'
  $('formats').textContent = movie ? '本机转码 · 支持 MP4、MOV、WebM、MKV' :
    packing ? '支持 ZIP、7Z、TAR、GZ 等格式' : '支持 ZIP、7Z、RAR、TAR、ISO 等格式'
  $('choose-label').textContent = movie ? '选择视频' : packing ? '选择文件' : '选择压缩包'
  $('empty').querySelector('[data-folder]').hidden = !packing
  $('browse-label').hidden = active !== unpack
  $('video-demo').hidden = !movie || !video.demo
  $('file-picker').multiple = !movie
  $('file-picker').accept = movie ? 'video/*,.mp4,.mov,.m4v,.webm,.mkv' : ''
  stage(active.stage)
}
$('pack').onclick = () => changeMode(pack)
$('video').onclick = () => changeMode(video)
$('unpack').onclick = () => changeMode(unpack)
for (const btn of all('[data-pick]')) btn.onclick = () => $('file-picker').click()
for (const btn of all('[data-folder]')) btn.onclick = () => $('folder-picker').click()
$('another').onclick = () => $('file-picker').click()
$('empty').onclick = e => {
  if (!e.target.closest('button,label,input')) $('file-picker').click()
}
for (const id of ['file-picker','folder-picker']) {
  $(id).onchange = event => {
    const files = Array.from(event.target.files)
    event.target.value = ''
    if (files.length) addItems(files)
  }
}
const drag = document.querySelector('.drag-message')
const canDrop = () => !job && !document.querySelector('dialog[open]') &&
  ['empty','selection','extracted','video-options'].includes(active.stage)
document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  const valid = canDrop()
  event.dataTransfer.dropEffect = valid ? 'copy' : 'none'
  drag.hidden = !valid
  drag.textContent = active === video ? '松开鼠标以打开视频' : active === pack ? '松开鼠标以添加文件' : '松开鼠标以打开压缩包'
})
document.addEventListener('dragleave', event => { if (!event.relatedTarget) drag.hidden = true })
document.addEventListener('drop', event => {
  event.preventDefault()
  drag.hidden = true
  if (canDrop()) addItems(droppedItems(event.dataTransfer))
})
document.addEventListener('paste', event => {
  if (!canDrop() || event.target.closest('input,textarea') || !event.clipboardData?.files.length) return
  event.preventDefault()
  addItems(Array.from(event.clipboardData.files))
})
document.addEventListener('keydown', e => {
  if (e.isComposing || document.querySelector('dialog[open]')) return
  if (e.key === 'Escape' && job) return $('cancel').click()
  if (job) return
  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ['selection','video-options'].includes(active.stage)) {
    e.preventDefault()
    return $(active === video ? 'transcode' : 'start').click()
  }
  if (e.key === '/' && !e.target.closest('input,textarea,select')) {
    e.preventDefault()
    if (active.stage === 'selection') queue.focus()
    if (active.stage === 'extracted') entries.focus()
  }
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
  $('task-detail').textContent = ''
}
function failed(error) {
  stop()
  stage(active.stage)
  if (error.name === 'AbortError') return
  notice(/[\u4e00-\u9fff]/.test(error.message) ? error.message : '操作失败，请检查文件是否仍可访问，或更换浏览器重试。')
}
$('cancel').onclick = () => {
  stop()
  stage(active.stage)
}

// A fresh worker per job also releases WASM memory and passwords on cancel.
async function run(task, complete) {
  const label = task.mode === 'pack' ? '正在压缩' :
    task.action === 'test' ? '正在校验' : task.action === 'list' ? '正在读取目录' : '正在解压'
  const current = begin(label)
  const start = performance.now()
  try {
    const worker = await createJob()
    if (job !== current) return worker.terminate()
    current.worker = worker
    worker.onmessage = ({ data }) => {
      if (job !== current) return
      if (data.type === 'progress') {
        if (data.percent != null) $('progress').value = data.percent
        $('task-detail').textContent = data.path
        return
      }
      if (data.type === 'error') return failed(new Error(data.message))
      stop()
      if (data.result.locked) {
        delete task.password
        unpack.pending = { task, complete, previous: unpack.pending?.previous ?? unpack.stage }
        $('locked-file').textContent = task.file.name
        stage('unlock')
        if (data.result.wrong) notice('密码错误或数据已损坏，请重试。')
        $('key').focus()
        return
      }
      if (unpack.pending && active === unpack) {
        unpack.stage = unpack.pending.previous
        unpack.pending = null
      }
      stage(active.stage)
      try { complete(data.result, performance.now() - start) }
      catch (error) { failed(error) }
    }
    worker.onmessageerror = worker.onerror = () => {
      if (job === current) failed(new Error('引擎启动失败。请使用最新版 Chrome、Edge、Safari 或 Firefox。'))
    }
    worker.postMessage(task)
    delete task.password
  } catch (error) { if (job === current) failed(error) }
}
function unlock() {
  if (!$('key').value) return notice('请输入解压密码。')
  const { task, complete } = unpack.pending
  const password = $('key').value
  $('key').value = ''
  run({ ...task, password }, complete)
}
$('unlock-button').onclick = unlock
$('key').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) unlock() }

function clearResults() {
  pack.volumes = []
  $('volumes').replaceChildren()
  $('archive-name').textContent = ''
}
function reset() {
  if (active === video) video.clear()
  else if (active === pack) {
    pack.files = []
    pack.title = ''
    clearResults()
    queue.set([])
    $('name').value = ''
    resetOptions()
  } else {
    $('key').value = ''
    $('locked-file').textContent = ''
    if (unpack.pending) {
      const { previous } = unpack.pending
      unpack.pending = null
      return stage(previous)
    }
    unpack.source = null
    unpack.files = []
    entries.set([])
    $('source-name').textContent = ''
    $('save-note').textContent = ''
  }
  stage('empty')
}
for (const btn of all('[data-reset]')) btn.onclick = reset

function count(items) {
  return items.length + ' 个文件 · ' + sizeOf(totalSize(items))
}
const queue = listView('queue', {
  info: showInfo,
  remove(item) {
    const named = $('name').value === defaultName(pack.files)
    pack.files.splice(pack.files.indexOf(item), 1)
    if (!pack.files.length) return reset()
    if (named) $('name').value = defaultName(pack.files)
    showSelection()
  },
  rename(item) {
    const parts = item.path.split('/')
    const input = $('rename-input')
    input.value = parts.pop()
    $('rename-message').hidden = true
    $('rename-box').showModal()
    input.focus()
    input.select()
    $('rename-save').onclick = () => {
      try {
        const path = [...parts, safePart(input.value.trim())].join('/')
        if (pack.files.some(other => other !== item && other.path.toLowerCase() === path.toLowerCase()))
          throw new Error('已有同名文件，请换一个名称。')
        const named = $('name').value === defaultName(pack.files)
        item.path = path
        if (named) $('name').value = defaultName(pack.files)
        $('rename-box').close()
        showSelection()
      } catch (error) {
        $('rename-message').hidden = false
        $('rename-message').textContent = error.message
      }
    }
  },
})
$('rename-box').addEventListener('close', () => {
  $('rename-input').value = ''
  $('rename-save').onclick = null
})
$('rename-input').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) $('rename-save').click() }

function showSelection(newSet = false) {
  stage('selection')
  $('summary').textContent = count(pack.files)
  queue.set(pack.files, newSet)
  settings(pack.files)
}
function addPack(additions) {
  const previous = pack.files
  const files = previous.concat(additions)
  checkInput(files.length, totalSize(files))
  const names = new Paths()
  for (const item of files) item.path = names.add(item.path)
  if (!previous.length || $('name').value === defaultName(previous))
    $('name').value = defaultName(files)
  pack.files = files
  showSelection(!previous.length)
}
async function addItems(roots) {
  if (job) return
  if (active === video) video.pause()
  const current = begin(active === video ? '正在读取视频' : '正在读取文件')
  try {
    if (active === video && (roots.length !== 1 || roots[0].isDirectory)) throw new Error('请一次选择一个视频文件。')
    if (active === unpack && roots.some(item => item.isDirectory)) throw new Error('请选择压缩包或分卷文件。')
    const additions = await collect(roots, current.controller.signal, active === unpack)
    if (job !== current) return
    if (active === video) await video.load(additions[0].file, current)
    else if (active === pack) {
      addPack(additions)
      stop()
    } else {
      const file = joinVolumes(additions.map(x => x.file))
      const browse = $('browse').checked || /\.(iso|cab|deb|ar|cpio)$/i.test(file.name) ||
        (file.size >= 32 * MiB && /\.(7z|zip|zipx|jar|apk)$/i.test(file.name))
      stop()
      run({ mode: 'unpack', action: browse ? 'list' : 'extract', file }, result => {
        unpack.source = file
        unpack.files = result
        $('source-name').textContent = file.name
        $('save-note').textContent = ''
        entries.set(result, true)
        stage('extracted')
      })
    }
  } catch (error) {
    if (job === current) failed(error)
  }
}

$('start').onclick = () => {
  if (job) return
  const options = taskOptions()
  const { format, password } = options
  if ($('encrypt').checked && !password) {
    $('password').focus()
    return notice('请输入压缩密码，或取消勾选「设置密码」。')
  }
  try {
    let base = safePart($('name').value.trim() || 'Archive')
    if (base.toLowerCase().endsWith('.' + format)) base = base.slice(0, -format.length - 1) || 'Archive'
    pack.title = safePart(base + '.' + format)
    run({ ...options, mode: 'pack', files: pack.files }, (result, duration) => packed(result, duration, options.split))
    options.password = ''
  } catch (error) { failed(error) }
}

function packed(result, duration, split) {
  pack.volumes = splitVolumes(result, pack.title, split * MiB)
  const divided = pack.volumes.length > 1
  $('archive-name').textContent = pack.title + (divided ? ' · ' + pack.volumes.length + ' 个分卷' : '')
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
  $('volumes').hidden = !divided
  $('volumes').replaceChildren()
  $('download').querySelector('span').textContent = divided ? '保存全部分卷' : '下载压缩包'
  if (divided) {
    for (const { path, file } of pack.volumes) {
      const button = document.createElement('button')
      button.className = 'volume'
      button.title = path
      button.innerText = '.' + path.split('.').pop() + ' · ' + sizeOf(file.size)
      button.append(icon('download'))
      button.onclick = () => download(file, path)
      $('volumes').append(button)
    }
  }
  stage('complete')
}
$('download').onclick = () => save(pack.volumes, pack.title)
$('adjust').onclick = () => { clearResults(); showSelection() }

const entries = listView('entries', {
  change: refreshEntries,
  info: item => withData([item], () => showInfo(item)),
  download: item => withData([item], () => download(item.file, item.path.split('/').pop())),
})
function refreshEntries() {
  const items = entries.active()
  const ready = items.every(item => item.file)
  $('extract-title').textContent = unpack.files.every(item => item.file) ? '解压完成' : '压缩包内容'
  $('result-count').textContent = (entries.filtered() ? '当前 ' : '') + count(items)
  $('save-all').disabled = $('repack').disabled = !items.length
  $('save-all').querySelector('span').textContent = !ready ?
    (entries.filtered() ? '解压所选' : '解压全部') : items.length === 1 ? '下载文件' :
    canSaveFolder ? '保存到文件夹' : entries.filtered() ? '下载所选' : '逐个下载全部'
}
function withData(items, complete) {
  const missing = items.filter(item => !item.file)
  if (!missing.length) return complete(items)
  const selected = missing.map(item => item.id)
  run({ mode: 'unpack', file: unpack.source, action: 'extract', selected }, result => {
    const data = new Map(result.map(item => [item.id, item]))
    for (const item of missing) {
      const got = data.get(item.id)
      if (!got || got.path !== item.path || got.file.size !== item.size) throw new Error('压缩包内容已变化，请重新打开。')
      item.file = got.file
    }
    refreshEntries()
    complete(items)
  })
}
$('test').onclick = () => {
  $('save-note').textContent = ''
  run({ mode: 'unpack', file: unpack.source, action: 'test' }, (result, ms) => {
    $('save-note').textContent = '校验通过 · ' + count(result) + ' · ' + (ms / 1000).toFixed(2) + ' 秒'
  })
}
$('repack').onclick = () => {
  const items = entries.active()
  if (pack.files.length && !confirm('压缩栏里已有文件。要用当前选择替换它们吗？原文件不会被修改。')) return
  withData(items, result => {
    const additions = result.map(({ file, path }) => ({ path, file: new File([file], path.split('/').pop()) }))
    checkInput(additions.length, totalSize(additions))
    changeMode(pack)
    reset()
    addPack(additions)
  })
}
$('save-all').onclick = () => {
  const items = entries.active()
  const missing = items.some(item => !item.file)
  withData(items, result => {
    if (missing && items.length > 1) {
      $('save-note').textContent = '已在本机提取 ' + items.length + ' 个文件，点击保存按钮即可。'
    } else save(result, unpack.source.name)
  })
}

async function save(items, name) {
  if (job || !items.length) return
  if (items.length === 1) return download(items[0].file, items[0].path.split('/').pop())
  const current = begin('正在保存')
  const update = i => {
    if (job !== current) return
    $('progress').value = i / items.length * 100
    $('task-detail').textContent = i + ' / ' + items.length
  }
  try {
    const signal = current.controller.signal
    let note
    if (canSaveFolder) {
      const dir = await saveFolder(items, name, update, signal)
      note = '已保存到新文件夹「' + dir + '」。'
    } else {
      await downloadMany(items, update, signal)
      note = '已发起下载。若有遗漏，请允许浏览器下载多个文件，或逐项下载。'
    }
    if (job !== current) return
    stop()
    stage(active.stage)
    if (active === unpack) $('save-note').textContent = note
    else { $('size-note').hidden = false; $('size-note').textContent = note }
  } catch (error) {
    if (job !== current) return
    failed(error.name === 'AbortError' ? error : new Error('未能保存全部文件，请检查权限和可用空间，或从列表逐个下载。'))
  }
}
