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
export const VideoEncoder = Encoder && class extends Encoder {
  constructor({ output, ...rest }) {
    super({ ...rest, output: (packet, meta) => output(packet, videoMetadata(meta)) })
  }
}
