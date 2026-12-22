import type { Message } from 'node-karin'

import { Config } from '@/config'
import { replyResolvedPost } from '@/services/message'
import { isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'

import { resolveBilibili } from './bilibili'
import { resolveDouyin } from './douyin'
import { resolveGeneral } from './general'
import { resolveKuaishou } from './kuaishou'
import { matchResolver, shouldSkipForKkkCompat } from './matcher'
import { logResolverStage } from './resolverLog'
import { resolveTieba } from './tieba'
import type { ResolvedPost, ResolverResult } from './types'
import { extractFirstUrl, extractShareCardMeta } from './url'
import { resolveWeibo } from './weibo'
import { resolveXiaoheihe } from './xiaoheihe'
import { resolveXiaohongshu } from './xiaohongshu'

const RESOLVER_CACHE_TTL_MS = 3 * 60_000
const RESOLVER_CACHE_MAX = 200
const RESOLVER_COOLDOWN_MS = 15_000
const RESOLVER_COOLDOWN_MAX = 500

type CachedResolveEntry = {
  result: ResolvedPost
  expiresAt: number
}

const resolveResultCache = new Map<string, CachedResolveEntry>()
const inFlightResolves = new Map<string, Promise<ResolverResult>>()
const recentPeerUrls = new Map<string, number>()

export const resetResolverGuard = () => {
  resolveResultCache.clear()
  inFlightResolves.clear()
  recentPeerUrls.clear()
}

const getCachedResult = (cacheKey: string, now: number): ResolvedPost | undefined => {
  const entry = resolveResultCache.get(cacheKey)
  if (!entry) return undefined
  if (entry.expiresAt <= now) {
    resolveResultCache.delete(cacheKey)
    return undefined
  }
  // LRU: 刷新顺序
  resolveResultCache.delete(cacheKey)
  resolveResultCache.set(cacheKey, entry)
  return entry.result
}

const setCachedResult = (cacheKey: string, result: ResolvedPost, now: number) => {
  resolveResultCache.delete(cacheKey)
  resolveResultCache.set(cacheKey, { result, expiresAt: now + RESOLVER_CACHE_TTL_MS })
  if (resolveResultCache.size > RESOLVER_CACHE_MAX) {
    const oldestKey = resolveResultCache.keys().next().value
    if (oldestKey !== undefined) resolveResultCache.delete(oldestKey)
  }
}

const checkAndMarkCooldown = (peerKey: string, now: number) => {
  const last = recentPeerUrls.get(peerKey)
  if (last !== undefined && now - last < RESOLVER_COOLDOWN_MS) return true
  recentPeerUrls.delete(peerKey)
  recentPeerUrls.set(peerKey, now)
  if (recentPeerUrls.size > RESOLVER_COOLDOWN_MAX) {
    for (const [k, ts] of recentPeerUrls) {
      if (now - ts >= RESOLVER_COOLDOWN_MS || recentPeerUrls.size > RESOLVER_COOLDOWN_MAX) {
        recentPeerUrls.delete(k)
      }
      if (recentPeerUrls.size <= RESOLVER_COOLDOWN_MAX) break
    }
  }
  return false
}

const isSafeRemoteUrl = (value: string | undefined): value is string => Boolean(value && /^https?:\/\//i.test(value.trim()))

/**
 * 出口兜底净化：所有解析器产物均为惰性远程媒体，绝不允许将 file://、本地路径或非 HTTP(S) 伪协议带入发送/渲染链路。
 */
const sanitizeResolvedPost = (post: ResolvedPost): ResolvedPost => ({
  ...post,
  pageUrl: isSafeRemoteUrl(post.pageUrl) ? post.pageUrl.trim() : undefined,
  images: post.images.filter(isSafeRemoteUrl).map(item => item.trim()),
  videos: post.videos
    .filter(video => isSafeRemoteUrl(video.url))
    .map(video => {
      const backupUrls = video.backupUrls?.filter(isSafeRemoteUrl).map(item => item.trim())
      const audioBackupUrls = video.audioBackupUrls?.filter(isSafeRemoteUrl).map(item => item.trim())
      return {
        url: video.url.trim(),
        ...(backupUrls && backupUrls.length > 0 ? { backupUrls } : {}),
        ...(isSafeRemoteUrl(video.audioUrl) ? { audioUrl: video.audioUrl.trim() } : {}),
        ...(audioBackupUrls && audioBackupUrls.length > 0 ? { audioBackupUrls } : {})
      }
    }),
  extras: post.extras
    ? {
        ...post.extras,
        coverUrl: isSafeRemoteUrl(post.extras.coverUrl) ? post.extras.coverUrl.trim() : undefined,
        authorAvatar: isSafeRemoteUrl(post.extras.authorAvatar) ? post.extras.authorAvatar.trim() : undefined,
        contentBlocks: post.extras.contentBlocks
          ?.filter(block => block.type === 'text' || isSafeRemoteUrl(block.url))
          .map(block => block.type === 'image' ? { ...block, url: block.url.trim() } : block),
        commentBlocks: post.extras.commentBlocks?.map(comment => ({
          ...comment,
          images: comment.images.filter(isSafeRemoteUrl).map(item => item.trim())
        }))
      }
    : undefined
})

const resolveMatched = async (
  match: NonNullable<ReturnType<typeof matchResolver>>,
  url: string,
  config: typeof Config.resolver,
  message = ''
): Promise<ResolverResult> => {
  const shareMeta = extractShareCardMeta(message)

  let result: ResolverResult
  if (match.platform === 'bilibili') result = await resolveBilibili(url, config.cookies.bilibili)
  else if (match.platform === 'douyin') result = await resolveDouyin(url, config.cookies.douyin, config.generalApis)
  else if (match.platform === 'weibo') result = await resolveWeibo(url, config.cookies.weibo)
  else if (match.platform === 'tieba') result = await resolveTieba(url, config.generalApis, shareMeta)
  else if (match.platform === 'xiaoheihe') result = await resolveXiaoheihe(url, config.cookies.xiaoheihe)
  else if (match.platform === 'xiaohongshu') result = await resolveXiaohongshu(url, config.cookies.xiaohongshu)
  else if (match.platform === 'kuaishou') result = await resolveKuaishou(url, config.generalApis)
  else result = await resolveGeneral(url, config.generalApis)

  return 'ok' in result ? result : sanitizeResolvedPost(result)
}

export const handleResolverMessage = async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  const config = Config.resolver
  if (!config.enabled) return next?.()
  if (!isGroupModuleEnabled(e, 'resolve')) return next?.()

  const url = extractFirstUrl(e.msg)
  if (!url) return next?.()

  if (shouldSkipForKkkCompat(url, config.kkkCompat)) return next?.()

  const match = matchResolver(url)
  if (!match) return next?.()
  // 平台级开关：关掉 B站 后，B站链接放行给别的插件，其它平台的解析不受影响
  if (!isGroupModuleEnabled(e, `resolve:${match.platform}`)) {
    logResolverStage({
      platform: match.platform,
      stage: 'match',
      ok: false,
      reason: 'platform switch off',
      url
    })
    return next?.()
  }
  if (config.platforms[match.platform] === false) {
    logResolverStage({
      platform: match.platform,
      stage: 'match',
      ok: false,
      reason: 'platform disabled',
      url
    })
    return next?.()
  }

  const now = Date.now()
  const peer = (e as Message & { contact?: { peer?: string } }).contact?.peer
  if (peer && checkAndMarkCooldown(`${e.selfId || ''}:${peer}:${url}`, now)) {
    logResolverStage({
      platform: match.platform,
      stage: 'match',
      ok: false,
      reason: 'cooldown',
      url
    })
    return true
  }

  logResolverStage({ platform: match.platform, stage: 'match', ok: true, url })

  const cacheKey = `${match.platform}:${url}`
  const cached = getCachedResult(cacheKey, now)
  let result: ResolverResult
  if (cached) {
    result = cached
  } else {
    let pending = inFlightResolves.get(cacheKey)
    if (!pending) {
      pending = resolveMatched(match, url, config, e.msg)
        .catch((error: unknown): ResolverResult => ({
          platform: match.platform,
          displayName: match.displayName,
          ok: false,
          reason: error instanceof Error ? error.message : String(error)
        }))
        .then(resolved => {
          if (!('ok' in resolved)) setCachedResult(cacheKey, resolved, Date.now())
          return resolved
        })
        .finally(() => {
          inFlightResolves.delete(cacheKey)
        })
      inFlightResolves.set(cacheKey, pending)
    }
    result = await pending
  }

  logResolverStage({
    platform: match.platform,
    stage: 'normalize',
    ok: !('ok' in result),
    reason: 'ok' in result ? result.reason : undefined,
    url
  })
  try {
    await replyResolvedPost(e, result)
    logResolverStage({ platform: match.platform, stage: 'send', ok: true, url })
  } catch (error) {
    logResolverStage({
      platform: match.platform,
      stage: 'send',
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
      url
    })
    throw error
  }
  return true
}
