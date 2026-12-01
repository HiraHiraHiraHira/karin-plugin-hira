import type { ConfigType } from '../../../types/config'
import { SENSITIVE_COOKIE_MASK } from './cookieMigration'

type NumberRule = {
  path: string
  min: number
  max: number
  message?: string
}

const MiB = 1024 * 1024

const numberRules: NumberRule[] = [
  { path: 'app.updateNotify.intervalHours', min: 1, max: 168 },
  { path: 'music.pageSize', min: 1, max: 20 },
  { path: 'music.sessionTtlSeconds', min: 30, max: 3600 },
  { path: 'music.card.ark.timeoutMs', min: 1000, max: 30000 },
  { path: 'music.card.ark.retries', min: 0, max: 5 },
  { path: 'music.card.breaker.failThreshold', min: 1, max: 20 },
  { path: 'music.card.breaker.cooldownSeconds', min: 10, max: 86400 },
  { path: 'resolver.maxVideoDurationSeconds', min: 0, max: 21600, message: '必须在 0 到 360 分钟之间' },
  { path: 'resolver.bilibili.maxVideoDurationSeconds', min: 0, max: 21600, message: '必须在 0 到 360 分钟之间' },
  { path: 'resolver.douyin.maxVideoDurationSeconds', min: 0, max: 21600, message: '必须在 0 到 360 分钟之间' },
  { path: 'runtime.cleanupMaxAgeMinutes', min: 1, max: 10080 },
  { path: 'runtime.downloadTimeoutSeconds', min: 5, max: 600 },
  { path: 'runtime.maxVideoFileSizeBytes', min: 1 * MiB, max: 2048 * MiB, message: '必须在 1 到 2048 MiB 之间' },
  { path: 'runtime.maxAudioFileSizeBytes', min: 1 * MiB, max: 1024 * MiB, message: '必须在 1 到 1024 MiB 之间' },
  { path: 'runtime.maxPreviewCoverBytes', min: 64 * 1024, max: 50 * MiB, message: '必须在 64 KiB 到 50 MiB 之间' },
  { path: 'runtime.maxTempBytes', min: 100 * MiB, max: 20480 * MiB, message: '必须在 100 到 20480 MiB 之间' },
  { path: 'translate.timeoutSeconds', min: 1, max: 120 },
  { path: 'ai.maxInputChars', min: 1000, max: 200000 }
]

const enumRules = [
  { path: 'music.defaultSource', values: ['netease', 'qq', 'kuwo', 'kugou', 'bilibili'] },
  { path: 'resolver.bilibili.quality', values: ['16', '32', '64', '80', '112', '116', '120'] },
  { path: 'resolver.bilibili.codec', values: ['auto', 'av1', 'hevc', 'avc'] },
  { path: 'resolver.douyin.quality', values: ['adapt', '540p', '720p', '1080p', '2k', '4k'] }
]

type UrlRule = {
  path: string
  allowEmpty?: boolean
  allowCredentials?: boolean
  commaSeparated?: boolean
}

const urlRules: UrlRule[] = [
  { path: 'music.api.neteaseBaseUrl' },
  { path: 'music.api.qqTempApi' },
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

const validateHttpUrl = (value: unknown, allowEmpty: boolean, allowCredentials: boolean): string | undefined => {
  if (typeof value !== 'string') return '必须是有效的 http(s) 地址'
  const trimmed = value.trim()
  if (!trimmed) return allowEmpty ? undefined : '不能为空'
  if (trimmed === SENSITIVE_COOKIE_MASK) return undefined
  try {
    const url = new URL(trimmed.replace(/\{[^}]+\}/g, 'placeholder'))
    if (!['http:', 'https:'].includes(url.protocol)) return '只允许 http 或 https 地址'
    if (!allowCredentials && (url.username || url.password)) return '不应在地址中直接包含账号密码'
  } catch {
    return '必须是有效的 http(s) 地址'
  }
  return undefined
}

export const validateConfig = (config: ConfigType | null): Record<string, string> => {
  if (!config) return {}

  const errors: Record<string, string> = {}

  for (const rule of numberRules) {
    const raw = getPathValue(config, rule.path)
    if (raw === undefined) continue
    const value = Number(raw)
    if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
      errors[rule.path] = rule.message || `必须在 ${rule.min} 到 ${rule.max} 之间`
    }
  }

  for (const rule of enumRules) {
    const raw = getPathValue(config, rule.path)
    if (raw === undefined) continue
    if (!rule.values.includes(String(raw))) {
      errors[rule.path] = `必须是 ${rule.values.join('、')} 之一`
    }
  }

  for (const rule of urlRules) {
    const raw = getPathValue(config, rule.path)
    if (raw === undefined) continue
    const allowEmpty = Boolean(rule.allowEmpty)
    const allowCredentials = Boolean(rule.allowCredentials)

    if (Array.isArray(raw)) {
      const invalid = raw
        .map((item) => validateHttpUrl(item, allowEmpty, allowCredentials))
        .find(Boolean)
      if (invalid) errors[rule.path] = invalid
      continue
    }

    if (rule.commaSeparated && typeof raw === 'string' && raw.includes(',')) {
      const invalid = raw
        .split(',')
        .map((item) => validateHttpUrl(item, allowEmpty, allowCredentials))
        .find(Boolean)
      if (invalid) errors[rule.path] = invalid
      continue
    }

    const error = validateHttpUrl(raw, allowEmpty, allowCredentials)
    if (error) errors[rule.path] = error
  }

  return errors
}
