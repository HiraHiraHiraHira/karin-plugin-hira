import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web'

import axios from 'axios'

import { Config } from '@/config'
import { replaceFileAtomicSync } from '@/runtime/atomicWrite'
import { DEFAULT_USER_AGENT, redactUrlCredentials, toAxiosProxy } from '@/services/http'
import { validatePublicUrl } from '@/summary/urlSafety'

export type DownloadOptions = {
  url: string
  output: string
  headers?: Record<string, string>
  timeoutMs?: number
  maxBytes?: number
  proxy?: string
  /**
   * 启用公网地址与逐跳重定向 SSRF 校验：
   * - `true`: 校验协议、字面量 IP、受限主机名并做 DNS 解析校验；
   * - `'no-dns'`: 跳过本地 DNS 解析（供代理通道兼容域名由代理端解析的场景），仍拦截非 http(s)、受限主机名与私网字面量 IP。
   */
  validatePublic?: boolean | 'no-dns'
  /** 为 true 时拒绝 text/*、application/json、application/xml 等非媒体错误页响应（如网易云 404 HTML 页返回 HTTP 200）。 */
  rejectTextResponse?: boolean
}

const maxDownloadRedirects = 5
const redirectStatuses = new Set([301, 302, 303, 307, 308])

const isRejectedTextContentType = (value: unknown) => {
  const raw = Array.isArray(value) ? value[0] : value
  if (typeof raw !== 'string') return false
  const mime = raw.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!mime) return false
  return mime.startsWith('text/')
    || mime === 'application/json'
    || mime === 'application/xml'
    || mime === 'application/xhtml+xml'
}

const stripSensitiveHeadersOnCrossOrigin = (
  headers: Record<string, string>,
  fromUrl: string,
  toUrl: string
): Record<string, string> => {
  try {
    if (new URL(fromUrl).origin === new URL(toUrl).origin) return headers
  } catch {
    // 解析失败时保守剥离敏感请求头
  }
  const next: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (lower === 'cookie' || lower === 'authorization') continue
    next[key] = value
  }
  return next
}

const contentLengthOf = (value: unknown) => {
  const contentLength = typeof value === 'string' ? value : undefined
  const parsed = Number(contentLength)
  return Number.isFinite(parsed) ? parsed : undefined
}

const byteLimit = (maxBytes: number | undefined) => {
  if (maxBytes === undefined) return undefined
  let total = 0
  return new Transform({
    transform(chunk, _encoding, callback) {
      total += Buffer.byteLength(chunk)
      if (total > maxBytes) {
        callback(new Error(`下载内容超过 ${maxBytes} 字节限制`))
        return
      }
      callback(null, chunk)
    }
  })
}

const isWebReadableStream = (
  body: NodeJS.ReadableStream | ReadableStream<Uint8Array>
): body is ReadableStream<Uint8Array> => typeof (body as Partial<ReadableStream<Uint8Array>>).getReader === 'function'

const writeDownloadedBody = async (
  body: NodeJS.ReadableStream | ReadableStream<Uint8Array>,
  output: string,
  maxBytes?: number
) => {
  const source = isWebReadableStream(body)
    ? Readable.fromWeb(body as unknown as NodeWebReadableStream<Uint8Array>)
    : body
  const limiter = byteLimit(maxBytes)
  if (limiter) {
    await pipeline(source, limiter, fs.createWriteStream(output))
    return
  }
  await pipeline(source, fs.createWriteStream(output))
}

export const downloadFile = async (options: DownloadOptions) => {
  const timeoutMs = options.timeoutMs ?? Math.max(5, Config.runtime.downloadTimeoutSeconds) * 1000
  const maxBytes = options.maxBytes
  const temporaryOutput = `${options.output}.part-${process.pid}-${Math.random().toString(36).slice(2)}`
  fs.mkdirSync(path.dirname(options.output), { recursive: true })

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)

  try {
    let requestHeaders: Record<string, string> = {
      'User-Agent': DEFAULT_USER_AGENT,
      ...options.headers
    }
    const shouldValidate = Boolean(options.validatePublic)
    const validateOptions = options.validatePublic === 'no-dns' ? { skipDns: true } : undefined
    let currentUrl = shouldValidate
      ? (await validatePublicUrl(options.url, validateOptions)).toString()
      : options.url

    if (options.proxy?.trim()) {
      for (let hop = 0; ; hop++) {
        const response = await axios.get<NodeJS.ReadableStream & { destroy?: () => void }>(currentUrl, {
          headers: requestHeaders,
          timeout: timeoutMs,
          proxy: toAxiosProxy(options.proxy.trim()),
          responseType: 'stream',
          maxRedirects: shouldValidate ? 0 : maxDownloadRedirects,
          signal: controller.signal,
          validateStatus: () => true
        })
        if (shouldValidate && redirectStatuses.has(response.status)) {
          response.data?.destroy?.()
          if (hop >= maxDownloadRedirects) throw new Error('下载重定向次数超过限制')
          const rawLocation = response.headers.location
          const location = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation
          if (!location) throw new Error(`下载重定向缺少目标地址（HTTP ${response.status}）`)
          const nextUrl = (await validatePublicUrl(new URL(String(location), currentUrl).toString(), validateOptions)).toString()
          requestHeaders = stripSensitiveHeadersOnCrossOrigin(requestHeaders, currentUrl, nextUrl)
          currentUrl = nextUrl
          continue
        }
        if (response.status < 200 || response.status >= 300) {
          response.data?.destroy?.()
          throw new Error(`下载失败：HTTP ${response.status}`)
        }
        if (options.rejectTextResponse && isRejectedTextContentType(response.headers['content-type'])) {
          response.data?.destroy?.()
          throw new Error('下载失败：目标返回了网页或文本错误页而非媒体文件')
        }

        const contentLength = contentLengthOf(response.headers['content-length'])
        if (maxBytes !== undefined && contentLength !== undefined && contentLength > maxBytes) {
          response.data?.destroy?.()
          throw new Error(`下载内容超过 ${maxBytes} 字节限制`)
        }
        await writeDownloadedBody(response.data, temporaryOutput, maxBytes)
        break
      }
    } else {
      for (let hop = 0; ; hop++) {
        const response = await fetch(currentUrl, {
          headers: requestHeaders,
          redirect: shouldValidate ? 'manual' : 'follow',
          signal: controller.signal
        })
        if (shouldValidate && redirectStatuses.has(response.status)) {
          await response.body?.cancel().catch(() => undefined)
          if (hop >= maxDownloadRedirects) throw new Error('下载重定向次数超过限制')
          const location = response.headers.get('location')
          if (!location) throw new Error(`下载重定向缺少目标地址（HTTP ${response.status}）`)
          const nextUrl = (await validatePublicUrl(new URL(location, currentUrl).toString(), validateOptions)).toString()
          requestHeaders = stripSensitiveHeadersOnCrossOrigin(requestHeaders, currentUrl, nextUrl)
          currentUrl = nextUrl
          continue
        }
        if (!response.ok || !response.body) {
          await response.body?.cancel().catch(() => undefined)
          throw new Error(`下载失败：HTTP ${response.status}`)
        }
        if (options.rejectTextResponse && isRejectedTextContentType(response.headers.get('content-type'))) {
          await response.body.cancel().catch(() => undefined)
          throw new Error('下载失败：目标返回了网页或文本错误页而非媒体文件')
        }

        const contentLength = contentLengthOf(response.headers.get('content-length'))
        if (maxBytes !== undefined && contentLength !== undefined && contentLength > maxBytes) {
          await response.body.cancel()
          throw new Error(`下载内容超过 ${maxBytes} 字节限制`)
        }
        await writeDownloadedBody(response.body, temporaryOutput, maxBytes)
        break
      }
    }

    replaceFileAtomicSync(temporaryOutput, options.output)
    return options.output
  } catch (error) {
    fs.rmSync(temporaryOutput, { force: true })
    if (error instanceof Error) {
      const sanitized = redactUrlCredentials(error.message)
      if (sanitized !== error.message) throw new Error(sanitized, { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
