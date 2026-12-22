import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'

import axios from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { fetchJson, fetchResponse, readResponseBytes, redactUrlCredentials, resolveRedirectUrl, toAxiosProxy } from '@/services/http'

// insecure 分支走 axios 的独立通道，用 mock 拦截即可保证测试不触网。
const { axiosRequest } = vi.hoisted(() => ({ axiosRequest: vi.fn() }))

vi.mock('axios', () => ({ default: { request: axiosRequest } }))

// 模拟一个会响应 abort 的 fetch：收到中止信号时抛出 AbortError
const abortableFetch = () => vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  const signal = init?.signal
  const abort = () => reject(new DOMException('The operation was aborted.', 'AbortError'))
  if (!signal) return
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
}))

describe('fetchJson', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    vi.mocked(axios.request).mockReset()
  })

  it('can disable default headers for endpoints that reject custom user agents', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchJson('https://example.test/api', { defaultHeaders: false })).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledWith('https://example.test/api', expect.objectContaining({
      headers: {}
    }))
  })
  it('rejects bodies that exceed the configured byte limit', async () => {
    await expect(readResponseBytes(new Response('1234'), 3)).rejects.toThrow('响应超过 3 字节限制')
  })

  it('converts authenticated proxy URLs for axios', () => {
    expect(toAxiosProxy('http://user:pass@127.0.0.1:7890')).toEqual({
      protocol: 'http',
      host: '127.0.0.1',
      port: 7890,
      auth: {
        username: 'user',
        password: 'pass'
      }
    })
  })

  it('wraps non-JSON responses in a specific Chinese error with the HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<!doctype html><html>blocked</html>', { status: 200 })))

    await expect(fetchJson('https://example.test/api')).rejects.toThrow(
      '接口返回的不是 JSON（HTTP 200，开头：<!doctype html><html>blocked</html>）'
    )
  })

  it('reports non-OK responses with a Chinese status message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('oops', { status: 500 })))

    await expect(fetchJson('https://example.test/api')).rejects.toThrow('接口返回 HTTP 500')
  })
})

describe('fetchResponse', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('throws a Chinese timeout error when the local timeout fires', async () => {
    vi.stubGlobal('fetch', abortableFetch())

    await expect(fetchResponse('https://example.test/slow', { timeoutMs: 20 })).rejects.toThrow('请求超时（20 ms）')
  })

  it('keeps the caller abort working even with a long local timeout', async () => {
    vi.stubGlobal('fetch', abortableFetch())
    const controller = new AbortController()

    const promise = fetchResponse('https://example.test/slow', { timeoutMs: 10_000, signal: controller.signal })
    controller.abort()

    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('keeps the local timeout working when the caller also passes a signal', async () => {
    vi.stubGlobal('fetch', abortableFetch())
    const controller = new AbortController()

    await expect(
      fetchResponse('https://example.test/slow', { timeoutMs: 20, signal: controller.signal })
    ).rejects.toThrow('请求超时（20 ms）')
  })

  it('wraps network failures in a Chinese message while keeping the original detail', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('fetch failed')
    }))

    await expect(fetchResponse('https://example.test/api')).rejects.toThrow('网络请求失败：fetch failed')
  })

  it('wraps proxy (axios) network failures in a Chinese message and redacts proxy credentials', async () => {
    // 代理通道的网络错误同样会重试，mock 必须持续失败，直到重试耗尽后抛出包装后的中文错误
    vi.mocked(axios.request).mockRejectedValue(new Error('connect ECONNREFUSED http://alice:s3cr3t@127.0.0.1:7890'))

    const promise = fetchResponse('https://example.test/api', { proxy: 'http://alice:s3cr3t@127.0.0.1:7890', retryDelayMs: 0 })
    await expect(promise).rejects.toThrow('网络请求失败：connect ECONNREFUSED http://***@127.0.0.1:7890')
    await expect(promise).rejects.not.toThrow('s3cr3t')
  })

  it('redactUrlCredentials strips embedded user:pass while preserving non-credential URLs and paths', () => {
    expect(redactUrlCredentials('proxy http://user:p:a%40ss@10.0.0.1:7890 failed')).toBe('proxy http://***@10.0.0.1:7890 failed')
    expect(redactUrlCredentials('https://bob:secret@proxy.example.test/a')).toBe('https://***@proxy.example.test/a')
    // Non-credential URLs (including /@handle paths and mailto) must stay untouched
    expect(redactUrlCredentials('https://example.com:8080/users/@alice')).toBe('https://example.com:8080/users/@alice')
    expect(redactUrlCredentials('mailto:alice@example.com')).toBe('mailto:alice@example.com')
    expect(redactUrlCredentials('connect ECONNREFUSED 127.0.0.1:7890')).toBe('connect ECONNREFUSED 127.0.0.1:7890')
  })

  it('keeps caller cancellations from the proxy path as-is', async () => {
    const canceled = Object.assign(new Error('canceled'), { name: 'CanceledError', code: 'ERR_CANCELED' })
    vi.mocked(axios.request).mockRejectedValueOnce(canceled)

    await expect(
      fetchResponse('https://example.test/api', { proxy: 'http://127.0.0.1:7890' })
    ).rejects.toBe(canceled)
  })
})

describe('fetchResponse retry', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('retries network errors and 5xx three times with exponential backoff', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchJson('https://example.test/api', { retryDelayMs: 0 })).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not retry client errors', async () => {
    const fetchMock = vi.fn(async () => new Response('missing', { status: 404 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchJson('https://example.test/api', { retryDelayMs: 0 })).rejects.toThrow('HTTP 404')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('retries through the resolver proxy wrapper', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const { fetchResolverJson } = await import('@/services/resolverHttp')
    await expect(fetchResolverJson('https://example.test/api', { retryDelayMs: 0 })).resolves.toEqual({ ok: true })

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not auto-retry non-idempotent POST requests by default', async () => {
    const fetchMock = vi.fn(async () => new Response('upstream error', { status: 502 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchJson('https://example.test/ai', { method: 'POST', retryDelayMs: 0 })).rejects.toThrow('HTTP 502')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('aborts chunked responses as soon as streamed bytes exceed maxBytes', async () => {
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        controller.enqueue(new Uint8Array([1, 2, 3, 4]))
      }
    })
    await expect(readResponseBytes(new Response(stream), 6)).rejects.toThrow('响应超过 6 字节限制')
    expect(pulled).toBeLessThanOrEqual(2)
  })
})

describe('fetchResponse insecure branch', () => {
  beforeEach(() => {
    axiosRequest.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects insecure requests that also pass a proxy without touching the network', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    // 两条通道互斥：静默择一会让调用方误以为 TLS 校验已放宽，必须在发请求前就报错。
    await expect(fetchResponse('https://example.test/x', { insecure: true, proxy: 'http://127.0.0.1:9' }))
      .rejects.toThrow('insecure 请求不支持代理')

    expect(axiosRequest).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('enforces maxBytes on the insecure branch and forwards the limit to axios', async () => {
    axiosRequest.mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: {},
      data: Buffer.alloc(2048)
    })

    await expect(fetchResponse('https://example.test/x', { insecure: true, maxBytes: 1024 }))
      .rejects.toThrow('响应超过 1024 字节限制')

    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({ maxContentLength: 1024 }))
  })

  it('disables TLS verification only for the insecure request and returns fitting bodies', async () => {
    axiosRequest.mockResolvedValue({
      status: 200,
      statusText: 'OK',
      headers: {},
      data: Buffer.alloc(2048)
    })

    const response = await fetchResponse('https://example.test/x', { insecure: true, maxBytes: 4096 })

    expect(response.status).toBe(200)
    expect((await response.arrayBuffer()).byteLength).toBe(2048)
    // 放宽校验必须钉在这一条 axios 请求上（httpsAgent 由 node:https 真实构造）。
    expect(axiosRequest).toHaveBeenCalledWith(expect.objectContaining({
      maxContentLength: 4096,
      httpsAgent: expect.objectContaining({
        options: expect.objectContaining({ rejectUnauthorized: false })
      })
    }))
  })
})

describe('fetchJson timeout retry & resolveRedirectUrl safety', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('retries after a per-attempt timeout in fetchJson instead of treating it as caller abort', async () => {
    let calls = 0
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      calls += 1
      if (calls === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
        })
      }
      return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchJson('https://example.test/retry-timeout', { timeoutMs: 25, retryDelayMs: 0 })).resolves.toEqual({ ok: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('rejects non-http redirect targets and cancels response bodies', async () => {
    const cancel = vi.fn(async () => undefined)
    const response = new Response(null, { status: 302, headers: { location: 'file:///etc/passwd' } })
    Object.defineProperty(response, 'body', { value: { cancel } })
    vi.stubGlobal('fetch', vi.fn(async () => response))

    await expect(resolveRedirectUrl('https://example.test/short', { retryDelayMs: 0 })).rejects.toThrow('协议不受支持')
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('strips Cookie and Authorization headers when resolveRedirectUrl crosses origins', async () => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === 'https://a.example.test/start') {
        return new Response(null, { status: 302, headers: { location: 'https://b.example.test/final' } })
      }
      return new Response('ok', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(resolveRedirectUrl('https://a.example.test/start', {
      headers: { Cookie: 'secret=1', Authorization: 'Bearer abc', 'X-Trace': 'ok' },
      retryDelayMs: 0
    })).resolves.toBe('https://b.example.test/final')

    const secondHeaders = new Headers((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined)?.headers)
    expect(secondHeaders.get('cookie')).toBeNull()
    expect(secondHeaders.get('authorization')).toBeNull()
    expect(secondHeaders.get('x-trace')).toBe('ok')
  })

  it('streams axios responses with maxBytes enforcement, no retry on size limit, premature close guard, and 204 support', async () => {
    // 1. 流式响应超过 maxBytes 立即 destroy 且不重试
    const destroy = vi.fn()
    const bigStream = Readable.from([Buffer.from('1234'), Buffer.from('5678')])
    bigStream.destroy = destroy as never
    axiosRequest.mockReset()
    axiosRequest.mockResolvedValueOnce({
      status: 200,
      statusText: 'OK',
      headers: {},
      data: bigStream
    })
    await expect(fetchResponse('https://example.test/stream-big', {
      proxy: 'http://127.0.0.1:7890',
      maxBytes: 5,
      retryDelayMs: 0
    })).rejects.toThrow('响应超过 5 字节限制')
    expect(destroy).toHaveBeenCalled()
    expect(axiosRequest).toHaveBeenCalledTimes(1)

    // 2. axios ERR_BAD_RESPONSE maxContentLength 不触发重试放大
    axiosRequest.mockReset()
    axiosRequest.mockRejectedValue(Object.assign(new Error('maxContentLength size of 10 exceeded'), { code: 'ERR_BAD_RESPONSE' }))
    await expect(fetchResponse('https://example.test/axios-limit', {
      proxy: 'http://127.0.0.1:7890',
      maxBytes: 10,
      retryDelayMs: 0
    })).rejects.toThrow('响应超过 10 字节限制')
    expect(axiosRequest).toHaveBeenCalledTimes(1)

    // 3. 响应流提前 close（无 end/error）不应永久挂起
    axiosRequest.mockReset()
    axiosRequest.mockImplementation(async () => {
      const premature = new EventEmitter() as EventEmitter & { destroy: ReturnType<typeof vi.fn> }
      premature.destroy = vi.fn()
      setImmediate(() => premature.emit('close'))
      return { status: 200, statusText: 'OK', headers: {}, data: premature }
    })
    await expect(fetchResponse('https://example.test/premature-close', {
      proxy: 'http://127.0.0.1:7890',
      retry: false
    })).rejects.toThrow('响应流提前关闭')

    // 4. 204 空响应体构造 Response 不抛 TypeError
    axiosRequest.mockReset()
    axiosRequest.mockResolvedValueOnce({
      status: 204,
      statusText: 'No Content',
      headers: {},
      data: Readable.from([])
    })
    const emptyRes = await fetchResponse('https://example.test/no-content', {
      proxy: 'http://127.0.0.1:7890'
    })
    expect(emptyRes.status).toBe(204)
  })
})
