import type { MusicSource } from '../music/types'

export type { MusicSource }

export type UpdateNotifyConfig = {
  enabled: boolean
  notifyMasters: boolean
  groupIds: string
  intervalHours: number
}

export type AppConfig = {
  enabled: boolean
  helpCommand: string
  replyPrefix: string
  statusCommand: string
  updateNotify: UpdateNotifyConfig
}

export type MusicCardChannel = 'platform' | 'oidb' | 'ark' | 'music'

export type MusicCardConfig = {
  /** 发送通道优先级，前面的失败自动降级到后面 */
  channels: MusicCardChannel[]
  /** 卡片之外是否附带「标题 - 歌手 + 链接」文字行 */
  textFallback: boolean
  platform: {
    enabled: boolean
    /** 平台 -> OneBot 音乐卡片类型；留空表示该平台跳过（搜索拿不到标准卡要的数字 ID） */
    types: {
      qq: string
      netease: string
      kuwo: string
      kugou: string
      bilibili: string
    }
  }
  ark: {
    apiUrl: string
    /** 空 = 不启用 ark 通道 */
    key: string
    timeoutMs: number
    retries: number
    /** ark 卡片自带封面，默认不再单独发一张图 */
    attachCover: boolean
    /** 平台 -> 签名服务 format 参数，空字符串表示该平台跳过 ark */
    formats: {
      qq: string
      netease: string
      kuwo: string
      kugou: string
      bilibili: string
    }
  }
  oidb: {
    /** 走 OIDB 0xb77_9 自己拼包发卡：不依赖第三方签名服务，失败有回执 */
    enabled: boolean
  }
  music: {
    enabled: boolean
  }
  breaker: {
    failThreshold: number
    cooldownSeconds: number
  }
}

export type MusicConfig = {
  enabled: boolean
  defaultSource: MusicSource
  listModeDefault: boolean
  pageSize: number
  sessionTtlSeconds: number
  voiceEnabled: boolean
  highQuality: boolean
  card: MusicCardConfig
  bilibili: {
    appKey: string
    appSecret: string
  }
  cookies: {
    netease: string
    qq: string
    kuwo: string
    kugou: string
    bilibili: string
  }
  api: {
    neteaseBaseUrl: string
    qqTempApi: string
    /** txqq.pro 聚合音源，作为各平台原生接口的兜底 */
    aggregatorUrl: string
    aggregatorEnabled: boolean
  }
}

export type ResolverConfig = {
  enabled: boolean
  kkkCompat: boolean
  commentsEnabled: boolean
  maxVideoDurationSeconds: number
  platforms: {
    bilibili: boolean
    douyin: boolean
    kuaishou: boolean
    weibo: boolean
    tieba: boolean
    xiaoheihe: boolean
    xiaohongshu: boolean
    general: boolean
  }
  sending: {
    contentForwardEnabled: boolean
    videoFailureFallbackEnabled: boolean
  }
  media: {
    dedupeImages: boolean
    filterLowQualityImages: boolean
    inlinePreviewCover: boolean
  }
  diagnostics: {
    stageLogsEnabled: boolean
    verboseLogsEnabled: boolean
  }
  bilibili: {
    maxVideoDurationSeconds: number
    quality: number
    codec: 'auto' | 'av1' | 'hevc' | 'avc'
  }
  douyin: {
    maxVideoDurationSeconds: number
    quality: 'adapt' | '540p' | '720p' | '1080p' | '2k' | '4k'
  }
  proxy: string
  cookies: {
    weibo: string
    xiaoheihe: string
    douyin: string
    xiaohongshu: string
    bilibili: string
  }
  generalApis: string[]
}

export type RuntimeConfig = {
  tempRoot: string
  cleanupEnabled: boolean
  cleanupMaxAgeMinutes: number
  ffmpegPath: string
  downloadTimeoutSeconds: number
  maxVideoFileSizeBytes: number
  maxAudioFileSizeBytes: number
  maxPreviewCoverBytes: number
  maxTempBytes: number
}

export type LightConfig = {
  enabled: boolean
  catApis: string[]
  buyerShowApis: string[]
  tiredApis: string[]
  medicineApi: string
  softwareApi: string
}

export type TranslateConfig = {
  enabled: boolean
  deeplxApi: string
  tencentApi: string
  timeoutSeconds: number
}

/** 防刷屏判定维度：单条消息 / 时间窗累计 / 两者任一 */
export type AntispamMode = 'single' | 'window' | 'both'

export type AntispamConfig = {
  enabled: boolean
  /** 生效群号，逗号/空格分隔；留空表示所有群 */
  groupIds: string
  /** 只在这些群真发提醒，其它群自动降级为只记录；留空表示按 dryRun 统一处理 */
  liveGroupIds: string
  /** 参与统计的 Bot 账号白名单（selfId，逗号/空格分隔）；留空表示所有接入 Bot 都统计 */
  selfIds: string
  mode: AntispamMode
  /** 单条消息图片数达到多少张算刷屏 */
  threshold: number
  /** 小图短边上限（px）：宽或高任一 <= 该值视为小图，不计入刷屏张数；0 表示关闭过滤 */
  smallImageMaxSide: number
  /** 连发合并间隔（秒）：多选发图被拆成多条单图消息时按这个间隔合并；0 表示不合并 */
  burstSeconds: number
  /** 单条消息正文字数达到多少算刷屏；0 表示不检测长文 */
  textThreshold: number
  /** 累计窗口（秒） */
  windowSeconds: number
  /** 窗口内图片总数达到多少张算刷屏（仅 window / both 生效） */
  windowThreshold: number
  /** 同一人在同一群的提醒冷却（秒） */
  cooldownSeconds: number
  /** 是否忽略其它 Bot 账号发的消息（默认 true；自测时可临时关掉） */
  ignoreBots: boolean
  /** 只记录不发提醒，用于观测命中情况 */
  dryRun: boolean
  /** 不提醒群主/管理员 */
  ignoreAdmins: boolean
  /** 提醒文案，{count} 替换成图片张数 */
  text: string
}

export type AiConfig = {
  summaryEnabled: boolean
  apiBaseUrl: string
  apiKey: string
  model: string
  maxInputChars: number
  autoSummaryDomains: string[]
}

export type MemeSourceType = 'github' | 'json' | 'direct'

export type MemeSourceConfig = {
  type: MemeSourceType
  /** github: "owner/repo"; json/direct: "" */
  repo: string
  /** github: 分支名或 commit SHA; json/direct: "" */
  branch: string
  /** github: 目录前缀列表（留空表示整个仓库）; json/direct: [] */
  paths: string[]
  /** json/direct: 完整 HTTP(S) 接口地址; github: "" */
  url: string
}

export type MemeCategoryConfig = {
  id: string
  name: string
  aliases: string[]
  enabled: boolean
  sources: MemeSourceConfig[]
}

export type MemeSearchSourceConfig = {
  name: string
  type: 'github_tree' | 'owo'
  repo: string
  branch: string
  url: string
}

export type MemeSiteConfig = {
  name: string
  description: string
  url: string
  repoUrl: string
}

export type MemeConfig = {
  enabled: boolean
  /** 默认发送张数 */
  defaultCount: number
  /** 单次命令最大发送张数 */
  maxCount: number
  /** 每群每分类冷却秒数（0 表示关闭） */
  cooldownSeconds: number
  /** 远程清单缓存时长（小时） */
  cacheTtlHours: number
  /** GitHub 图片 CDN 前缀（不含尾部斜杠） */
  githubCdnBase: string
  /** 随机表情包分类 */
  categories: MemeCategoryConfig[]
  /** 关键词检索图源 */
  searchSources: MemeSearchSourceConfig[]
  /** #表情包图源 展示的网站与仓库列表 */
  sites: MemeSiteConfig[]
}

export type HiraConfig = {
  app: AppConfig
  music: MusicConfig
  resolver: ResolverConfig
  runtime: RuntimeConfig
  light: LightConfig
  meme: MemeConfig
  translate: TranslateConfig
  antispam: AntispamConfig
  ai: AiConfig
}
