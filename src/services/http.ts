import https from 'node:https'

import axios from 'axios'

export type FetchJsonOptions = {
  headers?: Record<string, string>
  defaultHeaders?: boolean
  timeoutMs?: number
  method?: string
  body?: BodyInit
  proxy?: string
  maxBytes?: number
  redirect?: RequestRedirect
  maxRedirects?: number
  signal?: AbortSignal
  /** 跳过 TLS 证书校验（仅用于证书损坏的历史接口，如 dayi 医药源） */
  insecure?: boolean
  /** 网络错误/5xx 重试的首次退避毫秒数, 默认 200; 便于测试设为 0 */
  retryDelayMs?: number
  /** 是否允许重试；默认仅对幂等方法（GET/HEAD/OPTIONS）开启，POST 等非幂等请求需显式设为 true */
  retry?: boolean
}

export const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const defaultRequestHeaders = {
  'User-Agent': DEFAULT_USER_AGENT
}

const insecureHttpsAgent = new https.Agent({ rejectUnauthorized: false })

class RetryableHttpError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'RetryableHttpError'
  }
}

const buildHeaders = (options: FetchJsonOptions) => ({
  ...(options.defaultHeaders === false ? {} : defaultRequestHeaders),
  ...options.headers
})

/** 脱敏 URL 中内嵌的账号密码（http(s)://user:pass@host -> http(s)://***@host），避免代理凭据泄露到日志或群消息。 */
export const redactUrlCredentials = (text: string) => text.replace(
  /\b(https?:\/\/)([^/\s:@]+):([^/\s@]*)@/gi,
  '$1***@'
)

// 取原始错误的可读文案，包中文网络错误时把英文细节附在后面便于排查（先脱敏 URL 凭据）
const errorMessage = (error: unknown) => redactUrlCredentials(error instanceof Error ? error.message : String(error))

// 调用方主动取消/中止类错误：原样抛出，不包成中文网络错误
const isAbortLike = (error: unknown) => {
  if (!error || typeof error !== 'object') return false
  const { name, code } = error as { name?: unknown, code?: unknown }
  return name === 'AbortError' || name === 'CanceledError' || code === 'ERR_CANCELED'
}

export const toAxiosProxy = (proxy: string) => {
  let parsed: URL
  try {
    parsed = new URL(proxy)
  } catch {
    throw new Error('代理地址无效')
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('代理只支持 http 或 https 地址')

  return {
    protocol: parsed.protocol.slice(0, -1),
    host: parsed.hostname,
    port: Number(parsed.port) || (parsed.protocol === 'https:' ? 443 : 80),
    ...(parsed.username || parsed.password
      ? {
          auth: {
            username: decodeURIComponent(parsed.username),
            password: decodeURIComponent(parsed.password)
          }
        }
      : {})
  }
}

const headersFromAxios = (value: Record<string, unknown>) => {
  const headers = new Headers()
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined || item === null) continue
    headers.set(key, Array.isArray(item) ? item.join(', ') : String(item))
  }
  return headers
}

const isAxiosSizeLimitError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false
  const record = error as { code?: unknown, message?: unknown }
  const message = typeof record.message === 'string' ? record.message : ''
  return record.code === 'ERR_BAD_RESPONSE' && /maxContentLength|maxBodyLength/i.test(message)
}

const nullBodyStatuses = new Set([101, 204, 205, 304])

const readNodeStreamBytes = async (
  stream: NodeJS.ReadableStream & { destroy?: (error?: Error) => void, off?: (event: string, listener: (...args: unknown[]) => void) => void },
  maxBytes?: number,
  signal?: AbortSignal
): Promise<Buffer> => {
  const chunks: Buffer[] = []
  let total = 0
  return new Promise<Buffer>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
      stream.off?.('data', onData)
      stream.off?.('end', onEnd)
      stream.off?.('error', onError)
      stream.off?.('close', onClose)
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      stream.destroy?.()
      reject(err)
    }
    const onAbort = () => {
      fail(new DOMException('The operation was aborted.', 'AbortError'))
    }
    const onData = (chunk: Buffer | Uint8Array | string) => {
      if (settled) return
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.byteLength
      if (maxBytes !== undefined && total > maxBytes) {
        fail(new Error(`响应超过 ${maxBytes} 字节限制`))
        return
      }
      chunks.push(buf)
    }
    const onEnd = () => {
      if (settled) return
      settled = true
      cleanup()
      resolve(Buffer.concat(chunks, total))
    }
    const onError = (err: unknown) => {
      if (signal?.aborted) {
        onAbort()
        return
      }
      fail(err instanceof Error ? err : new Error(String(err)))
    }
    const onClose = () => {
      if (settled) return
      if (signal?.aborted) {
        onAbort()
        return
      }
      fail(new RetryableHttpError('网络请求失败：响应流提前关闭'))
    }

    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('error', onError)
    stream.on('close', onClose)
  })
}

const requestViaAxios = async (url: string, options: FetchJsonOptions): Promise<Response> => {
  const proxy = options.proxy?.trim()
  const timeoutMs = options.timeoutMs ?? 15_000
  const { signal, didTimeout, cleanup } = createAbortSignal(timeoutMs, options.signal)
  try {
    const response = await axios.request<NodeJS.ReadableStream | ArrayBuffer | Buffer | string>({
      url,
      method: options.method || 'GET',
      data: options.body,
      headers: buildHeaders(options),
      timeout: timeoutMs,
      ...(proxy ? { proxy: toAxiosProxy(proxy) } : {}),
      ...(options.insecure ? { httpsAgent: insecureHttpsAgent } : {}),
      responseType: 'stream',
      maxContentLength: options.maxBytes ?? -1,
      maxBodyLength: options.maxBytes ?? -1,
      maxRedirects: options.maxRedirects ?? (options.redirect === 'manual' ? 0 : 5),
      signal,
      validateStatus: () => true
    }).catch((error: unknown) => {
      // 主动取消与确定性体积超限均原样抛出，不标记为可重试错误
      if (didTimeout()) throw new RetryableHttpError(`请求超时（${timeoutMs} ms）`, { cause: error })
      if (isAbortLike(error)) throw error
      if (isAxiosSizeLimitError(error) && options.maxBytes !== undefined) {
        throw new Error(`响应超过 ${options.maxBytes} 字节限制`, { cause: error })
      }
      throw new RetryableHttpError(`网络请求失败：${errorMessage(error)}`, { cause: error })
    })

    const rawData = response.data
    const responseHeaders = headersFromAxios(response.headers as Record<string, unknown>)
    const contentLength = Number(responseHeaders.get('content-length'))
    if (options.maxBytes !== undefined && Number.isFinite(contentLength) && contentLength > options.maxBytes) {
      if (rawData && typeof rawData === 'object' && 'destroy' in rawData && typeof rawData.destroy === 'function') {
        rawData.destroy()
      }
      throw new Error(`响应超过 ${options.maxBytes} 字节限制`)
    }

    const isReadableStream = Boolean(rawData && typeof rawData === 'object' && 'on' in rawData && typeof rawData.on === 'function')
    let data: Buffer
    try {
      data = isReadableStream
        ? await readNodeStreamBytes(rawData as NodeJS.ReadableStream & { destroy?: () => void }, options.maxBytes, signal)
        : Buffer.isBuffer(rawData)
          ? rawData
          : Buffer.from(rawData instanceof ArrayBuffer ? new Uint8Array(rawData) : String(rawData || ''))
    } catch (error) {
      if (didTimeout()) throw new RetryableHttpError(`请求超时（${timeoutMs} ms）`, { cause: error })
      throw error
    }

    if (options.maxBytes !== undefined && data.byteLength > options.maxBytes) {
      throw new Error(`响应超过 ${options.maxBytes} 字节限制`)
    }
    const body = nullBodyStatuses.has(response.status) ? null : new Uint8Array(data)
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders
    })
  } finally {
    cleanup()
  }
}

// 合并调用方 signal 与本地超时：两者任一触发都会中止请求，且能区分是超时还是调用方主动取消
const createAbortSignal = (timeoutMs: number, external?: AbortSignal) => {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onExternalAbort = () => controller.abort()
  if (external) {
    if (external.aborted) controller.abort()
    else external.addEventListener('abort', onExternalAbort, { once: true })
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      external?.removeEventListener('abort', onExternalAbort)
    }
  }
}

const fetchResponseOnce = async (url: string, options: FetchJsonOptions = {}): Promise<Response> => {
  // insecure 只能走 axios（fetch 无法按请求关证书校验），而代理同样只能走 axios 的独立通道；
  // 两条分支互斥，静默择一会让调用方以为同时生效，所以显式报错。
  if (options.insecure && options.proxy?.trim()) {
    throw new Error('insecure 请求不支持代理，请二选一')
  }
  if (options.proxy?.trim() || options.insecure) return requestViaAxios(url, options)

  const timeoutMs = options.timeoutMs ?? 15_000
  const { signal, didTimeout, cleanup } = createAbortSignal(timeoutMs, options.signal)
  let response: Response
  try {
    response = await fetch(url, {
      method: options.method,
      body: options.body,
      headers: buildHeaders(options),
      redirect: options.redirect,
      signal
    })
  } catch (error) {
    if (didTimeout()) throw new RetryableHttpError(`请求超时（${timeoutMs} ms）`, { cause: error })
    if (isAbortLike(error)) throw error
    throw new RetryableHttpError(`网络请求失败：${errorMessage(error)}`, { cause: error })
  } finally {
    cleanup()
  }

  const contentLength = Number(response.headers.get('content-length'))
  if (options.maxBytes !== undefined && Number.isFinite(contentLength) && contentLength > options.maxBytes) {
    await response.body?.cancel()
    throw new Error(`响应超过 ${options.maxBytes} 字节限制`)
  }
  return response
}

const httpRetryAttempts = 3

const retryableStatus = (status: number) => status >= 500

const sleepWithBackoff = (baseDelay: number, attempt: number) => {
  const ms = baseDelay * 2 ** attempt
  if (ms <= 0) return Promise.resolve()
  return new Promise<void>(resolve => setTimeout(resolve, ms))
}

/**
 * fetch 只把网络层失败抛成 TypeError/AbortError, 其余(如体积超限、insecure+proxy 冲突)都是
 * 确定性错误, 重试只会放大问题. axios/fetch 包装后的瞬时故障统一通过 RetryableHttpError 标记.
 */
const isRetryableNetworkError = (error: unknown) => {
  if (error instanceof RetryableHttpError) return true
  if (!error || typeof error !== 'object') return false
  const { code, name } = error as { code?: unknown, name?: unknown }
  if (typeof code === 'string' && /^(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNABORTED|UND_ERR_)/.test(code)) return true
  return name === 'TypeError' || name === 'AbortError' || name === 'FetchError'
}

const isIdempotentMethod = (method?: string) => {
  const normalized = (method || 'GET').toUpperCase()
  return normalized === 'GET' || normalized === 'HEAD' || normalized === 'OPTIONS'
}

/**
 * 网络错误和 5xx 做 3 次指数退避重试; 4xx/业务体超限等确定性失败立即抛出.
 * 非幂等方法（如 POST）默认不自动重试，避免 AI/翻译接口重复扣费或放大延迟。
 */
export const fetchResponse = async (url: string, options: FetchJsonOptions = {}): Promise<Response> => {
  const allowRetry = options.retry ?? isIdempotentMethod(options.method)
  const maxAttempts = allowRetry ? httpRetryAttempts : 1
  const delay = Math.max(0, options.retryDelayMs ?? 200)
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetchResponseOnce(url, options)
      if (!retryableStatus(response.status) || attempt >= maxAttempts - 1) return response
      try {
        await response.body?.cancel()
      } catch {
        // 丢弃本次响应体失败不影响重试
      }
    } catch (error) {
      // 调用方主动取消时不重试; 内部超时与网络错误按瞬时故障处理.
      if (options.signal?.aborted || !isRetryableNetworkError(error) || attempt >= maxAttempts - 1) throw error
    }
    await sleepWithBackoff(delay, attempt)
  }
}

export const readResponseBytes = async (response: Response, maxBytes?: number, signal?: AbortSignal) => {
  const contentLength = Number(response.headers.get('content-length'))
  if (maxBytes !== undefined && Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel()
    throw new Error(`响应超过 ${maxBytes} 字节限制`)
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const bytes = Buffer.from(await response.arrayBuffer())
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) throw new Error(`响应超过 ${maxBytes} 字节限制`)
    return bytes
  }

  // 流式读取并实时计数，防止无 Content-Length 的 chunked 大响应先把内存打满，同时支持读体阶段超时中止
  const reader = response.body.getReader()
  const onAbort = () => {
    void reader.cancel().catch(() => undefined)
  }
  if (signal) {
    if (signal.aborted) {
      onAbort()
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }

  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      if (signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (maxBytes !== undefined && total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`响应超过 ${maxBytes} 字节限制`)
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
    return Buffer.concat(chunks, total)
  } finally {
    signal?.removeEventListener('abort', onAbort)
    reader.releaseLock()
  }
}

const assertOk = (response: Response) => {
  if (!response.ok) throw new Error(`接口返回 HTTP ${response.status}`)
}

const fetchResponseAndBytes = async (url: string, options: FetchJsonOptions = {}) => {
  const timeoutMs = options.timeoutMs ?? 15_000
  // 把调用方原 signal 交给 fetchResponse，避免外层定时器抢先中止从而扼杀内层重试
  const response = await fetchResponse(url, options)
  try {
    assertOk(response)
  } catch (error) {
    await response.body?.cancel().catch(() => undefined)
    throw error
  }

  const { signal, didTimeout, cleanup } = createAbortSignal(timeoutMs, options.signal)
  try {
    const bytes = await readResponseBytes(response, options.maxBytes, signal)
    return { response, bytes }
  } catch (error) {
    if (didTimeout()) throw new Error(`请求超时（${timeoutMs} ms）`)
    throw error
  } finally {
    cleanup()
  }
}

export const fetchJson = async <T = unknown>(url: string, options: FetchJsonOptions = {}): Promise<T> => {
  const { response, bytes } = await fetchResponseAndBytes(url, options)
  const text = bytes.toString('utf8')
  try {
    return JSON.parse(text) as T
  } catch {
    // 上游可能返回 HTML 风控页，原生 JSON.parse 英文报错不能进群，这里换成中文具体文案
    const preview = text.slice(0, 60).replace(/\s+/g, ' ')
    throw new Error(`接口返回的不是 JSON（HTTP ${response.status}，开头：${preview}）`)
  }
}

export const fetchText = async (url: string, options: FetchJsonOptions = {}): Promise<string> => {
  const { bytes } = await fetchResponseAndBytes(url, options)
  return bytes.toString('utf8')
}

const stripSensitiveHeaders = (headers?: Record<string, string>) => {
  if (!headers) return undefined
  const filtered: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase()
    if (lower === 'cookie' || lower === 'authorization') continue
    filtered[key] = value
  }
  return filtered
}

export const resolveRedirectUrl = async (url: string, options: FetchJsonOptions = {}) => {
  let current = url
  let currentHeaders = options.headers
  const maxRedirects = options.maxRedirects ?? 5

  for (let count = 0; count <= maxRedirects; count++) {
    const response = await fetchResponse(current, {
      ...options,
      headers: currentHeaders,
      redirect: 'manual',
      maxRedirects: 0
    })
    try {
      if (response.status < 300 || response.status >= 400) {
        assertOk(response)
        return current
      }

      const location = response.headers.get('location')
      if (!location) throw new Error(`HTTP ${response.status} 重定向缺少 Location`)
      const currentOrigin = new URL(current).origin
      const nextUrl = new URL(location, current)
      if (!['http:', 'https:'].includes(nextUrl.protocol)) {
        throw new Error(`重定向目标协议不受支持：${nextUrl.protocol}`)
      }
      if (nextUrl.origin !== currentOrigin) {
        currentHeaders = stripSensitiveHeaders(currentHeaders)
      }
      current = nextUrl.toString()
    } finally {
      await response.body?.cancel().catch(() => undefined)
    }
  }

  throw new Error('重定向次数超过限制')
}
