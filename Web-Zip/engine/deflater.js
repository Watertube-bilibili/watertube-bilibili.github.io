import { compileCodec, compiledOptions } from './resources.js'
import init from '../vendor/deflate.js'

export const BLOCK = 2 * 1024 * 1024
const SAMPLE = 16 * 1024

// Reuse a fixed-size workspace and one match finder per level, across files.
export async function createEncoder(module) {
  module ??= await compileCodec('deflate', import.meta.url)
  const lib = await init(compiledOptions(module))
  const input = lib._malloc(BLOCK)
  const output = lib._malloc(BLOCK)
  const encoders = new Map()
  if (!input || !output) throw new Error('压缩引擎内存不足。')

  function encode(level, start, length, end, limit) {
    if (!encoders.has(level)) {
      const handle = lib._libdeflate_alloc_compressor(level)
      if (!handle) throw new Error('压缩引擎内存不足。')
      encoders.set(level, handle)
    }
    lib._webzip_more(end ? 0 : 1)
    return lib._libdeflate_deflate_compress(encoders.get(level), input + start, length, output, limit)
  }

  return {
    module,
    load(bytes) {
      lib.HEAPU8.set(bytes, input)
    },
    crc(previous, length) {
      return lib._libdeflate_crc32(previous, input, length) >>> 0
    },
    // Probe actual content. A photo extension alone does not mean incompressible.
    chooseLevel(length, level) {
      if (level === 'store' || length < 8) return 'store'
      if (level === 'high' || length < 128 * 1024) return level
      const threshold = level === 'fast' ? 0.98 : 0.997
      const limit = Math.floor(SAMPLE * threshold)
      const end = length - SAMPLE
      const probes = length < 1024 * 1024 ? 2 : 4
      let choice = 'store'
      for (let i = 0; i <= probes; i++) {
        const size = encode(1, Math.floor(end * i / probes), SAMPLE, true, limit)
        if (!size) continue
        if (size < SAMPLE * 0.95 || level === 'fast') return level
        choice = 'fast'
      }
      return choice
    },
    compress(length, final, level) {
      // Cap the output to the input size. Never keep DEFLATE if storing is smaller.
      const effort = level === 'high' ? 10 : level === 'fast' ? 1 : length < 65536 ? 8 : 6
      const size = encode(effort, 0, length, final, length - 1)
      return size ? lib.HEAPU8.slice(output, output + size) : null
    },
  }
}
