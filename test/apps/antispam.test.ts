import type { GroupMessage } from 'node-karin'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { handleAntispam, resetAntispamRuntime } from '@/apps/antispam'
import { defaultConfig } from '@/config/defaults'

const mocks = vi.hoisted(() => ({
  allBotIds: ['bot-1', 'bot-2'],
  groupModuleEnabled: true,
  appEnabled: true,
  fetchResponse: vi.fn()
}))

vi.mock('node-karin', async importOriginal => {
  const actual = await importOriginal<typeof import('node-karin')>()
  return {
    ...actual,
    getAllBotID: () => mocks.allBotIds
  }
})

vi.mock('@/services/http', async importOriginal => {
  const actual = await importOriginal<typeof import('@/services/http')>()
  return {
    ...actual,
    fetchResponse: mocks.fetchResponse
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
    defaultConfig.antispam.smallImageMaxSide = 300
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

  it('skips Milky-flattened merged forwards instead of treating them as image spam', async () => {
    // Milky 适配器把合并转发摊平成 N 个 image 元素，forward 痕迹只在 rawEvent.data.segments 里
    const flattened = Array.from({ length: 6 }, (_, i) => ({
      type: 'image',
      file: `https://example.invalid/flat-${i}.png`
    }))
    const event = createGroupEvent({
      messageId: 'flat-1',
      elements: flattened,
      rawEvent: {
        event_type: 'message_receive',
        data: { segments: [{ type: 'forward', data: { forward_id: 'fw-1' } }] }
      }
    })

    await handleAntispam(event)

    expect(event.reply).not.toHaveBeenCalled()
    // 小图判定会去拉图片头，跳过转发时不该为它发任何 HTTP 请求
    expect(mocks.fetchResponse).not.toHaveBeenCalled()
  })

  it('still warns on a real multi-image message without any forward segment', async () => {
    const images = Array.from({ length: 4 }, (_, i) => ({
      type: 'image',
      file: `https://example.invalid/plain-${i}.png`
    }))
    const event = createGroupEvent({
      messageId: 'plain-1',
      elements: images,
      rawEvent: { event_type: 'message_receive', data: { segments: images.map(() => ({ type: 'image' })) } }
    })

    await handleAntispam(event)

    expect(event.reply).toHaveBeenCalledTimes(1)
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

  it('ignores small images with element dimensions and counts large images accurately', async () => {
    defaultConfig.antispam.threshold = 4
    defaultConfig.antispam.smallImageMaxSide = 300

    const smallFour = Array.from({ length: 4 }, (_, i) => ({
      type: 'image',
      md5: `small-${i}`,
      width: 480,
      height: 270
    }))
    const smallEvent = createGroupEvent({ messageId: 'm-small', elements: smallFour })
    await handleAntispam(smallEvent)
    expect(smallEvent.reply).not.toHaveBeenCalled()
    expect(mocks.fetchResponse).not.toHaveBeenCalled()

    const mixedFour = [
      { type: 'image', md5: 'big-1', width: 1280, height: 720 },
      { type: 'image', md5: 'big-2', width: 1280, height: 720 },
      { type: 'image', md5: 'big-3', width: 1280, height: 720 },
      { type: 'image', md5: 'small-x', width: 480, height: 270 }
    ]
    const mixedUnder = createGroupEvent({ messageId: 'm-mixed-4', elements: mixedFour })
    await handleAntispam(mixedUnder)
    expect(mixedUnder.reply).not.toHaveBeenCalled()

    defaultConfig.antispam.threshold = 3
    const mixedHit = createGroupEvent({ messageId: 'm-mixed-3', elements: mixedFour })
    await handleAntispam(mixedHit)
    expect(mixedHit.reply).toHaveBeenCalledTimes(1)
    expect(mocks.fetchResponse).not.toHaveBeenCalled()

    resetAntispamRuntime()
    defaultConfig.antispam.threshold = 4
    const largeFour = Array.from({ length: 4 }, (_, i) => ({
      type: 'image',
      md5: `large-${i}`,
      width: 1280,
      height: 720
    }))
    const largeEvent = createGroupEvent({ messageId: 'm-large', elements: largeFour })
    await handleAntispam(largeEvent)
    expect(largeEvent.reply).toHaveBeenCalledTimes(1)
    expect(mocks.fetchResponse).not.toHaveBeenCalled()
  })

  it('disables small-image filtering when smallImageMaxSide is 0', async () => {
    defaultConfig.antispam.threshold = 4
    defaultConfig.antispam.smallImageMaxSide = 0

    const smallFour = Array.from({ length: 4 }, (_, i) => ({
      type: 'image',
      md5: `small-off-${i}`,
      width: 480,
      height: 270
    }))
    const event = createGroupEvent({ messageId: 'm-off', elements: smallFour })
    await handleAntispam(event)

    expect(event.reply).toHaveBeenCalledTimes(1)
    expect(mocks.fetchResponse).not.toHaveBeenCalled()
  })

  it('throttles Range fetches to candidate hits only, caches results, and falls back to normal image on failure', async () => {
    defaultConfig.antispam.threshold = 4
    defaultConfig.antispam.burstSeconds = 0
    defaultConfig.antispam.smallImageMaxSide = 300

    const gif480x270 = Buffer.alloc(16)
    gif480x270.write('GIF89a', 0, 'ascii')
    gif480x270.writeUInt16LE(480, 6)
    gif480x270.writeUInt16LE(270, 8)
    mocks.fetchResponse.mockImplementation(async () => new Response(gif480x270, { status: 206 }))

    // 2 张图未达到阈值 4：完全不发请求
    const belowThreshold = createGroupEvent({
      messageId: 'm-two',
      elements: [
        { type: 'image', file: 'https://img.example/a?fileid=A1&rkey=1' },
        { type: 'image', file: 'https://img.example/b?fileid=A2&rkey=1' }
      ]
    })
    await handleAntispam(belowThreshold)
    expect(belowThreshold.reply).not.toHaveBeenCalled()
    expect(mocks.fetchResponse).not.toHaveBeenCalled()

    // 4 张 480x270 候选命中：发起 Range 解析后不提醒
    const fourSmallUrls = Array.from({ length: 4 }, (_, i) => ({
      type: 'image',
      file: `https://img.example/g${i}?fileid=S${i}&rkey=1`
    }))
    const firstCandidate = createGroupEvent({ messageId: 'm-cand-1', elements: fourSmallUrls })
    await handleAntispam(firstCandidate)
    expect(firstCandidate.reply).not.toHaveBeenCalled()
    expect(mocks.fetchResponse).toHaveBeenCalledTimes(4)

    // 同一批图片第二次发送（换了 rkey）：全部命中缓存，不再请求
    const secondCandidate = createGroupEvent({
      messageId: 'm-cand-2',
      sender: { userId: 'u2', name: '测试成员2', role: 'member' },
      elements: Array.from({ length: 4 }, (_, i) => ({
        type: 'image',
        file: `https://img.example/g${i}?fileid=S${i}&rkey=2`
      }))
    })
    await handleAntispam(secondCandidate)
    expect(secondCandidate.reply).not.toHaveBeenCalled()
    expect(mocks.fetchResponse).toHaveBeenCalledTimes(4)

    // 请求超时/失败按正常图计，触发提醒
    mocks.fetchResponse.mockRejectedValue(new Error('network timeout'))
    const failingCandidate = createGroupEvent({
      messageId: 'm-fail',
      sender: { userId: 'u3', name: '测试成员3', role: 'member' },
      elements: Array.from({ length: 4 }, (_, i) => ({
        type: 'image',
        file: `https://img.example/fail${i}?fileid=F${i}&rkey=1`
      }))
    })
    await handleAntispam(failingCandidate)
    expect(failingCandidate.reply).toHaveBeenCalledTimes(1)
  })

  it('clears non-cooling bucket after small-image false positive without clearing active cooldown', async () => {
    defaultConfig.antispam.threshold = 4
    defaultConfig.antispam.burstSeconds = 5
    defaultConfig.antispam.smallImageMaxSide = 300

    // 先发 3 张未触发候选的图，再发 1 张小图凑到 4 张 -> 过滤后不命中并清空该桶
    const preThree = createGroupEvent({
      messageId: 'm-pre-3',
      elements: Array.from({ length: 3 }, (_, i) => ({ type: 'image', md5: `pre-${i}`, width: 480, height: 270 }))
    })
    const fourthSmall = createGroupEvent({
      messageId: 'm-fourth-small',
      elements: [{ type: 'image', md5: 'fourth-small', width: 480, height: 270 }]
    })
    const followUpBig = createGroupEvent({
      messageId: 'm-followup-big',
      elements: [{ type: 'image', md5: 'followup-big', width: 1280, height: 720 }]
    })
    await handleAntispam(preThree)
    await handleAntispam(fourthSmall)
    await handleAntispam(followUpBig)
    expect(fourthSmall.reply).not.toHaveBeenCalled()
    expect(followUpBig.reply).not.toHaveBeenCalled()

    // 冷却期内收到全小图候选不会清掉冷却状态
    const triggerBig = createGroupEvent({
      messageId: 'm-cd-1',
      sender: { userId: 'u-cd', name: '冷却用户', role: 'member' },
      elements: Array.from({ length: 4 }, (_, i) => ({ type: 'image', md5: `cd-big-${i}`, width: 1280, height: 720 }))
    })
    const coolingSmall = createGroupEvent({
      messageId: 'm-cd-2',
      sender: { userId: 'u-cd', name: '冷却用户', role: 'member' },
      elements: Array.from({ length: 4 }, (_, i) => ({ type: 'image', md5: `cd-small-${i}`, width: 480, height: 270 }))
    })
    const coolingBigAgain = createGroupEvent({
      messageId: 'm-cd-3',
      sender: { userId: 'u-cd', name: '冷却用户', role: 'member' },
      elements: Array.from({ length: 4 }, (_, i) => ({ type: 'image', md5: `cd-big2-${i}`, width: 1280, height: 720 }))
    })
    await handleAntispam(triggerBig)
    await handleAntispam(coolingSmall)
    await handleAntispam(coolingBigAgain)

    expect(triggerBig.reply).toHaveBeenCalledTimes(1)
    expect(coolingSmall.reply).not.toHaveBeenCalled()
    expect(coolingBigAgain.reply).not.toHaveBeenCalled()
  })

  it('pre-filters inline small images before burst accumulation and only Range-fetches unknown-size images', async () => {
    defaultConfig.antispam.threshold = 4
    defaultConfig.antispam.burstSeconds = 5
    defaultConfig.antispam.smallImageMaxSide = 300

    // 场景 1：先发 3 张自带宽高的小图，紧接着 3 秒内补发 1 张大图 -> 不会误合并成 4 张触发连发
    const threeInlineSmall = createGroupEvent({
      messageId: 'm-inline-small-3',
      elements: Array.from({ length: 3 }, (_, i) => ({ type: 'image', md5: `is-${i}`, width: 480, height: 270 }))
    })
    const oneBig = createGroupEvent({
      messageId: 'm-inline-big-1',
      elements: [{ type: 'image', md5: 'ib-1', width: 1280, height: 720 }]
    })
    await handleAntispam(threeInlineSmall)
    await handleAntispam(oneBig)
    expect(threeInlineSmall.reply).not.toHaveBeenCalled()
    expect(oneBig.reply).not.toHaveBeenCalled()
    expect(mocks.fetchResponse).not.toHaveBeenCalled()

    // 场景 2：混合消息（2 张内联小图 + 2 张内联大图 + 2 张无尺寸小图）-> 只对 2 张无尺寸图发起 Range 解析
    const gif480x270 = Buffer.alloc(16)
    gif480x270.write('GIF89a', 0, 'ascii')
    gif480x270.writeUInt16LE(480, 6)
    gif480x270.writeUInt16LE(270, 8)
    mocks.fetchResponse.mockImplementation(async () => new Response(gif480x270, { status: 206 }))

    const mixedEvent = createGroupEvent({
      messageId: 'm-mixed-inline-unknown',
      sender: { userId: 'u-mixed', name: '混合测试', role: 'member' },
      elements: [
        { type: 'image', md5: 'mix-s1', width: 480, height: 270 },
        { type: 'image', md5: 'mix-s2', width: 480, height: 270 },
        { type: 'image', md5: 'mix-b1', width: 1280, height: 720 },
        { type: 'image', md5: 'mix-b2', width: 1280, height: 720 },
        { type: 'image', file: 'https://img.example/u1?fileid=MIX_U1&rkey=1' },
        { type: 'image', file: 'https://img.example/u2?fileid=MIX_U2&rkey=1' }
      ]
    })
    await handleAntispam(mixedEvent)
    expect(mixedEvent.reply).not.toHaveBeenCalled()
    expect(mocks.fetchResponse).toHaveBeenCalledTimes(2)
  })
})
