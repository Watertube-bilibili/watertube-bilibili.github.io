import { sizeOf } from '../files.js'
import { download } from '../io.js'
import { createJob, licenses, portable } from '../portable.js'

export const $ = id => document.getElementById(id)
export const all = selector => [...document.querySelectorAll(selector)]

export function icon(id) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  const use = document.createElementNS(ns, 'use')
  use.setAttribute('href', '#ico-' + id)
  svg.setAttribute('aria-hidden', 'true')
  svg.append(use)
  return svg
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
if (typeof __PORTABLE__ !== 'undefined' ? __PORTABLE__ : portable) {
  $('portable').removeAttribute('download')
  $('portable').href = '#about'
  $('portable').title = '正在使用单文件离线版'
  $('portable').setAttribute('aria-label', $('portable').title)
  $('portable').onclick = event => { event.preventDefault(); $('about-box').showModal() }
  $('offline-status').textContent = '正在使用单文件离线版。全部引擎、字体和图标均已内置，拷贝这一个 HTML 文件即可。'
} else if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => {
      $('offline-status').textContent = '已缓存网页。各格式的引擎在首次使用时加载。要随身使用全部格式，请下载离线版 HTML。'
    }).catch(() => {})
}
$('show-license').onclick = async () => {
  const area = $('license-text')
  area.hidden = !area.hidden
  if (area.hidden) return
  if (!area.textContent) {
    area.textContent = '正在读取…'
    try { area.textContent = await licenses() }
    catch { area.textContent = '请在源代码仓库的 vendor 目录中查看各组件许可证。' }
  }
  area.scrollIntoView({ block: 'nearest' })
}

const textFile = /\.(txt|md|csv|jsonl?|ya?ml|js|ts|vue|html?|css|py|xml|ini|java|srt|log|c|cpp|h|rs|toml|sh)$/i
const images = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp', avif: 'avif', bmp: 'bmp' }
let current, previewUrl, hashWorker
const MiB = 1024 * 1024

// Untrusted files are never inserted as markup, opened in a frame, or run.
// Raster previews have explicit MIME types; SVG, HTML and code are text only.
export async function showInfo(item) {
  const { file, path } = item
  const ext = path.split('.').pop().toLowerCase()
  current = item
  $('info-name').textContent = path
  $('info-size').textContent = sizeOf(file.size) + ' · ' + file.size.toLocaleString('zh-CN') + ' 字节'
  $('hash').hidden = false
  $('digests').hidden = $('copy-digests').hidden = true
  $('info-download').onclick = () => download(file, path.split('/').pop())
  $('info-box').showModal()
  const preview = $('preview')
  preview.hidden = true
  preview.replaceChildren()
  if (Object.hasOwn(images, ext) && file.size <= 16 * MiB) {
    const img = new Image()
    img.alt = '图片预览'
    img.decoding = 'async'
    img.onerror = () => { if (current === item) preview.hidden = true }
    previewUrl = URL.createObjectURL(file.slice(0, file.size, 'image/' + images[ext]))
    img.src = previewUrl
    preview.append(img)
    preview.hidden = false
  } else if (textFile.test(path) || ext === 'svg') {
    const limit = 64 * 1024
    try {
      const text = await file.slice(0, limit).text()
      if (current !== item) return
      const pre = document.createElement('pre')
      pre.textContent = text + (file.size > limit ? '\n…仅预览前 64 KiB' : '')
      preview.append(pre)
      preview.hidden = false
    } catch { /* Details and download remain available. */ }
  }
}
$('info-box').addEventListener('close', () => {
  current = null
  if (previewUrl) URL.revokeObjectURL(previewUrl)
  previewUrl = null
  hashWorker?.terminate()
  hashWorker = null
  $('preview').replaceChildren()
  $('digests').textContent = $('info-name').textContent = ''
  $('info-download').onclick = null
})
$('hash').onclick = async () => {
  const item = current
  $('hash').hidden = true
  $('digests').hidden = false
  $('digests').textContent = '正在计算…'
  function fail() {
    if (item !== current) return
    $('digests').textContent = '校验值计算失败，请重新选择文件。'
    $('hash').hidden = false
    hashWorker?.terminate()
  }
  try {
    const worker = await createJob()
    if (item !== current) return worker.terminate()
    hashWorker = worker
    worker.onerror = fail
    worker.onmessage = ({ data }) => {
      if (item !== current) return
      if (data.type === 'error') return fail()
      if (data.type === 'progress') {
        if (data.percent != null) $('digests').textContent = '正在计算 ' + data.percent + '%'
        return
      }
      worker.terminate()
      $('digests').textContent = data.result
      $('copy-digests').textContent = '复制校验值'
      $('copy-digests').hidden = false
    }
    worker.postMessage({ mode: 'checksum', file: item.file })
  } catch { fail() }
}
$('copy-digests').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('digests').textContent)
    $('copy-digests').textContent = '已复制'
  } catch {
    const range = document.createRange()
    range.selectNodeContents($('digests'))
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    $('copy-digests').textContent = '已选中，请手动复制'
  }
}
