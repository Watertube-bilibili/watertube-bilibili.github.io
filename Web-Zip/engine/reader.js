// On WebKit, file: pages can read local Files but a blob: worker created by
// such a page may not be able to read *any* Blob. Route only those reads
// through a private MessageChannel. Binary data never goes through fetch().
let channel, sequence = 0
const pending = new Map()

export function usePageReader(port) {
  channel = port
  port.onmessage = ({ data: { id, bytes } }) => {
    const callbacks = pending.get(id)
    if (!callbacks) return
    pending.delete(id)
    if (bytes) callbacks.resolve(bytes)
    else callbacks.reject(new Error('文件读取失败，请重新选择文件。'))
  }
}

export function readBuffer(blob) {
  if (!channel) return blob.arrayBuffer()
  return new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    channel.postMessage({ id, blob })
  })
}
export const canReadSync = () => !channel && typeof FileReaderSync !== 'undefined'
