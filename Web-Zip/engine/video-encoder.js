// WebKit can represent missing color metadata with the string "unspecified".
// WebCodecs' portable representation is null. Preserve every known field and
// the encoded packets themselves. This adapter is scoped to our video bundle.
export function videoMetadata(meta) {
  const config = meta?.decoderConfig
  const color = config?.colorSpace
  if (!color) return meta
  let next
  for (const key of ['matrix', 'primaries', 'transfer']) {
    if (color[key] !== 'unspecified') continue
    next ??= { ...color }
    next[key] = null
  }
  return next ? { ...meta, decoderConfig: { ...config, colorSpace: next } } : meta
}

const Encoder = globalThis.VideoEncoder
// Restrict both GStreamer workarounds to the tested port and release. Safari
// on macOS/iOS and other Linux browsers use different encoder backends.
export const affectedBackend = nav => /^Linux\b/.test(nav?.platform) &&
  nav.vendor === 'Apple Computer, Inc.' && /\bVersion\/26\.5(?:\.|\s|$)/.test(nav.userAgent)
const workaround = affectedBackend(globalThis.navigator)

// For this backend only, VP8/VP9 use the rate budget per frame. The native
// encoder assumes 30 fps if the caller keeps the source timestamps.
export function videoConfig(config) {
  if (!/^(vp8|vp09(?:\.|$))/.test(config.codec) || !config.bitrate) return config
  const fps = config.framerate || 30
  return { ...config, bitrate: Math.max(1000, Math.round(config.bitrate / fps)) }
}

export const VideoEncoder = Encoder && class extends Encoder {
  constructor({ output, ...rest }) {
    super({ ...rest, output: (packet, meta) => output(packet, videoMetadata(meta)) })
  }
  configure(config) {
    super.configure(workaround ? videoConfig(config) : config)
  }
}

// RFC 6716, section 3.1. Opus frame lengths in microseconds, from the TOC.
export function opusDuration(bytes) {
  if (!bytes.length) return 0
  const mode = bytes[0] >> 3
  const code = bytes[0] & 3
  const count = code === 0 ? 1 : code === 3 ? bytes[1] & 63 : 2
  const frame = mode < 12 ? [10000, 20000, 40000, 60000][mode & 3]
    : mode < 16 ? 10000 << (mode & 1) : 2500 << (mode & 3)
  return frame * count <= 120000 ? frame * count : 0
}

// The Linux encoder can repeat the input PCM timestamp when two Opus packets
// leave its queue together. Mediabunny already pads input gaps with silence.
// Walk the contiguous output sample clock without changing the encoded data.
const Audio = globalThis.AudioEncoder
export const AudioEncoder = !Audio || !workaround ? Audio : class extends Audio {
  constructor({ output, ...rest }) {
    let opus = false, next
    super({ ...rest, output(chunk, meta) {
      if (meta?.decoderConfig) opus = meta.decoderConfig.codec === 'opus'
      if (!opus) return output(chunk, meta)
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      const duration = opusDuration(data)
      if (!duration) {
        next = undefined
        return output(chunk, meta)
      }
      const timestamp = next ?? chunk.timestamp
      next = timestamp + duration
      output(new EncodedAudioChunk({ data, type: chunk.type, timestamp, duration }), meta)
    } })
  }
}
