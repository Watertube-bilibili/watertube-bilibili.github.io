import { usePageReader } from './engine/reader.js'
import { pack, unpack } from './engine/codec.js'

// Each job runs in a fresh worker. Terminating it also releases the WebAssembly heap.
self.onmessage = async ({ data, ports }) => {
  if (ports.length) return usePageReader(ports[0])
  let last = -Infinity
  function progress(done, total, path) {
    const now = performance.now()
    if (now - last < 70) return
    last = now
    const percent = total ? Math.min(99, Math.round(done / total * 100)) : null
    postMessage({ type: 'progress', percent, path })
  }
  try {
    const run = data.mode === 'checksum' ? (await import('./engine/seven/index.js')).checksumFile
      : data.mode === 'pack' ? pack : unpack
    const result = await run(data, progress)
    postMessage({ type: 'done', result })
  } catch (error) {
    let message = error.message || ''
    if (/memory|alloc/i.test(message)) message = '设备内存不足，请分批处理或选择较小的文件。'
    else if (/fetch|imported module/i.test(message)) message = '压缩引擎加载失败，请检查网络后重试。'
    else if (!/[\u4e00-\u9fff]/.test(message)) message = '处理失败，请检查文件是否完整，或改用其他格式。'
    postMessage({ type: 'error', message })
  }
}
