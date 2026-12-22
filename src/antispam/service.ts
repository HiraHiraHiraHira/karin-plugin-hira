/**
 * 防刷屏判定：纯计算，不读配置也不发消息，方便单测。
 *
 * 三个统计维度：
 * - 单条消息里的图片数（QQ 多选发图会合成一条多 image 段的消息）
 * - 单条消息的正文字数（超长文本一样占屏）
 * - 时间窗内的图片总数（图片散着发也能抓，代价是更容易误伤）
 */

import { createHash } from 'node:crypto'

import type { AntispamMode } from '@/types/config'

export type AntispamRule = {
  mode: AntispamMode
  /** 单条消息图片数阈值 */
  threshold: number
  /** 连发合并间隔（秒）：同一个人的图片间隔小于它算同一次连发；0 表示不合并 */
  burstSeconds: number
  /** 单条消息正文字数阈值，0 表示不检测长文 */
  textThreshold: number
  /** 累计窗口（秒） */
  windowSeconds: number
  /** 窗口内图片总数阈值 */
  windowThreshold: number
  /** 同一 key 的提醒冷却（秒） */
  cooldownSeconds: number
}

export type AntispamVerdict = {
  /** 本轮达到阈值 */
  hit: boolean
  /** 命中的维度；没命中为 null */
  rule: 'single' | 'burst' | 'window' | 'text' | null
  /** 当前这条消息的图片数 */
  singleCount: number
  /** 连发窗口内的图片数（含当前消息） */
  burstCount: number
  /** 当前这条消息的正文字数 */
  textCount: number
  /** 窗口内累计图片数（含当前消息） */
  windowCount: number
  /** 达到阈值但还在冷却期 */
  cooling: boolean
  /** 最终是否应该发提醒 */
  fire: boolean
}

type Bucket = {
  /** 窗口内每张图片的到达时间，按时间升序 */
  hits: number[]
  lastRemindAt: number
  /** 当前冷却截止时间，防止 prune 提前把仍在冷却中的长文/图片桶清掉 */
  cooldownUntil: number
}

export type AntispamMetric = {
  images: number
  textLength: number
}

const staleBucketLimit = 5000
const autoPruneThrottleMs = 30_000

export class AntispamTracker {
  private readonly buckets = new Map<string, Bucket>()
  private nextAutoPruneAt = 0

  get size() {
    return this.buckets.size
  }

  /** 记录一条消息（图片数 + 正文字数），返回本轮判定结果 */
  record(key: string, metric: AntispamMetric, now: number, rule: AntispamRule): AntispamVerdict {
    const images = Math.max(0, Math.trunc(metric.images))
    const textCount = Math.max(0, Math.trunc(metric.textLength))
    const windowMs = Math.max(1, rule.windowSeconds) * 1000
    const cooldownMs = Math.max(0, rule.cooldownSeconds) * 1000

    const hitText = rule.textThreshold > 0 && textCount >= rule.textThreshold
    const existing = this.buckets.get(key)
    // 普通短文本（无图且未触发长文）不必新建空桶，避免 5000 桶上限被闲聊占满
    if (images === 0 && !hitText && !existing) {
      return {
        hit: false,
        rule: null,
        singleCount: 0,
        burstCount: 0,
        textCount,
        windowCount: 0,
        cooling: false,
        fire: false
      }
    }

    let bucket = existing
    if (!bucket) {
      bucket = { hits: [], lastRemindAt: Number.NEGATIVE_INFINITY, cooldownUntil: Number.NEGATIVE_INFINITY }
      this.buckets.set(key, bucket)
    }
    const current = bucket

    for (let index = 0; index < images; index += 1) current.hits.push(now)

    const burstMs = Math.max(0, rule.burstSeconds) * 1000
    // 保留时长取窗口和连发间隔的较大值，避免连发窗口比统计窗口长时看不到旧图
    const retentionMs = Math.max(windowMs, burstMs)
    const cutoff = now - retentionMs
    let drop = 0
    while (drop < current.hits.length && current.hits[drop] < cutoff) drop += 1
    if (drop > 0) current.hits.splice(0, drop)

    // 两个维度都从尾部往前数，hits 天然按时间升序
    const countSince = (from: number) => {
      let total = 0
      for (let index = current.hits.length - 1; index >= 0; index -= 1) {
        if (current.hits[index] < from) break
        total += 1
      }
      return total
    }

    const windowCount = countSince(now - windowMs)
    // 连发合并：QQ 多选发图有时会拆成多条单图消息（间隔 1 秒左右），按短间隔合并再比阈值
    const burstCount = burstMs > 0 ? countSince(now - burstMs) : images

    // 图片类规则只在当前消息包含图片时触发，避免冷却结束后普通文字消息被误判成刷图
    const hitSingle = images > 0 && rule.mode !== 'window' && images >= Math.max(1, rule.threshold)
    const hitBurst = images > 0 && rule.mode !== 'window' && burstMs > 0 && burstCount >= Math.max(1, rule.threshold)
    const hitWindow = images > 0 && rule.mode !== 'single' && windowCount >= Math.max(1, rule.windowThreshold)
    const hitRule: AntispamVerdict['rule'] = hitSingle
      ? 'single'
      : hitBurst ? 'burst' : hitText ? 'text' : hitWindow ? 'window' : null
    const cooling = Boolean(hitRule) && now - bucket.lastRemindAt < cooldownMs
    const fire = Boolean(hitRule) && !cooling

    if (fire) {
      bucket.lastRemindAt = now
      bucket.cooldownUntil = now + cooldownMs
    }
    if (this.buckets.size > staleBucketLimit && now >= this.nextAutoPruneAt) {
      this.prune(now, Math.max(retentionMs, cooldownMs) * 2)
      this.nextAutoPruneAt = this.buckets.size > staleBucketLimit ? now + autoPruneThrottleMs : 0
    }

    return {
      hit: Boolean(hitRule),
      rule: hitRule,
      singleCount: images,
      burstCount,
      textCount,
      windowCount,
      cooling,
      fire
    }
  }

  /** 丢掉长时间没有新图且不在冷却期的人，避免群多时 Map 无限增长 */
  prune(now: number, maxAgeMs: number) {
    for (const [key, bucket] of this.buckets) {
      if (bucket.cooldownUntil > now) continue
      const last = bucket.hits[bucket.hits.length - 1]
      if (last === undefined || now - last > maxAgeMs) this.buckets.delete(key)
    }
  }

  /** 测试用 */
  reset(key?: string) {
    if (key === undefined) {
      this.buckets.clear()
      this.nextAutoPruneAt = 0
    } else {
      this.buckets.delete(key)
    }
  }
}

/** 统计一条消息里的图片段数量；合并转发卡片是单个 forward 段，不会被算进来 */
export const countImageElements = (elements: Array<{ type?: string }> | undefined) => {
  if (!elements || elements.length === 0) return 0
  let total = 0
  for (const element of elements) {
    if (element?.type === 'image') total += 1
  }
  return total
}

/** 解析 Bot 账号白名单（selfId）；空串表示所有接入 Bot 都参与统计 */
export const parseSelfIds = (raw: string | undefined) =>
  String(raw ?? '').split(/[\s,，]+/).map(item => item.trim()).filter(Boolean)

/** 当前投递的 Bot 是否在统计白名单里：名单为空时全部放行，名单非空时只认名单里的 selfId */
export const isSelfAllowed = (selfId: string | undefined, raw: string | undefined) => {
  const allow = parseSelfIds(raw)
  if (allow.length === 0) return true
  return Boolean(selfId) && allow.includes(String(selfId))
}

/** 合并转发 / 节点消息：NapCat 是单个 forward 段，Milky 适配器会摊平成 N 个 image 段，一律不算刷屏 */
export const hasForwardElements = (elements: Array<{ type?: string }> | undefined) =>
  Boolean(elements?.some(element => element?.type === 'forward' || element?.type === 'multiMessage' || element?.type === 'node'))

/** 统计一条消息的正文长度：只算 text 段，@、表情、卡片都不算；按码点算，避免 emoji 被算成两个字 */
export const countTextLength = (elements: Array<{ type?: string, text?: string }> | undefined) => {
  if (!elements || elements.length === 0) return 0
  let total = 0
  for (const element of elements) {
    if (element?.type === 'text' && typeof element.text === 'string') {
      total += Array.from(element.text.trim()).length
    }
  }
  return total
}

type SignatureElement = {
  type?: string
  text?: string
  targetId?: string
  md5?: string
  fid?: string
  file?: string
  id?: string | number
}

/** 图片在不同协议端拿到的 url 里 rkey 不同，但 fileid/md5 是一致的，用它当身份 */
const imageIdentity = (element: SignatureElement) => {
  const direct = element.md5 || element.fid
  if (direct) return direct
  const file = element.file ?? ''
  const fileid = /[?&]fileid=([^&]+)/.exec(file)?.[1]
  if (fileid) return fileid
  return file.replace(/[?&](?:rkey|term|is_origin)=[^&]*/g, '')
}

/**
 * 消息内容指纹。
 * 同一个群挂了多个 Bot 时，一条消息会被每个 Bot 各投递一次，
 * 靠指纹 + 短 TTL 去重，避免张数翻倍、提醒发两条。
 */
export const messageSignature = (elements: SignatureElement[] | undefined) => {
  if (!elements || elements.length === 0) return ''
  const parts: string[] = []
  for (const element of elements) {
    if (element.type === 'image') {
      const identity = imageIdentity(element)
      // 拿不到稳定身份就不去重，宁可多记一次也不能把两张不同的图合并
      if (!identity) return ''
      parts.push(`i:${identity}`)
      continue
    }
    if (element.type === 'text') {
      parts.push(`t:${(element.text ?? '').trim()}`)
      continue
    }
    if (element.type === 'at') {
      parts.push(`a:${element.targetId ?? ''}`)
      continue
    }
    if (element.type === 'longMsg') {
      parts.push(`l:${String(element.id ?? '')}`)
      continue
    }
    parts.push(`o:${element.type ?? ''}`)
  }
  return createHash('md5').update(parts.join('|')).digest('hex')
}
