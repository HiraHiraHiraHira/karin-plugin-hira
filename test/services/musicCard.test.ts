import type { Message } from 'node-karin'
import { logger } from 'node-karin'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import type { MusicPlayable } from '@/music/types'
import type { HiraConfig } from '@/types/config'

const mocks = vi.hoisted(() => ({
  config: {} as HiraConfig,
  fetchJson: vi.fn(),
  sendOidbMusicCard: vi.fn()
}))

vi.mock('@/config', () => ({
  Config: mocks.config
}))

vi.mock('@/services/http', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/http')>()
  return {
    ...actual,
    fetchJson: mocks.fetchJson
  }
})

vi.mock('@/services/musicOidb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/musicOidb')>()
  return {
    ...actual,
    sendOidbMusicCard: mocks.sendOidbMusicCard
  }
})

import { musicCardStatus, musicCardStatusText } from '@/apps/musicCardStatus'
import { cardStatusSnapshot, channelBlocked, resetMusicCardState, sendMusicCard } from '@/services/musicCard'

const createPlayable = (overrides: Partial<MusicPlayable['item']> = {}, audioUrl = 'https://audio.example.test/song.mp3'): MusicPlayable => ({
  item: {
    id: '186016',
    source: 'netease',
    title: '晴天',
    artists: ['周杰伦'],
    pageUrl: 'https://music.163.com/#/song?id=186016',
    coverUrl: 'https://img.example.test/cover.jpg',
    ...overrides
  },
  audioUrl
})

const createEvent = (overrides: Record<string, unknown> = {}) => {
  const reply = vi.fn(async (..._args: unknown[]) => ({ messageId: 'm1' }))
  const event = {
    selfId: '10000',
    userId: '20001',
    isGroup: true,
    isMaster: false,
    isAdmin: false,
    contact: { scene: 'group', peer: '90001' },
    sender: { userId: '20001', name: '测试用户' },
    reply,
    bot: {
      selfId: '10000',
      adapter: { standard: 'onebot11' }
    },
    ...overrides
  } as unknown as Message
  return { event, reply }
}

describe('sendMusicCard channel chain, breaker, fallback, and secret redaction', () => {
  beforeEach(() => {
    Object.assign(mocks.config, structuredClone(defaultConfig))
    mocks.fetchJson.mockReset()
    mocks.sendOidbMusicCard.mockReset()
    resetMusicCardState()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('short-circuits on the first succeeding channel (never sends duplicate cards)', async () => {
    const { event, reply } = createEvent()
    mocks.config.music.card.ark.key = 'ark-secret-123'

    await sendMusicCard(event, createPlayable({ source: 'netease', id: '186016' }))

    expect(reply).toHaveBeenCalledTimes(1)
    expect(mocks.sendOidbMusicCard).not.toHaveBeenCalled()
    expect(mocks.fetchJson).not.toHaveBeenCalled()
    const snapshot = cardStatusSnapshot()
    expect(snapshot.stats.platform.ok).toBe(1)
    expect(snapshot.stats.oidb.ok).toBe(0)
  })

  it('skips platform for non-numeric netease ID or unmapped sources and falls through to oidb', async () => {
    const { event, reply } = createEvent()
    mocks.sendOidbMusicCard.mockResolvedValue(undefined)

    await sendMusicCard(event, createPlayable({ source: 'netease', id: 'non-numeric' }))
    await sendMusicCard(event, createPlayable({ source: 'qq', id: '002qU5aY3Qu24y' }))

    expect(mocks.sendOidbMusicCard).toHaveBeenCalledTimes(2)
    expect(reply).not.toHaveBeenCalled()
    expect(cardStatusSnapshot().stats.platform.skip).toBe(2)
    expect(cardStatusSnapshot().stats.oidb.ok).toBe(2)
  })

  it('validates ark response shape, retries on failure, and respects attachCover', async () => {
    const { event, reply } = createEvent()
    mocks.config.music.card.channels = ['ark', 'music']
    mocks.config.music.card.ark.key = 'secret-key'
    mocks.config.music.card.ark.retries = 1
    mocks.config.music.card.ark.attachCover = false
    mocks.fetchJson
      .mockResolvedValueOnce({ code: 500, data: null })
      .mockResolvedValueOnce({
        code: 200,
        data: { app: 'com.tencent.music', meta: {}, prompt: '[分享]', view: 'music' }
      })

    await sendMusicCard(event, createPlayable({ source: 'qq', id: '002qU5aY3Qu24y' }))

    expect(mocks.fetchJson).toHaveBeenCalledTimes(2)
    const elements = reply.mock.calls[0]?.[0] as Array<{ type?: string }>
    expect(elements.some(el => el.type === 'json')).toBe(true)
    expect(elements.some(el => el.type === 'image')).toBe(false)

    // Incomplete ark payload (missing required fields) must fall back to music channel
    mocks.config.music.card.ark.retries = 0
    mocks.fetchJson.mockResolvedValueOnce({ code: 200, data: { app: 'only-app' } })
    reply.mockClear()

    await sendMusicCard(event, createPlayable({ source: 'qq', id: '002qU5aY3Qu24y' }))
    expect(cardStatusSnapshot().stats.ark.fail).toBe(1)
    expect(cardStatusSnapshot().stats.music.ok).toBe(1)
  })

  it('skips ark when key is blank, format is unmapped, or audioUrl/coverUrl is missing', async () => {
    const { event } = createEvent()
    mocks.config.music.card.channels = ['ark', 'music']

    // Blank key
    mocks.config.music.card.ark.key = ''
    await sendMusicCard(event, createPlayable())
    expect(mocks.fetchJson).not.toHaveBeenCalled()

    // Unmapped format (kuwo defaults to "")
    mocks.config.music.card.ark.key = 'has-key'
    await sendMusicCard(event, createPlayable({ source: 'kuwo' }))
    expect(mocks.fetchJson).not.toHaveBeenCalled()

    // Missing coverUrl
    await sendMusicCard(event, createPlayable({ source: 'qq', coverUrl: '' }))
    expect(mocks.fetchJson).not.toHaveBeenCalled()

    // Missing audioUrl
    await sendMusicCard(event, createPlayable({ source: 'qq' }, ''))
    expect(mocks.fetchJson).not.toHaveBeenCalled()

    expect(cardStatusSnapshot().stats.ark.skip).toBe(4)
    expect(cardStatusSnapshot().stats.music.ok).toBe(4)
  })

  it('trips breaker on oidb and ark at failThreshold, recovers after cooldown, and never trips on platform/music', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-21T00:00:00Z'))

    const { event, reply } = createEvent()
    mocks.config.music.card.channels = ['oidb', 'ark', 'music']
    mocks.config.music.card.ark.key = 'test-key'
    mocks.config.music.card.breaker.failThreshold = 2
    mocks.config.music.card.breaker.cooldownSeconds = 60
    mocks.sendOidbMusicCard.mockRejectedValue(new Error('oidb down'))
    mocks.fetchJson.mockRejectedValue(new Error('ark timeout'))

    await sendMusicCard(event, createPlayable({ source: 'qq' }))
    expect(channelBlocked('oidb', mocks.config.music.card)).toBe(false)
    expect(channelBlocked('ark', mocks.config.music.card)).toBe(false)

    await sendMusicCard(event, createPlayable({ source: 'qq' }))
    expect(channelBlocked('oidb', mocks.config.music.card)).toBe(true)
    expect(channelBlocked('ark', mocks.config.music.card)).toBe(true)

    // While blocked, neither oidb nor ark is invoked
    mocks.sendOidbMusicCard.mockClear()
    mocks.fetchJson.mockClear()
    await sendMusicCard(event, createPlayable({ source: 'qq' }))
    expect(mocks.sendOidbMusicCard).not.toHaveBeenCalled()
    expect(mocks.fetchJson).not.toHaveBeenCalled()

    // After cooldown expires, channels automatically recover
    vi.advanceTimersByTime(61_000)
    mocks.sendOidbMusicCard.mockResolvedValueOnce(undefined)
    await sendMusicCard(event, createPlayable({ source: 'qq' }))
    expect(mocks.sendOidbMusicCard).toHaveBeenCalledTimes(1)
    expect(channelBlocked('oidb', mocks.config.music.card)).toBe(false)

    // Dumb channels (platform / music) must never trip the breaker even after repeated failures
    mocks.config.music.card.channels = ['music']
    reply.mockRejectedValueOnce(new Error('send err 1'))
    reply.mockResolvedValueOnce({ messageId: 'fallback-1' })
    await sendMusicCard(event, createPlayable())
    reply.mockRejectedValueOnce(new Error('send err 2'))
    reply.mockResolvedValueOnce({ messageId: 'fallback-2' })
    await sendMusicCard(event, createPlayable())
    expect(channelBlocked('music', mocks.config.music.card)).toBe(false)
    expect(channelBlocked('platform', mocks.config.music.card)).toBe(false)
  })

  it('falls back to plain text when all channels fail or are disabled', async () => {
    const { event, reply } = createEvent()
    mocks.config.music.card.channels = ['platform', 'music']
    mocks.config.music.card.platform.enabled = false
    mocks.config.music.card.music.enabled = false

    await sendMusicCard(event, createPlayable())

    expect(reply).toHaveBeenCalledTimes(1)
    expect(reply).toHaveBeenCalledWith('晴天 - 周杰伦\nhttps://music.163.com/#/song?id=186016')
  })

  it('redacts ark.key and proxy credentials from failure logs, recent records, and #点歌卡片状态', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => undefined as never)
    const { event } = createEvent()
    const secretKey = 'super_secret+ark/key=999'
    const encodedKey = encodeURIComponent(secretKey)
    mocks.config.music.card.channels = ['ark', 'music']
    mocks.config.music.card.ark.key = secretKey
    mocks.config.music.card.ark.retries = 1
    mocks.fetchJson.mockRejectedValue(
      new Error(`fetch failed: https://apii.xianyuw.cn/api/v1/qq-musicArk?key=${encodedKey}&raw=${secretKey} via http://alice:topsecret@10.0.0.2:7890`)
    )

    await sendMusicCard(event, createPlayable({ source: 'qq' }))

    const snapshot = cardStatusSnapshot()
    const statusText = musicCardStatusText()
    const logged = warnSpy.mock.calls.map(call => call.map(String).join(' ')).join('\n')

    for (const surface of [logged, statusText, JSON.stringify(snapshot)]) {
      expect(surface).not.toContain(secretKey)
      expect(surface).not.toContain(encodedKey)
      expect(surface).not.toContain('topsecret')
      expect(surface).not.toContain('alice:topsecret')
    }
    expect(statusText).toContain('已配置 key')
    expect(statusText).toContain('***')
  })

  it('denies non-admin callers on #点歌卡片状态 and replies with status to admins', async () => {
    const handler = (musicCardStatus as unknown as { fnc: (e: Message) => Promise<unknown> }).fnc

    const nonAdmin = createEvent({ isMaster: false, isAdmin: false })
    await handler(nonAdmin.event)
    expect(String(nonAdmin.reply.mock.calls[0]?.[0])).toContain('仅管理员/群主/机器人主人')

    const admin = createEvent({ isMaster: false, isAdmin: true })
    await handler(admin.event)
    expect(String(admin.reply.mock.calls[0]?.[0])).toContain('点歌卡片状态')
  })
})
