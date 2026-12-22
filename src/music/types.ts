export type MusicSource = 'netease' | 'qq' | 'kuwo' | 'kugou' | 'bilibili'

export const MUSIC_SOURCE_LABELS: Record<MusicSource, string> = {
  netease: '网易云',
  qq: 'QQ音乐',
  kuwo: '酷我',
  kugou: '酷狗',
  bilibili: '哔哩哔哩'
}

export const musicSourceLabel = (source?: MusicSource): string | undefined => (
  source ? MUSIC_SOURCE_LABELS[source] : undefined
)

export const MUSIC_SOURCE_ALIASES: Array<[RegExp, MusicSource]> = [
  [/^(?:网易云?|163)$/i, 'netease'],
  [/^(?:QQ|扣扣|qqmusic)$/i, 'qq'],
  [/^酷我$/i, 'kuwo'],
  [/^酷狗$/i, 'kugou'],
  [/^(?:哔哩哔哩|哔哩|B站|bilibili)$/i, 'bilibili']
]

export const parseMusicSource = (word?: string): MusicSource | undefined => {
  if (!word) return undefined
  const normalized = word.trim()
  return MUSIC_SOURCE_ALIASES.find(([pattern]) => pattern.test(normalized))?.[1]
}

export type MusicSearchCommand = {
  type: 'search'
  keyword: string
  source?: MusicSource
  listMode: boolean
}

export type MusicSelectCommand = {
  type: 'select'
  index: number
}

export type MusicLyricsCommand = {
  type: 'lyrics'
  index?: number
}

export type MusicVoiceCommand = {
  type: 'voice'
  index?: number
  highQuality?: boolean
}

export type MusicBilibiliLinkCommand = {
  type: 'bilibiliLink'
  url: string
}

export type MusicDownloadCommand = {
  type: 'download'
  index?: number
}

/** QQ 音乐个性化歌单(每日推荐/个性电台/收藏/随机),需要配置 QQ Cookie. */
export type MusicPersonalizedKind = 'dailyRecommend' | 'radio' | 'favorites' | 'random'

export type MusicPersonalizedCommand = {
  type: MusicPersonalizedKind
  page?: number
}

export type MusicCommand =
  | MusicSearchCommand
  | MusicSelectCommand
  | MusicLyricsCommand
  | MusicVoiceCommand
  | MusicDownloadCommand
  | MusicBilibiliLinkCommand
  | MusicPersonalizedCommand
  | { type: 'nextPage' }
  | { type: 'none' }

export type MusicItem = {
  id: string
  source: MusicSource
  title: string
  artists: string[]
  album?: string
  durationSeconds?: number
  coverUrl?: string
  pageUrl: string
  raw?: unknown
}

export type MusicPlayable = {
  item: MusicItem
  audioUrl: string
  quality?: string
  expiresAt?: number
  /** 为 true 时音频地址来自不受信任的用户输入（如引用 JSON 卡片），下载和重定向都必须校验公网地址，且不可直接透传给协议端拉取。 */
  validatePublic?: boolean
  /** 为 true 时说明直链校验未通过（如会员/无版权歌），仅适合发送平台卡片，不可用于文件下载或语音转码。 */
  cardOnly?: boolean
}

export type MusicProvider = {
  source: MusicSource
  search(keyword: string, page: number, pageSize: number): Promise<MusicItem[]>
  getPlayable(item: MusicItem): Promise<MusicPlayable>
  /** 单个 string 为一种歌词; 数组表示原文/翻译等多段, 发送侧逐段转发. */
  getLyrics?(item: MusicItem): Promise<string | string[] | undefined>
  /** 个性化歌单(目前仅 QQ 音乐实现). */
  getPersonalized?(kind: MusicPersonalizedKind, options?: { page?: number, pageSize?: number }): Promise<MusicItem[]>
}

export type MusicSessionMeta = {
  keyword: string
  source: MusicSource
  page: number
  personalizedKind?: MusicPersonalizedKind
}
