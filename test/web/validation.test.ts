import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { validateConfig } from '../../web/src/components/common/config-panel/validation'

describe('custom WebUI validation', () => {
  it('blocks invalid values before save with human-readable units', () => {
    const errors = validateConfig({
      ...defaultConfig,
      app: {
        ...defaultConfig.app,
        updateNotify: {
          ...defaultConfig.app.updateNotify,
          intervalHours: 999
        }
      },
      music: {
        ...defaultConfig.music,
        pageSize: 30
      },
      resolver: {
        ...defaultConfig.resolver,
        bilibili: {
          ...defaultConfig.resolver.bilibili,
          maxVideoDurationSeconds: -60,
          quality: 999
        },
        generalApis: ['not-a-url']
      },
      runtime: {
        ...defaultConfig.runtime,
        maxVideoFileSizeBytes: 512
      },
      ai: {
        ...defaultConfig.ai,
        maxInputChars: 0
      }
    })

    expect(errors).toMatchObject({
      'app.updateNotify.intervalHours': '必须在 1 到 168 之间',
      'music.pageSize': '必须在 1 到 20 之间',
      'resolver.bilibili.maxVideoDurationSeconds': '必须在 0 到 360 分钟之间',
      'resolver.bilibili.quality': '必须是 16、32、64、80、112、116、120 之一',
      'resolver.generalApis': '必须是有效的 http(s) 地址',
      'runtime.maxVideoFileSizeBytes': '必须在 1 到 2048 MiB 之间',
      'ai.maxInputChars': '必须在 1000 到 200000 之间'
    })
  })

  it('accepts default config and masked proxy credentials', () => {
    expect(validateConfig(defaultConfig)).toEqual({})
    expect(validateConfig({
      ...defaultConfig,
      resolver: {
        ...defaultConfig.resolver,
        proxy: '********'
      }
    })).toEqual({})
  })

  it('rejects invalid meme count range and invalid meme source/site entries', () => {
    const mutated = structuredClone(defaultConfig)
    mutated.meme.defaultCount = 15
    mutated.meme.maxCount = 10
    mutated.meme.githubCdnBase = 'ftp://cdn.example'
    mutated.meme.categories[1].id = mutated.meme.categories[0].id
    mutated.meme.sites[0].url = 'not-a-url'

    expect(validateConfig(mutated)).toMatchObject({
      'meme.defaultCount': '不能大于最大发送张数（10）',
      'meme.githubCdnBase': '只允许 http 或 https 地址',
      'meme.categories[1].id': expect.stringContaining('重复'),
      'meme.sites[0].url': '必须是有效的 http(s) 地址'
    })
  })

  it('allows single masked deeplxApi but rejects mixing mask with new mirror URLs', () => {
    const maskedOnly = structuredClone(defaultConfig)
    maskedOnly.translate.deeplxApi = '********'
    expect(validateConfig(maskedOnly)).toEqual({})

    const mixedMask = structuredClone(defaultConfig)
    mixedMask.translate.deeplxApi = '********,https://mirror2.example/translate'
    expect(validateConfig(mixedMask)['translate.deeplxApi']).toContain('不要混用掩码')
  })

  it('rejects fractional values on integer config fields like music.pageSize', () => {
    const config = structuredClone(defaultConfig)
    config.music.pageSize = 2.5
    expect(validateConfig(config)['music.pageSize']).toBe('必须是整数')
  })
})
