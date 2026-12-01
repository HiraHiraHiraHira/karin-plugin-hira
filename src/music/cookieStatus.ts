import type { MusicConfig } from '@/types/config'

import { NeteaseProvider } from './providers/netease'
import { QQProvider, normalizeQQCookieStatus } from './providers/qq'
import { MUSIC_SOURCE_LABELS, type MusicSource } from './types'

export { normalizeQQCookieStatus }

export type CookieCheckResult = {
  ok: boolean
  message: string
  /** 账号是否 VIP; 平台不返回时为 undefined */
  vip?: boolean
}

export type CookieStatusEntry = {
  source: MusicSource
  label: string
  value: string
  detail: string
  status: 'ok' | 'off' | 'warn' | 'info'
}

type StatusOptions = {
  cookies: MusicConfig['cookies']
  checkNetease?: () => Promise<CookieCheckResult>
  checkQQ?: () => Promise<CookieCheckResult>
}

const defaultNeteaseBaseUrl = 'https://music.163.com/api'

const configuredEntry = (source: MusicSource, cookie: string): CookieStatusEntry => {
  const configured = Boolean(cookie.trim())
  return {
    source,
    label: MUSIC_SOURCE_LABELS[source],
    value: configured ? '已配置' : '未配置',
    detail: '',
    status: configured ? 'ok' : 'off'
  }
}

const checkedEntry = async (
  source: MusicSource,
  cookie: string,
  check: () => Promise<CookieCheckResult>
): Promise<CookieStatusEntry> => {
  const label = MUSIC_SOURCE_LABELS[source]
  if (!cookie.trim()) {
    return { source, label, value: '未配置', detail: '', status: 'off' }
  }

  try {
    const result = await check()
    const vip = result.vip === undefined ? '' : `，${result.vip ? 'VIP' : '非VIP'}`
    return {
      source,
      label,
      value: result.ok ? '在线' : '失效',
      detail: `${result.message}${vip}`,
      status: result.ok ? 'ok' : 'warn'
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      source,
      label,
      value: '检查失败',
      detail: message,
      status: 'warn'
    }
  }
}

export const buildMusicCookieStatusEntries = async (options: StatusOptions): Promise<CookieStatusEntry[]> => {
  const { cookies } = options
  const checkNetease = options.checkNetease ?? (() => new NeteaseProvider({
    baseUrl: defaultNeteaseBaseUrl,
    cookie: cookies.netease
  }).checkCookie())
  const checkQQ = options.checkQQ ?? (() => new QQProvider({
    cookie: cookies.qq
  }).checkCookie())

  const [netease, qq] = await Promise.all([
    checkedEntry('netease', cookies.netease, checkNetease),
    checkedEntry('qq', cookies.qq, checkQQ)
  ])

  return [
    netease,
    qq,
    configuredEntry('kuwo', cookies.kuwo),
    configuredEntry('kugou', cookies.kugou),
    configuredEntry('bilibili', cookies.bilibili)
  ]
}

export const formatCookieStatusLines = (entries: CookieStatusEntry[]) => [
  '音乐 Cookie 状态',
  ...entries.map(entry => `${entry.label}：${entry.value}${entry.detail ? `（${entry.detail}）` : ''}`)
]

export const buildMusicCookieStatusLines = async (options: StatusOptions) => (
  formatCookieStatusLines(await buildMusicCookieStatusEntries(options))
)

export const getMusicCookieStatusEntries = (music: MusicConfig) => buildMusicCookieStatusEntries({
  cookies: music.cookies
})

export const getMusicCookieStatusLines = (music: MusicConfig) => buildMusicCookieStatusLines({
  cookies: music.cookies
})

/**
 * 提交前校验: 网易云/QQ 音乐会真实登录一次以回显账号与 VIP;
 * 其它平台没有稳定的校验接口, 直接保存(与云崽一致).
 */
export const validateMusicCookie = async (
  _options: StatusOptions,
  source: keyof MusicConfig['cookies'],
  cookie: string
): Promise<{ checkable: boolean, ok: boolean, message?: string, vip?: boolean }> => {
  if (source === 'netease') {
    const result = await new NeteaseProvider({
      baseUrl: defaultNeteaseBaseUrl,
      cookie
    }).checkCookie()
    return { checkable: true, ok: result.ok, message: result.message, vip: result.vip }
  }
  if (source === 'qq') {
    const result = await new QQProvider({ cookie }).checkCookie()
    return { checkable: true, ok: result.ok, message: result.message, vip: result.vip }
  }
  return { checkable: false, ok: true }
}
