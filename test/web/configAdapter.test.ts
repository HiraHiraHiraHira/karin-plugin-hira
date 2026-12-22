import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { flattenConfig, mergeConfigPatch, unflattenConfig } from '@/web/configAdapter'

describe('web config adapter', () => {
  it('flattens and unflattens nested config with dot keys', () => {
    const flat = flattenConfig(defaultConfig)

    expect(flat['app.enabled']).toBe(true)
    expect(flat['music.defaultSource']).toBe('qq')
    expect(flat['resolver.commentsEnabled']).toBe(true)
    expect(flat['music.api.neteaseBaseUrl']).toBe('https://music.163.com/api')
    expect(flat['music.cookies.netease']).toBe('')

    expect(unflattenConfig({ 'app.enabled': false, 'music.pageSize': 5 })).toEqual({
      app: { enabled: false },
      music: { pageSize: 5 }
    })
  })

  it('merges flat dot-key patches into existing config', () => {
    expect(mergeConfigPatch(defaultConfig, {
      'app.replyPrefix': 'Hira',
      'music.pageSize': 8,
      'resolver.kkkCompat': false
    })).toMatchObject({
      app: { replyPrefix: 'Hira' },
      music: { pageSize: 8 },
      resolver: { kkkCompat: false }
    })
  })

  it('deep-merges nested partial config patches without dropping sibling keys', () => {
    const merged = mergeConfigPatch(defaultConfig, {
      resolver: {
        ...defaultConfig.resolver,
        kkkCompat: false,
        bilibili: {
          ...defaultConfig.resolver.bilibili,
          quality: 80,
          codec: 'avc'
        }
      }
    })

    expect(merged.resolver.kkkCompat).toBe(false)
    expect(merged.resolver.bilibili.quality).toBe(80)
    expect(merged.resolver.bilibili.codec).toBe('avc')
    expect(merged.resolver.bilibili.maxVideoDurationSeconds).toBe(defaultConfig.resolver.bilibili.maxVideoDurationSeconds)
    expect(merged.app).toEqual(defaultConfig.app)
  })

  it('ignores prototype-pollution keys in unflattenConfig and mergeConfigPatch', () => {
    const unflattened = unflattenConfig({
      '__proto__.polluted': true,
      'constructor.prototype.polluted': true,
      'prototype.polluted': true,
      'app.enabled': false
    })
    expect(unflattened).toEqual({ app: { enabled: false } })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const merged = mergeConfigPatch(defaultConfig, {
      '__proto__.isMaster': true,
      'app.replyPrefix': 'safe'
    })
    expect(merged.app.replyPrefix).toBe('safe')
    expect(({} as Record<string, unknown>).isMaster).toBeUndefined()
  })
})
