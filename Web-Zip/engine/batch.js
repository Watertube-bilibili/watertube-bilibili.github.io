import { readBuffer } from './reader.js'
// Coalesce the reads of small files while limiting the number of outstanding reads.
// Both ZIP and solid archive writers consume the original file order.
export async function* batches(files) {
  let i = 0
  while (i < files.length) {
    const start = i
    let bytes = 0
    while (i < files.length && i - start < 48 && bytes + files[i].file.size <= 2 * 1024 * 1024) {
      bytes += files[i++].file.size
    }
    if (i === start) {
      yield files[i++]
    } else {
      const batch = files.slice(start, i)
      const buffers = await Promise.all(batch.map(item => readBuffer(item.file)))
      for (const [index, item] of batch.entries()) yield { ...item, bytes: new Uint8Array(buffers[index]) }
    }
  }
}
