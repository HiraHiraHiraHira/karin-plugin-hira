import { logger } from 'node-karin'

import { Config } from '@/config'
import { fetchJson } from '@/services/http'
import type {
  MemeCategoryConfig,
  MemeSearchSourceConfig,
  MemeSourceConfig
} from '@/types/config'

const IMAGE_EXTENSIONS = new Set(['.gif', '.png', '.jpg', '.jpeg', '.webp'])
const IMAGE_URL_KEYS = ['imgurls', 'imgurl', 'images', 'urls', 'url', 'image', 'pic']
const CONTAINER_KEYS = ['data', 'result', 'list']
const MAX_HISTORY_PER_KEY = 40
const MAX_HISTORY_KEYS = 500
const MAX_COOLDOWN_KEYS = 1000
const MAX_CONCURRENT_JSON_FETCH = 6
const MAX_INDEX_BYTES = 10 * 1024 * 1024
const MAX_JSON_SOURCE_BYTES = 2 * 1024 * 1024

type CacheEntry<T> = {
  expiresAt: number
  value: T
}

export type MemeSearchItem = {
  url: string
  label: string
  source: string
}

const githubTreeCache = new Map<string, CacheEntry<string[]>>()
const inFlightGithubTrees = new Map<string, Promise<string[]>>()
const owoIndexCache = new Map<string, CacheEntry<MemeSearchItem[]>>()
const inFlightOwoIndexes = new Map<string, Promise<MemeSearchItem[]>>()
const recentHistory = new Map<string, string[]>()
const cooldownTimestamps = new Map<string, number>()

export const clearMemeCaches = () => {
  githubTreeCache.clear()
  inFlightGithubTrees.clear()
  owoIndexCache.clear()
  inFlightOwoIndexes.clear()
  recentHistory.clear()
  cooldownTimestamps.clear()
}

const pruneExpiredCache = <T>(cache: Map<string, CacheEntry<T>>, now: number) => {
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key)
  }
}

const getCacheTtlMs = () => Math.max(1, Config.meme.cacheTtlHours) * 60 * 60 * 1000

const isImagePath = (filePath: string) => {
  const dot = filePath.lastIndexOf('.')
  if (dot < 0) return false
  return IMAGE_EXTENSIONS.has(filePath.slice(dot).toLowerCase())
}

const normalizeCdnBase = (base: string) => base.trim().replace(/\/+$/, '')

const buildGithubCdnUrl = (repo: string, branch: string, filePath: string, cdnBase: string) => {
  const encodedPath = filePath.split('/').map(segment => encodeURIComponent(segment)).join('/')
  return `${normalizeCdnBase(cdnBase)}/${repo}@${encodeURIComponent(branch)}/${encodedPath}`
}

const normalizeUrl = (raw: string): string | undefined => {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (trimmed.startsWith('//')) return `https:${trimmed}`
  return /^https?:\/\//i.test(trimmed) ? trimmed : undefined
}

const collectImageUrls = (payload: unknown): string[] => {
  if (typeof payload === 'string') {
    const normalized = normalizeUrl(payload)
    return normalized ? [normalized] : []
  }
  if (Array.isArray(payload)) return payload.flatMap(item => collectImageUrls(item))
  if (!payload || typeof payload !== 'object') return []

  const record = payload as Record<string, unknown>
  for (const key of [...IMAGE_URL_KEYS, ...CONTAINER_KEYS]) {
    if (!(key in record)) continue
    const urls = collectImageUrls(record[key])
    if (urls.length > 0) return urls
  }
  return []
}

const shuffle = <T>(items: readonly T[]): T[] => {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

const fetchGithubTreePaths = async (repo: string, branch: string): Promise<string[]> => {
  const key = `${repo}@${branch}`
  const now = Date.now()
  const cached = githubTreeCache.get(key)
  if (cached && cached.expiresAt > now) return cached.value

  const existing = inFlightGithubTrees.get(key)
  if (existing) return existing

  const request = (async () => {
    const apiUrl = `https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
    const payload = await fetchJson<unknown>(apiUrl, {
      headers: { Accept: 'application/vnd.github+json' },
      timeoutMs: 20_000,
      maxBytes: MAX_INDEX_BYTES
    })

    if (!payload || typeof payload !== 'object') {
      throw new Error(`GitHub 图库 ${key} 返回格式异常`)
    }
    const record = payload as { truncated?: unknown, tree?: unknown }
    if (record.truncated === true) {
      logger.warn(`[karin-plugin-hira] GitHub 图库 ${key} 目录树被截断，将仅使用已返回条目`)
    }
    if (!Array.isArray(record.tree)) {
      throw new Error(`GitHub 图库 ${key} 缺少 tree 字段`)
    }

    const paths = record.tree
      .filter((entry): entry is { type: string, path: string } => (
        Boolean(entry) &&
        typeof entry === 'object' &&
        (entry as { type?: unknown }).type === 'blob' &&
        typeof (entry as { path?: unknown }).path === 'string'
      ))
      .map(entry => entry.path)
      .filter(isImagePath)

    const fetchedAt = Date.now()
    pruneExpiredCache(githubTreeCache, fetchedAt)
    githubTreeCache.set(key, { expiresAt: fetchedAt + getCacheTtlMs(), value: paths })
    return paths
  })().finally(() => {
    inFlightGithubTrees.delete(key)
  })

  inFlightGithubTrees.set(key, request)
  return request
}

const matchesPrefixes = (filePath: string, prefixes: readonly string[]) => {
  if (prefixes.length === 0) return true
  return prefixes.some((prefix) => {
    const clean = prefix.replace(/^\/+|\/+$/g, '')
    if (!clean) return true
    return filePath === clean || filePath.startsWith(`${clean}/`)
  })
}

const extractImgSrc = (icon: string): string | undefined => {
  const match = icon.match(/<img[^>]+src=["']([^"']+)["']/i)
  return normalizeUrl(match ? match[1] : icon)
}

const fetchOwoIndex = async (sourceName: string, url: string): Promise<MemeSearchItem[]> => {
  const now = Date.now()
  const cached = owoIndexCache.get(url)
  if (cached && cached.expiresAt > now) return cached.value

  const existing = inFlightOwoIndexes.get(url)
  if (existing) return existing

  const request = (async () => {
    const payload = await fetchJson<unknown>(url, { timeoutMs: 20_000, maxBytes: MAX_INDEX_BYTES })
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error(`OwO 索引 ${sourceName} 返回格式异常`)
    }

    const items: MemeSearchItem[] = []
    for (const [groupName, groupValue] of Object.entries(payload as Record<string, unknown>)) {
      if (!groupValue || typeof groupValue !== 'object') continue
      const group = groupValue as { type?: unknown, container?: unknown }
      if (group.type !== 'image' || !Array.isArray(group.container)) continue
      for (const entry of group.container) {
        if (!entry || typeof entry !== 'object') continue
        const record = entry as { icon?: unknown, text?: unknown }
        if (typeof record.icon !== 'string') continue
        const imageUrl = extractImgSrc(record.icon)
        if (!imageUrl) continue
        let pathname = ''
        try {
          pathname = new URL(imageUrl).pathname
        } catch {
          continue
        }
        if (!isImagePath(pathname)) continue
        const text = typeof record.text === 'string' ? record.text.trim() : ''
        const rawFileName = pathname.split('/').pop() ?? ''
        let fileName = rawFileName
        try {
          fileName = decodeURIComponent(rawFileName)
        } catch {
          // 保留原始文件名，避免坏编码导致整个索引解析中断
        }
        items.push({
          url: imageUrl,
          label: [groupName, text || fileName].filter(Boolean).join(' '),
          source: sourceName
        })
      }
    }

    const fetchedAt = Date.now()
    pruneExpiredCache(owoIndexCache, fetchedAt)
    owoIndexCache.set(url, { expiresAt: fetchedAt + getCacheTtlMs(), value: items })
    return items
  })().finally(() => {
    inFlightOwoIndexes.delete(url)
  })

  inFlightOwoIndexes.set(url, request)
  return request
}

const fetchJsonSourceUrls = async (url: string, count: number): Promise<string[]> => {
  const times = Math.max(1, Math.min(count, MAX_CONCURRENT_JSON_FETCH * 2))
  const results = new Set<string>()
  for (let offset = 0; offset < times && results.size < count; offset += MAX_CONCURRENT_JSON_FETCH) {
    const batchSize = Math.min(MAX_CONCURRENT_JSON_FETCH, times - offset)
    const settled = await Promise.allSettled(
      Array.from({ length: batchSize }, () => fetchJson<unknown>(url, { timeoutMs: 15_000, maxBytes: MAX_JSON_SOURCE_BYTES }))
    )
    for (const item of settled) {
      if (item.status !== 'fulfilled') continue
      for (const found of collectImageUrls(item.value)) {
        results.add(found)
        if (results.size >= count) break
      }
    }
    // 首批完全失败时不再继续空跑重试批次
    if (offset === 0 && results.size === 0) break
  }
  return [...results]
}

const collectSourceUrls = async (
  source: MemeSourceConfig,
  count: number,
  cdnBase: string
): Promise<string[]> => {
  if (source.type === 'github') {
    if (!source.repo || !source.branch) return []
    const paths = await fetchGithubTreePaths(source.repo, source.branch)
    return paths
      .filter(filePath => matchesPrefixes(filePath, source.paths))
      .map(filePath => buildGithubCdnUrl(source.repo, source.branch, filePath, cdnBase))
  }
  if (source.type === 'json') {
    if (!source.url) return []
    return fetchJsonSourceUrls(source.url, count)
  }
  if (source.type === 'direct') {
    const normalized = normalizeUrl(source.url)
    return normalized ? [normalized] : []
  }
  return []
}

const pickWithoutRecentRepeats = (candidates: readonly string[], count: number, historyKey: string): string[] => {
  const unique = [...new Set(candidates)]
  if (unique.length === 0) return []
  const recent = new Set(recentHistory.get(historyKey) ?? [])
  const fresh = shuffle(unique.filter(url => !recent.has(url)))
  const stale = shuffle(unique.filter(url => recent.has(url)))
  const picked = [...fresh, ...stale].slice(0, count)

  const nextHistory = [...picked, ...(recentHistory.get(historyKey) ?? [])].slice(0, MAX_HISTORY_PER_KEY)
  recentHistory.delete(historyKey)
  recentHistory.set(historyKey, nextHistory)
  while (recentHistory.size > MAX_HISTORY_KEYS) {
    const oldest = recentHistory.keys().next().value
    if (oldest === undefined) break
    recentHistory.delete(oldest)
  }
  return picked
}

export const resolveMemeCount = (requested?: number): number => {
  const maxCount = Math.max(1, Math.min(20, Config.meme.maxCount))
  const defaultCount = Math.max(1, Math.min(maxCount, Config.meme.defaultCount))
  if (requested === undefined) return defaultCount
  return Math.max(1, Math.min(maxCount, requested))
}

export const checkMemeCooldown = (scopeKey: string, categoryId: string): number => {
  const cooldownSeconds = Config.meme.cooldownSeconds
  if (cooldownSeconds <= 0) return 0
  const key = `${scopeKey}:${categoryId}`
  const last = cooldownTimestamps.get(key)
  if (!last) return 0
  const remainingMs = cooldownSeconds * 1000 - (Date.now() - last)
  if (remainingMs <= 0) {
    cooldownTimestamps.delete(key)
    return 0
  }
  return Math.ceil(remainingMs / 1000)
}

export const recordMemeCooldown = (scopeKey: string, categoryId: string) => {
  const cooldownMs = Config.meme.cooldownSeconds * 1000
  if (cooldownMs <= 0) return
  const now = Date.now()
  const key = `${scopeKey}:${categoryId}`
  cooldownTimestamps.delete(key)
  cooldownTimestamps.set(key, now)
  if (cooldownTimestamps.size > MAX_COOLDOWN_KEYS) {
    for (const [entryKey, ts] of cooldownTimestamps) {
      if (now - ts >= cooldownMs || cooldownTimestamps.size > MAX_COOLDOWN_KEYS) {
        cooldownTimestamps.delete(entryKey)
      }
      if (cooldownTimestamps.size <= MAX_COOLDOWN_KEYS) break
    }
  }
}

export const getRandomMemeImages = async (
  category: MemeCategoryConfig,
  count: number,
  scopeKey = 'global'
): Promise<string[]> => {
  const cdnBase = Config.meme.githubCdnBase
  const settled = await Promise.allSettled(
    category.sources.map(source => collectSourceUrls(source, count, cdnBase))
  )
  const pool: string[] = []
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      pool.push(...result.value)
    } else {
      logger.warn(`[karin-plugin-hira] 表情包分类「${category.name}」单个图源拉取失败: ${result.reason}`)
    }
  }
  return pickWithoutRecentRepeats(pool, count, `${scopeKey}:${category.id}`)
}

const loadSearchSourceItems = async (
  source: MemeSearchSourceConfig,
  cdnBase: string
): Promise<MemeSearchItem[]> => {
  if (source.type === 'github_tree') {
    if (!source.repo || !source.branch) return []
    const paths = await fetchGithubTreePaths(source.repo, source.branch)
    return paths.map(filePath => ({
      url: buildGithubCdnUrl(source.repo, source.branch, filePath, cdnBase),
      label: filePath.replace(/\.[^.]+$/, '').replaceAll('/', ' '),
      source: source.name
    }))
  }
  if (source.type === 'owo') {
    if (!source.url) return []
    return fetchOwoIndex(source.name, source.url)
  }
  return []
}

const matchesTokens = (haystack: string, tokens: readonly string[]) => {
  const lower = haystack.toLowerCase()
  return tokens.every(token => lower.includes(token))
}

export const searchMemeImages = async (
  keyword: string,
  count: number,
  scopeKey = 'global'
): Promise<string[]> => {
  const tokens = Array.from(new Set(keyword.trim().toLowerCase().split(/\s+/).filter(Boolean))).sort()
  if (tokens.length === 0) return []

  const cdnBase = Config.meme.githubCdnBase
  const settled = await Promise.allSettled(
    Config.meme.searchSources.map(source => loadSearchSourceItems(source, cdnBase))
  )
  const matchedUrls: string[] = []
  for (const result of settled) {
    if (result.status === 'fulfilled') {
      for (const item of result.value) {
        if (matchesTokens(item.label, tokens)) matchedUrls.push(item.url)
      }
    } else {
      logger.warn(`[karin-plugin-hira] 表情包检索图源拉取失败: ${result.reason}`)
    }
  }

  // 若关键词命中某个已启用的随机分类名/别名，补充该分类的随机图（覆盖纯哈希/时间戳命名的仓库）
  if (matchedUrls.length < count) {
    const matchedCategory = Config.meme.categories.find((category) => {
      if (!category.enabled) return false
      const names = [category.id, category.name, ...category.aliases].join(' ')
      return matchesTokens(names, tokens)
    })
    if (matchedCategory) {
      const extra = await getRandomMemeImages(matchedCategory, count - matchedUrls.length, scopeKey)
      matchedUrls.push(...extra)
    }
  }

  return pickWithoutRecentRepeats(matchedUrls, count, `${scopeKey}:search:${tokens.join('_')}`)
}

export const formatMemeSourcesLines = (): string[] => {
  const enabledCategories = Config.meme.categories.filter(category => category.enabled)
  const commandLines = [
    '📦 随机表情包指令（默认发 ' + Config.meme.defaultCount + ' 张，可加数量如 #随机呆猫 5）',
    ...enabledCategories.map((category) => {
      const extraAliases = category.aliases
        .filter(alias => alias.toLowerCase() !== category.name.toLowerCase())
        .map(alias => `#随机${alias}`)
      return extraAliases.length > 0
        ? `• #随机${category.name}（别名：${extraAliases.join(' / ')}）`
        : `• #随机${category.name}`
    }),
    '• #搜表情 <关键词> [张数]（支持中文关键词检索，如 #搜表情 震惊猫）',
    '• #cat（保留：真实猫照片）'
  ]

  const siteLines = Config.meme.sites.map((site) => {
    const parts = [`🔗 ${site.name}`]
    if (site.description) parts.push(site.description)
    if (site.url) parts.push(`在线/主页：${site.url}`)
    if (site.repoUrl && site.repoUrl !== site.url) parts.push(`仓库：${site.repoUrl}`)
    return parts.join('\n')
  })

  return [
    commandLines.join('\n'),
    ...(siteLines.length > 0 ? ['懒得用命令搜？可以直接打开以下图包源网站：', ...siteLines] : [])
  ]
}
