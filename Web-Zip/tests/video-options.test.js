import test from 'node:test'
import assert from 'node:assert/strict'
import { dimensions, videoRate, timecode } from '../engine/video-options.js'
import { affectedBackend, videoConfig, videoMetadata, opusDuration } from '../engine/video-encoder.js'
import { Pages } from '../engine/pages.js'
import { readFileSync } from 'node:fs'

test('video scaling keeps portrait orientation, even dimensions and avoids upscaling', () => {
  assert.deepEqual(dimensions({ width: 1080, height: 1920 }, 720), { width: 720, height: 1280 })
  assert.deepEqual(dimensions({ width: 1920, height: 1080 }, 480), { width: 854, height: 480 })
  assert.deepEqual(dimensions({ width: 481, height: 319 }, 720), { width: 480, height: 318 })
  assert.deepEqual(dimensions({ width: 1440, height: 1080 }, 0), { width: 1440, height: 1080 })
  assert.equal(timecode(0), '00:00')
  assert.equal(timecode(3661.995), '1:01:01')
})

test('presets respect existing bitrate, pixel count, frame rate and codec', () => {
  const src = { width: 1920, height: 1080, videoRate: 12_000_000, fps: 60 }
  const rate = (quality, fps = 0, codec = 'avc') => videoRate(src, src, quality, fps, codec)
  assert.ok(rate('high') > rate('normal') && rate('normal') > rate('small'))
  assert.ok(rate('normal', 24) < rate('normal', 60))
  assert.ok(rate('normal', 30, 'vp9') < rate('normal', 30, 'avc'))
  assert.ok(videoRate({ ...src, videoRate: 400000 }, src, 'normal') < 400)
  assert.ok(videoRate(src, dimensions(src, 360), 'high') < rate('normal'))
})

test('late video and archive header patches leave previously emitted blocks intact', async () => {
  const size = 1024 * 1024
  const pages = new Pages(3 * size)
  const data = new Uint8Array(2 * size + 3).fill(17)
  pages.write(0, data)
  pages.write(size - 2, new Uint8Array([81, 82, 83, 84]))
  pages.write(0, new Uint8Array([31, 32]))
  pages.resize(size + 3)
  pages.resize(size + 18)
  data.set([81, 82, 83, 84], size - 2)
  data.set([31, 32])
  data.fill(0, size + 3)
  const result = pages.blob('video/mp4')
  assert.equal(result.type, 'video/mp4')
  assert.deepEqual(await result.bytes(), data.subarray(0, size + 18))
})

test('the Star invitation directly precedes the privacy note and goes to the project', () => {
  for (const path of ['index.html', 'Web-Zip.html']) {
    const html = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
    const match = html.match(/<a class="star-link" href="([^"]+)"[^>]+>([\s\S]*?)<\/a>\s*<\/div>\s*<p class="privacy">/)
    assert.ok(match)
    assert.equal(match[1], 'https://github.com/Watertube-bilibili/Web-Zip')
    assert.equal(match[2].replace(/<[^>]*>/g, '').trim(), '如果 Web Zip 帮到了你，欢迎在 GitHub 点一颗 Star。')
    assert.ok(match[2].includes('<svg'))
  }
})

test('normalize WebKit unspecified color fields without changing valid values or original bytes', () => {
  const description = new Uint8Array([1, 2, 3]).buffer
  const colorSpace = Object.freeze({ primaries: 'unspecified', transfer: 'unspecified', matrix: 'bt709', fullRange: false })
  const meta = Object.freeze({ decoderConfig: Object.freeze({ codec: 'avc1.42401f', description, colorSpace }) })
  const fixed = videoMetadata(meta)
  assert.deepEqual(fixed.decoderConfig.colorSpace, { primaries: null, transfer: null, matrix: 'bt709', fullRange: false })
  assert.equal(fixed.decoderConfig.description, description)
  assert.equal(meta.decoderConfig.colorSpace.primaries, 'unspecified')
  assert.equal(videoMetadata(fixed), fixed)
  assert.equal(videoMetadata(undefined), undefined)
})

test('the VPx rate workaround is scoped to the tested Linux WebKit build', () => {
  const nav = { vendor: 'Apple Computer, Inc.', platform: 'Linux x86_64', userAgent: 'Version/26.5 Safari/605.1.15' }
  assert.ok(affectedBackend(nav))
  for (const change of [{ vendor: 'Google Inc.' }, { platform: 'MacIntel' }, { platform: 'iPhone' },
    { userAgent: 'Version/27.0 Safari/605.1.15' }]) assert.ok(!affectedBackend({ ...nav, ...change }))
  const cfg = Object.freeze({ codec: 'vp09.00.30.08', bitrate: 600000, framerate: 24 })
  assert.equal(videoConfig(cfg).bitrate, 25000)
  assert.equal(videoConfig({ ...cfg, codec: 'vp8', framerate: 15 }).bitrate, 40000)
  assert.equal(videoConfig({ ...cfg, framerate: undefined }).bitrate, 20000)
  for (const codec of ['avc1.42001f', 'av01.0.04M.08', 'hvc1.1.6.L93.B0']) {
    const other = { ...cfg, codec }
    assert.equal(videoConfig(other), other)
  }
})

test('Opus packets follow their TOC frame duration even with repeated PCM timestamps', () => {
  for (const [bytes, us] of [[[252], 20000], [[248], 20000], [[249], 40000], [[250], 40000],
    [[251, 3], 60000], [[24], 60000], [[104], 20000], [[128], 2500], [[251, 7], 0], [[], 0]]) {
    assert.equal(opusDuration(Uint8Array.from(bytes)), us)
  }
})
