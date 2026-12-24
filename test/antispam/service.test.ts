import { describe, expect, it } from 'vitest'

import { AntispamTracker, countImageElements, countTextLength, hasForwardElements, hasRawForward, imageIdentity, isSelfAllowed, isSmallImage, messageSignature, parseSelfIds, type AntispamRule } from '@/antispam/service'

const baseRule: AntispamRule = {
  mode: 'single',
  threshold: 4,
  burstSeconds: 0,
  textThreshold: 0,
  windowSeconds: 600,
  windowThreshold: 6,
  cooldownSeconds: 600
}

const at = (seconds: number) => seconds * 1000
const metric = (images: number, textLength = 0) => ({ images, textLength })

describe('countImageElements', () => {
  it('只数图片段，合并转发与文字不算', () => {
    expect(countImageElements([
      { type: 'image' },
      { type: 'text' },
      { type: 'forward' },
      { type: 'image' }
    ])).toBe(2)
    expect(countImageElements(undefined)).toBe(0)
  })
})

describe('messageSignature', () => {
  it('同一张图不同 rkey 指纹一致，不同图指纹不同', () => {
    const a = messageSignature([{ type: 'image', file: 'https://x/download?fileid=ABC&rkey=111' }])
    const b = messageSignature([{ type: 'image', file: 'https://x/download?fileid=ABC&rkey=222' }])
    const c = messageSignature([{ type: 'image', file: 'https://x/download?fileid=DEF&rkey=111' }])
    expect(a).toBe(b)
    expect(a).not.toBe(c)
  })

  it('文本去掉首尾空白后一致，内容不同则不同', () => {
    expect(messageSignature([{ type: 'text', text: ' 你好 ' }]))
      .toBe(messageSignature([{ type: 'text', text: '你好' }]))
    expect(messageSignature([{ type: 'text', text: '你好' }]))
      .not.toBe(messageSignature([{ type: 'text', text: '你好呀' }]))
  })

  it('空消息返回空指纹', () => {
    expect(messageSignature(undefined)).toBe('')
    expect(messageSignature([])).toBe('')
  })

  it('图片拿不到稳定身份时返回空指纹，宁可不去重', () => {
    expect(messageSignature([{ type: 'image', file: '' }])).toBe('')
  })
})

describe('countTextLength', () => {
  it('只数正文，@ 和表情不算', () => {
    expect(countTextLength([
      { type: 'at', text: '@某人' },
      { type: 'text', text: ' 一二三四五 ' },
      { type: 'face' },
      { type: 'text', text: '六七' }
    ])).toBe(7)
    expect(countTextLength(undefined)).toBe(0)
  })
})

describe('AntispamTracker 单条口径', () => {
  it('一条消息 3 张不提醒，4 张提醒', () => {
    const tracker = new AntispamTracker()
    const three = tracker.record('g:u', metric(3), at(0), baseRule)
    expect(three.fire).toBe(false)
    expect(three.singleCount).toBe(3)

    const four = tracker.record('g:u', metric(4), at(10), baseRule)
    expect(four.hit).toBe(true)
    expect(four.rule).toBe('single')
    expect(four.fire).toBe(true)
  })

  it('冷却期内再次超限只标记 cooling，不发提醒', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:u', metric(4), at(0), baseRule)
    const second = tracker.record('g:u', metric(5), at(60), baseRule)
    expect(second.hit).toBe(true)
    expect(second.cooling).toBe(true)
    expect(second.fire).toBe(false)
  })

  it('冷却结束后可以再次提醒', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:u', metric(4), at(0), baseRule)
    const again = tracker.record('g:u', metric(4), at(601), baseRule)
    expect(again.fire).toBe(true)
  })

  it('不同的人各算各的', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:a', metric(4), at(0), baseRule)
    const other = tracker.record('g:b', metric(4), at(1), baseRule)
    expect(other.fire).toBe(true)
  })
})

describe('AntispamTracker 连发合并', () => {
  const rule: AntispamRule = { ...baseRule, burstSeconds: 3 }

  it('拆成多条单图消息，间隔在 3 秒内累计到 4 张才提醒', () => {
    const tracker = new AntispamTracker()
    expect(tracker.record('g:u', metric(1), at(0), rule).fire).toBe(false)
    expect(tracker.record('g:u', metric(1), at(1), rule).fire).toBe(false)
    expect(tracker.record('g:u', metric(1), at(2), rule).fire).toBe(false)
    const hit = tracker.record('g:u', metric(1), at(2.8), rule)
    expect(hit.rule).toBe('burst')
    expect(hit.burstCount).toBe(4)
    expect(hit.fire).toBe(true)
  })

  it('间隔超过连发窗口就各自重新算', () => {
    const tracker = new AntispamTracker()
    expect(tracker.record('g:u', metric(2), at(0), rule).fire).toBe(false)
    expect(tracker.record('g:u', metric(2), at(10), rule).fire).toBe(false)
  })

  it('burstSeconds 为 0 时不合并', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:u', metric(2), at(0), baseRule)
    const verdict = tracker.record('g:u', metric(2), at(0.5), baseRule)
    expect(verdict.rule).toBeNull()
    expect(verdict.fire).toBe(false)
  })
})

describe('AntispamTracker 长文口径', () => {
  const rule: AntispamRule = { ...baseRule, textThreshold: 1000 }

  it('999 字不提醒，1000 字提醒', () => {
    const tracker = new AntispamTracker()
    expect(tracker.record('g:a', metric(0, 999), at(0), rule).fire).toBe(false)
    const hit = tracker.record('g:b', metric(0, 1000), at(1), rule)
    expect(hit.rule).toBe('text')
    expect(hit.textCount).toBe(1000)
    expect(hit.fire).toBe(true)
  })

  it('textThreshold 为 0 时不检测长文', () => {
    const tracker = new AntispamTracker()
    const verdict = tracker.record('g:u', metric(0, 5000), at(0), baseRule)
    expect(verdict.hit).toBe(false)
  })

  it('长文与图片共用冷却', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:u', metric(4), at(0), rule)
    const verdict = tracker.record('g:u', metric(0, 2000), at(30), rule)
    expect(verdict.hit).toBe(true)
    expect(verdict.rule).toBe('text')
    expect(verdict.fire).toBe(false)
  })
})

describe('AntispamTracker 窗口口径', () => {
  const rule: AntispamRule = { ...baseRule, mode: 'window', windowThreshold: 6 }

  it('散着发累计到阈值才提醒', () => {
    const tracker = new AntispamTracker()
    expect(tracker.record('g:u', metric(2), at(0), rule).fire).toBe(false)
    expect(tracker.record('g:u', metric(2), at(60), rule).fire).toBe(false)
    const hit = tracker.record('g:u', metric(2), at(120), rule)
    expect(hit.rule).toBe('window')
    expect(hit.windowCount).toBe(6)
    expect(hit.fire).toBe(true)
  })

  it('超出窗口的旧图不再累计', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:u', metric(3), at(0), rule)
    const later = tracker.record('g:u', metric(3), at(700), rule)
    expect(later.windowCount).toBe(3)
    expect(later.fire).toBe(false)
  })
})

describe('AntispamTracker both 口径', () => {
  const rule: AntispamRule = { ...baseRule, mode: 'both', windowThreshold: 6 }

  it('单条命中优先归到 single', () => {
    const tracker = new AntispamTracker()
    const verdict = tracker.record('g:u', metric(4), at(0), rule)
    expect(verdict.rule).toBe('single')
    expect(verdict.fire).toBe(true)
  })

  it('单条不够但累计够也能命中', () => {
    const tracker = new AntispamTracker()
    tracker.record('g:u', metric(3), at(0), rule)
    const verdict = tracker.record('g:u', metric(3), at(30), rule)
    expect(verdict.fire).toBe(true)
    expect(verdict.rule).toBe('window')
    expect(verdict.windowCount).toBe(6)
  })
})

describe('AntispamTracker 回收', () => {
  it('prune 只清掉窗口外的 key，但保留仍在冷却期的长文/图片桶', () => {
    const tracker = new AntispamTracker()
    const textRule: AntispamRule = { ...baseRule, textThreshold: 100, cooldownSeconds: 600 }
    tracker.record('old', metric(1), at(0), baseRule)
    tracker.record('fresh', metric(1), at(1000), baseRule)
    // 长文违规触发冷却（hits 为空数组）
    expect(tracker.record('long-text', metric(0, 150), at(900), textRule).fire).toBe(true)

    tracker.prune(at(1000), 600_000)
    // old 已过窗口应被清；fresh 在窗口内、long-text 仍在冷却期均须保留
    expect(tracker.size).toBe(2)
    expect(tracker.record('long-text', metric(0, 150), at(1001), textRule).cooling).toBe(true)

    tracker.reset()
    expect(tracker.size).toBe(0)
  })

  it('普通文字消息不会在冷却结束后误触发图片连发/窗口刷屏警告', () => {
    const tracker = new AntispamTracker()
    const rule: AntispamRule = { ...baseRule, mode: 'both', windowSeconds: 600, windowThreshold: 4, cooldownSeconds: 10 }
    expect(tracker.record('g:u', metric(4), at(0), rule).fire).toBe(true)
    // 冷却结束后发一条普通文字（images=0），即使历史窗口里仍有 4 张图，也不能误判为刷图
    const textAfterCooldown = tracker.record('g:u', metric(0, 5), at(20), rule)
    expect(textAfterCooldown.hit).toBe(false)
    expect(textAfterCooldown.fire).toBe(false)
  })
})


describe('Bot 账号白名单', () => {
  it('留空 = 所有接入 Bot 都统计', () => {
    expect(parseSelfIds('')).toEqual([])
    expect(isSelfAllowed('3407107867', '')).toBe(true)
    expect(isSelfAllowed('3133320859', '')).toBe(true)
    expect(isSelfAllowed(undefined, '   ')).toBe(true)
  })

  it('名单非空时只认名单里的 selfId（两个号同群时避免双份计数）', () => {
    expect(isSelfAllowed('3407107867', '3407107867')).toBe(true)
    expect(isSelfAllowed('3133320859', '3407107867')).toBe(false)
    expect(isSelfAllowed('3133320859', '3407107867, 3133320859')).toBe(true)
    expect(isSelfAllowed(undefined, '3407107867')).toBe(false)
  })
})

describe('AntispamTracker preview 纯函数', () => {
  it('preview 不创建桶、不写入计数、也不触发冷却，与后续 record 判定一致', () => {
    const tracker = new AntispamTracker()
    const rule: AntispamRule = { ...baseRule, mode: 'both', threshold: 4, burstSeconds: 3, windowThreshold: 6 }

    const firstPreview = tracker.preview('g:u', metric(4), at(0), rule)
    expect(firstPreview.hit).toBe(true)
    expect(firstPreview.rule).toBe('single')
    expect(firstPreview.fire).toBe(true)
    expect(firstPreview.cooling).toBe(false)
    expect(tracker.size).toBe(0)

    const recorded = tracker.record('g:u', metric(4), at(0), rule)
    expect(recorded).toEqual(firstPreview)
    expect(tracker.size).toBe(1)

    // 冷却期内 preview 同样只读返回 cooling=true, fire=false
    const coolingPreview = tracker.preview('g:u', metric(5), at(10), rule)
    expect(coolingPreview.hit).toBe(true)
    expect(coolingPreview.cooling).toBe(true)
    expect(coolingPreview.fire).toBe(false)
  })

  it('连发与窗口累计下 preview 与 record 计数一致且不污染已有桶', () => {
    const tracker = new AntispamTracker()
    const rule: AntispamRule = { ...baseRule, mode: 'both', threshold: 4, burstSeconds: 3, windowThreshold: 6 }
    tracker.record('g:u', metric(2), at(0), rule)

    const burstPreview = tracker.preview('g:u', metric(2), at(1), rule)
    expect(burstPreview.hit).toBe(true)
    expect(burstPreview.rule).toBe('burst')
    expect(burstPreview.burstCount).toBe(4)

    // 多次调用 preview 不累计
    const burstPreviewAgain = tracker.preview('g:u', metric(2), at(1), rule)
    expect(burstPreviewAgain).toEqual(burstPreview)

    // 真正 record 时依然只算 2 + 2 = 4 并正常触发
    const recorded = tracker.record('g:u', metric(2), at(1), rule)
    expect(recorded).toEqual(burstPreview)
  })
})

describe('isSmallImage 与 imageIdentity', () => {
  it('按短边口径判定小图，无尺寸或上限为 0 时按正常图算', () => {
    expect(isSmallImage({ width: 480, height: 270 }, 300)).toBe(true)
    expect(isSmallImage({ width: 270, height: 480 }, 300)).toBe(true)
    expect(isSmallImage({ width: 300, height: 300 }, 300)).toBe(true)
    expect(isSmallImage({ width: 301, height: 301 }, 300)).toBe(false)
    expect(isSmallImage({ width: 1280, height: 720 }, 300)).toBe(false)
    expect(isSmallImage(null, 300)).toBe(false)
    expect(isSmallImage(undefined, 300)).toBe(false)
    expect(isSmallImage({ width: 480, height: 270 }, 0)).toBe(false)
  })

  it('imageIdentity 按 md5 / fid / file / url 提取稳定标识', () => {
    expect(imageIdentity({ md5: 'M1', fid: 'F1', file: 'https://a/b?fileid=X' })).toBe('M1')
    expect(imageIdentity({ fid: 'F1', file: 'https://a/b?fileid=X' })).toBe('F1')
    expect(imageIdentity({ file: 'https://x/download?fileid=ABC&rkey=111' })).toBe('ABC')
    expect(imageIdentity({ url: 'https://x/download?fileid=DEF&rkey=222' })).toBe('DEF')
    expect(imageIdentity({ file: '' })).toBe('')
  })
})

describe('合并转发跳过', () => {
  it('forward / multiMessage / node 段一律跳过，普通图文不跳', () => {
    expect(hasForwardElements([{ type: 'forward' }])).toBe(true)
    expect(hasForwardElements([{ type: 'text' }, { type: 'multiMessage' }])).toBe(true)
    expect(hasForwardElements([{ type: 'node' }])).toBe(true)
    expect(hasForwardElements([{ type: 'text' }])).toBe(false)
    expect(hasForwardElements(undefined)).toBe(false)
  })

  it('摊平后的普通 image 元素查不出转发，要回 rawEvent 里认', () => {
    const milkyRaw = { event_type: 'message_receive', data: { segments: [{ type: 'forward', data: { forward_id: 'x' } }] } }
    expect(hasRawForward(milkyRaw)).toBe(true)
    expect(hasRawForward({ segments: [{ type: 'forward', data: { forward_id: 'x' } }] })).toBe(true)
    const onebotRaw = { message: [{ type: 'image' }, { type: 'forward', data: { id: 'x' } }] }
    expect(hasRawForward(onebotRaw)).toBe(true)
    expect(hasRawForward({ data: { message: [{ type: 'node' }] } })).toBe(true)
    const onebotCQ = { message: '[CQ:forward,id=abc]' }
    expect(hasRawForward(onebotCQ)).toBe(true)
    expect(hasRawForward({ message: '[CQ:node,id=abc]' })).toBe(true)
    // 普通多图消息的原始事件里没有转发，不能误跳过
    expect(hasRawForward({ data: { segments: [{ type: 'image' }, { type: 'image' }] } })).toBe(false)
    expect(hasRawForward({ message: [{ type: 'image' }] })).toBe(false)
    expect(hasRawForward({ message: '普通文本' })).toBe(false)
    // CQ 串只认 OneBot 顶层 message：其它字段里的未转义文本不能当判据
    expect(hasRawForward({ data: { message: '[CQ:forward,id=abc]' } })).toBe(false)
    expect(hasRawForward({ segments: '[CQ:forward,id=abc]' })).toBe(false)
    expect(hasRawForward({ data: { segments: '[CQ:node,id=abc]' } })).toBe(false)
    expect(hasRawForward(undefined)).toBe(false)
    expect(hasRawForward(null)).toBe(false)
    expect(hasRawForward('string')).toBe(false)
  })
})
