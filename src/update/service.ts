import karin, {
  config as karinConfig,
  logger,
  restart,
  segment,
  updateGitPlugin,
  updatePkg
} from 'node-karin'
import type { Message } from 'node-karin'

import { Config } from '@/config'
import { Root } from '@/root'
import { isSemverGreater } from '@/runtime/semver'
import {
  buildUpdateCardHtml,
  logCardRenderFailure,
  renderCardImage,
  type UpdateCardOptions
} from '@/services/cardRender'
import { errorMessage, isHiraAppEnabled } from '@/shared/appRuntime'

import {
  checkAvailableUpdate,
  isGitUpdate,
  refreshFileInstall,
  resolveUpdateCheckSource,
  type GitUpdateResult,
  type HiraUpdateResult
} from './source'
import {
  clearUpdateNoticeState,
  isScheduledCheckDue,
  lockNotifiedVersion,
  readUpdateNoticeMessageIds,
  recordLastCheckAt,
  shouldNotifyForLockedVersion,
  storeUpdateNoticeMessageIds
} from './state'

type ReplyPayload = Parameters<Message['reply']>[0]
type ReplyOptions = Parameters<Message['reply']>[1]
type HookNext = () => unknown | Promise<unknown>

const replyUpdateText = async (e: Message, text: string, options?: ReplyOptions) => {
  const payload = `${Config.app.replyPrefix}：${text}` as ReplyPayload
  if (options) return e.reply(payload, options)
  return e.reply(payload)
}

const displayVersion = (version: string) => (
  version.trim().match(/^v/i) ? version.trim() : `v${version.trim()}`
)

const currentPluginVersionText = () => displayVersion(Root.pluginVersion)

const gitCommitMeta = (local: string, remote?: string) => [
  { label: '当前提交', value: local },
  ...(remote ? [{ label: '远程提交', value: remote }] : [])
]

const gitVersionFallbackText = (title: string, local: string, remote?: string, extraLines: string[] = []) => [
  title,
  `当前版本：${currentPluginVersionText()}`,
  `当前提交：${local}`,
  ...(remote ? [`远程提交：${remote}`] : []),
  ...extraLines
].join('\n')

const ansiEscapeReg = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, 'g')
const stripAnsi = (value: string) => value.replace(ansiEscapeReg, '')

const updateDetailLines = (value?: string) => (
  stripAnsi(value || '')
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter(Boolean)
    .slice(0, 6)
)

const replyUpdateCard = async (
  e: Message,
  options: UpdateCardOptions,
  fallbackText: string,
  replyOptions?: ReplyOptions
) => {
  try {
    const images = await renderCardImage({
      name: 'update',
      html: buildUpdateCardHtml(options),
      width: 920
    })
    const payload = images as ReplyPayload
    if (replyOptions) return e.reply(payload, replyOptions)
    return e.reply(payload)
  } catch (error) {
    logCardRenderFailure('update', error)
    return replyUpdateText(e, fallbackText, replyOptions)
  }
}

const updateByGit = async (update: Extract<GitUpdateResult, { status: 'yes' }>, e: Message) => {
  await replyUpdateCard(
    e,
    {
      state: 'available',
      title: '发现 Git 更新',
      subtitle: `检测到 ${update.count} 次新提交，更新前先展示摘要。`,
      current: currentPluginVersionText(),
      latest: currentPluginVersionText(),
      source: 'Git',
      lagCount: update.count,
      meta: gitCommitMeta(update.local, update.remote),
      details: updateDetailLines(update.data),
      tip: `将开始更新 ${Root.pluginName}，成功后自动重启 Karin。`
    },
    gitVersionFallbackText('检测到 Git 更新', update.local, update.remote, [
      `落后 ${update.count} 次提交，开始更新 ${Root.pluginName} ...`
    ]),
    { reply: true }
  )

  const result = await updateGitPlugin(update.path)
  if (result.status !== 'ok') {
    await replyUpdateText(e, `${Root.pluginName} Git 更新失败: ${result.data instanceof Error ? result.data.message : result.data}`)
    return
  }

  if (update.refreshInstall) {
    const refreshed = await refreshFileInstall()
    if (!refreshed.ok) {
      await replyUpdateText(e, `${Root.pluginName} Git 更新成功，但刷新 file 依赖失败。请在 Karin 目录执行 ${refreshed.command} 后重启。`)
      return
    }
  }

  const msgResult = await replyUpdateText(
    e,
    `${Root.pluginName} Git 更新成功！\n${result.commit || result.data}\n开始执行重启......`
  )
  await clearUpdateNoticeState()
  await restart(e.selfId, e.contact, msgResult?.messageId)
}

let updateInFlight = false

export const handleHiraUpdate = async (e: Message) => {
  if (updateInFlight) {
    await replyUpdateText(e, `${Root.pluginName} 正在执行更新，请稍候，无需重复触发。`, { reply: true })
    return
  }
  updateInFlight = true
  try {
    const update = await checkAvailableUpdate()
    if (update.status === 'error') {
      await replyUpdateText(e, `获取远程版本失败：${errorMessage(update.error)}`)
      return
    }

    if (update.status === 'no') {
      const git = isGitUpdate(update)
      const source = git ? 'Git' : 'npm'
      await replyUpdateCard(
        e,
        {
          state: 'latest',
          title: '当前已是最新版本',
          subtitle: `${source} 检查完成，没有发现新的可用更新。`,
          current: git ? currentPluginVersionText() : displayVersion(update.local),
          latest: git ? currentPluginVersionText() : displayVersion(update.local),
          source,
          lagCount: 0,
          meta: git ? gitCommitMeta(update.local) : undefined,
          tip: git
            ? 'Hira 当前 Git 提交已与远程保持一致。'
            : 'Hira 当前 npm 版本已是可用最新版本。'
        },
        git
          ? gitVersionFallbackText('当前已是最新版本', update.local)
          : `当前已是最新版本：${update.local}`,
        { reply: true }
      )
      return
    }

    if (isGitUpdate(update)) {
      await updateByGit(update, e)
      return
    }

    if (!isSemverGreater(update.remote, update.local)) {
      await replyUpdateCard(
        e,
        {
          state: 'preview',
          title: '当前已是最新或预览版本',
          subtitle: '远程稳定版本没有高于当前版本，暂不执行更新。',
          current: displayVersion(update.local),
          latest: displayVersion(update.remote),
          source: 'npm',
          tip: '如果这是预览版或本地开发版，保持当前版本即可。'
        },
        `当前已是最新或预览版本：${update.local}`,
        { reply: true }
      )
      return
    }

    await replyUpdateCard(
      e,
      {
        state: 'available',
        title: '发现可用更新',
        subtitle: '检测到 npm 远程版本更新，更新前先展示摘要。',
        current: displayVersion(update.local),
        latest: displayVersion(update.remote),
        source: 'npm',
        tip: `将开始更新 ${Root.pluginName}，成功后自动重启 Karin。`
      },
      `检测到可用更新：${update.local} -> ${update.remote}\n开始更新 ${Root.pluginName} ...`,
      { reply: true }
    )
    const result = await updatePkg(Root.pluginName)
    if (result.status !== 'ok') {
      await replyUpdateText(e, `${Root.pluginName} 更新失败: ${result.data ?? '更新执行失败'}`)
      return
    }

    const msgResult = await replyUpdateText(
      e,
      `${Root.pluginName} 更新成功！\n${result.local} -> ${result.remote}\n开始执行重启......`
    )
    await clearUpdateNoticeState()
    await restart(e.selfId, e.contact, msgResult?.messageId)
  } catch (error) {
    await replyUpdateText(e, `${Root.pluginName} 更新失败: ${errorMessage(error)}`)
  } finally {
    updateInFlight = false
  }
}

const parseNotifyGroupIds = (raw: string | undefined) => (
  Array.from(new Set(
    String(raw || '')
      .split(/[\s,，;；]+/)
      .map(id => id.trim())
      .filter(Boolean)
  ))
)

const updateReminderText = (localVersion: string, remoteVersion: string) => [
  `${Root.pluginName} 有新的更新！`,
  `当前版本：${localVersion}`,
  `最新版本：${remoteVersion}`,
  '',
  '回复这条消息“更新”可自动更新并重启。',
  '也可以发送 #Hira更新 手动检查。'
].join('\n')

const gitUpdateReminderText = (update: Extract<GitUpdateResult, { status: 'yes' }>) => [
  `${Root.pluginName} 有新的更新！`,
  `当前版本：${currentPluginVersionText()}`,
  `当前提交：${update.local}`,
  `远程提交：${update.remote}`,
  `落后提交：${update.count} 次`,
  '',
  '回复这条消息“更新”可自动更新并重启。',
  '也可以发送 #Hira更新 手动检查。'
].join('\n')

const updateReminderCardMessage = async (update: Extract<HiraUpdateResult, { status: 'yes' }>) => {
  const git = isGitUpdate(update)
  const source = git ? 'Git' : 'npm'
  try {
    const images = await renderCardImage({
      name: 'update',
      html: buildUpdateCardHtml({
        state: 'available',
        title: git ? '发现 Git 更新' : '发现可用更新',
        subtitle: '回复这条消息“更新”可自动更新并重启。',
        current: git ? currentPluginVersionText() : displayVersion(update.local),
        latest: git ? currentPluginVersionText() : displayVersion(update.remote),
        source,
        lagCount: git ? update.count : undefined,
        meta: git ? gitCommitMeta(update.local, update.remote) : undefined,
        details: git ? updateDetailLines(update.data) : undefined,
        tip: '也可以发送 #Hira更新 手动检查。'
      }),
      width: 920
    })
    return [
      segment.text(`${Root.pluginName} 有新的更新！`),
      ...images
    ]
  } catch (error) {
    logCardRenderFailure('update-reminder', error)
    if (git) return [segment.text(gitUpdateReminderText(update))]
    return [segment.text(updateReminderText(update.local, update.remote))]
  }
}

export const checkAndNotifyUpdate = async (options?: { scheduled?: boolean }) => {
  if (!isHiraAppEnabled()) return true
  const notifyConfig = Config.app.updateNotify
  if (notifyConfig?.enabled === false) return true

  if (resolveUpdateCheckSource() === 'none') return true

  if (options?.scheduled) {
    const due = await isScheduledCheckDue(notifyConfig?.intervalHours ?? 6)
    if (!due) return true
    await recordLastCheckAt()
  }

  const update = await checkAvailableUpdate().catch((error: unknown) => {
    logger.warn(`[Hira-更新] 定时检查更新失败：${errorMessage(error)}`)
    return undefined
  })
  if (!update || update.status !== 'yes') return true
  if (!isGitUpdate(update) && !isSemverGreater(update.remote, update.local)) return true
  if (!await shouldNotifyForLockedVersion(update)) return true

  const notifyMasters = notifyConfig?.notifyMasters !== false
  const masters = notifyMasters ? karinConfig.master().filter(id => id !== 'console') : []
  const groupIds = parseNotifyGroupIds(notifyConfig?.groupIds)
  if (masters.length === 0 && groupIds.length === 0) return true

  const botItems = karin.getAllBotList()
    .filter(item => item.bot.account.name !== 'console')
  if (botItems.length === 0) return true

  const friendsMap = new Map<string, Array<{ userId: string }>>()
  const groupsMap = new Map<string, Array<{ groupId: string }>>()

  await Promise.all(botItems.map(async (item) => {
    const selfId = item.bot.account.selfId
    if (masters.length > 0) {
      try {
        const friends = await item.bot.getFriendList()
        friendsMap.set(selfId, Array.isArray(friends) ? friends : [])
      } catch (error) {
        logger.debug(`[Hira-更新] 读取 Bot ${selfId} 好友列表失败：${errorMessage(error)}`)
        friendsMap.set(selfId, [])
      }
    }
    if (groupIds.length > 0 && typeof item.bot.getGroupList === 'function') {
      try {
        const groups = await item.bot.getGroupList()
        groupsMap.set(selfId, Array.isArray(groups) ? groups : [])
      } catch (error) {
        logger.debug(`[Hira-更新] 读取 Bot ${selfId} 群列表失败：${errorMessage(error)}`)
        groupsMap.set(selfId, [])
      }
    }
  }))

  const masterToBot = new Map<string, typeof botItems[number]['bot']>()
  for (const master of masters) {
    const matched = botItems.find(item => (friendsMap.get(item.bot.account.selfId) || []).some(friend => friend.userId === master))
    if (matched) masterToBot.set(master, matched.bot)
  }

  const groupToBot = new Map<string, typeof botItems[number]['bot']>()
  for (const groupId of groupIds) {
    const matched = botItems.find(item => (groupsMap.get(item.bot.account.selfId) || []).some(group => String(group.groupId) === groupId))
    if (matched) groupToBot.set(groupId, matched.bot)
  }

  if (masterToBot.size === 0 && groupToBot.size === 0) return true

  const message = await updateReminderCardMessage(update)
  const storedMsgIds: string[] = []
  let sentCount = 0

  for (const master of masters) {
    const bot = masterToBot.get(master)
    if (!bot) continue

    try {
      const result = await karin.sendMaster(bot.account.selfId, master, message)
      sentCount += 1
      if (result?.messageId) storedMsgIds.push(result.messageId)
    } catch (error) {
      logger.warn(`[Hira-更新] 推送主人 ${master} 失败：${errorMessage(error)}`)
    }
  }

  for (const groupId of groupIds) {
    const bot = groupToBot.get(groupId)
    if (!bot) continue

    try {
      const result = await karin.sendMsg(bot.account.selfId, karin.contactGroup(groupId), message)
      sentCount += 1
      if (result?.messageId) storedMsgIds.push(result.messageId)
    } catch (error) {
      logger.warn(`[Hira-更新] 推送群 ${groupId} 失败：${errorMessage(error)}`)
    }
  }

  if (sentCount > 0) {
    await lockNotifiedVersion(update.remote)
  }
  if (storedMsgIds.length > 0) {
    await storeUpdateNoticeMessageIds(storedMsgIds)
  }

  return true
}

const isUpdateReplyTrigger = (raw: string | undefined) => {
  const text = String(raw ?? '').trim()
  if (!text) return false
  return /^#?(?:(?:确认|立即|立刻|马上)?(?:更新|update)(?:吧|呗|一下)?|(?:hira|hi)\s*更新)[!！。.\s]*$/i.test(text)
}

export const handleHiraUpdateReply = async (e: Message, next?: HookNext) => {
  if (!isHiraAppEnabled() || !e.isMaster) {
    await next?.()
    return
  }
  if (e.replyId && isUpdateReplyTrigger(e.msg)) {
    const msgIds = await readUpdateNoticeMessageIds()
    if (msgIds.includes(String(e.replyId).trim())) {
      await handleHiraUpdate(e)
      return
    }
  }
  await next?.()
}
