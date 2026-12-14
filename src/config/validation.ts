import { defaultConfig } from './defaults'
import type { HiraConfig } from '@/types/config'

type ValidationRule = {
  path: string
  label: string
  min?: number
  max?: number
}

const numberRules: ValidationRule[] = [
  { path: 'app.updateNotify.intervalHours', label: 'app.updateNotify.intervalHours', min: 1, max: 168 },
  { path: 'music.pageSize', label: 'music.pageSize', min: 1, max: 20 },
  { path: 'music.sessionTtlSeconds', label: 'music.sessionTtlSeconds', min: 30, max: 3600 },
  { path: 'music.card.ark.timeoutMs', label: 'music.card.ark.timeoutMs', min: 1000, max: 30000 },
  { path: 'music.card.ark.retries', label: 'music.card.ark.retries', min: 0, max: 5 },
  { path: 'music.card.breaker.failThreshold', label: 'music.card.breaker.failThreshold', min: 1, max: 20 },
  { path: 'music.card.breaker.cooldownSeconds', label: 'music.card.breaker.cooldownSeconds', min: 10, max: 86400 },
  { path: 'resolver.maxVideoDurationSeconds', label: 'resolver.maxVideoDurationSeconds', min: 0, max: 21600 },
  { path: 'resolver.bilibili.maxVideoDurationSeconds', label: 'resolver.bilibili.maxVideoDurationSeconds', min: 0, max: 21600 },
  { path: 'resolver.douyin.maxVideoDurationSeconds', label: 'resolver.douyin.maxVideoDurationSeconds', min: 0, max: 21600 },
  { path: 'runtime.cleanupMaxAgeMinutes', label: 'runtime.cleanupMaxAgeMinutes', min: 1, max: 10080 },
  { path: 'runtime.downloadTimeoutSeconds', label: 'runtime.downloadTimeoutSeconds', min: 5, max: 600 },
  { path: 'runtime.maxVideoFileSizeBytes', label: 'runtime.maxVideoFileSizeBytes', min: 1 * 1024 * 1024, max: 2 * 1024 * 1024 * 1024 },
  { path: 'runtime.maxAudioFileSizeBytes', label: 'runtime.maxAudioFileSizeBytes', min: 1 * 1024 * 1024, max: 1024 * 1024 * 1024 },
  { path: 'runtime.maxPreviewCoverBytes', label: 'runtime.maxPreviewCoverBytes', min: 64 * 1024, max: 50 * 1024 * 1024 },
  { path: 'runtime.maxTempBytes', label: 'runtime.maxTempBytes', min: 100 * 1024 * 1024, max: 20 * 1024 * 1024 * 1024 },
  { path: 'translate.timeoutSeconds', label: 'translate.timeoutSeconds', min: 1, max: 120 },
  { path: 'antispam.threshold', label: 'antispam.threshold', min: 1, max: 50 },
  { path: 'antispam.burstSeconds', label: 'antispam.burstSeconds', min: 0, max: 60 },
  { path: 'antispam.textThreshold', label: 'antispam.textThreshold', min: 0, max: 5000 },
  { path: 'antispam.windowSeconds', label: 'antispam.windowSeconds', min: 10, max: 86400 },
  { path: 'antispam.windowThreshold', label: 'antispam.windowThreshold', min: 1, max: 100 },
  { path: 'antispam.cooldownSeconds', label: 'antispam.cooldownSeconds', min: 10, max: 86400 },
  { path: 'ai.maxInputChars', label: 'ai.maxInputChars', min: 1000, max: 200000 }
]

const bilibiliCodecs = ['auto', 'av1', 'hevc', 'avc']
const bilibiliQualities = ['16', '32', '64', '80', '112', '116', '120']
const douyinQualities = ['adapt', '540p', '720p', '1080p', '2k', '4k']
const musicSources = ['netease', 'qq', 'kuwo', 'kugou', 'bilibili']
const antispamModes = ['single', 'window', 'both']

const urlPaths: Array<{ path: string, allowEmpty?: boolean, allowCredentials?: boolean, commaSeparated?: boolean }> = [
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
  { path: 'translate.deeplxApi', allowEmpty: true, commaSeparated: true },
  { path: 'translate.tencentApi' },
  { path: 'ai.apiBaseUrl' }
]

const getPathValue = (source: unknown, path: string) => {
  return path.split('.').reduce<unknown>((current, key) => {
    return current && typeof current === 'object'
      ? (current as Record<string, unknown>)[key]
      : undefined
  }, source)
}

const isRecord = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
)

const validateShape = (value: unknown, schema: unknown, path: string, errors: string[]) => {
  if (Array.isArray(schema)) {
    if (!Array.isArray(value)) {
      errors.push(`${path} 必须是数组`)
      return
    }
    const itemSchema = schema[0]
    value.forEach((item, index) => validateShape(item, itemSchema, `${path}[${index}]`, errors))
    return
  }

  if (isRecord(schema)) {
    if (!isRecord(value)) {
      errors.push(`${path} 必须是对象`)
      return
    }
    for (const key of Object.keys(value)) {
      if (!(key in schema)) errors.push(`${path}.${key} 不是受支持的配置项`)
    }
    for (const [key, schemaValue] of Object.entries(schema)) {
      if (!(key in value)) {
        errors.push(`${path}.${key} 不能为空`)
        continue
      }
      validateShape(value[key], schemaValue, `${path}.${key}`, errors)
    }
    return
  }

  if (typeof value !== typeof schema) {
    errors.push(`${path} 类型错误`)
    return
  }
  if (typeof value === 'number' && !Number.isFinite(value)) errors.push(`${path} 必须是有限数字`)
}

const validateNumberRule = (config: HiraConfig, rule: ValidationRule) => {
  const value = Number(getPathValue(config, rule.path))
  if (!Number.isFinite(value)) return `${rule.label} 必须是数字`
  if (rule.min !== undefined && value < rule.min) return `${rule.label} 必须在 ${rule.min} 到 ${rule.max} 之间`
  if (rule.max !== undefined && value > rule.max) return `${rule.label} 必须在 ${rule.min} 到 ${rule.max} 之间`
  return undefined
}

const validateEnum = (value: unknown, label: string, allowed: string[]) => {
  return allowed.includes(String(value))
    ? undefined
    : `${label} 必须是 ${allowed.join('、')} 之一`
}

const cardChannels = ['platform', 'oidb', 'ark', 'music']
const platformCardTypes = ['qq', '163', 'kugou', 'kuwo', 'migu']

const validateCardChannels = (value: unknown) => {
  if (!Array.isArray(value) || value.length === 0) return 'music.card.channels 必须是非空数组'
  const unknownChannel = value.find(item => !cardChannels.includes(String(item)))
  return unknownChannel === undefined
    ? undefined
    : `music.card.channels 只支持 ${cardChannels.join('、')}，收到：${String(unknownChannel)}`
}

/** platform 通道会把这些值直接当协议端的音乐平台名用，填错会被协议端静默丢弃，所以在配置层拦住 */
const validatePlatformCardTypes = (value: unknown) => {
  if (!isRecord(value)) return 'music.card.platform.types 必须是对象'
  const invalid = Object.entries(value).find(([, item]) => (
    String(item ?? '').trim() && !platformCardTypes.includes(String(item).trim())
  ))
  return invalid
    ? `music.card.platform.types.${invalid[0]} 只支持 ${platformCardTypes.join('、')} 或留空`
    : undefined
}

const normalizeUrlTemplate = (value: string) => value.replace(/\{[^}]+\}/g, 'placeholder')

const validateHttpUrl = (value: unknown, label: string, allowEmpty: boolean, allowCredentials = false) => {
  if (typeof value !== 'string') return `${label} 必须是字符串`
  const trimmed = value.trim()
  if (!trimmed && allowEmpty) return undefined
  if (!trimmed) return `${label} 不能为空`
  try {
    const url = new URL(normalizeUrlTemplate(trimmed))
    if (!['http:', 'https:'].includes(url.protocol)) return `${label} 只允许 http 或 https 地址`
    if (!allowCredentials && (url.username || url.password)) return `${label} 不应在地址中直接包含账号密码`
  } catch {
    return `${label} 必须是有效的 http(s) 地址`
  }
  return undefined
}

const validateUrlPath = (config: HiraConfig, rule: { path: string, allowEmpty?: boolean, allowCredentials?: boolean, commaSeparated?: boolean }) => {
  const value = getPathValue(config, rule.path)
  const check = (item: unknown, label: string) => validateHttpUrl(item, label, Boolean(rule.allowEmpty), Boolean(rule.allowCredentials))
  if (Array.isArray(value)) {
    return value.map((item, index) => check(item, `${rule.path}[${index}]`))
  }
  if (rule.commaSeparated && typeof value === 'string' && value.includes(',')) {
    return value.split(',').map((item, index) => check(item, `${rule.path}[${index}]`))
  }
  return [check(value, rule.path)]
}

export const validateHiraConfig = (config: HiraConfig): string[] => {
  const shapeErrors: string[] = []
  validateShape(config, defaultConfig, 'config', shapeErrors)

  return [
    ...shapeErrors,
    ...numberRules.map(rule => validateNumberRule(config, rule)),
    validateEnum(getPathValue(config, 'music.defaultSource'), 'music.defaultSource', musicSources),
    validateCardChannels(getPathValue(config, 'music.card.channels')),
    validatePlatformCardTypes(getPathValue(config, 'music.card.platform.types')),
    validateEnum(getPathValue(config, 'resolver.bilibili.quality'), 'resolver.bilibili.quality', bilibiliQualities),
    validateEnum(getPathValue(config, 'resolver.bilibili.codec'), 'resolver.bilibili.codec', bilibiliCodecs),
    validateEnum(getPathValue(config, 'resolver.douyin.quality'), 'resolver.douyin.quality', douyinQualities),
    validateEnum(getPathValue(config, 'antispam.mode'), 'antispam.mode', antispamModes),
    ...urlPaths.flatMap(rule => validateUrlPath(config, rule))
  ].filter((message): message is string => Boolean(message))
}
