import { defaultConfig } from './defaults'
import {
  configEnumRules,
  configNumberRules,
  configUrlRules,
  getConfigPathValue,
  isConfigRecord,
  validateCardChannelsReason,
  validateHttpUrlReason,
  validateMemeConfigIssues,
  validatePlatformCardTypesEntry,
  type ConfigNumberRule,
  type ConfigUrlRule
} from '@/shared/configRules'
import type { HiraConfig } from '@/types/config'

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

  if (isConfigRecord(schema)) {
    if (!isConfigRecord(value)) {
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

const validateNumberRule = (config: HiraConfig, rule: ConfigNumberRule) => {
  const value = Number(getConfigPathValue(config, rule.path))
  if (!Number.isFinite(value)) return `${rule.path} 必须是数字`
  if (rule.integer !== false && !Number.isInteger(value)) return `${rule.path} 必须是整数`
  if (value < rule.min || value > rule.max) return `${rule.path} 必须在 ${rule.min} 到 ${rule.max} 之间`
  return undefined
}

const validateEnum = (value: unknown, label: string, allowed: readonly string[]) => {
  return allowed.includes(String(value))
    ? undefined
    : `${label} 必须是 ${allowed.join('、')} 之一`
}

const validateCardChannels = (value: unknown) => {
  const reason = validateCardChannelsReason(value)
  return reason ? `music.card.channels ${reason}` : undefined
}

const validatePlatformCardTypes = (value: unknown) => {
  const invalid = validatePlatformCardTypesEntry(value)
  if (!invalid) return undefined
  return invalid.key
    ? `music.card.platform.types.${invalid.key} ${invalid.reason}`
    : `music.card.platform.types ${invalid.reason}`
}

const validateUrlPath = (config: HiraConfig, rule: ConfigUrlRule) => {
  const value = getConfigPathValue(config, rule.path)
  const check = (item: unknown, label: string) => {
    const reason = validateHttpUrlReason(item, {
      allowEmpty: rule.allowEmpty,
      allowCredentials: rule.allowCredentials
    })
    return reason ? `${label} ${reason}` : undefined
  }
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
    ...configNumberRules.map(rule => validateNumberRule(config, rule)),
    ...configEnumRules.map(rule => validateEnum(getConfigPathValue(config, rule.path), rule.path, rule.values)),
    validateCardChannels(getConfigPathValue(config, 'music.card.channels')),
    validatePlatformCardTypes(getConfigPathValue(config, 'music.card.platform.types')),
    ...configUrlRules.flatMap(rule => validateUrlPath(config, rule)),
    ...validateMemeConfigIssues(getConfigPathValue(config, 'meme')).map(issue => `${issue.path} ${issue.reason}`)
  ].filter((message): message is string => Boolean(message))
}
