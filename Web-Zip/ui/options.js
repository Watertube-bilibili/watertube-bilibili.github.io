import { $ } from './panels.js'
import { rawFormats, totalSize } from '../files.js'

const MiB = 1024 * 1024
const defaults = { method: 'lzma2', dict: 0, solid: true, hide: true, parallel: true, zipMethod: '', split: 0 }
let options = { ...defaults }
let selection = []

export function resetOptions() {
  options = { ...defaults }
  $('encrypt').checked = false
  $('password').value = ''
  $('format').value = 'zip'
  $('level').value = 'normal'
  settings([])
}

export function defaultName(files, format = $('format').value) {
  const path = files[0].path
  if (files.length === 1 && rawFormats.includes(format)) return path.split('/').pop()
  const top = path.split('/')[0]
  if (path.includes('/') && files.every(item => item.path.startsWith(top + '/'))) return top
  const dot = path.lastIndexOf('.')
  return files.length === 1 ? (dot > 0 ? path.slice(0, dot) : path) : 'Archive'
}

export function taskOptions() {
  const format = $('format').value
  const level = $('level').value
  const encrypted = $('encrypt').checked
  const { method, dict, solid, hide, parallel, split } = options
  return {
    format, level, split, password: encrypted ? $('password').value : '',
    zipMethod: format === 'zip' && !encrypted && level !== 'store' ? options.zipMethod : '',
    seven: { method, dict, solid, hide, parallel },
  }
}

export function settings(files = selection) {
  selection = files
  let format = $('format').value
  const multiple = files.length > 1
  for (const option of $('format').options) option.disabled = multiple && rawFormats.includes(option.value)
  if (multiple && rawFormats.includes(format)) {
    format = 'tar.' + format
    $('format').value = format
  }
  const oldFormat = $('suffix').textContent.slice(1)
  if (files.length === 1 && $('name').value === defaultName(files, oldFormat))
    $('name').value = defaultName(files, format)
  const lockable = format === 'zip' || format === '7z'
  const encrypted = $('encrypt').checked
  $('suffix').textContent = '.' + format
  $('encryption').hidden = !lockable
  $('password').hidden = !lockable || !encrypted
  for (const option of $('format').options) {
    if (encrypted && !['zip','7z'].includes(option.value)) option.disabled = true
  }
  const ultra = $('level').querySelector('[value=ultra]')
  ultra.hidden = ultra.disabled = format !== '7z'
  if (ultra.disabled && $('level').value === 'ultra') $('level').value = 'high'
  $('level-label').hidden = format === 'tar'
  $('level').querySelector('[value=store]').disabled = !lockable
  if (!lockable && $('level').value === 'store') $('level').value = 'normal'

  const { split, zipMethod, level, seven } = taskOptions()
  const custom = (format === '7z' && (seven.method !== 'lzma2' || seven.dict || !seven.solid ||
    !seven.parallel || (!seven.hide && encrypted))) || zipMethod || split
  $('advanced').classList.toggle('configured', Boolean(custom))
  $('advanced').querySelector('span').textContent = split ? '分卷 ' + split + ' MiB' : '高级选项'

  const button = $('suggestion')
  button.hidden = true
  let tip = ''
  function suggest(value, text) {
    button.dataset.action = value
    button.textContent = text
    button.hidden = false
  }
  if (encrypted) {
    tip = format === '7z' ? (seven.hide ? '7Z · AES-256，文件名也会加密。' : '7Z · AES-256，文件名可见。') :
      'ZIP · AES-256，文件名可见。部分系统工具不支持加密 ZIP。'
  } else if (level === 'store' || format === 'tar') {
    tip = '仅打包速度快，目录信息会占用少量空间。'
  } else if (format === '7z') {
    const method = { lzma2: 'LZMA2', lzma: 'LZMA', ppmd: 'PPMd' }[seven.method]
    tip = ['7-Zip 26.06', method, seven.solid ? '固实压缩' : '独立压缩',
      seven.dict ? seven.dict + ' MiB 字典' : '', level === 'high' ? '耗时较长' : ''].filter(Boolean).join(' · ')
  } else if (zipMethod) {
    tip = 'ZIP · ' + $('zip-method').querySelector('[value="' + zipMethod + '"]').textContent +
      '，建议使用 Web Zip 或 7-Zip 解压。'
  } else if (format === 'tar.zst') {
    tip = '整包压缩，适合相似文件。请用 Web Zip 或支持 Zstandard 的工具解压。'
  } else if (format === 'zip' && files.length) {
    if (files.every(({ path }) => /\.(jpe?g|png|webp|heic|avif|mp[34]|webm|mkv|mov|zip|7z|rar|gz|xz|zst)$/i.test(path))) {
      tip = '这类文件通常已经压缩过。'
      suggest('store', '改为仅打包')
    } else if (files.some(({ path }) => /\.(exe|dll|sys|ocx)$/i.test(path))) {
      tip = '程序文件用 7Z 通常更小。'
      suggest('7z', '改用 7Z')
    } else if (multiple) {
      tip = '如果文件内容相似，整包压缩通常更小。'
      suggest('tar.zst', '改用 TAR.ZST')
    }
  }
  if (level === 'ultra') tip += ' 极限档使用单线程，耗时和内存占用较高。'
  if (!tip && level === 'high') tip = '高压缩需要更多时间，节省的空间取决于文件内容。'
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
$('encrypt').onchange = () => {
  settings()
  if ($('encrypt').checked) $('password').focus()
  else $('password').value = ''
}
$('format').onchange = $('level').onchange = () => settings()

function syncAdvanced() {
  const { format, level } = taskOptions()
  const noCompression = level === 'store'
  const encrypted = $('encrypt').checked
  $('seven-options').hidden = format !== '7z'
  $('zip-options').hidden = format !== 'zip'
  $('zip-method').disabled = encrypted || noCompression
  if ($('zip-method').disabled) $('zip-method').value = ''
  $('zip-help').textContent = encrypted ? '带密码的 ZIP 使用通用算法和 AES-256 加密。' :
    noCompression ? '仅打包模式会保留原始数据。' :
    $('zip-method').value ? '通过 7-Zip 编码。部分系统自带的解压工具不支持此算法。' :
    'Deflate 兼容性最好。其他算法请用 Web Zip 或 7-Zip 解压。'
  $('hide-wrap').hidden = !encrypted
  $('dict').disabled = $('method').disabled = $('solid').disabled = noCompression
  const eligible = !encrypted && $('solid').checked && !noCompression && level !== 'ultra' && $('method').value === 'lzma2'
  $('parallel').disabled = !eligible
  $('parallel-tip').textContent = !eligible ? '并行模式适用于未加密的 LZMA2 固实压缩，支持快速、标准和高压缩档。'
    : totalSize(selection) < 4 * MiB ? '小于 4 MiB 的任务使用单线程，减少启动开销。'
    : '根据设备和数据量分配线程。独立块间会重置字典，可能影响压缩率。'
  $('custom-size').hidden = $('split').value !== '-1'
  $('advanced-message').hidden = true
}
function fillAdvanced(opts) {
  $('method').value = opts.method
  $('dict').value = String(opts.dict)
  $('solid').checked = opts.solid
  $('parallel').checked = opts.parallel
  $('hide-names').checked = opts.hide
  $('zip-method').value = opts.zipMethod
  $('split').value = [0, 10, 25, 100, 500].includes(opts.split) ? String(opts.split) : '-1'
  $('split-size').value = opts.split || 10
  syncAdvanced()
}
$('advanced').onclick = () => {
  fillAdvanced(options)
  $('advanced-box').showModal()
}
$('defaults').onclick = () => fillAdvanced(defaults)
$('advanced-box').onchange = syncAdvanced
$('apply').onclick = () => {
  const split = +($('split').value === '-1' ? $('split-size').value : $('split').value)
  if ($('split').value === '-1' && (!Number.isInteger(split) || split < 1 || split > 1024)) {
    $('advanced-message').hidden = false
    $('advanced-message').textContent = '请输入 1 至 1024 的整数。'
    return $('split-size').focus()
  }
  options = {
    method: $('method').value, dict: +$('dict').value, solid: $('solid').checked,
    parallel: $('parallel').checked, hide: $('hide-names').checked,
    zipMethod: $('zip-method').value, split,
  }
  settings()
  $('advanced-box').close()
}
