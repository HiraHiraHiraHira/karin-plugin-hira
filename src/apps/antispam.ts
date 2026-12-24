import fs from 'node:fs'
import path from 'node:path'

import { getAllBotID, hooks, logger, segment, type GroupMessage } from 'node-karin'
import { karinPathBase } from 'node-karin/root'

import { extractElementDimensions, resetImageSizeCache, resolveImageDimensions, type ImageSizeElement } from '@/antispam/imageSize'
import { AntispamTracker, countTextLength, hasForwardElements, hasRawForward, isSelfAllowed, isSmallImage, messageSignature, type AntispamRule, type AntispamVerdict } from '@/antispam/service'
import { Config } from '@/config'
import { Root } from '@/root'
import { groupIdOf, isAdminOrMaster, isGroupMessage, isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'

const tracker = new AntispamTracker()

/** 同一个群挂多个 Bot 时同一条消息会各投递一次，按内容指纹 + 各 Bot 次数做短时跨 Bot 去重（单/多 Bot 连发相同图均准确计数） */
type RecentMessageEntry = {
  at: number
  counts: Map<string, number>
  maxCount: number
}

const recentMessages = new Map<string, RecentMessageEntry>()
const dedupeTtlMs = 3000
const maxRecentMessages = 1000
const maxEventFileBytes = 5 * 1024 * 1024

export const resetAntispamRuntime = () => {
  tracker.reset()
  recentMessages.clear()
  resetImageSizeCache()
}

const isDuplicate = (fingerprint: string, selfId: string, now: number) => {
  const existing = recentMessages.get(fingerprint)
  if (existing && now - existing.at < dedupeTtlMs) {
    const nextCount = (existing.counts.get(selfId) ?? 0) + 1
    existing.counts.set(selfId, nextCount)
    if (nextCount <= existing.maxCount) {
      // 另一个 Bot 收到已经计过的第 nextCount 次同指纹消息：去重
      return true
    }
    // 任意 Bot 见到比当前最大次数更新的一条同内容消息（用户连发同一张图/表情）：刷新窗口并计数
    existing.maxCount = nextCount
    existing.at = now
    recentMessages.delete(fingerprint)
    recentMessages.set(fingerprint, existing)
    return false
  }
  recentMessages.delete(fingerprint)
  recentMessages.set(fingerprint, { at: now, counts: new Map([[selfId, 1]]), maxCount: 1 })
  if (recentMessages.size > maxRecentMessages) {
    for (const [key, entry] of recentMessages) {
      if (now - entry.at > dedupeTtlMs) recentMessages.delete(key)
    }
    while (recentMessages.size > maxRecentMessages) {
      const oldest = recentMessages.keys().next().value
      if (oldest === undefined) break
      recentMessages.delete(oldest)
    }
  }
  return false
}

const dataDir = () => path.join(karinPathBase, Root.pluginName, 'data')
const eventFile = () => path.join(dataDir(), 'antispam-events.jsonl')

/** 群号白名单：空 = 所有群；支持逗号/空格/换行分隔 */
export const parseGroupIds = (raw: string) => raw.split(/[\s,，]+/).map(item => item.trim()).filter(Boolean)

/** 实验期把命中落盘，超过 5 MiB 自动轮转单份备份，避免长期运行撑爆磁盘 */
const appendEvent = (payload: Record<string, unknown>) => {
  try {
    fs.mkdirSync(dataDir(), { recursive: true })
    const target = eventFile()
    try {
      const stat = fs.statSync(target)
      if (stat.size >= maxEventFileBytes) {
        fs.renameSync(target, `${target}.1`)
      }
    } catch {
      // 文件尚未创建或轮转失败时继续尝试追加
    }
    fs.appendFileSync(target, `${JSON.stringify(payload)}\n`, 'utf8')
  } catch (error) {
    logger.warn(`[karin-plugin-hira] 防刷屏事件写入失败: ${error}`)
  }
}

const buildNotice = (template: string, verdict: AntispamVerdict) => {
  const count = verdict.rule === 'text'
    ? verdict.textCount
    : verdict.rule === 'window'
      ? verdict.windowCount
      : verdict.rule === 'burst' ? verdict.burstCount : verdict.singleCount
  return template.replace(/\{count\}/g, String(count))
}

export const handleAntispam = async (e: GroupMessage) => {
  const antispam = Config.antispam
  if (!antispam.enabled || !isHiraAppEnabled()) return
  if (!isGroupMessage(e)) return
  // 同一个群挂了多个 Bot 时只让白名单里的账号统计，避免双份计数
  if (!isSelfAllowed(e.selfId, antispam.selfIds)) return

  const groupId = groupIdOf(e)
  if (!groupId) return

  const allowGroups = parseGroupIds(antispam.groupIds)
  if (allowGroups.length > 0 && !allowGroups.includes(groupId)) return
  if (!isGroupModuleEnabled(e, 'antispam')) return

  // 分批上线：liveGroupIds 里的群真发，其它群只记录
  const liveGroups = parseGroupIds(antispam.liveGroupIds)
  const dryRun = antispam.dryRun || (liveGroups.length > 0 && !liveGroups.includes(groupId))

  const senderId = e.sender?.userId
  if (!senderId || senderId === '0' || senderId === e.selfId) return
  // 别的 Bot 发图默认不提醒（自测时可以临时关掉）
  if (antispam.ignoreBots && getAllBotID().includes(senderId)) return
  if (antispam.ignoreAdmins && isAdminOrMaster(e)) return

  // 合并转发不算刷屏：Milky 会摊平成多个 image/text 段，OneBot 也没保留标准 forward 元素，
  // 统一以 rawEvent 里的原始 forward/node 段为主判定，elements 作为兼容补充
  if (hasForwardElements(e.elements) || hasRawForward(e.rawEvent)) return

  const imageElements: ImageSizeElement[] = []
  for (const element of e.elements ?? []) {
    if (element?.type === 'image') imageElements.push(element as ImageSizeElement)
  }
  const rawImages = imageElements.length
  const textLength = countTextLength(e.elements)
  // QQ 会把超长文本转成 longMsg 元素（只有 id 没有正文），这种一律按长文处理
  const longMessage = e.elements?.some(element => element.type === 'longMsg') ?? false
  const effectiveTextLength = longMessage && antispam.textThreshold > 0
    ? Math.max(textLength, antispam.textThreshold)
    : textLength

  // 自带 width/height 的小图（如 Milky 协议端表情包）零 I/O 直接前置剔除，
  // 避免先发 3 张小表情再补发 1 张大图在连发窗口内被合并误报；无尺寸图片仍留到候选命中时按需 Range 解析
  let smallImages = 0
  let knownNormalImages = 0
  const unknownSizeImages: ImageSizeElement[] = []
  if (antispam.smallImageMaxSide > 0) {
    for (const element of imageElements) {
      const dims = extractElementDimensions(element)
      if (!dims) {
        unknownSizeImages.push(element)
      } else if (isSmallImage(dims, antispam.smallImageMaxSide)) {
        smallImages += 1
      } else {
        knownNormalImages += 1
      }
    }
  } else {
    knownNormalImages = rawImages
  }

  const candidateImages = knownNormalImages + unknownSizeImages.length
  if (candidateImages === 0 && effectiveTextLength === 0) return

  const now = Date.now()
  const signature = messageSignature(e.elements)
  if (signature && isDuplicate(`${groupId}:${senderId}:${signature}`, String(e.selfId ?? ''), now)) return

  const key = `${groupId}:${senderId}`
  const rule: AntispamRule = {
    mode: antispam.mode,
    threshold: antispam.threshold,
    burstSeconds: antispam.burstSeconds,
    textThreshold: antispam.textThreshold,
    windowSeconds: antispam.windowSeconds,
    windowThreshold: antispam.windowThreshold,
    cooldownSeconds: antispam.cooldownSeconds
  }

  let images = candidateImages
  const preview = tracker.preview(key, { images: candidateImages, textLength: effectiveTextLength }, now, rule)
  // 仅在候选即将命中图片规则且存在无内联尺寸的图片时才发起 Range 请求，避免对日常消息发额外请求
  if (preview.hit && preview.rule !== 'text' && antispam.smallImageMaxSide > 0 && unknownSizeImages.length > 0) {
    const dimensions = await Promise.all(unknownSizeImages.map(element => resolveImageDimensions(element)))
    let resolvedNormalImages = 0
    for (const dims of dimensions) {
      if (isSmallImage(dims, antispam.smallImageMaxSide)) {
        smallImages += 1
      } else {
        resolvedNormalImages += 1
      }
    }
    images = knownNormalImages + resolvedNormalImages
  }

  const verdict = tracker.record(key, { images, textLength: effectiveTextLength }, now, rule)
  // 原先仅靠小图凑数命中时清空该桶，避免小图占着连发/窗口计数导致后续误报；冷却期内不动
  if (preview.hit && !verdict.hit && !preview.cooling && !tracker.isCooling(key, now)) {
    tracker.reset(key)
  }

  if (!verdict.hit) return
  // 冷却期内的重复刷屏不再高频写盘，降低磁盘与同步 I/O 压力
  if (!verdict.fire) return

  appendEvent({
    at: new Date(now).toISOString(),
    selfId: e.selfId,
    groupId,
    userId: senderId,
    name: e.sender?.name ?? '',
    images,
    rawImages,
    smallImages,
    textLength,
    longMessage,
    mode: antispam.mode,
    rule: verdict.rule,
    singleCount: verdict.singleCount,
    burstCount: verdict.burstCount,
    textCount: verdict.textCount,
    windowCount: verdict.windowCount,
    cooling: verdict.cooling,
    fire: verdict.fire,
    dryRun
  })

  const notice = buildNotice(antispam.text, verdict)
  if (dryRun) {
    logger.info(`[防刷屏][dryRun] ${groupId} ${senderId} 命中 ${verdict.rule}（图 ${verdict.singleCount} / 字 ${verdict.textCount} / 窗口 ${verdict.windowCount}）：${notice}`)
    return
  }

  try {
    // 引用触发的那条消息 + @ 人，指向明确
    await e.reply([
      segment.reply(e.messageId),
      segment.at(senderId),
      segment.text(` ${notice}`)
    ], { reply: false })
  } catch (error) {
    logger.warn(`[karin-plugin-hira] 防刷屏提醒发送失败: ${error}`)
  }
}

/** 只观察不拦截：先放行后续插件，再异步判断，避免拖慢正常命令 */
export const antispam = hooks.message.group((e, next) => {
  next()
  void handleAntispam(e).catch(error => logger.warn(`[karin-plugin-hira] 防刷屏处理失败: ${error}`))
}, { priority: 100 })
