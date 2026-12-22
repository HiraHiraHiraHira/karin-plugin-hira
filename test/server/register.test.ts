import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { maskSensitiveConfig } from '@/config/sensitive'
import type { HiraConfig } from '@/types/config'

type RouteHandler = (req: MockRequest, res: MockResponse, next?: () => void) => void

type MockRequest = {
  body?: Record<string, unknown>
  params: Record<string, string>
  headers?: Record<string, string>
}

type MockResponse = {
  statusCode: number
  headers: Record<string, string>
  body: unknown
  status: (code: number) => MockResponse
  json: (payload: unknown) => MockResponse
  type: (contentType: string) => MockResponse
  send: (payload: unknown) => MockResponse
  setHeader: (name: string, value: string) => void
}

const createMockResponse = (): MockResponse => {
  const res: MockResponse = {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code: number) {
      res.statusCode = code
      return res
    },
    json(payload: unknown) {
      res.body = payload
      return res
    },
    type() {
      return res
    },
    send(payload: unknown) {
      res.body = payload
      return res
    },
    setHeader(name: string, value: string) {
      res.headers[name] = value
    }
  }
  return res
}

const routes: Array<{ method: string, path: string, handlers: RouteHandler[] }> = []

const mocks = vi.hoisted(() => ({
  authPass: true,
  config: undefined as unknown as HiraConfig,
  saveAllConfig: vi.fn(),
  saveConfigModule: vi.fn(),
  loggerInfo: vi.fn(),
  loggerError: vi.fn(),
  karinUse: vi.fn()
}))

vi.mock('node-karin', () => ({
  app: { use: mocks.karinUse },
  authMiddleware: vi.fn((_req: MockRequest, res: MockResponse, next?: () => void) => {
    if (!mocks.authPass) {
      res.status(401).json({ success: false, message: 'unauthorized' })
      return
    }
    next?.()
  }),
  logger: {
    info: mocks.loggerInfo,
    error: mocks.loggerError
  }
}))

vi.mock('node-karin/express', () => {
  const createRouter = () => ({
    use: vi.fn(),
    get: vi.fn((routePath: string, ...handlers: RouteHandler[]) => {
      routes.push({ method: 'GET', path: routePath, handlers })
    }),
    post: vi.fn((routePath: string, ...handlers: RouteHandler[]) => {
      routes.push({ method: 'POST', path: routePath, handlers })
    }),
    put: vi.fn((routePath: string, ...handlers: RouteHandler[]) => {
      routes.push({ method: 'PUT', path: routePath, handlers })
    })
  })
  return {
    default: {
      Router: vi.fn(() => createRouter()),
      json: vi.fn(() => vi.fn()),
      urlencoded: vi.fn(() => vi.fn()),
      static: vi.fn(() => vi.fn())
    }
  }
})

vi.mock('@/config', () => ({
  readAllConfig: () => structuredClone(mocks.config),
  saveAllConfig: (next: HiraConfig) => {
    mocks.config = structuredClone(next)
    mocks.saveAllConfig(next)
  },
  saveConfigModule: (moduleName: keyof HiraConfig, value: HiraConfig[keyof HiraConfig]) => {
    mocks.config = { ...mocks.config, [moduleName]: structuredClone(value) }
    mocks.saveConfigModule(moduleName, value)
  }
}))

const invokeRoute = (method: string, routePath: string, req: Partial<MockRequest> = {}) => {
  const matched = routes.find(route => route.method === method && route.path === routePath)
  if (!matched) throw new Error(`Route not registered: ${method} ${routePath}`)
  const request: MockRequest = {
    params: req.params ?? {},
    body: req.body,
    headers: req.headers
  }
  const response = createMockResponse()
  let index = 0
  const next = () => {
    const handler = matched.handlers[index++]
    if (handler) handler(request, response, next)
  }
  next()
  return response
}

describe('server config & cookie routes', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    mocks.authPass = true
    mocks.config = structuredClone(defaultConfig)
    mocks.config.ai.apiKey = 'sk-real-secret-key'
    mocks.config.music.cookies.netease = 'MUSIC_U=secret-token'
    mocks.config.resolver.cookies.bilibili = 'SESSDATA=secret-bili'
    if (routes.length === 0) {
      await import('@/server/register')
    }
  })

  it('enforces authMiddleware across all API routes', () => {
    mocks.authPass = false
    for (const [method, routePath] of [
      ['GET', '/v1/config'],
      ['GET', '/v1/config/:module'],
      ['POST', '/v1/config'],
      ['POST', '/v1/config/:module'],
      ['POST', '/v1/cookies/export']
    ] as const) {
      const res = invokeRoute(method, routePath, { params: { module: 'app' }, body: {} })
      expect(res.statusCode, `${method} ${routePath} must require auth`).toBe(401)
    }
  })

  it('masks sensitive config fields on GET /v1/config and restores masked values on save', () => {
    const getRes = invokeRoute('GET', '/v1/config')
    expect(getRes.statusCode).toBe(200)
    const masked = (getRes.body as { data: HiraConfig }).data
    expect(masked.ai.apiKey).toBe('********')
    expect(masked.music.cookies.netease).toBe('********')
    expect(masked).toEqual(maskSensitiveConfig(mocks.config))

    const saveRes = invokeRoute('POST', '/v1/config', {
      body: {
        config: {
          ...masked,
          app: { ...masked.app, replyPrefix: 'Hira' }
        }
      }
    })
    expect(saveRes.statusCode).toBe(200)
    expect(mocks.config.app.replyPrefix).toBe('Hira')
    // 原掩码提交应保留真实密钥
    expect(mocks.config.ai.apiKey).toBe('sk-real-secret-key')
    expect(mocks.config.music.cookies.netease).toBe('MUSIC_U=secret-token')
  })

  it('supports dot-key patches on POST /v1/config/:module and rejects unknown modules', () => {
    const badRes = invokeRoute('POST', '/v1/config/:module', {
      params: { module: 'nonexistent' },
      body: { enabled: false }
    })
    expect(badRes.statusCode).toBe(400)

    const okRes = invokeRoute('POST', '/v1/config/:module', {
      params: { module: 'music' },
      body: { 'card.oidb.enabled': false, pageSize: 15 }
    })
    expect(okRes.statusCode).toBe(200)
    expect(mocks.saveConfigModule).toHaveBeenCalledWith(
      'music',
      expect.objectContaining({
        pageSize: 15,
        card: expect.objectContaining({
          oidb: { enabled: false }
        })
      })
    )
  })

  it('blocks prototype pollution payloads on POST /v1/config', () => {
    const jsonPayload = JSON.parse('{"__proto__":{"pollutedJson":true},"app":{"replyPrefix":"SafeJson"}}') as Record<string, unknown>
    const jsonRes = invokeRoute('POST', '/v1/config', { body: jsonPayload })
    expect(jsonRes.statusCode).toBe(200)
    expect(({} as Record<string, unknown>).pollutedJson).toBeUndefined()
    expect(mocks.config.app.replyPrefix).toBe('SafeJson')

    const res = invokeRoute('POST', '/v1/config', {
      body: {
        '__proto__.pollutedServer': true,
        'constructor.prototype.pollutedServer': true,
        'app.replyPrefix': 'Safe'
      }
    })
    expect(res.statusCode).toBe(200)
    expect(({} as Record<string, unknown>).pollutedServer).toBeUndefined()
    expect(mocks.config.app.replyPrefix).toBe('Safe')
  })

  it('rejects null config wrapper, invalid config values, and preserves mixed flat/nested module patches', () => {
    const nullWrapper = invokeRoute('POST', '/v1/config', { body: { config: null } })
    expect(nullWrapper.statusCode).toBe(400)

    const invalidNumber = invokeRoute('POST', '/v1/config/:module', {
      params: { module: 'music' },
      body: { pageSize: 999 }
    })
    expect(invalidNumber.statusCode).toBe(400)

    const fractionalPageSize = invokeRoute('POST', '/v1/config/:module', {
      params: { module: 'music' },
      body: { pageSize: 2.5 }
    })
    expect(fractionalPageSize.statusCode).toBe(400)
    expect((fractionalPageSize.body as { message?: string }).message).toContain('必须是整数')

    const mixedRes = invokeRoute('POST', '/v1/config/:module', {
      params: { module: 'music' },
      body: {
        'card.oidb.enabled': false,
        card: { textFallback: false }
      }
    })
    expect(mixedRes.statusCode).toBe(200)
    expect(mocks.config.music.card.oidb.enabled).toBe(false)
    expect(mocks.config.music.card.textFallback).toBe(false)
  })

  it('returns raw music and resolver cookies on authenticated POST /v1/cookies/export', () => {
    const res = invokeRoute('POST', '/v1/cookies/export')
    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject({
      success: true,
      data: {
        music: { netease: 'MUSIC_U=secret-token' },
        resolver: { bilibili: 'SESSDATA=secret-bili' }
      }
    })
  })
})
