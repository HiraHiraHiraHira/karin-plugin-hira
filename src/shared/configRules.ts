/**
 * 配置校验规则的单一事实源（纯 TS，无 Node 依赖，供后端 `src/config/validation.ts`
 * 与前端 WebUI `web/src/components/common/config-panel/validation.ts` 共同消费）。
 *
 * 新增或调整配置范围、枚举、URL 约束时只改这一处，避免前后端校验漂移。
 */

import type { HiraConfig } from '../types/config'

type LeafPathFor<T, Target, Prefix extends string = ''> = {
  [K in Extract<keyof T, string>]:
    T[K] extends Target
      ? `${Prefix}${K}`
      : T[K] extends readonly unknown[]
        ? never
        : T[K] extends object
          ? LeafPathFor<T[K], Target, `${Prefix}${K}.`>
          : never
}[Extract<keyof T, string>]

/** 编译期约束：只允许指向 HiraConfig 中真实的叶子字段，拼错路径直接在 tsc 阶段拦截 */
export type HiraConfigNumberPath = LeafPathFor<HiraConfig, number>
export type HiraConfigStringPath = LeafPathFor<HiraConfig, string>
export type HiraConfigEnumPath = LeafPathFor<HiraConfig, string | number>
export type HiraConfigUrlPath = LeafPathFor<HiraConfig, string | string[]>

export type ConfigNumberRule = {
  path: HiraConfigNumberPath
  min: number
  max: number
  /** 默认 true：要求保存的数值为整数，避免如 pageSize=2.5 落盘 */
  integer?: boolean
  /** WebUI 表单展示的人类可读单位提示（如分钟/MiB），缺省回退到通用范围提示 */
  webMessage?: string
}

export type ConfigEnumRule = {
  path: HiraConfigEnumPath
  values: readonly string[]
}

export type ConfigUrlRule = {
  path: HiraConfigUrlPath
  allowEmpty?: boolean
  allowCredentials?: boolean
  commaSeparated?: boolean
}

export type ConfigPathIssue = {
  path: string
  reason: string
}

const MiB = 1024 * 1024
const githubRepoPattern = /^(?!\.{1,2}\/)[A-Za-z0-9._-]+\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/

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
  { path: 'antispam.smallImageMaxSide', min: 0, max: 2000 },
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
export const memeSourceTypes = ['github', 'json', 'direct'] as const
export const memeSearchSourceTypes = ['github_tree', 'owo'] as const

export const configUrlRules: readonly ConfigUrlRule[] = [
  { path: 'music.api.neteaseBaseUrl' },
  { path: 'music.api.qqTempApi' },
  { path: 'music.api.aggregatorUrl', allowEmpty: true },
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

export const validateMemeCountRangeReason = (defaultCount: unknown, maxCount: unknown): string | undefined => {
  const def = Number(defaultCount)
  const max = Number(maxCount)
  if (!Number.isFinite(def) || !Number.isFinite(max)) return undefined
  return def > max ? `不能大于最大发送张数（${max}）` : undefined
}

const isValidGithubRepo = (value: unknown) => typeof value === 'string' && githubRepoPattern.test(value.trim())

export const validateMemeCategoriesIssues = (value: unknown): ConfigPathIssue[] => {
  if (!Array.isArray(value)) return [{ path: 'meme.categories', reason: '必须是数组' }]

  const issues: ConfigPathIssue[] = []
  const seenIds = new Map<string, number>()
  const seenTriggers = new Map<string, { index: number, id: string }>()

  value.forEach((category, index) => {
    const base = `meme.categories[${index}]`
    if (!isConfigRecord(category)) {
      issues.push({ path: base, reason: '必须是对象' })
      return
    }

    const rawId = typeof category.id === 'string' ? category.id.trim() : ''
    const rawName = typeof category.name === 'string' ? category.name.trim() : ''
    if (!rawId) {
      issues.push({ path: `${base}.id`, reason: '不能为空' })
    } else {
      const idKey = rawId.toLowerCase()
      const firstIndex = seenIds.get(idKey)
      if (firstIndex !== undefined) {
        issues.push({ path: `${base}.id`, reason: `分类 id「${rawId}」与第 ${firstIndex + 1} 项重复` })
      } else {
        seenIds.set(idKey, index)
      }
    }

    if (!rawName) {
      issues.push({ path: `${base}.name`, reason: '不能为空' })
    }

    const aliases = Array.isArray(category.aliases) ? category.aliases : undefined
    if (!aliases) {
      issues.push({ path: `${base}.aliases`, reason: '必须是数组' })
    } else {
      aliases.forEach((alias, aliasIndex) => {
        if (typeof alias !== 'string' || !alias.trim()) {
          issues.push({ path: `${base}.aliases[${aliasIndex}]`, reason: '不能为空' })
        }
      })
    }

    // 同一分类内部 id/name/aliases 允许重叠（如 doro / Doro / ['doro']），跨分类不得冲突
    const triggerTokens = new Map<string, string>()
    for (const candidate of [rawId, rawName, ...(aliases ?? [])]) {
      if (typeof candidate !== 'string') continue
      const trimmed = candidate.trim()
      if (!trimmed) continue
      const key = trimmed.toLowerCase()
      if (!triggerTokens.has(key)) triggerTokens.set(key, trimmed)
    }

    for (const [key, display] of triggerTokens) {
      const owner = seenTriggers.get(key)
      if (owner && owner.index !== index) {
        issues.push({
          path: `${base}.aliases`,
          reason: `触发词「${display}」与分类「${owner.id || `#${owner.index + 1}`}」冲突`
        })
      } else if (!owner) {
        seenTriggers.set(key, { index, id: rawId })
      }
    }

    if (!Array.isArray(category.sources)) {
      issues.push({ path: `${base}.sources`, reason: '必须是数组' })
      return
    }

    category.sources.forEach((source, sourceIndex) => {
      const sourceBase = `${base}.sources[${sourceIndex}]`
      if (!isConfigRecord(source)) {
        issues.push({ path: sourceBase, reason: '必须是对象' })
        return
      }
      const sourceType = String(source.type ?? '')
      if (!(memeSourceTypes as readonly string[]).includes(sourceType)) {
        issues.push({ path: `${sourceBase}.type`, reason: `必须是 ${memeSourceTypes.join('、')} 之一` })
        return
      }
      if (sourceType === 'github') {
        if (!isValidGithubRepo(source.repo)) {
          issues.push({ path: `${sourceBase}.repo`, reason: '必须是 owner/repo 格式' })
        }
        if (typeof source.branch !== 'string' || !source.branch.trim()) {
          issues.push({ path: `${sourceBase}.branch`, reason: '不能为空' })
        }
        return
      }
      const urlReason = validateHttpUrlReason(source.url, { allowEmpty: false })
      if (urlReason) issues.push({ path: `${sourceBase}.url`, reason: urlReason })
    })
  })

  return issues
}

export const validateMemeSearchSourcesIssues = (value: unknown): ConfigPathIssue[] => {
  if (!Array.isArray(value)) return [{ path: 'meme.searchSources', reason: '必须是数组' }]

  const issues: ConfigPathIssue[] = []
  value.forEach((source, index) => {
    const base = `meme.searchSources[${index}]`
    if (!isConfigRecord(source)) {
      issues.push({ path: base, reason: '必须是对象' })
      return
    }
    if (typeof source.name !== 'string' || !source.name.trim()) {
      issues.push({ path: `${base}.name`, reason: '不能为空' })
    }
    const sourceType = String(source.type ?? '')
    if (!(memeSearchSourceTypes as readonly string[]).includes(sourceType)) {
      issues.push({ path: `${base}.type`, reason: `必须是 ${memeSearchSourceTypes.join('、')} 之一` })
      return
    }
    if (sourceType === 'github_tree') {
      if (!isValidGithubRepo(source.repo)) {
        issues.push({ path: `${base}.repo`, reason: '必须是 owner/repo 格式' })
      }
      if (typeof source.branch !== 'string' || !source.branch.trim()) {
        issues.push({ path: `${base}.branch`, reason: '不能为空' })
      }
      return
    }
    const urlReason = validateHttpUrlReason(source.url, { allowEmpty: false })
    if (urlReason) issues.push({ path: `${base}.url`, reason: urlReason })
  })

  return issues
}

export const validateMemeSitesIssues = (value: unknown): ConfigPathIssue[] => {
  if (!Array.isArray(value)) return [{ path: 'meme.sites', reason: '必须是数组' }]

  const issues: ConfigPathIssue[] = []
  value.forEach((site, index) => {
    const base = `meme.sites[${index}]`
    if (!isConfigRecord(site)) {
      issues.push({ path: base, reason: '必须是对象' })
      return
    }
    if (typeof site.name !== 'string' || !site.name.trim()) {
      issues.push({ path: `${base}.name`, reason: '不能为空' })
    }
    const urlReason = validateHttpUrlReason(site.url, { allowEmpty: false })
    if (urlReason) issues.push({ path: `${base}.url`, reason: urlReason })
    const repoReason = validateHttpUrlReason(site.repoUrl, { allowEmpty: true })
    if (repoReason) issues.push({ path: `${base}.repoUrl`, reason: repoReason })
  })

  return issues
}

export const validateMemeConfigIssues = (meme: unknown): ConfigPathIssue[] => {
  if (!isConfigRecord(meme)) return []

  const issues: ConfigPathIssue[] = []
  const countRangeReason = validateMemeCountRangeReason(meme.defaultCount, meme.maxCount)
  if (countRangeReason) issues.push({ path: 'meme.defaultCount', reason: countRangeReason })

  if (meme.categories !== undefined) issues.push(...validateMemeCategoriesIssues(meme.categories))
  if (meme.searchSources !== undefined) issues.push(...validateMemeSearchSourcesIssues(meme.searchSources))
  if (meme.sites !== undefined) issues.push(...validateMemeSitesIssues(meme.sites))

  return issues
}
