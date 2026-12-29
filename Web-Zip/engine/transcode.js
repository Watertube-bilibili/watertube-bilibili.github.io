// This module is compiled into both deliverables, never fetched at runtime.
// Mediabunny handles containers and synchronization. The browser supplies the
// actual encoders and decoders through WebCodecs.
import {
  BlobSource, Input, MP4, QTFF, WEBM, MATROSKA, Output, StreamTarget, Quality,
  Mp4OutputFormat, WebMOutputFormat, Conversion, canEncodeVideo, canEncodeAudio,
} from 'mediabunny'
import { Pages } from './pages.js'
import { codecName } from './video-options.js'

const formats = [MP4, QTFF, WEBM, MATROSKA]
const open = file => new Input({ source: new BlobSource(file), formats })
const supports = promise => promise.catch(() => false)

export async function inspect(file, signal) {
  const input = open(file)
  try {
    const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()])
    if (!video) throw new Error('找不到视频画面，请选择 MP4、MOV、WebM 或 MKV 视频。')
    signal.throwIfAborted()
    const [width, height, codec, decodable, first, end, stats, audioCodec, audioInfo, audioDecode] =
      await Promise.all([
        video.getDisplayWidth(), video.getDisplayHeight(), video.getCodec(), supports(video.canDecode()),
        video.getFirstTimestamp(), video.getDurationFromMetadata(), video.computePacketStats(64),
        audio?.getCodec(), audio?.computePacketStats(100), audio && supports(audio.canDecode()),
      ])
    const duration = (end || await video.computeDuration()) - first
    if (!(duration > 0 && Number.isFinite(duration) && width >= 2 && height >= 2))
      throw new Error('视频时长或尺寸异常，请检查原文件。')
    // A platform may support playback in <video> without granting access to
    // the same codecs via WebCodecs. Keep the preview available in that case.
    const unavailable = !globalThis.VideoEncoder ? '此浏览器没有提供视频编码器，请使用支持 WebCodecs 的新版浏览器。'
      : !decodable ? '此浏览器无法转码' + (codec ? ' ' + (codecName[codec] || codec.toUpperCase()) : '此视频') + '，请换一种格式或浏览器。' : ''
    signal.throwIfAborted()
    const audioRate = Number.isFinite(audioInfo?.averageBitrate) ? Math.round(audioInfo.averageBitrate) : audio ? 128000 : 0
    const videoRate = Math.max(64000, file.size * 8 / duration - audioRate)
    const fps = Number.isFinite(stats.averagePacketRate) ? Math.round(stats.averagePacketRate * 100) / 100 : 0
    const channels = audio ? Math.min(2, await audio.getNumberOfChannels()) : 0
    const audioOptions = {}
    if (audio) {
      await Promise.all(['aac', 'opus'].map(async codec => {
        if (audioCodec === codec) audioOptions[codec] = { codec, rate: audioRate, copy: true }
        else if (audioDecode && await supports(canEncodeAudio(codec, {
          numberOfChannels: channels, sampleRate: 48000, quality: new Quality({ bitrate: 128000 }),
        }))) audioOptions[codec] = { codec, rate: 128000, channels }
      }))
    }
    signal.throwIfAborted()
    return { width, height, codec, fps, duration, videoRate, hasAudio: !!audio, audioOptions, unavailable }
  } catch (error) {
    signal.throwIfAborted()
    if (/[\u4e00-\u9fff]/.test(error.message)) throw error
    throw new Error('无法读取视频，请选择完整的 MP4、MOV、WebM 或 MKV 文件。')
  } finally { input.dispose() }
}

export async function choices(meta, size, fps) {
  if (meta.unavailable) return []
  const list = await Promise.all(['avc','vp9','hevc','vp8','av1'].map(async codec => {
    const mp4 = codec === 'avc' || codec === 'hevc'
    const format = mp4 ? 'mp4' : 'webm'
    const audio = meta.audioOptions[mp4 ? 'aac' : 'opus']
    const supported = await supports(canEncodeVideo(codec, {
      ...size, frameRate: fps || meta.fps || 30, quality: new Quality({ bitrate: 1500000 }),
    }))
    return supported ? { codec, format, audio, label: (mp4 ? 'MP4' : 'WebM') + ' · ' + codecName[codec] } : null
  }))
  return list.filter(Boolean)
}

export async function convert(file, opt, signal, progress) {
  const input = open(file)
  const mp4 = opt.choice.format === 'mp4'
  const pages = new Pages(1024 ** 3)
  const target = new StreamTarget(new WritableStream({
    write({ position, data }) {
      signal.throwIfAborted()
      pages.write(position, data)
    },
  }), { chunked: true, chunkSize: 1024 ** 2 })
  const format = mp4 ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat()
  const output = new Output({ format, target })
  const a = opt.choice.audio
  let task
  const cancel = () => { if (task?.state === 'executing') task.cancel().catch(() => {}) }
  try {
    signal.throwIfAborted()
    if (!opt.mute && !a) throw new Error('无法保留音轨。请更换输出格式，或主动选择移除声音。')
    const audio = opt.mute ? { discard: true } : a.copy ? { codec: a.codec } : {
      codec: a.codec, numberOfChannels: a.channels, sampleRate: 48000, quality: new Quality({ bitrate: a.rate }),
    }
    task = await Conversion.init({
      input, output, tracks: 'primary', tags: {}, showWarnings: false,
      video: {
        ...opt.size, fit: 'fill', codec: opt.choice.codec, quality: new Quality({ bitrate: opt.kbps * 1000 }),
        forceTranscode: true, frameRate: opt.fps || undefined,
        allowTransformationMetadata: false, keyFrameInterval: 2,
      },
      audio,
    })
    if (!task.isValid || !task.utilizedTracks.some(t => t.isVideoTrack()))
      throw new Error('该设备无法按当前设置编码，请降低分辨率、码率或更换格式。')
    if (!opt.mute && !task.utilizedTracks.some(t => t.isAudioTrack()))
      throw new Error('无法保留原声。请更换输出格式，或手动选择移除声音。')
    task.onProgress = progress
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    await task.execute()
    signal.throwIfAborted()
    if (!pages.length) throw new Error('没有生成有效的视频。')
    return pages.blob(format.mimeType)
  } catch (error) {
    signal.throwIfAborted()
    if (/[\u4e00-\u9fff]/.test(error.message)) throw error
    throw new Error('编码中断。请降低分辨率或更换输出格式，转码时请保持页面在前台。')
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
    input.dispose()
  }
}
