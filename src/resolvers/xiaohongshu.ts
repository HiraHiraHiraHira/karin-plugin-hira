import { fetchResolverText, resolveResolverRedirectUrl } from '@/services/resolverHttp'

import { dedupeImageUrls, selectBestImageUrl } from './media'
import { logResolverStage } from './resolverLog'
import type { ResolvedPost, ResolverFailure, ResolverResult, RichContentBlock } from './types'
import { hostnameOf } from './url'
import {
  asRecord,
  matchesHost,
  pushUnique,
  replaceUndefinedJsonValues,
  resolverFailure,
  type JsonRecord
} from './utils'

const failure = (reason: string): ResolverFailure => resolverFailure('xiaohongshu', '小红书', reason)

const xhsShortHosts = ['xhslink.com', 'xhslink.cn'] as const

const pushUniqueMany = (items: string[], value: unknown) => {
  if (Array.isArray(value)) {
    for (const item of value) pushUnique(items, item)
    return
  }
  pushUnique(items, value)
}

const compactString = (value: unknown) => typeof value === 'string' ? value.trim() : ''

const bestImageUrl = (image: JsonRecord) => selectBestImageUrl([
  compactString(image.urlDefault),
  compactString(image.url),
  compactString(image.urlPre)
])

const xiaohongshuTags = (note: JsonRecord) => {
  const tags: string[] = []
  for (const tag of Array.isArray(note.tagList) ? note.tagList : []) {
    const record = asRecord(tag)
    const value = compactString(record?.name || record?.tagName)
    if (value && !tags.includes(value)) tags.push(value)
  }
  return tags
}

export const extractXiaohongshuNoteId = (url: string) => {
  try {
    const parsed = new URL(url)
    return parsed.pathname.match(/\/(?:explore|discovery\/item)\/([^/?]+)/)?.[1]
  } catch {
    return undefined
  }
}

const looksLikeNote = (value: unknown) => {
  const note = asRecord(value)
  if (!note) return false
  return Boolean(note.title || note.desc || note.imageList || note.video)
}

const selectFromNoteDetailMap = (value: unknown, noteId?: string) => {
  const noteDetailMap = asRecord(value)
  if (!noteDetailMap) return undefined

  const detail = noteId ? asRecord(noteDetailMap[noteId]) : undefined
  const firstDetail = detail ?? asRecord(Object.values(noteDetailMap)[0])
  return asRecord(firstDetail?.note) ?? firstDetail
}

const selectNote = (payload: unknown, noteId?: string) => {
  const root = asRecord(payload)
  const noteContainer = asRecord(root?.note)
  const stateNote = asRecord(asRecord(root?.state)?.note)

  return selectFromNoteDetailMap(root?.noteDetailMap, noteId)
    ?? selectFromNoteDetailMap(stateNote?.noteDetailMap, noteId)
    ?? selectFromNoteDetailMap(noteContainer?.noteDetailMap, noteId)
    ?? (looksLikeNote(noteContainer) ? noteContainer : undefined)
}

export const normalizeXiaohongshuNote = (pageUrl: string, payload: unknown): ResolvedPost | ResolverFailure => {
  const note = selectNote(payload, extractXiaohongshuNoteId(pageUrl))
  if (!note) return failure('小红书页面数据异常')

  const rawImages: string[] = []
  const videos: string[] = []

  for (const image of Array.isArray(note.imageList) ? note.imageList : []) {
    const imageObject = asRecord(image)
    if (imageObject) pushUnique(rawImages, bestImageUrl(imageObject))
  }
  const images = dedupeImageUrls(rawImages)

  const stream = asRecord(asRecord(asRecord(note.video)?.media)?.stream)
  for (const codecList of [stream?.h264, stream?.h265]) {
    for (const item of Array.isArray(codecList) ? codecList : []) {
      const record = asRecord(item)
      if (!record) continue
      pushUniqueMany(videos, record.backupUrls)
      pushUniqueMany(videos, record.backupUrl)
      pushUnique(videos, record.masterUrl)
    }
  }

  if (images.length === 0 && videos.length === 0) return failure('未找到小红书媒体资源')

  const videoLike = compactString(note.type).toLowerCase() === 'video' || Boolean(note.video)
  const videoFallback = videoLike && videos.length === 0 && images.length > 0
    ? '视频资源暂不可用，已降级为封面和原链接。'
    : ''
  const description = [String(note.desc || ''), videoFallback].filter(Boolean).join('\n')
  const contentBlocks: RichContentBlock[] = [
    description.trim() ? { type: 'text', text: description } : undefined,
    ...images.map(url => ({ type: 'image' as const, url }))
  ].filter((block): block is RichContentBlock => Boolean(block))
  const tags = xiaohongshuTags(note)
  const user = asRecord(note.user)
  const authorAvatar = compactString(user?.avatar || user?.image || user?.imageUrl)
  const createdAt = typeof note.time === 'string' || typeof note.time === 'number'
    ? note.time
    : (typeof note.createTime === 'string' || typeof note.createTime === 'number' ? note.createTime : undefined)

  return {
    platform: 'xiaohongshu',
    displayName: '小红书笔记',
    title: String(note.title || '小红书笔记'),
    description,
    author: compactString(user?.nickname) || undefined,
    pageUrl,
    videos: videos.map(url => ({ url })),
    images,
    extras: {
      coverUrl: images[0],
      contentBlocks,
      tags,
      authorAvatar: authorAvatar || undefined,
      createdAt
    }
  }
}

const parseEmbeddedJson = (html: string) => {
  const patterns = [
    /<script[^>]+id="__INITIAL_STATE__"[^>]*>([\s\S]*?)<\/script>/i,
    /window\.__INITIAL_STATE__\s*=\s*({[\s\S]*?})<\/script>/i
  ]

  for (const pattern of patterns) {
    const raw = html.match(pattern)?.[1]?.trim()
    if (!raw) continue

    try {
      return JSON.parse(replaceUndefinedJsonValues(raw))
    } catch {
      continue
    }
  }

  return undefined
}

const expandShortUrl = async (url: string) => {
  if (!matchesHost(hostnameOf(url), xhsShortHosts)) return url
  return resolveResolverRedirectUrl(url)
}

export const resolveXiaohongshu = async (url: string, cookie = ''): Promise<ResolverResult> => {
  logResolverStage({ platform: 'xiaohongshu', stage: 'cookie', ok: Boolean(cookie), cookie })
  if (!cookie) return failure('需要在 resolver.yaml 配置 xiaohongshu Cookie')

  const isShortLink = matchesHost(hostnameOf(url), xhsShortHosts)
  let finalUrl = url
  try {
    finalUrl = await expandShortUrl(url)
    logResolverStage({ platform: 'xiaohongshu', stage: 'prepare', ok: true, url: finalUrl })
  } catch {
    logResolverStage({ platform: 'xiaohongshu', stage: 'prepare', ok: false, reason: 'short url expand failed', url })
    if (isShortLink) return failure('小红书短链展开失败，请稍后重试')
    finalUrl = url
  }

  if (!matchesHost(hostnameOf(finalUrl), 'xiaohongshu.com')) {
    logResolverStage({ platform: 'xiaohongshu', stage: 'match', ok: false, reason: 'unexpected redirect host', url: finalUrl })
    return failure('小红书短链跳转到了非小红书域名')
  }

  if (!extractXiaohongshuNoteId(finalUrl)) {
    logResolverStage({ platform: 'xiaohongshu', stage: 'match', ok: false, reason: 'missing note id', url: finalUrl })
    return failure('无法识别小红书笔记 ID')
  }

  let html: string
  try {
    html = await fetchResolverText(finalUrl, {
      headers: {
        Cookie: cookie,
        Referer: 'https://www.xiaohongshu.com/'
      }
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    logResolverStage({ platform: 'xiaohongshu', stage: 'api', ok: false, reason, url: finalUrl, cookie, extra: { source: 'web-html' } })
    return failure(reason)
  }

  logResolverStage({ platform: 'xiaohongshu', stage: 'api', ok: true, url: finalUrl, cookie, extra: { source: 'web-html' } })
  const state = parseEmbeddedJson(html)
  if (!state) {
    logResolverStage({ platform: 'xiaohongshu', stage: 'normalize', ok: false, reason: 'embedded state missing', url: finalUrl })
    return failure('小红书页面数据异常')
  }

  const result = normalizeXiaohongshuNote(finalUrl, state)
  logResolverStage({
    platform: 'xiaohongshu',
    stage: 'normalize',
    ok: !('ok' in result),
    reason: 'ok' in result ? result.reason : undefined,
    url: finalUrl
  })
  return result
}
