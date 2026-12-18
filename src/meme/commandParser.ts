import type { MemeCategoryConfig } from '@/types/config'

export type MemeCommand =
  | { type: 'random', categoryId: string, count?: number }
  | { type: 'search', keyword: string, count?: number }
  | { type: 'sources' }
  | { type: 'none' }

const parseOptionalCount = (raw?: string): number | undefined => {
  if (!raw) return undefined
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) && value > 0 ? value : undefined
}

const findCategory = (token: string, categories: readonly MemeCategoryConfig[]): MemeCategoryConfig | undefined => {
  const normalized = token.trim().toLowerCase()
  if (!normalized) return undefined
  return categories.find((category) => {
    if (!category.enabled) return false
    if (category.id.toLowerCase() === normalized || category.name.toLowerCase() === normalized) return true
    return category.aliases.some(alias => alias.trim().toLowerCase() === normalized)
  })
}

export const parseMemeCommand = (
  message: string,
  categories: readonly MemeCategoryConfig[]
): MemeCommand => {
  const msg = message.trim()
  if (!msg) return { type: 'none' }

  if (/^#?(?:表情包图源|图包来源|表情图库|随机表情包|表情包菜单)$/i.test(msg)) {
    return { type: 'sources' }
  }

  const searchMatch = msg.match(/^#?(?:搜表情|找表情|表情搜索)(?:\s+([\s\S]*))?$/i)
  if (searchMatch) {
    const raw = (searchMatch[1] ?? '').trim()
    if (!raw) return { type: 'search', keyword: '' }
    const trailingCount = raw.match(/^(.*\S)\s+(\d+)$/)
    if (trailingCount) {
      return {
        type: 'search',
        keyword: trailingCount[1].trim(),
        count: parseOptionalCount(trailingCount[2])
      }
    }
    return { type: 'search', keyword: raw }
  }

  const randomMatch = msg.match(/^#?随机([^\s]+)(?:\s+(\d+))?$/i)
  if (randomMatch) {
    const category = findCategory(randomMatch[1], categories)
    if (!category) return { type: 'none' }
    return {
      type: 'random',
      categoryId: category.id,
      count: parseOptionalCount(randomMatch[2])
    }
  }

  return { type: 'none' }
}

/** 宽口径粗筛正则；未命中已启用分类时在 handler 内 `next?.()` 放行给其它插件。 */
export const memeCommandReg = /^#?(?:随机[^\s]+(?:\s+\d+)?|(?:搜表情|找表情|表情搜索)(?:\s+[\s\S]*)?|表情包图源|图包来源|表情图库|表情包菜单)$/i
