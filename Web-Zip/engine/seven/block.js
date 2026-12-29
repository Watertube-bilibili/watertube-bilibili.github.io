import init from '../../vendor/seven.js'
import { compiledOptions } from '../resources.js'

export function encodeBlock(lib, data, { dict, level, media }) {
  const n = data.length
  const capacity = n + Math.ceil(n / 65536) * 8 + 4096
  const input = lib._malloc(n)
  const output = lib._malloc(capacity)
  if (!input || !output) throw new Error('压缩内存不足，请调小字典。')
  try {
    lib.HEAPU8.set(data, input)
    const size = lib._encode_block(input, n, output, capacity, dict, level, media)
    if (!size || size > capacity) throw new Error('7-Zip 无法编码数据块。')
    return lib.HEAPU8.slice(output, output + size)
  } finally {
    lib._free(input)
    lib._free(output)
  }
}

export function startEncoder() {
  let ready
  self.onmessage = async ({ data: { module, bytes, options } }) => {
    try {
      ready ??= init(compiledOptions(module))
      const output = encodeBlock(await ready, bytes, options)
      postMessage(output, [output.buffer])
    } catch (error) {
      postMessage({ error: error.message })
    }
  }
}
