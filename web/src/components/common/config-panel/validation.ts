import {
  configEnumRules,
  configNumberRules,
  configUrlRules,
  getConfigPathValue,
  validateCardChannelsReason,
  validateHttpUrlReason,
  validateMemeConfigIssues,
  validatePlatformCardTypesEntry
} from '../../../../../src/shared/configRules'
import type { ConfigType } from '../../../types/config'
import { SENSITIVE_COOKIE_MASK } from './cookieMigration'

export const validateConfig = (config: ConfigType | null): Record<string, string> => {
  if (!config) return {}

  const errors: Record<string, string> = {}

  for (const rule of configNumberRules) {
    const raw = getConfigPathValue(config, rule.path)
    if (raw === undefined) continue
    const value = Number(raw)
    if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
      errors[rule.path] = rule.webMessage || `必须在 ${rule.min} 到 ${rule.max} 之间`
      continue
    }
    if (rule.integer !== false && !Number.isInteger(value)) {
      errors[rule.path] = '必须是整数'
    }
  }

  for (const rule of configEnumRules) {
    const raw = getConfigPathValue(config, rule.path)
    if (raw === undefined) continue
    if (!rule.values.includes(String(raw))) {
      errors[rule.path] = `必须是 ${rule.values.join('、')} 之一`
    }
  }

  const channels = getConfigPathValue(config, 'music.card.channels')
  if (channels !== undefined) {
    const channelReason = validateCardChannelsReason(channels)
    if (channelReason) errors['music.card.channels'] = channelReason
  }

  const platformTypes = getConfigPathValue(config, 'music.card.platform.types')
  if (platformTypes !== undefined) {
    const invalidPlatform = validatePlatformCardTypesEntry(platformTypes)
    if (invalidPlatform) {
      errors[invalidPlatform.key ? `music.card.platform.types.${invalidPlatform.key}` : 'music.card.platform.types'] = invalidPlatform.reason
    }
  }

  for (const rule of configUrlRules) {
    const raw = getConfigPathValue(config, rule.path)
    if (raw === undefined) continue
    const urlOptions = {
      allowEmpty: Boolean(rule.allowEmpty),
      allowCredentials: Boolean(rule.allowCredentials),
      allowMask: SENSITIVE_COOKIE_MASK
    }

    if (Array.isArray(raw)) {
      const invalid = raw
        .map((item) => validateHttpUrlReason(item, urlOptions))
        .find(Boolean)
      if (invalid) errors[rule.path] = invalid
      continue
    }

    if (rule.commaSeparated && typeof raw === 'string' && raw.includes(',')) {
      const parts = raw.split(',').map((item) => item.trim())
      if (parts.some((item) => item === SENSITIVE_COOKIE_MASK)) {
        errors[rule.path] = '修改多个镜像地址时请填写完整地址，不要混用掩码'
        continue
      }
      const invalid = parts
        .map((item) => validateHttpUrlReason(item, {
          allowEmpty: Boolean(rule.allowEmpty),
          allowCredentials: Boolean(rule.allowCredentials)
        }))
        .find(Boolean)
      if (invalid) errors[rule.path] = invalid
      continue
    }

    const error = validateHttpUrlReason(raw, urlOptions)
    if (error) errors[rule.path] = error
  }

  for (const issue of validateMemeConfigIssues(getConfigPathValue(config, 'meme'))) {
    if (!errors[issue.path]) errors[issue.path] = issue.reason
  }

  return errors
}
