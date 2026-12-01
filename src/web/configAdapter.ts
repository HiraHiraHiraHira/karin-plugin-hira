import type { HiraConfig } from '@/types/config'

type FlatConfig = Record<string, unknown>

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export const flattenConfig = (config: Record<string, unknown>, prefix = ''): FlatConfig => {
  const result: FlatConfig = {}
  for (const [key, value] of Object.entries(config)) {
    const nextKey = prefix ? `${prefix}.${key}` : key
    if (isRecord(value)) {
      Object.assign(result, flattenConfig(value, nextKey))
    } else {
      result[nextKey] = value
    }
  }
  return result
}

export const unflattenConfig = (flat: FlatConfig) => {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(flat)) {
    const parts = key.split('.').filter(Boolean)
    let cursor = result
    for (const part of parts.slice(0, -1)) {
      const current = cursor[part]
      if (!isRecord(current)) cursor[part] = {}
      cursor = cursor[part] as Record<string, unknown>
    }
    const last = parts.at(-1)
    if (last) cursor[last] = value
  }
  return result
}

const deepMerge = <T extends Record<string, unknown>>(base: T, patch: Record<string, unknown>): T => {
  const result: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    const oldValue = result[key]
    if (isRecord(oldValue) && isRecord(value)) {
      result[key] = deepMerge(oldValue, value)
    } else {
      result[key] = value
    }
  }
  return result as T
}

export const mergeConfigPatch = (base: HiraConfig, patch: FlatConfig | Partial<HiraConfig>): HiraConfig => {
  const nested = Object.keys(patch).some(key => key.includes('.'))
    ? unflattenConfig(patch as FlatConfig)
    : patch as Record<string, unknown>
  return deepMerge(base as unknown as Record<string, unknown>, nested) as unknown as HiraConfig
}
