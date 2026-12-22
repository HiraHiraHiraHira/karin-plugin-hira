import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { Config } from '@/config'
import { downloadFile } from '@/runtime/downloader'
import { createTempFilePath, withTempScope } from '@/runtime/temp'

/**
 * 带签名的查询参数名(大小写不敏感, 覆盖 cos/oss/aws 的 `x-expires` / `X-Amz-Signature` 前缀写法).
 * 这类 URL 追加任意参数都会让签名失效, 因此必须原样返回.
 */
const signedQueryKeyPattern = /(?:^|[-_])(?:sign|signature|sig|expires|auth_key|token)$/i

const hasSignedQuery = (url: string) => {
  const queryIndex = url.indexOf('?')
  if (queryIndex < 0) return false
  const query = url.slice(queryIndex + 1).split('#')[0]
  return query.split('&').some(pair => signedQueryKeyPattern.test(pair.split('=')[0]))
}

/**
 * 风控重发:首次发送失败(常见图床风控)时,给图片 URL 追加随机查询字节改 hash 后重试一次.
 * 参考 R `utils/retry.js` replyWithRetry.仅改 URL,不动本地文件.
 * 签名 URL 追加参数只会破坏签名, 故原样返回.
 */
export const withCacheBuster = (url: string) => (
  hasSignedQuery(url)
    ? url
    : `${url}${url.includes('?') ? '&' : '?'}hira-retry=${Math.random().toString(36).slice(2, 8)}${Date.now() % 1000}`
)

type RewriteTarget = { type?: string, file?: unknown, url?: unknown }

const imageHttpUrlOf = (element: unknown) => {
  if (typeof element !== 'object' || element === null) return undefined
  const segment = element as RewriteTarget
  if (segment.type !== 'image') return undefined
  const raw = typeof segment.file === 'string' ? segment.file : typeof segment.url === 'string' ? segment.url : undefined
  if (!raw || !/^https?:/i.test(raw)) return undefined
  return raw
}

const replaceImageUrl = (element: object, url: string) => {
  const segment = element as RewriteTarget
  return { ...segment, ...(typeof segment.file === 'string' ? { file: url } : { url }) }
}

type RewriteResult<T> = { value: T, changed: boolean }

const MAX_CONCURRENT_IMAGE_RETRIES = 4

/** Karin 适配器统一以 `file.replace('file://', '')` 解本地路径，按此协议约定补前缀。 */
const toImageMessageFile = (file: string) => {
  if (/^(?:https?:\/\/|file:\/\/|base64:)/i.test(file)) return file
  return `file://${file.replace(/\\/g, '/')}`
}

const createConcurrencyLimiter = (limit: number) => {
  const maxActive = Math.max(1, limit)
  let active = 0
  const queue: Array<() => void> = []

  const release = () => {
    active -= 1
    queue.shift()?.()
  }

  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (active >= maxActive) {
      await new Promise<void>(resolve => queue.push(resolve))
    }
    active += 1
    try {
      return await task()
    } finally {
      release()
    }
  }
}

/**
 * 递归改写消息中的图片 URL, 包括合并转发节点里的媒体, 返回是否真的改到了东西.
 * 整棵消息树共享同一个并发上限，避免多节点嵌套导致并发指数放大.
 */
const rewriteImageUrls = async (
  payload: unknown,
  rewrite: (url: string) => Promise<string | undefined>,
  concurrency = MAX_CONCURRENT_IMAGE_RETRIES
): Promise<RewriteResult<unknown>> => {
  const runLimited = createConcurrencyLimiter(concurrency)

  const walk = async (nodePayload: unknown): Promise<RewriteResult<unknown>> => {
    if (Array.isArray(nodePayload)) {
      const results = await Promise.all(nodePayload.map(item => walk(item)))
      return {
        value: results.map(result => result.value),
        changed: results.some(result => result.changed)
      }
    }

    if (typeof nodePayload === 'object' && nodePayload !== null) {
      const node = nodePayload as { type?: string, message?: unknown }
      if (node.type === 'node' && Array.isArray(node.message)) {
        const inner = await walk(node.message)
        return inner.changed
          ? { value: { ...(nodePayload as object), message: inner.value }, changed: true }
          : { value: nodePayload, changed: false }
      }
    }

    const url = imageHttpUrlOf(nodePayload)
    if (!url) return { value: nodePayload, changed: false }
    const next = await runLimited(() => rewrite(url))
    if (!next || next === url) return { value: nodePayload, changed: false }
    return { value: replaceImageUrl(nodePayload as object, next), changed: true }
  }

  return walk(payload)
}

export const bustImageUrls = (elements: unknown): unknown[] => {
  const list = Array.isArray(elements) ? elements : [elements]
  return list.map(element => {
    if (typeof element !== 'object' || element === null) return element
    const node = element as { type?: string, message?: unknown }
    if (node.type === 'node' && Array.isArray(node.message)) {
      return { ...(element as object), message: bustImageUrls(node.message) }
    }
    const url = imageHttpUrlOf(element)
    return url ? replaceImageUrl(element, withCacheBuster(url)) : element
  })
}

export const mediaReferer = (url: string) => {
  try {
    const parsed = new URL(url)
    return `${parsed.protocol}//${parsed.host}/`
  } catch {
    return url
  }
}

const imageExtension = (url: string) => {
  try {
    const ext = path.posix.extname(new URL(url).pathname).replace(/^\./, '').toLowerCase()
    return /^(?:jpe?g|png|webp|gif|bmp|avif)$/.test(ext) ? ext : 'jpg'
  } catch {
    return 'jpg'
  }
}

export type MediaRetryOptions = {
  proxy?: string
}

/**
 * 下载图片到本地并追加随机字节, 让 QQ 侧看到新的文件 hash (参考 R utils/retry.js:220-283).
 * 追加字节只改变 hash, 不破坏图片解码. 返回磁盘路径供临时作用域清理，发消息时统一转 file:// URI.
 */
export const downloadImageToLocal = async (url: string, options: MediaRetryOptions = {}) => {
  const output = createTempFilePath('retry', imageExtension(url))
  const proxy = options.proxy?.trim() || undefined
  await downloadFile({
    url,
    output,
    headers: {
      Referer: mediaReferer(url),
      Accept: 'image/webp,image/apng,image/*,*/*;q=0.8'
    },
    timeoutMs: 30_000,
    maxBytes: Config.runtime.maxPreviewCoverBytes,
    proxy,
    validatePublic: proxy ? 'no-dns' : true,
    rejectTextResponse: true
  })

  try {
    const size = fs.statSync(output).size
    // 小于 1KB 基本是错误页/占位图, 重发也不会成功.
    if (size < 1024) {
      throw new Error('图片内容过小')
    }
    fs.appendFileSync(output, crypto.randomBytes(5))
    return output.replace(/\\/g, '/')
  } catch (error) {
    fs.rmSync(output, { force: true })
    throw error
  }
}

/**
 * 先正常发; 失败后把远程图片下载到本地(带域名 Referer + 随机字节)重发,
 * 再失败则退回改查询参数改 hash 的轻量重试. 两条兜底都无效时抛首次错误.
 */
export const sendWithMediaRetry = async <P>(
  send: (payload: P) => Promise<unknown> | unknown,
  payload: P,
  options: MediaRetryOptions = {}
): Promise<unknown> => {
  try {
    return await send(payload)
  } catch (firstError) {
    try {
      const sent = await withTempScope('retry', async (temp) => {
        const localized = await rewriteImageUrls(payload, async url => {
          try {
            const localPath = temp.track(await downloadImageToLocal(url, options))
            return toImageMessageFile(localPath)
          } catch {
            return undefined
          }
        })
        if (!localized.changed) return { ok: false as const }
        return { ok: true as const, value: await send(localized.value as P) }
      })
      if (sent.ok) return sent.value
    } catch {
      // 本地化失败就继续尝试轻量重试.
    }

    try {
      const busted = await rewriteImageUrls(payload, async url => withCacheBuster(url))
      if (busted.changed) return await send(busted.value as P)
    } catch {
      // 两种重试都失败, 交回调用方降级.
    }

    throw firstError
  }
}
