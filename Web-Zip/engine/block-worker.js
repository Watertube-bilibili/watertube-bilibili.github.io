import { createEncoder } from './deflater.js'

const ready = createEncoder()
self.onmessage = async ({ data: { bytes, final, level } }) => {
  try {
    const encoder = await ready
    encoder.load(bytes)
    const result = encoder.compress(bytes.length, final, level)
    postMessage(result, result ? [result.buffer] : [])
  } catch {
    postMessage(false)
  }
}
