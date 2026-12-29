// The Web Zip job already runs in a dedicated worker. Use just the upstream
// ZIP writer API with its built-in compression and AES support.
export { configure, Reader, ZipWriter } from '@zip.js/zip.js/lib/zip-core.js'
