import { logger } from 'node-karin'
import type { Message } from 'node-karin'

import { Config, updateMusicCookie } from '@/config'
import { isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'
import { maskCookie, musicCookieHelp, parseMusicCookieCommand } from '@/music/cookieCommand'
import { formatCookieStatusLines, getMusicCookieStatusEntries, validateMusicCookie } from '@/music/cookieStatus'
import { MUSIC_SOURCE_LABELS } from '@/music/types'
import { buildStatusCardHtml, logCardRenderFailure, renderCardImage } from '@/services/cardRender'
import { replyText } from '@/services/message'

const isPrivileged = (e: Message) => Boolean(e.isMaster || e.isAdmin)

type ReplyPayload = Parameters<Message['reply']>[0]

export const replyMusicCookieStatus = async (e: Message) => {
  const entries = await getMusicCookieStatusEntries(Config.music)

  try {
    const images = await renderCardImage({
      name: 'music-cookie-status',
      html: buildStatusCardHtml({
        title: '音乐 Cookie 状态',
        subtitle: '各平台登录态和配置状态。',
        eyebrow: 'MUSIC.COOKIE',
        items: entries.map(({ label, value, detail, status }) => ({ label, value, detail, status }))
      }),
      width: 920
    })
    await e.reply(images as ReplyPayload)
  } catch (error) {
    logCardRenderFailure('music-cookie-status', error)
    await replyText(e, formatCookieStatusLines(entries).join('\n'))
  }
}

export const handleMusicCookieMessage = async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  // Cookie 管理属于点歌功能，本群关了点歌就一起关掉
  if (!isGroupModuleEnabled(e, 'music')) return next?.()

  const command = parseMusicCookieCommand(e.msg)
  if (command.type === 'none') return next?.()

  // 权限不足时静默放行, 不吞消息(不占位回 "暂无权限").
  if (!isPrivileged(e)) return next?.()

  if (command.type === 'help') {
    await replyText(e, musicCookieHelp)
    return true
  }

  if (command.type === 'submit') {
    const sourceLabel = MUSIC_SOURCE_LABELS[command.source]
    // 校验接口抖动/超时不应阻止落盘: 无法校验时按"已保存但未校验"处理.
    let result: { checkable: boolean, ok: boolean, message?: string, vip?: boolean }
    try {
      result = await validateMusicCookie({ cookies: Config.music.cookies }, command.source, command.cookie)
    } catch (error) {
      result = { checkable: false, ok: true }
      logger.warn(`[hira] music cookie validation failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    if (result.checkable && !result.ok) {
      await replyText(e, `${sourceLabel} ck 不正确或已失效，请重新获取！`)
      return true
    }

    updateMusicCookie(command.source, command.cookie)

    if (result.checkable) {
      await replyText(e, [
        `${sourceLabel}ck 提交成功！`,
        `账号：${result.message ?? '未知'}`,
        `是否VIP：${result.vip ? '是' : '否'}`
      ].join('\n'))
      return true
    }

    await replyText(e, `已更新 ${sourceLabel} Cookie：${maskCookie(command.cookie)}`)
    return true
  }

  await replyMusicCookieStatus(e)
  return true
}
