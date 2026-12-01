import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import {
  exportCookieMigrationPayload,
  importCookieMigrationPayload,
  resolveExportCookies,
  SENSITIVE_COOKIE_MASK
} from '../../web/src/components/common/config-panel/cookieMigration'
import type { ConfigType } from '../../web/src/types/config'

const baseConfig = (): ConfigType => {
  const cloned = structuredClone(defaultConfig)
  cloned.music.cookies = {
    netease: 'MUSIC_163',
    qq: '',
    kuwo: '  ',
    kugou: '',
    bilibili: 'MUSIC_BILI'
  }
  cloned.resolver.cookies = {
    weibo: 'WEIBO',
    xiaoheihe: '',
    douyin: '',
    xiaohongshu: 'XHS',
    bilibili: ''
  }
  return cloned
}

describe('cookie migration helpers', () => {
  it('exports only non-empty, unmasked music and resolver cookies', () => {
    const config = baseConfig()
    config.music.cookies.qq = SENSITIVE_COOKIE_MASK
    config.resolver.cookies.douyin = SENSITIVE_COOKIE_MASK

    const raw = exportCookieMigrationPayload(config, new Date('2026-06-22T00:00:00.000Z'))
    const payload = JSON.parse(raw)

    expect(payload).toEqual({
      version: 1,
      plugin: 'karin-plugin-hira',
      exportedAt: '2026-06-22T00:00:00.000Z',
      cookies: {
        music: {
          netease: 'MUSIC_163',
          bilibili: 'MUSIC_BILI'
        },
        resolver: {
          weibo: 'WEIBO',
          xiaohongshu: 'XHS'
        }
      }
    })
  })

  it('resolves masked form cookies from backend export while preserving unsaved edits and clears', () => {
    const config = baseConfig()
    config.music.cookies.netease = SENSITIVE_COOKIE_MASK
    config.music.cookies.qq = 'NEW_UNSAVED_QQ'
    config.music.cookies.bilibili = ''
    config.resolver.cookies.weibo = SENSITIVE_COOKIE_MASK

    const resolved = resolveExportCookies(config, {
      music: {
        netease: 'REAL_NETEASE',
        qq: 'OLD_QQ',
        kuwo: '',
        kugou: '',
        bilibili: 'OLD_BILI'
      },
      resolver: {
        weibo: 'REAL_WEIBO',
        xiaoheihe: '',
        douyin: '',
        xiaohongshu: 'REAL_XHS',
        bilibili: ''
      }
    })

    expect(resolved.music.netease).toBe('REAL_NETEASE')
    expect(resolved.music.qq).toBe('NEW_UNSAVED_QQ')
    expect(resolved.music.bilibili).toBe('')
    expect(resolved.resolver.weibo).toBe('REAL_WEIBO')
    expect(resolved.resolver.xiaohongshu).toBe('XHS')
  })

  it('imports only known non-empty unmasked cookies without touching other settings', () => {
    const config = baseConfig()
    const raw = JSON.stringify({
      version: 1,
      plugin: 'karin-plugin-hira',
      cookies: {
        music: {
          qq: ' QQ_COOKIE ',
          netease: SENSITIVE_COOKIE_MASK,
          unknown: 'ignored'
        },
        resolver: {
          douyin: 'DOUYIN_COOKIE',
          xiaoheihe: ''
        }
      }
    })

    const result = importCookieMigrationPayload(config, raw)

    expect(result).toMatchObject({
      ok: true,
      importedCount: 2,
      labels: ['音乐/QQ音乐', '解析/抖音']
    })
    expect(result.ok && result.config.music.cookies.qq).toBe('QQ_COOKIE')
    expect(result.ok && result.config.resolver.cookies.douyin).toBe('DOUYIN_COOKIE')
    expect(result.ok && result.config.music.cookies.netease).toBe('MUSIC_163')
    expect(config.music.cookies.qq).toBe('')
  })

  it('rejects invalid, empty, or mask-only migration payloads', () => {
    expect(importCookieMigrationPayload(baseConfig(), 'not json')).toEqual({
      ok: false,
      message: '迁移内容不是有效的 Hira Cookie JSON。'
    })
    expect(importCookieMigrationPayload(baseConfig(), JSON.stringify({
      version: 1,
      plugin: 'karin-plugin-hira',
      cookies: {
        music: { netease: SENSITIVE_COOKIE_MASK }
      }
    }))).toEqual({
      ok: false,
      message: '迁移内容里没有可导入的 Cookie。'
    })
  })
})
