import { createEncoder } from './deflater.js'

let ready
self.onmessage = async ({ data: { bytes, final, level, module } }) => {
  try {
    ready ??= createEncoder(module)
    const encoder = await ready
    encoder.load(bytes)
    const result = encoder.compress(bytes.length, final, level)
    postMessage(result, result ? [result.buffer] : [])
  } catch {
    postMessage(false)
  }
}
