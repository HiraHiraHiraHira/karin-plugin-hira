import { notSwitchCommandSource } from '@/switches/commandParser'

import { parseMusicSource, type MusicCommand } from './types'

const sourceWords = ['网易云?', '163', 'QQ', 'qq', 'qqmusic', '扣扣', '酷我', '酷狗', '哔哩哔哩', '哔哩', 'B站', 'bilibili']
const actionWords = ['点歌', '点播音乐', '点播', '播放', '放一首', '放首', '来一首', '来首']
const personalizedWords = ['每日推荐', '每日30首', '日推', '个性电台', '我的收藏', '我喜欢的歌']
const bilibiliUrlPattern = /https?:\/\/[^\s"'<>]*(?:bilibili\.com|b23\.tv|bili2233\.cn)[^\s"'<>]*/i

const sourcePattern = sourceWords.join('|')
const actionPattern = actionWords.join('|')
const personalizedPatternText = personalizedWords.join('|')
const commandPrefix = `#?(?:多选)?(?:${sourcePattern})?(?:多选)?`
const cookieCommand = '#?(?:(?:点歌|音乐)(?:ck|cookie)(?:检查|状态)|提交(?:音乐|点歌)(?:ck|cookie))'

/**
 * 命令门禁与解析器共享同一套词表，避免 `apps/music.ts` 与 `commandParser.ts` 各自维护导致漂移。
 */
export const musicReg = new RegExp(
  `^${notSwitchCommandSource}` +
  `(?!${cookieCommand})` +
  `(${commandPrefix}(?:${actionPattern})\\s*[\\s\\S]*` +
  `|#?(?:听|播放)?[1-9]\\d*` +
  '|#?下一页' +
  '|#?歌词\\s*(?:[1-9]\\d*)?' +
  '|#?(?:高清)?语音\\s*(?:[1-9]\\d*)?' +
  '|#?下载音乐\\s*(?:[1-9]\\d*)?' +
  '|#?音乐\\s+https?:\\/\\/[^\\s]+' +
  `|${commandPrefix}(?:${personalizedPatternText})\\s*\\d*)$`,
  'i'
)

export const musicCookieReg = new RegExp(`^${cookieCommand}[\\s\\S]*$`, 'i')

const musicCookieCommandPattern = new RegExp(`^${cookieCommand}`, 'i')
const personalizedPattern = new RegExp(
  `^(?:多选)?(?:${sourcePattern})?(?:多选)?(${personalizedPatternText})\\s*(\\d+)?$`,
  'i'
)
const searchPattern = new RegExp(`^(多选)?(${sourcePattern})?(多选)?(?:${actionPattern})\\s*([\\s\\S]*)$`, 'i')

const stripHash = (msg: string) => msg.trim().replace(/^#/, '').trim()

/** 裸数字消息在无点歌会话时应放行给其他插件，避免误吞群聊里的普通数字。 */
export const shouldDeferSelection = (message: string, hasSession: boolean) => (
  /^\s*[1-9]\d*\s*$/.test(message) && !hasSession
)

export const parseMusicCommand = (message: string): MusicCommand => {
  const msg = message.trim()
  if (!msg) return { type: 'none' }

  const bilibiliLink = msg.match(/^#?音乐\s+(.+)$/)?.[1]?.match(bilibiliUrlPattern)?.[0]
  if (bilibiliLink) return { type: 'bilibiliLink', url: bilibiliLink }

  const select = msg.match(/^(?:#?(?:听|播放))?([1-9]\d*)$/)
  if (select) return { type: 'select', index: Number(select[1]) }

  if (/^#?下一页$/.test(msg)) return { type: 'nextPage' }

  // 小飞的 #歌词 / #语音 允许省略序号: 取上次选中(没有则取首项).
  const lyrics = msg.match(/^#?歌词\s*([1-9]\d*)?$/)
  if (lyrics) {
    return lyrics[1] ? { type: 'lyrics', index: Number(lyrics[1]) } : { type: 'lyrics' }
  }

  const voice = msg.match(/^#?(高清)?语音\s*([1-9]\d*)?$/)
  if (voice) {
    return {
      type: 'voice',
      ...(voice[2] ? { index: Number(voice[2]) } : {}),
      ...(voice[1] ? { highQuality: true } : {})
    }
  }

  const download = msg.match(/^#?下载音乐\s*([1-9]\d*)?$/)
  if (download) {
    return download[1] ? { type: 'download', index: Number(download[1]) } : { type: 'download' }
  }

  const clean = stripHash(msg)
  if (musicCookieCommandPattern.test(clean)) return { type: 'none' }

  const personalized = clean.match(personalizedPattern)
  if (personalized) {
    const word = personalized[1]
    const page = personalized[2] ? Number(personalized[2]) : undefined
    if (word === '个性电台') return { type: 'radio' }
    if (word === '我的收藏' || word === '我喜欢的歌') {
      return { type: 'favorites', ...(page ? { page } : {}) }
    }
    return { type: 'dailyRecommend' }
  }

  // `来首歌` / `放首歌` 会被搜索正则当成关键词 "歌", 必须先拦成随机推歌.
  if (/^(?:来一首|来首|放一首|放首)歌$/.test(clean)) return { type: 'random' }

  // 关键词允许为空: `#点歌` 空关键词由控制器回用法说明(小飞原始行为).
  const search = clean.match(searchPattern)
  if (!search) return { type: 'none' }

  const keyword = search[4]?.trim() ?? ''
  // 关键词里直接贴了 B 站链接 / BV 号时按链接解析：搜索接口对 URL 经常返回不相关视频
  const keywordLink = keyword.match(bilibiliUrlPattern)?.[0]
  if (keywordLink) return { type: 'bilibiliLink', url: keywordLink }
  const keywordBv = keyword.match(/BV[1-9A-HJ-NP-Za-km-z]{10}/)?.[0]
  if (keywordBv && keyword.replace(keywordBv, '').replace(/[\s,，、@]/g, '') === '') {
    return { type: 'bilibiliLink', url: `https://www.bilibili.com/video/${keywordBv}` }
  }

  return {
    type: 'search',
    keyword,
    source: parseMusicSource(search[2]),
    listMode: Boolean(search[1] || search[3])
  }
}
