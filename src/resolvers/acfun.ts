import { fetchResolverText } from '@/services/resolverHttp'

import type { ResolvedPost, ResolverFailure, ResolverResult, RichContentBlock } from './types'
import { asRecord, firstInt, firstString, resolverFailure, type JsonRecord } from './utils'

/**
 * AcFun 原生解析：R utils/acfun.js 的 parseUrl。
 * 稿件页带 `?quickViewId=videoInfo_new&ajaxpipe=1` 会返回包含
 * `window.pageInfo = window.videoInfo = {...}` 的片段，其中已有 ac 号、标题、作者、
 * 简介和播放信息，无需登录；下载/合并由发送侧负责，这里只登记直链。
 */

/** `ac12345` / `https://www.acfun.cn/v/ac12345` / `?ac=12345` 都归一成数字稿件号。 */
export const extractAcfunId = (url: string) => (
  url.match(/\/v\/ac(\d+)/i)?.[1]
  || url.match(/[?&]ac=(\d+)/i)?.[1]
  || url.match(/\bac(\d{4,})\b/i)?.[1]
)

/** 页面脚本里的 JSON 带双重转义，先还原 `\\\\"` 再还原 `\\"`，顺序反过来会破坏内容。 */
export const extractAcfunVideoInfo = (text: string): JsonRecord | undefined => {
  const marker = 'window.pageInfo = window.videoInfo ='
  const start = text.indexOf(marker)
  if (start < 0) return undefined
  const tail = text.slice(start + marker.length)
  const end = tail.indexOf('</script>')
  const raw = (end >= 0 ? tail.slice(0, end) : tail).trim()
  if (!raw) return undefined

  const unescapedOnce = (value: string) => value.replace(/\\\\"/g, '\\"').replace(/\\"/g, '"')

  let candidate = raw
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return asRecord(JSON.parse(candidate))
    } catch {
      const next = unescapedOnce(candidate)
      if (next === candidate) return undefined
      candidate = next
    }
  }
  return undefined
}

const representationUrls = (info: JsonRecord) => {
  const current = asRecord(info.currentVideoInfo)
  const ksPlayRaw = firstString(current?.ksPlayJson)
  if (!ksPlayRaw) return []

  try {
    const ksPlay = asRecord(JSON.parse(ksPlayRaw))
    const sets = Array.isArray(ksPlay?.adaptationSet) ? ksPlay.adaptationSet : []
    return sets.flatMap((set: unknown) => {
      const representations = asRecord(set)?.representation
      const list = Array.isArray(representations) ? representations : []
      return list.map(item => firstString(asRecord(item)?.url)).filter(Boolean)
    })
  } catch {
    return []
  }
}

/**
 * 只登记可直接下载发送的 mp4 直链。
 * AcFun 的 ksPlayJson representation 一律是 m3u8（HLS 分片清单），发送侧没有 HLS 合并能力，
 * 把 playlist 当媒体下载只会发出不可播放的"视频"（评审 B2）。仅有 m3u8 时不给 videos，由文案提示。
 */
const streamUrls = (info: JsonRecord) => {
  const current = asRecord(info.currentVideoInfo)
  const streams = Array.isArray(current?.streams) ? current.streams : []
  const mp4: string[] = []
  for (const stream of streams) {
    const playUrls = asRecord(stream)?.playUrls
    const list = Array.isArray(playUrls) ? playUrls : []
    for (const play of list) {
      const url = firstString(asRecord(play)?.url, asRecord(play)?.playUrl)
      if (url && /\.mp4(?:$|[?#])/i.test(url)) mp4.push(url)
    }
  }
  return mp4
}

const failure = (reason: string): ResolverFailure => resolverFailure('general', 'AcFun', reason)

export const normalizeAcfunVideo = (url: string, info: unknown): ResolvedPost | ResolverFailure => {
  const video = asRecord(info)
  if (!video) return failure('AcFun 页面没有 videoInfo 数据')

  const id = firstString(video.dougaId)
  const title = firstString(video.title) || (id ? `ac${id}` : 'AcFun 视频')
  const author = asRecord(video.user)
  const currentVideoInfo = asRecord(video.currentVideoInfo)
  const cover = firstString(
    video.cover,
    video.coverUrl,
    video.cover_url,
    video.image,
    currentVideoInfo?.cover,
    currentVideoInfo?.coverUrl
  )

  const stats = [
    ['播放', firstInt(video.viewCount, video.views)],
    ['点赞', firstInt(video.likeCount, video.likes)],
    ['弹幕', firstInt(video.danmakuCount, video.danmakuCountShow)],
    ['评论', firstInt(video.commentCount, video.comments)],
    ['收藏', firstInt(video.stowCount, video.collectCount)]
  ].filter((entry): entry is [string, number] => entry[1] !== undefined)

  const videos = streamUrls(video)
  const hlsOnly = videos.length === 0 && representationUrls(video).length > 0
  const videoDescription = firstString(video.description)
  const description = [
    videoDescription,
    stats.length > 0 ? stats.map(([label, value]) => `${label} ${value}`).join(' · ') : '',
    hlsOnly ? 'AcFun 仅返回 m3u8 播放列表，暂不支持发送内嵌视频，可点击原链接观看。' : ''
  ].filter(Boolean).join('\n')

  const contentBlocks: RichContentBlock[] = [
    { type: 'text', text: id ? `ac${id} ${title}` : title },
    ...(cover ? [{ type: 'image' as const, url: cover }] : [])
  ]
  if (videoDescription) contentBlocks.push({ type: 'text', text: videoDescription })

  const createdAt = firstInt(video.createTime, video.createTimeMillis)
  const pageUrl = id ? `https://www.acfun.cn/v/ac${id}` : url

  return {
    platform: 'general',
    displayName: 'AcFun',
    title,
    description,
    author: firstString(author?.name),
    pageUrl,
    videos: videos.map(videoUrl => ({ url: videoUrl })),
    images: cover ? [cover] : [],
    extras: {
      coverUrl: cover,
      authorAvatar: firstString(author?.avatar, author?.avatarUrl),
      contentBlocks,
      tags: ['AcFun'],
      ...(createdAt ? { createdAt } : {})
    }
  }
}

export const resolveAcfun = async (url: string): Promise<ResolverResult> => {
  const id = extractAcfunId(url)
  if (!id) return failure('无法识别 AcFun 稿件号')

  try {
    const html = await fetchResolverText(`https://www.acfun.cn/v/ac${id}?quickViewId=videoInfo_new&ajaxpipe=1`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Referer: `https://www.acfun.cn/v/ac${id}`
      }
    })
    const info = extractAcfunVideoInfo(html)
    if (!info) return failure('AcFun 页面未找到 videoInfo')
    return normalizeAcfunVideo(url, info)
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error))
  }
}
