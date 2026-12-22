import { Buffer } from 'node:buffer'

import { Config } from '@/config'
import { DEFAULT_USER_AGENT, readResponseBytes } from '@/services/http'
import { fetchResolverResponse } from '@/services/resolverHttp'
import { validatePublicUrl } from '@/summary/urlSafety'

import type { ResolvedPost, ResolverPlatform } from '@/resolvers/types'

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

const renderableUrlRegExp = /^(?:data:image\/|base64:)/i
const remoteHttpUrlRegExp = /^https?:\/\//i

const coverReferer: Partial<Record<ResolverPlatform, string>> = {
  weibo: 'https://weibo.com/',
  tieba: 'https://tieba.baidu.com/'
}

const contentTypeFromUrl = (url: string) => {
  if (/\.png(?:[?#]|$)/i.test(url)) return 'image/png'
  if (/\.webp(?:[?#]|$)/i.test(url)) return 'image/webp'
  if (/\.gif(?:[?#]|$)/i.test(url)) return 'image/gif'
  return 'image/jpeg'
}

const headersFromInit = (headers: HeadersInit | undefined) => {
  if (!headers) return undefined
  if (headers instanceof Headers) return Object.fromEntries(headers.entries())
  if (Array.isArray(headers)) return Object.fromEntries(headers)
  return headers
}

const maxCoverRedirects = 5
const coverRedirectStatuses = new Set([301, 302, 303, 307, 308])

const defaultCoverFetcher: FetchLike = async (url, init) => {
  const skipDns = Boolean(Config.resolver.proxy.trim())
  let current = (await validatePublicUrl(url, { skipDns })).toString()
  const headers = headersFromInit(init?.headers)

  for (let hop = 0; ; hop++) {
    const response = await fetchResolverResponse(current, {
      headers,
      signal: init?.signal ?? undefined,
      maxBytes: Config.runtime.maxPreviewCoverBytes,
      redirect: 'manual',
      maxRedirects: 0
    })
    if (!coverRedirectStatuses.has(response.status)) return response

    await response.body?.cancel().catch(() => undefined)
    if (hop >= maxCoverRedirects) throw new Error('封面重定向次数超过限制')
    const location = response.headers.get('location')
    if (!location) throw new Error(`封面重定向缺少目标地址（HTTP ${response.status}）`)
    current = (await validatePublicUrl(new URL(location, current).toString(), { skipDns })).toString()
  }
}

const coverFetchTimeoutMs = 8000

const inlineImageAsDataUrl = async (
  imageUrl: string | undefined,
  referer: string,
  fetcher: FetchLike,
  signal: AbortSignal
): Promise<string | undefined> => {
  if (!imageUrl || renderableUrlRegExp.test(imageUrl) || !remoteHttpUrlRegExp.test(imageUrl)) return undefined
  try {
    const response = await fetcher(imageUrl, {
      signal,
      headers: {
        Referer: referer,
        'User-Agent': DEFAULT_USER_AGENT
      }
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return undefined
    }

    const headerContentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (headerContentType && !headerContentType.startsWith('image/')) {
      await response.body?.cancel().catch(() => undefined)
      return undefined
    }

    const bytes = await readResponseBytes(response, Config.runtime.maxPreviewCoverBytes, signal)
    const contentType = headerContentType || contentTypeFromUrl(imageUrl)
    return `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`
  } catch {
    return undefined
  }
}

export const inlinePreviewCover = async (
  post: ResolvedPost,
  fetcher: FetchLike = defaultCoverFetcher
): Promise<ResolvedPost> => {
  const referer = coverReferer[post.platform]
  if (!referer) return post

  const coverUrl = post.extras?.coverUrl || post.images[0]
  const avatarUrl = post.extras?.authorAvatar
  const needsCover = Boolean(coverUrl && !renderableUrlRegExp.test(coverUrl) && remoteHttpUrlRegExp.test(coverUrl))
  const needsAvatar = Boolean(avatarUrl && !renderableUrlRegExp.test(avatarUrl) && remoteHttpUrlRegExp.test(avatarUrl))
  if (!needsCover && !needsAvatar) return post

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), coverFetchTimeoutMs)
  try {
    const [inlinedCover, inlinedAvatar] = await Promise.all([
      needsCover ? inlineImageAsDataUrl(coverUrl, referer, fetcher, controller.signal) : Promise.resolve(undefined),
      needsAvatar ? inlineImageAsDataUrl(avatarUrl, referer, fetcher, controller.signal) : Promise.resolve(undefined)
    ])
    if (!inlinedCover && !inlinedAvatar) return post
    return {
      ...post,
      extras: {
        ...post.extras,
        ...(inlinedCover ? { coverUrl: inlinedCover } : {}),
        ...(inlinedAvatar ? { authorAvatar: inlinedAvatar } : {})
      }
    }
  } finally {
    clearTimeout(timeout)
  }
}
