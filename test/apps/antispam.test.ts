import type { GroupMessage } from 'node-karin'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { handleAntispam, resetAntispamRuntime } from '@/apps/antispam'
import { defaultConfig } from '@/config/defaults'

const mocks = vi.hoisted(() => ({
  allBotIds: ['bot-1', 'bot-2'],
  groupModuleEnabled: true,
  appEnabled: true
}))

vi.mock('node-karin', async importOriginal => {
  const actual = await importOriginal<typeof import('node-karin')>()
  return {
    ...actual,
    getAllBotID: () => mocks.allBotIds
  }
})

vi.mock('@/shared/appRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('@/shared/appRuntime')>()
  return {
    ...actual,
    isHiraAppEnabled: () => mocks.appEnabled,
    isGroupModuleEnabled: () => mocks.groupModuleEnabled
  }
})

const createGroupEvent = (overrides: Record<string, unknown> = {}) => {
  const reply = vi.fn(async () => ({ messageId: 'warn-1' }))
  const event = {
    selfId: 'bot-1',
    isGroup: true,
    groupId: '10001',
    messageId: 'msg-1',
    contact: { scene: 'group', peer: '10001' },
    sender: { userId: 'u1', name: '测试成员', role: 'member' },
    elements: [],
    reply,
    ...overrides
  }
  return event as unknown as GroupMessage & { reply: typeof reply }
}

describe('antispam group handler', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetAntispamRuntime()
    mocks.appEnabled = true
    mocks.groupModuleEnabled = true
    mocks.allBotIds = ['bot-1', 'bot-2']
    defaultConfig.antispam.enabled = true
    defaultConfig.antispam.dryRun = false
    defaultConfig.antispam.groupIds = ''
    defaultConfig.antispam.liveGroupIds = ''
    defaultConfig.antispam.selfIds = ''
    defaultConfig.antispam.mode = 'single'
    defaultConfig.antispam.threshold = 3
    defaultConfig.antispam.burstSeconds = 5
    defaultConfig.antispam.textThreshold = 1000
    defaultConfig.antispam.windowSeconds = 600
    defaultConfig.antispam.windowThreshold = 6
    defaultConfig.antispam.cooldownSeconds = 60
    defaultConfig.antispam.ignoreBots = true
    defaultConfig.antispam.ignoreAdmins = true
    defaultConfig.antispam.text = '刷屏了（{count}）'
  })

  it('counts repeated identical images on the same Bot so spamming one sticker cannot bypass burst detection', async () => {
    const imgElement = { type: 'image', md5: 'SAME_STICKER_MD5' }
    const e1 = createGroupEvent({ messageId: 'm1', elements: [imgElement] })
    const e2 = createGroupEvent({ messageId: 'm2', elements: [imgElement] })
    const e3 = createGroupEvent({ messageId: 'm3', elements: [imgElement] })

    await handleAntispam(e1)
    await handleAntispam(e2)
    await handleAntispam(e3)

    expect(e1.reply).not.toHaveBeenCalled()
    expect(e2.reply).not.toHaveBeenCalled()
    expect(e3.reply).toHaveBeenCalledTimes(1)
  })

  it('deduplicates the same message delivered across multiple Bots', async () => {
    const imgElement = { type: 'image', md5: 'MULTI_BOT_MD5' }
    const fromBot1 = createGroupEvent({ selfId: 'bot-1', messageId: 'm1', elements: [imgElement, imgElement] })
    const fromBot2 = createGroupEvent({ selfId: 'bot-2', messageId: 'm1', elements: [imgElement, imgElement] })

    await handleAntispam(fromBot1)
    await handleAntispam(fromBot2)

    // 同一条 2 图消息被两个 Bot 投递，不能合并算成 4 张而误触发阈值 3
    expect(fromBot1.reply).not.toHaveBeenCalled()
    expect(fromBot2.reply).not.toHaveBeenCalled()
  })

  it('counts repeated identical stickers accurately across multiple Bots without double-counting', async () => {
    const imgElement = { type: 'image', md5: 'MULTI_BOT_REPEAT_MD5' }
    // 阈值 = 3，双 Bot 依次收到用户连发的第 1、2、3 张相同表情包
    const m1Bot1 = createGroupEvent({ selfId: 'bot-1', messageId: 'm1', elements: [imgElement] })
    const m1Bot2 = createGroupEvent({ selfId: 'bot-2', messageId: 'm1', elements: [imgElement] })
    const m2Bot1 = createGroupEvent({ selfId: 'bot-1', messageId: 'm2', elements: [imgElement] })
    const m2Bot2 = createGroupEvent({ selfId: 'bot-2', messageId: 'm2', elements: [imgElement] })
    const m3Bot2 = createGroupEvent({ selfId: 'bot-2', messageId: 'm3', elements: [imgElement] })
    const m3Bot1 = createGroupEvent({ selfId: 'bot-1', messageId: 'm3', elements: [imgElement] })

    await handleAntispam(m1Bot1)
    await handleAntispam(m1Bot2)
    await handleAntispam(m2Bot1)
    await handleAntispam(m2Bot2)
    // 连发第 2 张时双 Bot 均不能提前触发阈值 3
    expect(m1Bot1.reply).not.toHaveBeenCalled()
    expect(m1Bot2.reply).not.toHaveBeenCalled()
    expect(m2Bot1.reply).not.toHaveBeenCalled()
    expect(m2Bot2.reply).not.toHaveBeenCalled()

    await handleAntispam(m3Bot2)
    await handleAntispam(m3Bot1)
    // 连发第 3 张时仅触发 1 次提醒，且先到的 bot-2 响应、后到的 bot-1 去重
    expect(m3Bot2.reply).toHaveBeenCalledTimes(1)
    expect(m3Bot1.reply).not.toHaveBeenCalled()
  })

  it('skips forward messages, other Bots, admins, and dryRun groups', async () => {
    const fourImages = Array.from({ length: 4 }, (_, i) => ({ type: 'image', md5: `img-${i}` }))

    const forwarded = createGroupEvent({ elements: [{ type: 'forward' }, ...fourImages] })
    await handleAntispam(forwarded)
    expect(forwarded.reply).not.toHaveBeenCalled()

    const botSender = createGroupEvent({ sender: { userId: 'bot-2', name: 'OtherBot', role: 'member' }, elements: fourImages })
    await handleAntispam(botSender)
    expect(botSender.reply).not.toHaveBeenCalled()

    const adminSender = createGroupEvent({ sender: { userId: 'admin-1', name: 'Admin', role: 'admin' }, elements: fourImages })
    await handleAntispam(adminSender)
    expect(adminSender.reply).not.toHaveBeenCalled()

    defaultConfig.antispam.liveGroupIds = '99999'
    const dryGroup = createGroupEvent({ groupId: '10001', contact: { scene: 'group', peer: '10001' }, elements: fourImages })
    await handleAntispam(dryGroup)
    expect(dryGroup.reply).not.toHaveBeenCalled()
  })

  it('triggers on longMsg elements when textThreshold is enabled', async () => {
    const longEvent = createGroupEvent({ elements: [{ type: 'longMsg', id: 'long-1' }] })
    await handleAntispam(longEvent)

    expect(longEvent.reply).toHaveBeenCalledTimes(1)
  })
})
