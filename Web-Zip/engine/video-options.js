// Sizes refer to the shorter side, including portrait recordings. Round both
// axes to even numbers for 4:2:0 hardware encoders and never upscale the source.
export function dimensions({ width, height }, shorterSide) {
  const scale = Math.min(1, (shorterSide || Infinity) / Math.min(width, height))
  const even = n => Math.max(2, Math.min(Math.floor(n / 2), Math.round(n * scale / 2)) * 2)
  return { width: even(width), height: even(height) }
}

export function videoRate(meta, output, quality, fps, codec) {
  // Select a reasonable resolution-dependent ceiling as well as a fraction of
  // the input. A fixed 1080p rate often makes an already small recording grow.
  const [fraction, bpp] = { small: [.34, .042], normal: [.57, .077], high: [.83, .147] }[quality]
  const efficient = ['av1','hevc','vp9'].includes(codec) ? .82 : 1
  const ceiling = output.width * output.height * Math.min(60, fps || meta.fps || 30) * bpp * efficient
  return Math.max(64, Math.min(100000, Math.round(Math.min(meta.videoRate * fraction, ceiling) / 1000)))
}

export function timecode(seconds) {
  const t = Math.max(0, Math.floor(seconds))
  const two = n => String(n).padStart(2, '0')
  return (t >= 3600 ? Math.floor(t / 3600) + ':' : '') + two(Math.floor(t / 60) % 60) + ':' + two(t % 60)
}

export const codecName = { avc: 'H.264', hevc: 'H.265', vp9: 'VP9', vp8: 'VP8', av1: 'AV1' }
