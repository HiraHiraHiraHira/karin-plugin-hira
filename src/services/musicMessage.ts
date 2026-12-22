import type { Message } from 'node-karin'
import { logger, segment } from 'node-karin'

import { Config } from '@/config'
import { formatArtists } from '@/music/providers/helpers'
import { musicSourceLabel, type MusicItem, type MusicPlayable, type MusicSource } from '@/music/types'
import { buildMusicListCardHtml, logCardRenderFailure, renderCardImage } from '@/services/cardRender'
import { sendWithMediaRetry } from '@/services/mediaRetry'
import { nativeMusicCard, sendMusicCard } from '@/services/musicCard'

import type { ReplyHelperOptions } from './message'

type ReplyPayload = Parameters<Message['reply']>[0]
type ReplyTextFn = (e: Message, text: string, options?: ReplyHelperOptions) => Promise<void>

/**
 * 出站本地音频要带 scheme：Milky 协议端（Yogurt）会拿裸路径去解 URI，
 * 直接抛 `Unsupported URI scheme: /app/...mp3`。NapCat 也能吃 file://，
 * 所以统一补前缀，不按协议分叉。
 */
const toRecordFile = (file: string) => {
  if (!file) return file
  if (/^(?:https?:\/\/|file:\/\/|base64:)/i.test(file)) return file
  return `file://${file.replace(/\\/g, '/')}`
}

export { nativeMusicCard }

export const replyMusicPlayable = sendMusicCard

const untrustedVoiceFallbackText = (playable: MusicPlayable) => {
  const artists = formatArtists(playable.item.artists)
  return `${playable.item.title} - ${artists}\n${playable.item.pageUrl}`
}

export const replyVoiceFileOrAudio = async (e: Message, playable: MusicPlayable, voiceFile?: string) => {
  // 来自不受信任卡片的地址必须经本地安全下载转码，不允许在本地文件缺失或发送失败时直接交给协议端拉取原始 URL 或透传给第三方卡片通道（防 SSRF）。
  if (playable.validatePublic && !voiceFile) {
    await e.reply(untrustedVoiceFallbackText(playable) as ReplyPayload)
    return undefined
  }
  try {
    const result = await e.reply(segment.record(toRecordFile(voiceFile || playable.audioUrl)) as ReplyPayload)
    return result?.messageId
  } catch (error) {
    logger.warn(`[Hira-语音] 发送语音失败，尝试降级：${error instanceof Error ? error.message : String(error)}`)
    if (playable.validatePublic) {
      await e.reply(untrustedVoiceFallbackText(playable) as ReplyPayload)
      return undefined
    }
    if (voiceFile && voiceFile !== playable.audioUrl) {
      try {
        const result = await e.reply(segment.record(toRecordFile(playable.audioUrl)) as ReplyPayload)
        return result?.messageId
      } catch (fallbackError) {
        logger.warn(`[Hira-语音] 直链语音兜底失败，退回音乐卡片：${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`)
      }
    }
    await sendMusicCard(e, playable)
    return undefined
  }
}

export const createReplyMusicList = (replyText: ReplyTextFn) => async (
  e: Message,
  items: MusicItem[],
  page: number,
  options?: {
    startIndex?: number
    keyword?: string
    source?: MusicSource
    ttlSeconds?: number
  }
) => {
  if (items.length === 0) {
    await replyText(e, '没有搜到相关歌曲')
    return undefined
  }

  const startIndex = Math.max(1, Math.floor(options?.startIndex ?? 1))
  const rows = items.map((item, offset) => {
    const duration = item.durationSeconds
      ? `${String(Math.floor(item.durationSeconds / 60)).padStart(2, '0')}:${String(item.durationSeconds % 60).padStart(2, '0')}`
      : ''
    return {
      index: startIndex + offset,
      title: item.title,
      artists: formatArtists(item.artists),
      duration,
      coverUrl: item.coverUrl,
      album: item.album,
      source: musicSourceLabel(item.source)
    }
  })

  const extractMessageId = (result: unknown) => {
    if (typeof result !== 'object' || result === null || !('messageId' in result)) return undefined
    const messageId: unknown = result.messageId
    return typeof messageId === 'string' && messageId ? messageId : undefined
  }

  try {
    const images = await renderCardImage({
      name: 'music-list',
      html: buildMusicListCardHtml(rows, page, startIndex, {
        keyword: options?.keyword,
        source: musicSourceLabel(options?.source ?? items[0]?.source),
        coverUrl: items.find(item => item.coverUrl)?.coverUrl,
        ttlSeconds: options?.ttlSeconds ?? Config.music.sessionTtlSeconds
      }),
      width: 920
    })
    const result = await sendWithMediaRetry(payload => e.reply(payload as ReplyPayload), images)
    return extractMessageId(result)
  } catch (error) {
    logCardRenderFailure('music-list', error)
    const lines = rows.map(row => `${row.index}. ${row.title} - ${row.artists}${row.duration ? ` ${row.duration}` : ''}`)
    const result = await e.reply([`---点歌列表[第${page}页]---`, ...lines, '----------------', '发送序号点歌，发送 #下一页 查看更多。'].join('\n') as ReplyPayload)
    return extractMessageId(result)
  }
}
