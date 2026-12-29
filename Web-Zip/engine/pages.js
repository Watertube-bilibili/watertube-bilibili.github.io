// Both media containers and 7z can write their headers last.
const MiB = 1024 * 1024
const mismatch = '输出数据大小异常或超出限制。'

// The 7z handler reserves a 32-byte header and seeks back to fill it at close.
// Store bounded pages, not a growing contiguous copy or a temporary filesystem.
export class Pages {
  constructor(limit) {
    this.limit = limit
    this.length = 0
    this.pages = []
  }

  resize(length) {
    if (!Number.isSafeInteger(length) || length > this.limit || length < 0) throw new Error(mismatch)
    if (length < this.length) {
      this.pages.length = Math.ceil(length / MiB)
      const last = this.pages.at(-1)
      if (last && length % MiB) {
        const tail = length % MiB
        if (last instanceof Blob) this.pages[this.pages.length - 1] = new Blob([last.slice(0, tail), new Uint8Array(MiB - tail)])
        else last.fill(0, tail)
      }
    }
    this.length = length
  }

  write(pos, data) {
    if (!Number.isSafeInteger(pos) || pos < 0) throw new Error(mismatch)
    const end = pos + data.length
    if (this.length < end) this.resize(end)
    for (let i = 0; pos < end;) {
      const page = Math.floor(pos / MiB)
      const index = pos % MiB
      const n = Math.min(MiB - index, end - pos)
      const source = data.subarray(i, i + n)
      const previous = this.pages[page]
      if (n === MiB) {
        this.pages[page] = new Blob([source])
      } else if (previous instanceof Blob) {
        // A ZIP local header or the 7z start header is patched after data.
        // Blob slices leave the body shared rather than copying a whole page.
        this.pages[page] = new Blob([previous.slice(0, index), source, previous.slice(index + n)])
      } else {
        const buffer = this.pages[page] ??= new Uint8Array(Math.min(MiB, this.limit - page * MiB))
        buffer.set(source, index)
        if (index + n === MiB) this.pages[page] = new Blob([buffer])
      }
      i += n
      pos += n
    }
  }

  blob(type = '') {
    const chunks = []
    for (let i = 0; i < this.length; i += MiB) {
      const page = this.pages[i / MiB]
      if (!page) throw new Error(mismatch)
      const n = Math.min(MiB, this.length - i)
      chunks.push(page instanceof Blob ? (n === page.size ? page : page.slice(0, n)) : page.subarray(0, n))
    }
    this.pages.length = 0
    return new Blob(chunks, { type })
  }
}
