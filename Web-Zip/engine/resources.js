import { inflate } from '../portable.js'

// Portable and hosted builds use the same codecs. Only the byte source differs.
export async function wasmOptions(name) {
  const bytes = globalThis.__webZipPacked && await inflate(globalThis.__webZipPacked[name])
  return bytes ? compiledOptions(await WebAssembly.compile(bytes)) : {}
}

// Pass compiled modules to compression workers using structured clone. No
// SharedArrayBuffer, second network request, COOP/COEP or Blob file path needed.
export async function compileCodec(name, moduleUrl) {
  const bytes = globalThis.__webZipPacked && await inflate(globalThis.__webZipPacked[name])
  if (bytes) return WebAssembly.compile(bytes)
  if (!moduleUrl || moduleUrl.startsWith('file:')) return null // Node test runner
  const response = await fetch(new URL('../vendor/' + name + '.wasm', import.meta.url))
  if (!response.ok) throw new Error('无法加载压缩引擎。')
  if (response.headers.get('Content-Type') === 'application/wasm' && WebAssembly.compileStreaming)
    return WebAssembly.compileStreaming(response)
  return WebAssembly.compile(await response.arrayBuffer())
}

export function compiledOptions(module) {
  if (!module) return {}
  return {
    instantiateWasm(imports, receive) {
      const instance = new WebAssembly.Instance(module, imports)
      receive(instance, module)
      return instance.exports
    },
  }
}

export function buildWorker(key, relative, url) {
  if (globalThis.__webZipWorkers?.[key]) return new Worker(globalThis.__webZipWorkers[key])
  return new Worker(new URL(relative, url), { type: 'module' })
}
