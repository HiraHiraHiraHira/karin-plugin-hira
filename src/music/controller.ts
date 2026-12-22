import fs from 'node:fs'
import path from 'node:path'

import karin, { common, logger, segment, type CustomNodeElement, type Message } from 'node-karin'

import { Config } from '@/config'
import { isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'
import { parseMusicCommand, shouldDeferSelection } from '@/music/commandParser'
import { BilibiliMusicProvider, createMusicProviders, extractBvFromText } from '@/music/providers'
import { formatArtists } from '@/music/providers/helpers'
import { extractQuotedMusicCard, findQuotedMessageId, readMessageElements, type QuotedMusicCard } from '@/music/quotedCard'
import { MusicSessionStore, type MusicSessionListTarget } from '@/music/session'
import {
  MUSIC_SOURCE_LABELS,
  type MusicBilibiliLinkCommand,
  type MusicDownloadCommand,
  type MusicItem,
  type MusicLyricsCommand,
  type MusicPersonalizedCommand,
  type MusicPersonalizedKind,
  type MusicPlayable,
  type MusicSearchCommand,
  type MusicSelectCommand,
  type MusicSource,
  type MusicVoiceCommand
} from '@/music/types'
import { pcqqVoiceWarning, resolveVoiceFile, voiceUploadPlaceholder } from '@/music/voice'
import { downloadFile } from '@/runtime/downloader'
import { createTempFilePath } from '@/runtime/temp'
import { replyMusicList, replyMusicPlayable, replyPlainText, replyText, replyVoiceFileOrAudio } from '@/services/message'
import { canSendResolverForward, resolveEventForwardIdentity } from '@/services/resolverForward'
import { resolveRedirectUrl } from '@/services/http'
import { validatePublicUrl } from '@/summary/urlSafety'

/** 撤回一条列表消息,失败静默(过期/无权限/已被撤都属正常). */
const recallListMessage = async (target: MusicSessionListTarget) => {
  try {
    await karin.getBot(target.selfId)?.recallMsg(target.contact, target.messageId)
  } catch {
    // 忽略撤回失败,会话清理本身不受影响
  }
}

/** 换歌/超时时整批撤回历史列表图,避免聊天区残留旧页码. */
const recallListMessages = async (targets: MusicSessionListTarget[]) => {
  for (const target of targets) {
    await recallListMessage(target)
  }
}

const store = new MusicSessionStore({
  getTtlMs: () => Config.music.sessionTtlSeconds * 1000,
  onExpire: (targets) => {
    void recallListMessages(targets)
  }
})

/**
 * 启动会话清理定时器并返回它(便于测试或热重载时清除).
 * unref 让定时器不阻止进程退出,否则插件卸载后进程仍会因它驻留.
 */
export const startSessionSweeper = (targetStore: MusicSessionStore, intervalMs = 60_000) => {
  const timer = setInterval(() => {
    targetStore.sweep()
  }, intervalMs)
  timer.unref?.()
  return timer
}

// 模块加载即启动:过期会话需要在无人交互时也按时清理与撤回
const defaultSweeperTimer = startSessionSweeper(store)
export const stopDefaultSessionSweeper = () => clearInterval(defaultSweeperTimer)

/** B站短链（b23.tv/bili2233.cn）和带追踪参数的链接先还原成含 BV 号的落地页。 */
const expandBilibiliLink = async (url: string) => {
  if (extractBvFromText(url)) return url
  try {
    return await resolveRedirectUrl(url)
  } catch {
    return url
  }
}

/** 会话按人隔离:群聊 group_群_用户_bot,私聊 friend_用户_bot,保留 selfId 区分多 Bot. */
const sessionKey = (e: Message) => {
  const scope = e.isGroup ? `group_${e.contact.peer}` : 'friend'
  const user = e.userId || e.contact.peer
  return `${scope}_${user}_${e.selfId}`
}

const PERSONALIZED_LABELS: Record<MusicPersonalizedKind, string> = {
  dailyRecommend: '每日推荐',
  radio: '个性电台',
  favorites: '我的收藏',
  random: '随机推荐'
}

const getProvider = (source: MusicSource) => {
  const provider = createMusicProviders().get(source)
  if (!provider) throw new Error(`未启用音乐源：${MUSIC_SOURCE_LABELS[source]}`)
  return provider
}

const selectItem = (e: Message, index?: number): MusicItem | undefined => {
  const key = sessionKey(e)
  if (index) return store.select(key, index)
  return store.getLastSelected(key) ?? store.select(key, 1)
}

const musicUsage = [
  '------点歌说明------',
  '格式：#点歌 歌名 / #多选点歌 歌名',
  '支持：QQ音乐、网易云、酷我、酷狗、哔哩哔哩',
  '示例：#QQ点歌 晴天、#多选网易点歌 青花',
  'QQ 个性化：#每日推荐、#个性电台、#我的收藏、#来首歌'
].join('\n')

/** 去掉 LRC 时间轴, 只留可读歌词(云崽转发正文). */
export const stripLyricsTimeline = (lyrics: string) => lyrics
  .split(/\r?\n/)
  .map(line => line.match(/^\[.*\](.*)$/)?.[1] ?? line)
  .map(line => line.trim())
  .filter(Boolean)
  .join('\n')

const lyricsForwardNodes = (e: Message, item: MusicItem, blocks: string[]) => {
  const identity = resolveEventForwardIdentity(e, '音乐')
  const header = `${item.title}-${formatArtists(item.artists)}`
  const nodes: CustomNodeElement[] = []

  for (const block of blocks) {
    const plain = stripLyricsTimeline(block)
    if (plain && plain !== block.trim()) {
      nodes.push(...common.makeForward([segment.text(`---${header}---\n${plain}`)], identity.id, identity.name))
    }
    // 原始 LRC 也完整保留, 交给用户自己取时间轴.
    nodes.push(...common.makeForward([segment.text(`---${header}---\n${block}`)], identity.id, identity.name))
  }

  return nodes
}

/**
 * 歌词转发: 完整歌词 + 去掉时间轴的正文(网易云带翻译)各占一层, 不截断.
 * 适配器不支持转发时回纯文本, 仍然不截断.
 */
const replyLyrics = async (e: Message, item: MusicItem, blocks: string[]) => {
  const nodes = lyricsForwardNodes(e, item, blocks)
  if (canSendResolverForward(e)) {
    try {
      await e.bot.sendForwardMsg(e.contact, nodes, {
        source: '音乐歌词',
        summary: `${item.title} 歌词`,
        prompt: `${item.title} 歌词`,
        news: [{ text: '点击查看完整歌词' }]
      })
      return
    } catch (error) {
      logger.warn(`[Hira-点歌] 歌词合并转发失败，退回纯文本：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  await replyPlainText(e, blocks.map(block => `---${item.title}-${formatArtists(item.artists)}---\n${block}`).join('\n\n'))
}

const playableOfCard = (card: QuotedMusicCard): MusicPlayable => ({
  item: {
    id: card.musicUrl,
    source: 'qq',
    title: card.title,
    artists: card.desc ? [card.desc] : [],
    pageUrl: card.jumpUrl || card.musicUrl
  },
  audioUrl: card.musicUrl,
  validatePublic: true
})

const readQuotedMusicCard = async (e: Message) => {
  const replyId = findQuotedMessageId(e.elements)
  if (!replyId) return undefined
  try {
    return extractQuotedMusicCard(readMessageElements(await e.bot.getMsg(e.contact, replyId)))
  } catch {
    // 被撤回/跨群引用/适配器不支持时按"没有引用卡片"处理.
    return undefined
  }
}

const safeRemoveFile = (file: string | undefined) => {
  if (!file || /^(?:https?:\/\/|base64:|file:\/\/)/i.test(file)) return
  try {
    fs.rmSync(file, { force: true })
  } catch {
    // 忽略清理失败
  }
}

/**
 * 发送语音: 普通=真语音条(SILK), 高清=原音质直传, 直传失败降级 SILK.
 * 高清直传成功才提示 PCQQ 兼容性.
 */
const sendPlayableVoice = async (e: Message, playable: MusicPlayable, highQuality = false) => {
  if (playable.cardOnly) {
    await replyText(e, `《${playable.item.title}》暂无可用音频直链（可能需要会员或受版权限制），暂不支持发送语音`)
    return
  }
  try {
    // 占位消息 30 秒后自动撤回, 不长期占聊天区.
    await replyPlainText(e, voiceUploadPlaceholder(playable), { recallMsg: 30 })
  } catch {
    // 占位发送失败忽略, 继续走语音链.
  }

  if (highQuality && !playable.validatePublic) {
    // 云崽 transcoding=false: 原音质直传, 不走转码（不受信任的引用卡片必须先走本地安全下载校验重定向）。
    let directMessageId: string | undefined
    try {
      const result = await e.reply(segment.record(playable.audioUrl))
      directMessageId = result?.messageId
    } catch (error) {
      logger.warn(`[Hira-语音] 高清直传失败，降级 SILK 转码：${error instanceof Error ? error.message : String(error)}`)
      directMessageId = undefined
    }

    if (directMessageId) {
      try {
        await e.reply([segment.reply(directMessageId), segment.text(pcqqVoiceWarning(playable))])
      } catch {
        await replyPlainText(e, pcqqVoiceWarning(playable))
      }
      return
    }
  }

  let voiceFile: string | undefined
  try {
    voiceFile = await resolveVoiceFile(playable)
  } catch (error) {
    logger.warn(`[Hira-语音] 音频转码失败，改用直链兜底：${error instanceof Error ? error.message : String(error)}`)
    voiceFile = undefined
  }
  try {
    await replyVoiceFileOrAudio(e, playable, voiceFile)
  } finally {
    safeRemoveFile(voiceFile)
  }
}

const musicFileExtension = (url: string) => {
  try {
    const ext = path.extname(new URL(url).pathname).replace(/^\./, '')
    return /^[a-zA-Z0-9]{2,5}$/.test(ext) ? ext : 'mp3'
  } catch {
    return 'mp3'
  }
}

const windowsReservedFilename = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

const truncateUtf8Bytes = (text: string, maxBytes: number) => {
  let bytes = 0
  let result = ''
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8')
    if (bytes + size > maxBytes) break
    bytes += size
    result += char
  }
  return result
}

const sanitizeDownloadFilename = (title: string, artists: string[], ext: string) => {
  const artistText = formatArtists(artists).trim()
  const base = artistText ? `${title}-${artistText}` : title
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, '_')
    .trim()
  // 按 UTF-8 字节截断（<= 180 字节）并去除末尾点/空格，避免 ext4 255 字节上限或 Windows 保留名报错
  let safeStem = truncateUtf8Bytes(cleaned || 'music', 180).replace(/[. ]+$/g, '').trim()
  if (!safeStem || safeStem === '.' || safeStem === '..' || windowsReservedFilename.test(safeStem)) {
    safeStem = 'music'
  }
  return `${safeStem}.${ext}`
}

/** 引用卡片下载音乐: 先校验公网地址并限制体积，落盘后用 uploadFile 发群文件并清理临时文件。 */
const downloadPlayableAudio = async (e: Message, playable: MusicPlayable) => {
  if (playable.cardOnly) {
    throw new Error(`《${playable.item.title}》暂无可用音频直链（可能需要会员或受版权限制），暂不支持下载`)
  }
  await validatePublicUrl(playable.audioUrl)
  const ext = musicFileExtension(playable.audioUrl)
  const filename = sanitizeDownloadFilename(playable.item.title, playable.item.artists, ext)

  if (!(['group', 'friend'].includes(e.contact.scene) && typeof e.bot.uploadFile === 'function')) {
    await replyPlainText(e, `${filename}\n${playable.audioUrl}`)
    return
  }

  const output = createTempFilePath('music-download', ext)
  try {
    await downloadFile({
      url: playable.audioUrl,
      output,
      maxBytes: Config.runtime.maxAudioFileSizeBytes,
      validatePublic: true,
      rejectTextResponse: true
    })
    await e.bot.uploadFile(e.contact, output, filename)
  } finally {
    fs.rmSync(output, { force: true })
  }
}

const replyNoSongs = async (e: Message, personalized = false) => {
  await replyText(e, personalized ? '获取推荐歌曲失败，请重试！' : '没有找到歌曲！')
}

const sendAndTrackList = async (
  e: Message,
  key: string,
  token: number,
  items: MusicItem[],
  page: number,
  options: { startIndex: number, keyword: string, source: MusicSource, ttlSeconds: number }
) => {
  const listMessageId = await replyMusicList(e, items, page, options)
  if (!listMessageId) return
  const target: MusicSessionListTarget = { contact: e.contact, selfId: e.selfId, messageId: listMessageId }
  // 渲染期间若用户又发了新搜索导致会话 token 变更，立即撤回这张过时列表图
  if (!store.addListMessage(key, target, token)) {
    void recallListMessage(target)
  }
}

const handleSearchCommand = async (e: Message, command: MusicSearchCommand) => {
  if (!command.keyword) {
    await replyPlainText(e, musicUsage)
    return true
  }

  const musicConfig = Config.music
  const source = command.source ?? musicConfig.defaultSource
  const page = 1
  const provider = getProvider(source)
  const items = await provider.search(command.keyword, page, musicConfig.pageSize)
  if (items.length === 0) {
    await replyNoSongs(e)
    return true
  }

  const key = sessionKey(e)
  await recallListMessages(store.takeListMessages(key))
  const token = store.set(key, items, { keyword: command.keyword, source, page })

  if (command.listMode || musicConfig.listModeDefault) {
    await sendAndTrackList(e, key, token, items, page, {
      startIndex: 1,
      keyword: command.keyword,
      source,
      ttlSeconds: musicConfig.sessionTtlSeconds
    })
    return true
  }

  const first = store.select(key, 1)
  if (!first) {
    await replyNoSongs(e)
    return true
  }

  const playable = await provider.getPlayable(first)
  await replyMusicPlayable(e, playable)
  return true
}

const handleSelectCommand = async (e: Message, command: MusicSelectCommand, next?: () => unknown) => {
  const key = sessionKey(e)
  const session = store.get(key)
  if (shouldDeferSelection(e.msg, Boolean(session))) return next?.()
  if (!session) {
    await replyText(e, '当前没有可选择的点歌列表，先发送 #点歌 歌名')
    return true
  }

  const item = selectItem(e, command.index)
  if (!item) {
    // 越界序号不是本插件的消息, 静默放行给其它插件, 不吞也不误导.
    return next?.()
  }
  await replyMusicPlayable(e, await getProvider(item.source).getPlayable(item))
  return true
}

const handleNextPageCommand = async (e: Message) => {
  const key = sessionKey(e)
  const session = store.get(key)
  if (!session) {
    await replyText(e, '当前没有点歌列表，先发送 #点歌 歌名')
    return true
  }

  const musicConfig = Config.music
  const page = session.meta.page + 1
  const personalizedKind = session.meta.personalizedKind
  const provider = getProvider(session.meta.source)
  const items = personalizedKind && typeof provider.getPersonalized === 'function'
    ? await provider.getPersonalized(personalizedKind, {
      page,
      pageSize: personalizedKind === 'dailyRecommend' ? 30 : musicConfig.pageSize
    })
    : await provider.search(session.meta.keyword, page, musicConfig.pageSize)

  if (items.length === 0) {
    await replyNoSongs(e)
    return true
  }

  const appended = store.appendPage(key, items, page)
  if (!appended) {
    await replyText(e, '当前点歌列表已过期，请重新发送 #点歌 歌名')
    return true
  }

  await sendAndTrackList(e, key, appended.token, items, page, {
    startIndex: appended.startIndex,
    keyword: session.meta.keyword,
    source: session.meta.source,
    ttlSeconds: musicConfig.sessionTtlSeconds
  })
  return true
}

const handleLyricsCommand = async (e: Message, command: MusicLyricsCommand) => {
  const item = selectItem(e, command.index)
  if (!item) {
    await replyText(e, '当前没有可查询歌词的歌曲')
    return true
  }
  const lyrics = await getProvider(item.source).getLyrics?.(item)
  const blocks = (Array.isArray(lyrics) ? lyrics : [lyrics])
    .filter((value): value is string => Boolean(value?.trim()))
  if (blocks.length === 0) {
    await replyText(e, '当前音乐源暂未返回歌词')
    return true
  }
  await replyLyrics(e, item, blocks)
  return true
}

const handleVoiceOrDownloadCommand = async (e: Message, command: MusicVoiceCommand | MusicDownloadCommand) => {
  const musicConfig = Config.music
  if (command.type === 'voice' && !musicConfig.voiceEnabled) {
    await replyText(e, '语音点歌当前未开启')
    return true
  }

  const card = await readQuotedMusicCard(e)
  if (card) {
    await validatePublicUrl(card.musicUrl)
    const playable = playableOfCard(card)
    if (command.type === 'download') {
      await downloadPlayableAudio(e, playable)
    } else {
      await sendPlayableVoice(e, playable, Boolean(command.highQuality || musicConfig.highQuality))
    }
    return true
  }

  if (command.type === 'download') {
    // 没有引用卡片时退回当前会话曲目（支持 #下载音乐 <序号> 与贴链接播放记忆）
    const item = selectItem(e, command.index)
    if (!item) {
      await replyText(e, '请先点歌或 哔哩播放<链接>，再发 #下载音乐')
      return true
    }
    await downloadPlayableAudio(e, await getProvider(item.source).getPlayable(item))
    return true
  }

  const item = selectItem(e, command.index)
  if (!item) {
    await replyText(e, '当前没有可发送语音的歌曲')
    return true
  }
  await sendPlayableVoice(e, await getProvider(item.source).getPlayable(item), Boolean(command.highQuality || musicConfig.highQuality))
  return true
}

const handleBilibiliLinkCommand = async (e: Message, command: MusicBilibiliLinkCommand) => {
  const provider = getProvider('bilibili')
  if (!(provider instanceof BilibiliMusicProvider)) {
    throw new Error('哔哩哔哩音乐源未就绪')
  }
  const item = await provider.fromLink(await expandBilibiliLink(command.url))
  // 记住这首，紧接着的 #语音 / #高清语音 / #下载音乐 都能直接用
  store.remember(sessionKey(e), item)
  await replyMusicPlayable(e, await provider.getPlayable(item))
  return true
}

const handlePersonalizedCommand = async (e: Message, command: MusicPersonalizedCommand) => {
  const provider = getProvider('qq')
  if (typeof provider.getPersonalized !== 'function') {
    await replyText(e, '当前音乐源不支持个性化推荐，请配置 QQ 音乐 Cookie 后重试')
    return true
  }

  const musicConfig = Config.music
  const pageSize = command.type === 'dailyRecommend'
    ? 30
    : command.type === 'radio'
      ? 5
      : musicConfig.pageSize

  if (command.type !== 'random') await replyPlainText(e, '请稍候…')
  const page = command.type === 'favorites' ? command.page ?? 1 : 1
  const items = await provider.getPersonalized(command.type, { page, pageSize })
  if (items.length === 0) {
    await replyNoSongs(e, true)
    return true
  }

  if (command.type === 'random') {
    await replyMusicPlayable(e, await provider.getPlayable(items[0]))
    return true
  }

  const key = sessionKey(e)
  await recallListMessages(store.takeListMessages(key))

  if (command.type === 'radio') {
    // 电台只推歌, 不进入列表选择也不建可翻页会话: 上游 get_radio_track 不接受 page.
    await replyMusicPlayable(e, await provider.getPlayable(items[0]))
    return true
  }

  const keyword = PERSONALIZED_LABELS[command.type]
  const token = store.set(key, items, {
    keyword,
    source: 'qq',
    page,
    personalizedKind: command.type
  })

  await sendAndTrackList(e, key, token, items, page, {
    startIndex: 1,
    keyword,
    source: 'qq',
    ttlSeconds: musicConfig.sessionTtlSeconds
  })
  return true
}

export const handleMusicMessage = async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  if (!Config.music.enabled) return next?.()
  if (!isGroupModuleEnabled(e, 'music')) return next?.()

  const command = parseMusicCommand(e.msg)
  if (command.type === 'none') return next?.()

  try {
    switch (command.type) {
      case 'search':
        return await handleSearchCommand(e, command)
      case 'select':
        return await handleSelectCommand(e, command, next)
      case 'nextPage':
        return await handleNextPageCommand(e)
      case 'lyrics':
        return await handleLyricsCommand(e, command)
      case 'voice':
      case 'download':
        return await handleVoiceOrDownloadCommand(e, command)
      case 'bilibiliLink':
        return await handleBilibiliLinkCommand(e, command)
      case 'random':
      case 'radio':
      case 'favorites':
      case 'dailyRecommend':
        return await handlePersonalizedCommand(e, command)
    }
  } catch (error) {
    await replyText(e, error instanceof Error ? error.message : String(error))
    return true
  }
}
