import fs from 'node:fs'
import path from 'node:path'

import { getAllBotID, hooks, logger, segment, type GroupMessage } from 'node-karin'
import { karinPathBase } from 'node-karin/root'

import { AntispamTracker, countImageElements, countTextLength, hasForwardElements, isSelfAllowed, messageSignature, type AntispamVerdict } from '@/antispam/service'
import { Config } from '@/config'
import { Root } from '@/root'
import { groupIdOf, isAdminOrMaster, isGroupMessage, isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'

const tracker = new AntispamTracker()

/** 同一个群挂多个 Bot 时同一条消息会各投递一次，按内容指纹做短时去重 */
const recentMessages = new Map<string, number>()
const dedupeTtlMs = 3000

const isDuplicate = (fingerprint: string, now: number) => {
  const seenAt = recentMessages.get(fingerprint)
  if (seenAt !== undefined && now - seenAt < dedupeTtlMs) return true
  recentMessages.set(fingerprint, now)
  if (recentMessages.size > 1000) {
    for (const [key, at] of recentMessages) {
      if (now - at > dedupeTtlMs) recentMessages.delete(key)
    }
  }
  return false
}

const dataDir = () => path.join(karinPathBase, Root.pluginName, 'data')
const eventFile = () => path.join(dataDir(), 'antispam-events.jsonl')

/** 群号白名单：空 = 所有群；支持逗号/空格/换行分隔 */
export const parseGroupIds = (raw: string) => raw.split(/[\s,，]+/).map(item => item.trim()).filter(Boolean)

/** 实验期把每次命中原样落盘，方便事后对比不同口径的误伤率 */
const appendEvent = (payload: Record<string, unknown>) => {
  try {
    fs.mkdirSync(dataDir(), { recursive: true })
    fs.appendFileSync(eventFile(), `${JSON.stringify(payload)}\n`, 'utf8')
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

  // 合并转发（含 Milky 适配器摊平成的多 image 段）不算刷屏
  if (hasForwardElements(e.elements)) return

  const images = countImageElements(e.elements)
  const textLength = countTextLength(e.elements)
  // QQ 会把超长文本转成 longMsg 元素（只有 id 没有正文），这种一律按长文处理
  const longMessage = e.elements?.some(element => element.type === 'longMsg') ?? false
  const effectiveTextLength = longMessage && antispam.textThreshold > 0
    ? Math.max(textLength, antispam.textThreshold)
    : textLength
  if (images === 0 && effectiveTextLength === 0) return

  const now = Date.now()
  const signature = messageSignature(e.elements)
  if (signature && isDuplicate(`${groupId}:${senderId}:${signature}`, now)) return
  const verdict = tracker.record(`${groupId}:${senderId}`, { images, textLength: effectiveTextLength }, now, {
    mode: antispam.mode,
    threshold: antispam.threshold,
    burstSeconds: antispam.burstSeconds,
    textThreshold: antispam.textThreshold,
    windowSeconds: antispam.windowSeconds,
    windowThreshold: antispam.windowThreshold,
    cooldownSeconds: antispam.cooldownSeconds
  })

  if (!verdict.hit) return

  appendEvent({
    at: new Date(now).toISOString(),
    selfId: e.selfId,
    groupId,
    userId: senderId,
    name: e.sender?.name ?? '',
    images,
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

  if (!verdict.fire) return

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
