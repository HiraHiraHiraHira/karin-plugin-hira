/**
 * 配置校验规则的单一事实源（纯 TS，无 Node 依赖，供后端 `src/config/validation.ts`
 * 与前端 WebUI `web/src/components/common/config-panel/validation.ts` 共同消费）。
 *
 * 新增或调整配置范围、枚举、URL 约束时只改这一处，避免前后端校验漂移。
 */

export type ConfigNumberRule = {
  path: string
  min: number
  max: number
  /** WebUI 表单展示的人类可读单位提示（如分钟/MiB），缺省回退到通用范围提示 */
  webMessage?: string
}

export type ConfigEnumRule = {
  path: string
  values: readonly string[]
}

export type ConfigUrlRule = {
  path: string
  allowEmpty?: boolean
  allowCredentials?: boolean
  commaSeparated?: boolean
}

const MiB = 1024 * 1024

export const configNumberRules: readonly ConfigNumberRule[] = [
  { path: 'app.updateNotify.intervalHours', min: 1, max: 168 },
  { path: 'music.pageSize', min: 1, max: 20 },
  { path: 'music.sessionTtlSeconds', min: 30, max: 3600 },
  { path: 'music.card.ark.timeoutMs', min: 1000, max: 30000 },
  { path: 'music.card.ark.retries', min: 0, max: 5 },
  { path: 'music.card.breaker.failThreshold', min: 1, max: 20 },
  { path: 'music.card.breaker.cooldownSeconds', min: 10, max: 86400 },
  { path: 'resolver.maxVideoDurationSeconds', min: 0, max: 21600, webMessage: '必须在 0 到 360 分钟之间' },
  { path: 'resolver.bilibili.maxVideoDurationSeconds', min: 0, max: 21600, webMessage: '必须在 0 到 360 分钟之间' },
  { path: 'resolver.douyin.maxVideoDurationSeconds', min: 0, max: 21600, webMessage: '必须在 0 到 360 分钟之间' },
  { path: 'runtime.cleanupMaxAgeMinutes', min: 1, max: 10080 },
  { path: 'runtime.downloadTimeoutSeconds', min: 5, max: 600 },
  { path: 'runtime.maxVideoFileSizeBytes', min: 1 * MiB, max: 2048 * MiB, webMessage: '必须在 1 到 2048 MiB 之间' },
  { path: 'runtime.maxAudioFileSizeBytes', min: 1 * MiB, max: 1024 * MiB, webMessage: '必须在 1 到 1024 MiB 之间' },
  { path: 'runtime.maxPreviewCoverBytes', min: 64 * 1024, max: 50 * MiB, webMessage: '必须在 64 KiB 到 50 MiB 之间' },
  { path: 'runtime.maxTempBytes', min: 100 * MiB, max: 20480 * MiB, webMessage: '必须在 100 到 20480 MiB 之间' },
  { path: 'meme.defaultCount', min: 1, max: 20 },
  { path: 'meme.maxCount', min: 1, max: 20 },
  { path: 'meme.cooldownSeconds', min: 0, max: 3600 },
  { path: 'meme.cacheTtlHours', min: 1, max: 168 },
  { path: 'translate.timeoutSeconds', min: 1, max: 120 },
  { path: 'antispam.threshold', min: 1, max: 50 },
  { path: 'antispam.burstSeconds', min: 0, max: 60 },
  { path: 'antispam.textThreshold', min: 0, max: 5000 },
  { path: 'antispam.windowSeconds', min: 10, max: 86400 },
  { path: 'antispam.windowThreshold', min: 1, max: 100 },
  { path: 'antispam.cooldownSeconds', min: 10, max: 86400 },
  { path: 'ai.maxInputChars', min: 1000, max: 200000 }
]

export const configEnumRules: readonly ConfigEnumRule[] = [
  { path: 'music.defaultSource', values: ['netease', 'qq', 'kuwo', 'kugou', 'bilibili'] },
  { path: 'resolver.bilibili.quality', values: ['16', '32', '64', '80', '112', '116', '120'] },
  { path: 'resolver.bilibili.codec', values: ['auto', 'av1', 'hevc', 'avc'] },
  { path: 'resolver.douyin.quality', values: ['adapt', '540p', '720p', '1080p', '2k', '4k'] },
  { path: 'antispam.mode', values: ['single', 'window', 'both'] }
]

export const cardChannels = ['platform', 'oidb', 'ark', 'music'] as const
export const platformCardTypes = ['qq', '163', 'kugou', 'kuwo', 'migu'] as const

export const configUrlRules: readonly ConfigUrlRule[] = [
  { path: 'music.api.neteaseBaseUrl' },
  { path: 'music.api.qqTempApi' },
  { path: 'music.api.aggregatorUrl' },
  { path: 'music.card.ark.apiUrl' },
  { path: 'resolver.proxy', allowEmpty: true, allowCredentials: true },
  { path: 'resolver.generalApis', allowEmpty: true },
  { path: 'light.catApis', allowEmpty: true },
  { path: 'light.buyerShowApis', allowEmpty: true },
  { path: 'light.tiredApis', allowEmpty: true },
  { path: 'light.medicineApi' },
  { path: 'light.softwareApi', allowEmpty: true },
  { path: 'meme.githubCdnBase' },
  { path: 'translate.deeplxApi', allowEmpty: true, commaSeparated: true },
  { path: 'translate.tencentApi' },
  { path: 'ai.apiBaseUrl' }
]

export const isConfigRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
)

export const getConfigPathValue = (source: unknown, path: string): unknown => {
  return path.split('.').reduce<unknown>((current, key) => {
    return current && typeof current === 'object'
      ? (current as Record<string, unknown>)[key]
      : undefined
  }, source)
}

export const normalizeUrlTemplate = (value: string) => value.replace(/\{[^}]+\}/g, 'placeholder')

export const validateHttpUrlReason = (
  value: unknown,
  options: { allowEmpty?: boolean, allowCredentials?: boolean, allowMask?: string } = {}
): string | undefined => {
  if (typeof value !== 'string') return '必须是字符串'
  const trimmed = value.trim()
  if (!trimmed) return options.allowEmpty ? undefined : '不能为空'
  if (options.allowMask && trimmed === options.allowMask) return undefined
  try {
    const url = new URL(normalizeUrlTemplate(trimmed))
    if (!['http:', 'https:'].includes(url.protocol)) return '只允许 http 或 https 地址'
    if (!options.allowCredentials && (url.username || url.password)) return '不应在地址中直接包含账号密码'
  } catch {
    return '必须是有效的 http(s) 地址'
  }
  return undefined
}

export const validateCardChannelsReason = (value: unknown): string | undefined => {
  if (!Array.isArray(value) || value.length === 0) return '必须是非空数组'
  const unknownChannel = value.find(item => !(cardChannels as readonly string[]).includes(String(item)))
  return unknownChannel === undefined
    ? undefined
    : `只支持 ${cardChannels.join('、')}，收到：${String(unknownChannel)}`
}

/** platform 通道会把这些值直接当协议端的音乐平台名用，填错会被协议端静默丢弃，所以在配置层拦住 */
export const validatePlatformCardTypesEntry = (value: unknown): { key?: string, reason: string } | undefined => {
  if (!isConfigRecord(value)) return { reason: '必须是对象' }
  const invalid = Object.entries(value).find(([, item]) => (
    String(item ?? '').trim() && !(platformCardTypes as readonly string[]).includes(String(item).trim())
  ))
  return invalid
    ? { key: invalid[0], reason: `只支持 ${platformCardTypes.join('、')} 或留空` }
    : undefined
}
