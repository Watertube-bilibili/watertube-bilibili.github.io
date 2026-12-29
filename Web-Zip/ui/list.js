import { $, icon } from './panels.js'
import { sizeOf } from '../files.js'

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const type = item => item.path.split('.').pop()
const size = item => item.file?.size ?? item.size
const order = {
  name: (a, b) => collator.compare(a.path, b.path),
  size: (a, b) => size(b) - size(a),
  ext: (a, b) => collator.compare(type(a), type(b)),
}

function button(action, title, graphic) {
  const el = document.createElement('button')
  el.dataset.action = action
  el.className = 'icon-button'
  el.title = title
  el.setAttribute('aria-label', title)
  el.append(icon(graphic))
  return el
}

export function listView(id, actions) {
  const list = $(id)
  const search = $(id + '-search')
  const sort = $(id + '-sort')
  const selecting = id === 'entries'
  const selection = new Set()
  let entries = [], shown = [], timer

  function refresh() {
    if (!selecting) return
    const selected = shown.reduce((n, item) => n + Number(selection.has(item)), 0)
    $('select-all').checked = !!selected && selected === shown.length
    $('select-all').indeterminate = selected > 0 && selected < shown.length
    $('select-all').disabled = !shown.length
    actions.change()
  }
  function visible() {
    const query = search.value.toLowerCase().trim()
    const items = query ? entries.filter(item => item.path.toLowerCase().includes(query)) : entries.slice()
    if (order[sort.value]) items.sort(order[sort.value])
    return items
  }
  function render() {
    clearTimeout(timer)
    shown = visible()
    const rows = document.createDocumentFragment()
    for (const [index, item] of shown.entries()) {
      const row = document.createElement('li')
      row.dataset.index = index
      if (selecting) {
        const box = document.createElement('input')
        box.type = 'checkbox'
        box.checked = selection.has(item)
        box.setAttribute('aria-label', '选择 ' + item.path)
        row.append(box)
      }
      row.append(icon(item.encrypted ? 'lock' : 'file'))
      const name = document.createElement('button')
      name.className = 'file-name'
      name.dataset.action = 'info'
      name.title = item.path
      const label = document.createElement('span')
      label.textContent = item.path
      label.dir = 'auto'
      name.append(label)
      const bytes = document.createElement('small')
      bytes.textContent = sizeOf(size(item))
      row.append(name, bytes)
      if (selecting) row.append(button('download', '下载 ' + item.path, 'download'))
      else row.append(button('rename', '重命名 ' + item.path, 'pencil'), button('remove', '移除 ' + item.path, 'close'))
      rows.append(row)
    }
    if (!shown.length && entries.length) {
      const empty = document.createElement('li')
      empty.className = 'no-match'
      empty.textContent = '没有匹配的文件'
      rows.append(empty)
    }
    list.replaceChildren(rows)
    refresh()
  }
  search.oninput = () => {
    clearTimeout(timer)
    if (entries.length > 300) timer = setTimeout(render, 90)
    else render()
  }
  sort.onchange = render
  list.onclick = event => {
    const trigger = event.target.closest('[data-action]')
    if (trigger) actions[trigger.dataset.action](shown[trigger.closest('li').dataset.index])
  }
  if (selecting) {
    list.onchange = event => {
      const box = event.target
      const item = shown[box.closest('li').dataset.index]
      if (box.checked) selection.add(item)
      else selection.delete(item)
      refresh()
    }
    $('select-all').onchange = event => {
      const checked = event.target.checked
      for (const item of shown) {
        if (checked) selection.add(item)
        else selection.delete(item)
      }
      for (const box of list.querySelectorAll('input')) box.checked = checked
      refresh()
    }
  }
  return {
    set(items, reset = false) {
      entries = items
      if (reset || !items.length) {
        selection.clear()
        search.value = ''
        sort.value = 'default'
        list.scrollTop = 0
      }
      $(id + '-tools').hidden = entries.length < 5 && !search.value
      render()
    },
    active() { return selection.size ? [...selection] : shown.slice() },
    filtered() { return !!search.value.trim() || selection.size > 0 },
    focus() { if (!$(id + '-tools').hidden) { search.focus(); search.select() } },
  }
}
