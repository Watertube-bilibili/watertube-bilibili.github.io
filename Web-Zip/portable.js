// Unwrap only the requested assets with the embedded 7-Zip LZMA decoder.
// No script imports or network fallbacks are needed on file://.
function decode(encoded) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded)
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export async function inflate(encoded, bootstrap) {
  const boot = bootstrap || globalThis.__webZipPacked?.bootstrap || document.getElementById('wz-bootstrap').textContent
  const { instance } = await WebAssembly.instantiate(decode(boot))
  const decoder = instance.exports
  decoder._initialize()
  const bytes = decode(encoded)
  const memory = new Uint8Array(decoder.memory.buffer)
  memory.set(bytes, decoder.input())
  const ptr = decoder.unpack(bytes.length)
  if (!ptr) throw new Error('离线版数据损坏，请重新下载 Web-Zip.html。')
  return memory.slice(ptr, ptr + new DataView(bytes.buffer).getUint32(0, true))
}

export const portable = typeof document !== 'undefined' && !!document.getElementById('wz-worker')
let localWorker
async function workerUrl() {
  const code = await inflate(document.getElementById('wz-worker').textContent)
  const assets = {}
  for (const id of ['bootstrap','seven','archive','deflate']) assets[id] = document.getElementById('wz-' + id).textContent
  return URL.createObjectURL(new Blob(['self.__webZipPacked=', JSON.stringify(assets), ';\n', code],
    { type: 'text/javascript' }))
}

export async function createJob() {
  if (typeof __PORTABLE__ !== 'undefined' ? __PORTABLE__ : portable) {
    localWorker ??= workerUrl()
    const worker = new Worker(await localWorker)
    if (location.protocol === 'file:' && navigator.vendor?.startsWith('Apple')) {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = async ({ data: { id, blob } }) => {
        try {
          const bytes = await blob.arrayBuffer()
          port1.postMessage({ id, bytes }, [bytes])
        } catch { port1.postMessage({ id }) }
      }
      worker.postMessage(null, [port2])
      const stop = worker.terminate.bind(worker)
      worker.terminate = () => { port1.close(); stop() }
    }
    return worker
  } else {
    return new Worker(new URL('./vendor/job.js', import.meta.url), { type: 'module' })
  }
}

export async function licenses() {
  if (typeof __PORTABLE__ !== 'undefined' ? __PORTABLE__ : portable) return new TextDecoder().decode(await inflate(document.getElementById('wz-license').textContent))
  const response = await fetch('./NOTICES.txt')
  if (!response.ok) throw new Error('请在源代码仓库的 vendor 目录中查看各组件许可证。')
  return response.text()
}

// The video container library is part of the page itself. Only decode and
// parse it when a video is selected, including in the hosted build.
let transcoder
async function openTranscoder() {
  const packed = typeof __VIDEO_DATA__ !== 'undefined' ? __VIDEO_DATA__ : document.getElementById('wz-video').textContent
  const boot = typeof __VIDEO_BOOT__ !== 'undefined' ? __VIDEO_BOOT__ : undefined
  const code = await inflate(packed, boot)
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try { return await import(url) } finally { URL.revokeObjectURL(url) }
}

export function videoEngine() {
  return transcoder ??= openTranscoder().catch(error => { transcoder = null; throw error })
}
