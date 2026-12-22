import { fetchResolverJson, fetchResolverText } from '@/services/resolverHttp'

import { resolveByGeneralApis } from './general'
import { dedupeRichContentBlocks } from './media'
import type { ResolvedPost, ResolverFailure, ResolverResult, RichCommentBlock, RichContentBlock } from './types'
import type { ShareCardMeta } from './url'
import {
  asRecord,
  decodeHtmlEntities,
  firstInt as firstNumber,
  firstString,
  pushUnique,
  recordList,
  resolverFailure
} from './utils'

const imgTagRegExp = /<img\b[^>]*src=["']([^"']+)["'][^>]*>/gi

const stripHtml = (html: string) => decodeHtmlEntities(
  html
    .replace(imgTagRegExp, '')
    .replace(/<[^>]+>/g, '')
).replace(/\s+/g, ' ').trim()

const imagesFromHtml = (html: string) => [...html.matchAll(imgTagRegExp)].map(match => match[1])

const htmlContentBlocks = (html: string): RichContentBlock[] => {
  const blocks: RichContentBlock[] = []
  let cursor = 0
  for (const match of html.matchAll(imgTagRegExp)) {
    const index = match.index ?? cursor
    const text = stripHtml(html.slice(cursor, index))
    if (text) blocks.push({ type: 'text', text })
    if (match[1]) blocks.push({ type: 'image', url: match[1] })
    cursor = index + match[0].length
  }
  const rest = stripHtml(html.slice(cursor))
  if (rest) blocks.push({ type: 'text', text: rest })
  return blocks
}

const dedupeContentBlocks = (blocks: RichContentBlock[]) => dedupeRichContentBlocks(blocks, { filterLowQuality: false })

const appendImageBlocks = (blocks: RichContentBlock[], images: unknown[]) => {
  const known = new Set(blocks.filter(block => block.type === 'image').map(block => block.url))
  for (const image of images) {
    const url = firstString(image)
    if (url && !known.has(url)) {
      blocks.push({ type: 'image', url })
      known.add(url)
    }
  }
  return blocks
}

const postAuthorName = (post: Record<string, any> | undefined) => firstString(
  post?.author?.name,
  post?.author?.nickname,
  post?.author?.user_name,
  post?.user?.name,
  post?.user?.nickname,
  post?.user_name,
  post?.username,
  post?.name
) || '匿名用户'

const postFloor = (post: Record<string, any> | undefined) => firstNumber(
  post?.floor,
  post?.floor_no,
  post?.floorNum,
  post?.floor_num,
  post?.post_no,
  post?.postNo,
  post?.index
)

const postLocation = (post: Record<string, any> | undefined) => firstString(
  post?.location,
  post?.ip_location,
  post?.ipLocation,
  post?.ip
)

const postTime = (post: Record<string, any> | undefined) => firstString(
  post?.time,
  post?.create_time,
  post?.created_at,
  post?.createAt,
  post?.date
)

const postReplyTo = (post: Record<string, any> | undefined) => firstString(
  post?.replyTo,
  post?.reply_to,
  post?.quote_user_name,
  post?.quoteUserName,
  post?.reply_user?.name,
  post?.replyUser?.name
)

const forumName = (root: Record<string, any>, top?: Record<string, any>) => firstString(
  root.forum?.name,
  root.forum_name,
  root.thread?.forum?.name,
  root.thread?.forum_name,
  top?.forum?.name,
  top?.forum_name
)

/** 贴吧接口没有统一的点赞/回复字段名，按已知别名逐个探测；缺失就不填，避免渲染成 0。 */
const postLikeCount = (post: Record<string, any> | undefined) => firstNumber(
  post?.like_count,
  post?.likeCount,
  post?.agree,
  post?.agree_num,
  post?.up,
  post?.digg_count
)

const postReplyCount = (post: Record<string, any> | undefined) => firstNumber(
  post?.reply_count,
  post?.replyCount,
  post?.reply_num,
  post?.comment_count
)

/** R 插件把楼主以外的楼层全部发出；这里保留上限 30 层防止长贴刷屏。 */
const MAX_TIEBA_FLOORS = 30

const postImages = (post: Record<string, any> | undefined) => {
  const images: string[] = []
  if (!post) return images
  for (const image of imagesFromHtml(firstString(post.content) || '')) pushUnique(images, image)
  for (const image of Array.isArray(post.images) ? post.images : []) pushUnique(images, image)
  for (const image of Array.isArray(post.imgs) ? post.imgs : []) pushUnique(images, image)
  return images
}

const contentItemImage = (item: Record<string, any>) => firstString(
  item.cdn_src,
  item.src,
  item.url,
  item.image,
  item.origin_src,
  item.originSrc
)

const contentItemVideo = (item: Record<string, any>) => firstString(item.link, item.video, item.video_url, item.videoUrl)

const failure = (reason: string): ResolverFailure => resolverFailure('tieba', '贴吧', reason)

export const normalizeTiebaPost = (url: string, payload: unknown): ResolvedPost | ResolverFailure => {
  const rootObject = asRecord(payload)
  const threadObject = asRecord(rootObject?.thread)
  if (!rootObject || !threadObject) return failure('贴吧接口返回异常')

  const threadContent = firstString(threadObject.content) || ''
  const threadImages = Array.isArray(threadObject.images) ? threadObject.images.map(item => firstString(item)).filter((item): item is string => Boolean(item)) : []
  const posts = recordList(rootObject.posts)

  const images = [
    ...imagesFromHtml(threadContent),
    ...threadImages,
    ...posts.flatMap(post => postImages(post))
  ].filter(Boolean)

  const floors = posts.slice(0, MAX_TIEBA_FLOORS)
  // 摘要只列前 10 层，完整楼层由 commentBlocks 交给发送侧逐条转发（R 插件同样不把楼层写进正文）。
  const comments = floors.slice(0, 10).map(post => {
    const author = postAuthorName(post)
    const text = stripHtml(firstString(post.content) || '')
    return text ? `${author}：${text}` : ''
  }).filter(Boolean)
  const contentBlocks = dedupeContentBlocks(appendImageBlocks(htmlContentBlocks(threadContent), threadImages))
  const commentBlocks: RichCommentBlock[] = floors.map(post => ({
    author: postAuthorName(post),
    replyTo: postReplyTo(post),
    floor: postFloor(post),
    location: postLocation(post),
    time: postTime(post),
    text: stripHtml(firstString(post.content) || ''),
    images: postImages(post),
    likeCount: postLikeCount(post),
    replyCount: postReplyCount(post)
  })).filter(comment => comment.text || comment.images.length > 0)
  const dedupedImages = [...new Set(images)]
  const tag = forumName(rootObject, threadObject)

  return {
    platform: 'tieba',
    displayName: '贴吧',
    title: firstString(threadObject.title) || '贴吧帖子',
    author: firstString(asRecord(threadObject.author)?.name),
    description: [
      stripHtml(threadContent),
      comments.length > 0 ? `热门回复\n${comments.join('\n')}` : ''
    ].filter(Boolean).join('\n\n'),
    pageUrl: url,
    videos: [],
    images: dedupedImages,
    extras: {
      coverUrl: dedupedImages[0],
      tags: tag ? [tag] : [],
      contentBlocks,
      commentBlocks
    }
  }
}

const extractHibiContent = (content: unknown) => {
  const texts: string[] = []
  const images: string[] = []
  const videos: string[] = []
  for (const item of recordList(content)) {
    const text = firstString(item.text)
    if (text) texts.push(text)
    pushUnique(images, contentItemImage(item))
    pushUnique(videos, contentItemVideo(item))
  }
  return { text: texts.join('\n'), images, videos }
}

export const normalizeHibiTiebaPost = (url: string, payload: unknown): ResolvedPost | ResolverFailure => {
  const rootObject = asRecord(payload)
  const posts = recordList(rootObject?.post_list)
  const top = posts[0]
  if (!rootObject || !top) return failure('贴吧接口返回异常')

  const images: string[] = []
  const videos: string[] = []
  const collectMedia = (extracted: ReturnType<typeof extractHibiContent>) => {
    for (const image of extracted.images) pushUnique(images, image)
    for (const video of extracted.videos) pushUnique(videos, video)
  }

  const normalizeBlocks = (content: unknown) => {
    const blocks: RichContentBlock[] = []
    for (const item of recordList(content)) {
      const text = firstString(item.text)
      if (text) blocks.push({ type: 'text', text })
      const image = contentItemImage(item)
      if (image) blocks.push({ type: 'image', url: image })
    }
    return dedupeContentBlocks(blocks)
  }

  const topExtracted = extractHibiContent(top.content)
  collectMedia(topExtracted)
  const floors = posts.slice(1, MAX_TIEBA_FLOORS + 1)
  const floorExtractions = floors.map(post => {
    const extracted = extractHibiContent(post.content)
    collectMedia(extracted)
    return { post, extracted }
  })

  // 摘要只列前 10 层，完整楼层由 commentBlocks 交给发送侧逐条转发。
  const comments = floorExtractions.slice(0, 10).map(entry => entry.extracted.text).filter(Boolean)
  const contentBlocks = normalizeBlocks(top.content)
  const commentBlocks: RichCommentBlock[] = floorExtractions.map(({ post, extracted }) => ({
    author: postAuthorName(post),
    replyTo: postReplyTo(post),
    floor: postFloor(post),
    location: postLocation(post),
    time: postTime(post),
    text: extracted.text,
    images: extracted.images,
    likeCount: postLikeCount(post),
    replyCount: postReplyCount(post)
  })).filter(comment => comment.text || comment.images.length > 0)
  const tag = forumName(rootObject, top)

  return {
    platform: 'tieba',
    displayName: '贴吧',
    title: firstString(top.title) || '贴吧帖子',
    author: firstString(asRecord(top.author)?.name),
    description: [
      topExtracted.text,
      comments.length > 0 ? `热门回复\n${comments.join('\n')}` : ''
    ].filter(Boolean).join('\n\n'),
    pageUrl: url,
    videos: videos.map(videoUrl => ({ url: videoUrl })),
    images,
    extras: {
      coverUrl: images[0],
      tags: tag ? [tag] : [],
      contentBlocks,
      commentBlocks
    }
  }
}

const threadIdFromUrl = (url: string) => {
  return new URL(url).pathname.match(/\/p\/([A-Za-z0-9]+)/)?.[1]
}

const tiebaApiUrls = (tid: string) => [
  `http://0d00.us.kg:8080/api/tieba/post_detail?tid=${encodeURIComponent(tid)}`,
  `https://api.obfs.dev/api/tieba/post?tid=${encodeURIComponent(tid)}`
]

const isHttpUrl = (value: string | undefined): value is string => Boolean(value && /^https?:\/\//i.test(value.trim()))

const normalizeTiebaShareCard = (url: string, shareMeta?: ShareCardMeta): ResolvedPost | undefined => {
  if (!shareMeta) return undefined
  const title = shareMeta.title || '贴吧帖子'
  const description = shareMeta.desc || ''
  const preview = isHttpUrl(shareMeta.preview) ? shareMeta.preview.trim() : undefined
  const jumpUrl = isHttpUrl(shareMeta.jumpUrl) ? shareMeta.jumpUrl.trim() : undefined
  if (!shareMeta.title && !description && !preview) return undefined

  const contentBlocks: RichContentBlock[] = [
    description ? { type: 'text', text: description } : undefined,
    preview ? { type: 'image', url: preview } : undefined
  ].filter(Boolean) as RichContentBlock[]

  return {
    platform: 'tieba',
    displayName: '贴吧',
    title,
    description,
    pageUrl: jumpUrl || url,
    videos: [],
    images: preview ? [preview] : [],
    extras: {
      coverUrl: preview,
      tags: shareMeta.tag ? [shareMeta.tag] : [],
      contentBlocks
    }
  }
}

export const resolveTieba = async (url: string, generalApis: string[], shareMeta?: ShareCardMeta): Promise<ResolverResult> => {
  const tid = threadIdFromUrl(url)
  if (tid) {
    for (const api of tiebaApiUrls(tid)) {
      try {
        const data = await fetchResolverJson(api)
        if ((data as { post_list?: unknown }).post_list) {
          const hibiResult = normalizeHibiTiebaPost(url, data)
          if (!('ok' in hibiResult)) return hibiResult
        }
        const result = normalizeTiebaPost(url, data)
        if (!('ok' in result)) return result
      } catch {
        // Try the next structured API before falling back to HTML/general parsers.
      }
    }

    try {
      const html = await fetchResolverText(url)
      const title = stripHtml(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '贴吧帖子')
      const images = imagesFromHtml(html).slice(0, 9)
      return {
        platform: 'tieba',
        displayName: '贴吧',
        title,
        pageUrl: url,
        videos: [],
        images
      }
    } catch {
      // Fall through to general APIs.
    }
  }

  const shareResult = normalizeTiebaShareCard(url, shareMeta)
  if (shareResult) return shareResult

  return resolveByGeneralApis('贴吧', url, generalApis, { platform: 'tieba', pageUrl: url })
}
