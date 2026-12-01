import type { ConfigType } from '../../../types/config'

export const SENSITIVE_COOKIE_MASK = '********'

export type CookieBundles = {
  music: ConfigType['music']['cookies']
  resolver: ConfigType['resolver']['cookies']
}

export type CookieMigrationPayload = {
  version: 1
  plugin: 'karin-plugin-hira'
  exportedAt?: string
  cookies: {
    music?: Partial<ConfigType['music']['cookies']>
    resolver?: Partial<ConfigType['resolver']['cookies']>
  }
}

export type CookieImportResult =
  | { ok: true, config: ConfigType, importedCount: number, labels: string[] }
  | { ok: false, message: string }

const cookieLabels = {
  music: {
    netease: '音乐/网易云',
    qq: '音乐/QQ音乐',
    kuwo: '音乐/酷我',
    kugou: '音乐/酷狗',
    bilibili: '音乐/B站'
  },
  resolver: {
    weibo: '解析/微博',
    xiaoheihe: '解析/小黑盒',
    douyin: '解析/抖音',
    xiaohongshu: '解析/小红书',
    bilibili: '解析/B站'
  }
} as const

const isMasked = (value: string) => value.trim() === SENSITIVE_COOKIE_MASK

const pickNonEmptyCookies = <T extends Record<string, string>>(cookies: T) => {
  return Object.fromEntries(
    Object.entries(cookies)
      .map(([key, value]) => [key, value.trim()])
      .filter(([, value]) => Boolean(value) && value !== SENSITIVE_COOKIE_MASK)
  ) as Partial<T>
}

const mergeCookieGroup = <T extends Record<string, string>>(formCookies: T, backendCookies: T): T => {
  const merged: Record<string, string> = {}
  for (const key of Object.keys(formCookies)) {
    const formValue = formCookies[key] ?? ''
    merged[key] = isMasked(formValue) ? (backendCookies[key] ?? '') : formValue
  }
  return merged as T
}

export const resolveExportCookies = (config: ConfigType, backendCookies: CookieBundles): CookieBundles => ({
  music: mergeCookieGroup(config.music.cookies, backendCookies.music),
  resolver: mergeCookieGroup(config.resolver.cookies, backendCookies.resolver)
})

const isFullConfig = (source: ConfigType | CookieBundles): source is ConfigType => {
  return 'cookies' in source.music
}

export const exportCookieMigrationPayload = (source: ConfigType | CookieBundles, now = new Date()) => {
  const bundles: CookieBundles = isFullConfig(source)
    ? { music: source.music.cookies, resolver: source.resolver.cookies }
    : source

  const payload: CookieMigrationPayload = {
    version: 1,
    plugin: 'karin-plugin-hira',
    exportedAt: now.toISOString(),
    cookies: {}
  }

  const music = pickNonEmptyCookies(bundles.music)
  const resolver = pickNonEmptyCookies(bundles.resolver)
  if (Object.keys(music).length > 0) payload.cookies.music = music
  if (Object.keys(resolver).length > 0) payload.cookies.resolver = resolver

  return JSON.stringify(payload, null, 2)
}

export const countExportedCookies = (bundles: CookieBundles) => {
  return Object.keys(pickNonEmptyCookies(bundles.music)).length
    + Object.keys(pickNonEmptyCookies(bundles.resolver)).length
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const parsePayload = (raw: string): CookieMigrationPayload | undefined => {
  try {
    const parsed = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.plugin !== 'karin-plugin-hira' || parsed.version !== 1) return undefined
    if (!isRecord(parsed.cookies)) return undefined
    return parsed as CookieMigrationPayload
  } catch {
    return undefined
  }
}

export const importCookieMigrationPayload = (config: ConfigType, raw: string): CookieImportResult => {
  const payload = parsePayload(raw.trim())
  if (!payload) {
    return { ok: false, message: '迁移内容不是有效的 Hira Cookie JSON。' }
  }

  const nextConfig: ConfigType = structuredClone(config)
  const labels: string[] = []

  const applyMusicCookies = (source: CookieMigrationPayload['cookies']['music'] | undefined) => {
    if (!isRecord(source)) return

    for (const key of Object.keys(cookieLabels.music) as Array<keyof ConfigType['music']['cookies']>) {
      const value = source[key]
      if (typeof value !== 'string') continue
      const trimmed = value.trim()
      if (!trimmed || trimmed === SENSITIVE_COOKIE_MASK) continue

      nextConfig.music.cookies[key] = trimmed
      labels.push(cookieLabels.music[key])
    }
  }

  const applyResolverCookies = (source: CookieMigrationPayload['cookies']['resolver'] | undefined) => {
    if (!isRecord(source)) return

    for (const key of Object.keys(cookieLabels.resolver) as Array<keyof ConfigType['resolver']['cookies']>) {
      const value = source[key]
      if (typeof value !== 'string') continue
      const trimmed = value.trim()
      if (!trimmed || trimmed === SENSITIVE_COOKIE_MASK) continue

      nextConfig.resolver.cookies[key] = trimmed
      labels.push(cookieLabels.resolver[key])
    }
  }

  applyMusicCookies(payload.cookies.music)
  applyResolverCookies(payload.cookies.resolver)

  if (labels.length === 0) {
    return { ok: false, message: '迁移内容里没有可导入的 Cookie。' }
  }

  return {
    ok: true,
    config: nextConfig,
    importedCount: labels.length,
    labels
  }
}
