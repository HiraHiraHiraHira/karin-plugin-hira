import karin, { segment, type Elements, type Message } from 'node-karin'

import { Config } from '@/config'
import { hostnameOf } from '@/resolvers/url'
import { replyPlainText, replyText } from '@/services/message'
import { sendForwardOrFallback } from '@/services/resolverForward'
import { errorMessage, isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'
import { describeSummarySource, isAutoSummaryHost, summarizeUrl } from '@/summary/service'

/** 显式命令：#总结一下 <链接>（链接后允许跟多余文字，按第一条 http(s) 链接处理）。 */
export const summaryCommandReg = /^#?总结一下/i
const urlPattern = /https?:\/\/[^\s"'<>]+/gi
const trailingPunctuation = /[，。！？、；;,.!?)\]}>》」】]+$/

/**
 * 自动总结入口：消息里带链接就进来，域名再按 `ai.autoSummaryDomains` 实时判定
 * （karin 的命令正则在模块加载时固化，把域名写进正则会让改配置后不生效）。
 */
export const autoSummaryReg = /https?:\/\//i

const requestUrls = (message: string) => (message.match(urlPattern) ?? [])
  .map(url => url.replace(trailingPunctuation, ''))
  .filter((url) => {
    try {
      const parsed = new URL(url)
      return ['http:', 'https:'].includes(parsed.protocol)
    } catch {
      return false
    }
  })

const requesterKey = (e: Message) => String(e.userId || e.selfId)

const runSummary = async (e: Message, url: string) => {
  try {
    const ai = Config.ai
    if (!ai.summaryEnabled) throw new Error('网页总结未开启，请先在配置中启用')
    if (!ai.apiKey.trim()) throw new Error('未配置 AI API Key，无法总结')

    await replyText(e, `识别：${describeSummarySource(hostnameOf(url) || '')}，正在为您总结，请稍等...`)
    const result = await summarizeUrl(url, requesterKey(e))
    const lines = [
      `「Hira × ${result.model}」联合为您总结内容：`,
      result.content,
      `原文约 ${result.charCount} 字，预计阅读 ${result.readingMinutes} 分钟。`
    ]
    await sendForwardOrFallback(
      e,
      lines.map(line => [segment.text(line)] as Elements[]),
      {
        title: '网页总结',
        prompt: '查看网页总结',
        newsText: '点击查看完整总结',
        fallback: () => replyPlainText(e, lines.join('\n\n'))
      }
    )
  } catch (error) {
    await replyPlainText(e, `总结失败：${errorMessage(error)}`)
  }
}

export const summaryHandler = async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  if (!isGroupModuleEnabled(e, 'summary')) return next?.()

  const message = e.msg.trim()
  if (!summaryCommandReg.test(message)) return next?.()

  const url = requestUrls(message.replace(summaryCommandReg, ''))[0]
  if (!url) {
    if (!message.startsWith('#')) return next?.()
    await replyPlainText(e, '链接格式无效，请发送 http/https 链接。例：#总结一下 https://example.com/article')
    return true
  }

  await runSummary(e, url)
  return true
}

export const summaryAutoHandler = async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  const ai = Config.ai
  if (!ai.summaryEnabled) return next?.()
  if (!isGroupModuleEnabled(e, 'summary')) return next?.()

  const message = e.msg.trim()
  if (summaryCommandReg.test(message)) return next?.()

  const url = requestUrls(message)
    .find(candidate => isAutoSummaryHost(hostnameOf(candidate) || '', ai.autoSummaryDomains))
  if (!url) return next?.()

  await runSummary(e, url)
  return true
}

export const summary = karin.command(summaryCommandReg, summaryHandler, {
  name: 'Hira-AI总结',
  perm: 'admin'
})

export const summaryAuto = karin.command(autoSummaryReg, summaryAutoHandler, {
  name: 'Hira-AI自动总结',
  priority: 950
})
