import { sizeOf, safePart, stripExtension } from '../files.js'
import { download } from '../io.js'
import { videoEngine } from '../portable.js'
import { codecName, dimensions, timecode, videoRate } from '../engine/video-options.js'
import { $ } from './panels.js'

const previews = new WeakMap()
function preview(id, blob) {
  const player = $(id)
  const hint = $(id + '-error')
  previews.get(player)?.()
  previews.delete(player)
  player.hidden = false
  hint.hidden = true
  if (!blob) return

  // Some media backends can suspend a newly visible Blob before reading its
  // header, or fail their first seek. Reopen a local URL only, never re-encode.
  const small = blob.size <= 32 * 1024 ** 2
  let url, timer, attempts = 0
  function clear() {
    clearTimeout(timer)
    player.onerror = player.onloadedmetadata = null
    if (url) URL.revokeObjectURL(url)
  }
  function retry() {
    clearTimeout(timer)
    if (player.readyState || attempts >= 3) {
      if (!player.error) return // Slow metadata can still arrive on mobile.
      player.hidden = true
      hint.hidden = false
      return
    }
    timer = setTimeout(open, 100)
  }
  function open() {
    // Firefox resumes a suspended Blob with load() on the same URL. An
    // explicit media error requires a new URL, e.g. after a WebKit seek.
    const resume = url && !player.error && player.networkState === HTMLMediaElement.NETWORK_IDLE
    if (!resume) clear()
    attempts++
    player.preload = small && (id === 'converted' || attempts > 1) ? 'auto' : 'metadata'
    player.onloadedmetadata = () => clearTimeout(timer)
    player.onerror = retry
    if (resume) player.load()
    else player.src = url = URL.createObjectURL(blob)
    timer = setTimeout(() => {
      if (!player.readyState && player.paused && (small ||
          player.networkState === HTMLMediaElement.NETWORK_IDLE)) retry()
    }, 1800)
  }
  previews.set(player, () => {
    clear()
    player.pause()
    player.removeAttribute('src')
    player.load()
  })
  open()
}

function select(id, choices, value) {
  const el = $(id)
  el.replaceChildren(...choices.map(([key, title]) => new Option(title, key)))
  if (choices.some(c => String(c[0]) === String(value))) el.value = value
}

export function videoTools({ begin, stop, failed, stage }) {
  const state = { stage: 'empty' }
  let file, meta, engine, output, options, choices = [], version = 0
  const codec = $('video-codec'), resolution = $('video-resolution'), quality = $('video-quality')
  const fps = $('video-fps'), rate = $('video-rate'), mute = $('video-mute')
  const start = $('transcode'), estimate = $('video-estimate'), note = $('video-note')
  const demo = typeof __HAS_DEMO__ !== 'undefined' && __HAS_DEMO__
  const currentSize = () => dimensions(meta, Number(resolution.value))

  function pause() {
    $('original').pause()
    $('converted').pause()
  }

  function clearOutput() {
    output = null
    preview('converted')
  }
  function clear() {
    version++
    preview('original')
    clearOutput()
    file = meta = options = null
    choices = []
    $('video-name').textContent = $('video-name').title = ''
    $('video-description').textContent = ''
    $('video-saved').textContent = ''
    $('video-change').textContent = ''
  }

  function update() {
    const available = choices.filter(c => !meta.hasAudio || mute.checked || c.audio)
    select('video-codec', available.length ? available.map(c => [c.codec, c.label]) : [['', '暂无可用格式']], codec.value)
    const choice = available.find(c => c.codec === codec.value)
    options = null
    start.disabled = true
    $('rate-field').hidden = quality.value !== 'custom'
    if (!choice) {
      estimate.textContent = '当前设置不可用'
      note.textContent = meta.unavailable || (choices.length ? '无法保留这条音轨。可勾选「移除声音」或换浏览器重试。'
        : '此设备未提供可用编码器，请降低分辨率或更换浏览器。')
      return
    }
    const size = currentSize()
    const targetFps = Number(fps.value)
    if (quality.value !== 'custom') rate.value = videoRate(meta, size, quality.value, targetFps, choice.codec)
    const kbps = Number(rate.value)
    if (!Number.isInteger(kbps) || kbps < 64 || kbps > 100000) {
      estimate.textContent = '请输入 64 到 100000 之间的整数码率。'
      note.textContent = ''
      return
    }
    const silent = mute.checked || !meta.hasAudio
    const bytes = Math.round((kbps * 1000 + (silent ? 0 : choice.audio.rate)) * meta.duration / 8)
    estimate.textContent = '预计 ' + sizeOf(bytes) + ' · ' + kbps + ' kbps'
    const audio = !meta.hasAudio ? '原片无声' : silent ? '移除声音' :
      choice.audio.copy ? '保留原音轨' : '音频转为 ' + choice.audio.codec.toUpperCase()
    if (bytes > 1024 ** 3) {
      note.textContent = '预计输出超过 1 GiB，请降低码率或分辨率。'
      return
    }
    note.textContent = audio + ' · ' + (bytes >= file.size ? '可能比原片更大，请尝试降低码率。' : '重新编码会损失部分画质。')
    options = { choice, size, fps: targetFps, kbps, mute: silent }
    start.disabled = false
  }
  async function detect() {
    const id = ++version
    start.disabled = true
    options = null
    choices = []
    codec.disabled = true
    estimate.textContent = '正在检测可用编码…'
    note.textContent = ''
    try {
      const result = await engine.choices(meta, currentSize(), Number(fps.value))
      if (id !== version) return
      choices = result
      update()
    } catch {
      if (id === version) update()
    } finally {
      if (id === version) codec.disabled = false
    }
  }

  async function load(selected, current) {
    const { signal } = current.controller
    const lib = await videoEngine()
    signal.throwIfAborted()
    const info = await lib.inspect(selected, signal)
    signal.throwIfAborted()
    // Keep the previous selection intact while probing a replacement. Cancelling
    // at any point before the probe finishes must restore a usable options pane.
    const short = Math.min(info.width, info.height)
    const initial = short > 1080 ? 1080 : 0
    const supported = await lib.choices(info, dimensions(info, initial), 0)
    signal.throwIfAborted()
    clear()
    file = selected
    meta = info
    engine = lib
    $('video-name').textContent = $('video-name').title = file.name
    const { width, height, duration } = meta
    const sourceCodec = codecName[meta.codec] ?? meta.codec?.toUpperCase()
    $('video-description').textContent = [sizeOf(file.size), width + ' × ' + height, sourceCodec,
      meta.fps && meta.fps.toFixed(1).replace(/\.0$/, '') + ' fps', timecode(duration)].filter(Boolean).join(' · ')
    const sizes = [2160, 1440, 1080, 720, 480, 360].filter(n => n < short)
    select('video-resolution', [[0, '原分辨率'], ...sizes.map(n => [n, n + 'p'])], initial)
    const rates = [60, 30, 24, 15].filter(n => n < meta.fps - .1)
    select('video-fps', [[0, '保持原样'], ...rates.map(n => [n, n + ' fps'])], 0)
    $('mute-field').hidden = !meta.hasAudio
    mute.checked = false
    quality.value = 'normal'
    codec.replaceChildren()
    codec.disabled = false
    rate.value = 1000
    choices = supported
    update()
    stop()
    stage('video-options')
    preview('original', file)
  }
  async function loadDemo() {
    const current = begin('正在打开 Web Zip 宣传片')
    const { signal } = current.controller
    try {
      const response = await fetch('./media/web-zip.mp4', { signal })
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      signal.throwIfAborted()
      await load(new File([blob], 'Web Zip 2.0.mp4', { type: 'video/mp4' }), current)
    } catch (e) {
      if (!signal.aborted) failed(/[\u4e00-\u9fff]/.test(e.message) ? e : new Error('暂时无法加载宣传片。可直接选择本机视频。'))
    }
  }
  if (demo) $('video-demo').onclick = loadDemo
  for (const field of [resolution, fps]) field.onchange = detect
  for (const field of [codec, mute, quality]) field.onchange = update
  rate.oninput = update

  start.onclick = async () => {
    if (!options) return
    pause()
    const opt = options
    const started = performance.now()
    const current = begin('正在本机压缩视频')
    const { signal } = current.controller
    let last = 0
    try {
      const blob = await engine.convert(file, opt, signal, (p, seconds) => {
        if (signal.aborted || (performance.now() - last < 120 && p < 1)) return
        last = performance.now()
        $('progress').value = p * 100
        $('task-detail').textContent = Math.floor(p * 100) + '% · ' + timecode(seconds) + ' / ' + timecode(meta.duration)
      })
      signal.throwIfAborted()
      const title = safePart(stripExtension(file.name) + '-压缩.' + opt.choice.format)
      output = new File([blob], title, { type: blob.type })
      const change = (1 - blob.size / file.size) * 100
      const result = Math.abs(change) < .05 ? '体积基本不变' : (change > 0 ? '节省 ' : '增加 ') + Math.abs(change).toFixed(1) + '%'
      $('video-change').textContent = sizeOf(file.size) + ' → ' + sizeOf(blob.size) + ' · ' + result
      $('video-saved').textContent = opt.choice.label + ' · ' + opt.size.width + ' × ' + opt.size.height +
        ' · 用时 ' + ((performance.now() - started) / 1000).toFixed(1) + ' 秒' +
        (change <= 0 ? '。可返回降低码率或分辨率。' : '')
      stop()
      stage('video-result')
      preview('converted', output)
    } catch (error) { if (!signal.aborted) failed(error) }
  }
  $('video-save').onclick = () => { if (output) download(output, output.name) }
  $('video-adjust').onclick = () => { clearOutput(); stage('video-options') }
  return Object.assign(state, { pause, clear, load, demo })
}
