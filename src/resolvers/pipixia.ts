import { fetchResolverText, resolveResolverRedirectUrl } from '@/services/resolverHttp'

import type { ResolvedPost, ResolverFailure, ResolverResult, RichCommentBlock, RichContentBlock } from './types'
import { asRecord, firstInt, firstString, resolverFailure, type JsonRecord } from './utils'

/**
 * 皮皮虾原生解析：R utils/pipixia-scraper.js + tools.js 2904-2976。
 * 页面 `RENDER_DATA` 里同时有无水印视频（评论 item 的 video_high）、作者、互动数据和评论，
 * 拿不到或无视频时由调用方降级到第三方通用接口。
 */

const urlListFirst = (value: unknown) => {
  const rawList = asRecord(value)?.url_list
  const list = Array.isArray(rawList) ? rawList : []
  return firstString(asRecord(list[0])?.url)
}

export const extractPipixiaItemId = (url: string) => url.match(/item\/(\d+)/)?.[1]

export const extractPipixiaRenderData = (html: string): JsonRecord | undefined => {
  const match = html.match(/<script id="RENDER_DATA" type="application\/json">([\s\S]+?)<\/script>/)
  if (!match?.[1]) return undefined
  try {
    return asRecord(JSON.parse(decodeURIComponent(match[1])))
  } catch {
    return undefined
  }
}

const formatCommentTime = (seconds: unknown) => {
  const value = firstInt(seconds)
  if (value === undefined) return undefined
  const date = new Date(value * 1000)
  if (Number.isNaN(date.getTime())) return undefined
  return date.toLocaleString('zh-CN')
}

const commentBlocksFrom = (cells: unknown): RichCommentBlock[] => {
  const list = Array.isArray(cells) ? cells : []
  return list.flatMap(cell => {
    const comment = asRecord(asRecord(cell)?.comment_info)
    const text = firstString(comment?.text)
    if (!comment || !text) return []
    const user = asRecord(comment.user)

    const block: RichCommentBlock = {
      author: firstString(user?.name, user?.nickname) || '匿名用户',
      text,
      images: []
    }
    const likeCount = firstInt(comment.digg_count)
    if (likeCount !== undefined) block.likeCount = likeCount
    const replyCount = firstInt(comment.reply_count)
    if (replyCount !== undefined) block.replyCount = replyCount
    const time = formatCommentTime(comment.create_time)
    if (time) block.time = time
    return [block]
  })
}

/** 评论 item 的 video_high 才是无水印源；主 item 的 origin_video_download/video_download 是带水印降级。 */
const watermarkFreeVideo = (cells: unknown, item: JsonRecord) => {
  const list = Array.isArray(cells) ? cells : []
  for (const cell of list) {
    const video = asRecord(asRecord(asRecord(asRecord(cell)?.comment_info)?.item)?.video)
    const url = urlListFirst(video?.video_high)
    if (url) return url
  }
  const itemVideo = asRecord(item.video)
  return firstString(
    urlListFirst(itemVideo?.origin_video_download),
    urlListFirst(itemVideo?.video_download)
  )
}

const failure = (reason: string): ResolverFailure => resolverFailure('general', '皮皮虾', reason)

export const normalizePipixiaRenderData = (pageUrl: string, data: unknown): ResolvedPost | ResolverFailure => {
  const root = asRecord(data)
  const item = asRecord(asRecord(root?.ppxItemDetail)?.item)
  if (!item) return failure('皮皮虾页面缺少 item 数据')

  const cells = asRecord(root?.ppxCellComment)?.cell_comments
  const videoUrl = watermarkFreeVideo(cells, item)
  if (!videoUrl) return failure('皮皮虾页面没有可用的视频直链')

  const author = asRecord(item.author)
  const share = asRecord(item.share)
  const inviter = firstString(asRecord(asRecord(root?.ppxUserDetail)?.user)?.name)
  let title = firstString(share?.title) || '皮皮虾视频'
  if (inviter && title.includes('的这个内容太有意思了')) {
    title = `这个内容太有意思了，${inviter}分享给你，快点开看看！`
  }

  const stats = asRecord(item.stats)
  const statsLine = [
    stats?.like_count !== undefined ? `👍${stats.like_count}` : '',
    stats?.comment_count !== undefined ? `💬${stats.comment_count}` : '',
    stats?.share_count !== undefined ? `🔄${stats.share_count}` : '',
    stats?.play_count !== undefined ? `👁️${stats.play_count}` : ''
  ].filter(Boolean).join(' ')

  const cover = urlListFirst(item.cover)
  const description = [
    inviter ? `分享人：${inviter}` : '',
    statsLine ? `📊 数据：${statsLine}` : ''
  ].filter(Boolean).join('\n')

  const contentBlocks: RichContentBlock[] = []
  if (cover) contentBlocks.push({ type: 'image', url: cover })
  if (statsLine) contentBlocks.push({ type: 'text', text: `📊 数据：${statsLine}` })

  return {
    platform: 'general',
    displayName: '皮皮虾',
    title,
    description,
    author: firstString(author?.name),
    pageUrl,
    videos: [{ url: videoUrl }],
    images: cover ? [cover] : [],
    extras: {
      coverUrl: cover,
      authorAvatar: urlListFirst(author?.avatar),
      contentBlocks,
      commentBlocks: commentBlocksFrom(cells)
    }
  }
}

export const resolvePipixia = async (url: string): Promise<ResolverResult> => {
  try {
    const finalUrl = url.includes('/s/') ? await resolveResolverRedirectUrl(url) : url
    const itemId = extractPipixiaItemId(finalUrl)
    if (!itemId) return failure('无法从皮皮虾链接中提取 item_id')

    const html = await fetchResolverText(`https://h5.pipix.com/item/${itemId}`, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
      }
    })
    const data = extractPipixiaRenderData(html)
    if (!data) return failure('皮皮虾页面未找到 RENDER_DATA')
    return normalizePipixiaRenderData(url, data)
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error))
  }
}
