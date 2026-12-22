import karin, { segment, type Message } from 'node-karin'

import { Config } from '@/config'
import { memeCommandReg, parseMemeCommand } from '@/meme/commandParser'
import {
  checkMemeCooldown,
  formatMemeSourcesLines,
  getRandomMemeImages,
  recordMemeCooldown,
  resolveMemeCount,
  searchMemeImages
} from '@/meme/service'
import { replyImage, replyPlainText } from '@/services/message'
import { sendForwardOrFallback } from '@/services/resolverForward'
import { errorMessage, guardHiraHandler, isGroupModuleEnabled } from '@/shared/appRuntime'

const MEME_MODULE_ID = 'light:meme'
const inFlightMemeRequests = new Set<string>()

const resolveScopeKey = (e: Message) => {
  const groupId = 'groupId' in e && typeof e.groupId === 'string' ? e.groupId : ''
  const userId = typeof e.userId === 'string' ? e.userId : ''
  return groupId ? `group:${groupId}` : `user:${userId || 'unknown'}`
}

const sendMemeImages = async (e: Message, urls: string[], title: string) => {
  if (urls.length === 1) {
    await replyImage(e, urls[0])
    return
  }
  await sendForwardOrFallback(e, urls.map(url => [segment.image(url)]), {
    title,
    prompt: `查看 ${urls.length} 张${title}`,
    fallback: async () => {
      for (const url of urls) await replyImage(e, url)
    }
  })
}

export const memeHandler = guardHiraHandler({
  enabled: () => Config.meme.enabled
}, async (e: Message, next?: () => unknown) => {
  const config = Config.meme
  const command = parseMemeCommand(e.msg, config.categories)
  if (command.type === 'none') return next?.()

  if (!isGroupModuleEnabled(e, MEME_MODULE_ID)) return next?.()

  try {
    if (command.type === 'sources') {
      const lines = formatMemeSourcesLines()
      await sendForwardOrFallback(e, lines.map(line => [segment.text(line)]), {
        title: '表情包图源',
        prompt: '查看表情包指令与图源网站清单',
        fallback: async () => replyPlainText(e, lines.join('\n\n'))
      })
      return true
    }

    const scopeKey = resolveScopeKey(e)

    if (command.type === 'search') {
      if (!command.keyword) {
        await replyPlainText(e, '请提供搜索关键词，例如：#搜表情 震惊猫 或 #搜表情 震惊猫 5')
        return true
      }
      const remaining = checkMemeCooldown(scopeKey, 'search')
      if (remaining > 0) {
        await replyPlainText(e, `表情搜索冷却中，请 ${remaining} 秒后再试。`)
        return true
      }
      const flightKey = `${scopeKey}:search`
      if (inFlightMemeRequests.has(flightKey)) {
        await replyPlainText(e, '正在搜索表情包，请稍候。')
        return true
      }
      inFlightMemeRequests.add(flightKey)
      try {
        const count = resolveMemeCount(command.count)
        const urls = await searchMemeImages(command.keyword, count, scopeKey)
        if (urls.length === 0) {
          await replyPlainText(e, `未找到与「${command.keyword}」相关的表情包；发送 #表情包图源 可直接访问在线图库网站。`)
          return true
        }
        recordMemeCooldown(scopeKey, 'search')
        await sendMemeImages(e, urls, `「${command.keyword}」表情包`)
      } finally {
        inFlightMemeRequests.delete(flightKey)
      }
      return true
    }

    const category = config.categories.find(item => item.id === command.categoryId && item.enabled)
    if (!category) return next?.()

    const remaining = checkMemeCooldown(scopeKey, category.id)
    if (remaining > 0) {
      await replyPlainText(e, `随机${category.name}冷却中，请 ${remaining} 秒后再试。`)
      return true
    }
    const flightKey = `${scopeKey}:${category.id}`
    if (inFlightMemeRequests.has(flightKey)) {
      await replyPlainText(e, `正在获取随机${category.name}，请稍候。`)
      return true
    }
    inFlightMemeRequests.add(flightKey)
    try {
      const count = resolveMemeCount(command.count)
      const urls = await getRandomMemeImages(category, count, scopeKey)
      if (urls.length === 0) {
        throw new Error(`随机${category.name}图源暂时不可用，请稍后再试`)
      }
      recordMemeCooldown(scopeKey, category.id)
      await sendMemeImages(e, urls, `${category.name}表情包`)
    } finally {
      inFlightMemeRequests.delete(flightKey)
    }
  } catch (error) {
    await replyPlainText(e, errorMessage(error))
  }
  return true
})

export const meme = karin.command(memeCommandReg, memeHandler, {
  name: 'Hira-表情包'
})
