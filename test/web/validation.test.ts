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
})
