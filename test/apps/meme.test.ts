import type { Message } from 'node-karin'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { memeHandler } from '@/apps/meme'
import { defaultConfig } from '@/config/defaults'
import { clearMemeCaches } from '@/meme/service'

const mocks = vi.hoisted(() => ({
  groupModuleEnabled: true,
  appEnabled: true,
  replyImage: vi.fn(async () => undefined),
  replyPlainText: vi.fn(async () => undefined),
  sendForwardOrFallback: vi.fn(async () => undefined),
  getRandomMemeImages: vi.fn(),
  searchMemeImages: vi.fn()
}))

vi.mock('@/shared/appRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('@/shared/appRuntime')>()
  return {
    ...actual,
    isHiraAppEnabled: () => mocks.appEnabled,
    isGroupModuleEnabled: () => mocks.groupModuleEnabled
  }
})

vi.mock('@/services/message', () => ({
  replyImage: mocks.replyImage,
  replyPlainText: mocks.replyPlainText
}))

vi.mock('@/services/resolverForward', () => ({
  sendForwardOrFallback: mocks.sendForwardOrFallback
}))

vi.mock('@/meme/service', async importOriginal => {
  const actual = await importOriginal<typeof import('@/meme/service')>()
  return {
    ...actual,
    getRandomMemeImages: mocks.getRandomMemeImages,
    searchMemeImages: mocks.searchMemeImages
  }
})

const eventOf = (msg: string) => ({
  msg,
  groupId: '10001',
  userId: 'u1',
  selfId: 'bot-1',
  contact: { scene: 'group', peer: '10001' }
}) as unknown as Message

describe('meme command handler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearMemeCaches()
    mocks.appEnabled = true
    mocks.groupModuleEnabled = true
    defaultConfig.meme.enabled = true
    defaultConfig.meme.cooldownSeconds = 30
    defaultConfig.meme.defaultCount = 5
    defaultConfig.meme.maxCount = 20
  })

  it('passes through to next() when light:meme group switch is disabled', async () => {
    mocks.groupModuleEnabled = false
    const next = vi.fn()

    await memeHandler(eventOf('#随机猫猫'), next)

    expect(next).toHaveBeenCalledTimes(1)
    expect(mocks.getRandomMemeImages).not.toHaveBeenCalled()
  })

  it('does not burn cooldown when search returns zero results, then enforces cooldown after a hit', async () => {
    const next = vi.fn()
    mocks.searchMemeImages.mockResolvedValueOnce([])

    await memeHandler(eventOf('#搜表情 不存在的梗'), next)
    expect(mocks.replyPlainText).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('未找到'))

    // 紧接着立即重试不应触发冷却
    mocks.searchMemeImages.mockResolvedValueOnce(['https://cdn.example.test/1.jpg', 'https://cdn.example.test/2.jpg'])
    await memeHandler(eventOf('#搜表情 猫猫'), next)
    expect(mocks.sendForwardOrFallback).toHaveBeenCalledTimes(1)

    // 成功后再搜才应进入冷却
    mocks.replyPlainText.mockClear()
    await memeHandler(eventOf('#搜表情 猫猫'), next)
    expect(mocks.replyPlainText).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('冷却中'))
  })

  it('does not burn cooldown when random category source fails', async () => {
    const next = vi.fn()
    mocks.getRandomMemeImages.mockResolvedValueOnce([])

    await memeHandler(eventOf('#随机猫猫'), next)
    expect(mocks.replyPlainText).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('暂时不可用'))

    mocks.getRandomMemeImages.mockResolvedValueOnce(['https://cdn.example.test/cat.jpg'])
    await memeHandler(eventOf('#随机猫猫 1'), next)
    expect(mocks.replyImage).toHaveBeenCalledWith(expect.anything(), 'https://cdn.example.test/cat.jpg')
  })

  it('guards concurrent in-flight requests for the same scope and category before cooldown is recorded', async () => {
    const next = vi.fn()
    let release!: (urls: string[]) => void
    mocks.getRandomMemeImages.mockImplementationOnce(() => new Promise<string[]>(resolve => { release = resolve }))

    const first = memeHandler(eventOf('#随机猫猫 1'), next)
    await memeHandler(eventOf('#随机猫猫 1'), next)
    expect(mocks.replyPlainText).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('正在获取'))
    expect(mocks.getRandomMemeImages).toHaveBeenCalledTimes(1)

    release(['https://cdn.example.test/cat.jpg'])
    await first
    expect(mocks.replyImage).toHaveBeenCalledTimes(1)
  })
})
