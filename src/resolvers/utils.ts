import type { ResolverFailure, ResolverPlatform } from './types'

export type JsonRecord = Record<string, unknown>

export const asRecord = (value: unknown): JsonRecord | undefined => (
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : undefined
)

export const recordList = (value: unknown): JsonRecord[] => (
  Array.isArray(value)
    ? value.map(asRecord).filter((item): item is JsonRecord => Boolean(item))
    : []
)

export const firstString = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return undefined
}

export const firstText = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

export const firstInt = (...values: unknown[]): number | undefined => {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number.parseInt(value.trim(), 10)
  }
  return undefined
}

export const toFiniteNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

export const pushUnique = (items: string[], value: unknown) => {
  const text = firstText(value)
  if (text && !items.includes(text)) items.push(text)
}

export const uniqueStrings = (values: string[]): string[] => {
  const seen = new Set<string>()
  return values.filter(value => {
    if (seen.has(value)) return false
    seen.add(value)
    return true
  })
}

export const matchesHost = (hostname: string | undefined, domains: string | readonly string[]): boolean => {
  if (!hostname) return false
  const host = hostname.toLowerCase()
  const list = typeof domains === 'string' ? [domains] : domains
  return list.some(domain => host === domain || host.endsWith(`.${domain}`))
}

export const resolverFailure = (
  platform: ResolverPlatform,
  displayName: string,
  reason: string
): ResolverFailure => ({
  platform,
  displayName,
  ok: false,
  reason
})

export const decodeHtmlEntities = (text: string) => text
  .replace(/&nbsp;/gi, ' ')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;/gi, '\'')
  .replace(/&amp;/gi, '&')

export const stripHtmlText = (html: string) => decodeHtmlEntities(
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
).trim()

/**
 * 从 start 起找到第一个 `{` 并做括号配平扫描，跳过字符串字面量内的括号与转义引号。
 */
export const extractBalancedJson = (text: string, start = 0): string | undefined => {
  const open = text.indexOf('{', start)
  if (open < 0) return undefined

  let depth = 0
  let inString = false
  let escaped = false
  for (let index = open; index < text.length; index++) {
    const char = text[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }

    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{') depth++
    else if (char === '}') {
      depth--
      if (depth === 0) return text.slice(open, index + 1)
    }
  }
  return undefined
}

export const parseJsonObjectFrom = (text: string, start = 0): JsonRecord | undefined => {
  const slice = extractBalancedJson(text, start)
  if (!slice) return undefined
  try {
    return asRecord(JSON.parse(slice))
  } catch {
    return undefined
  }
}

/**
 * 仅将 JSON 字符串字面量之外的裸标识符 `undefined` 替换为 `null`，
 * 避免全局 `.replace(/undefined/g, 'null')` 破坏正文/标题/URL 里的正常文本。
 */
export const replaceUndefinedJsonValues = (raw: string): string => {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < raw.length;) {
    const ch = raw[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      i += 1
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i += 1
      continue
    }
    if (
      raw.startsWith('undefined', i)
      && (i === 0 || !/[A-Za-z0-9_$]/.test(raw[i - 1]))
      && (i + 9 >= raw.length || !/[A-Za-z0-9_$]/.test(raw[i + 9]))
    ) {
      out += 'null'
      i += 9
      continue
    }
    out += ch
    i += 1
  }
  return out
}
