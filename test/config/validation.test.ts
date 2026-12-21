import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'
import YAML from 'yaml'

import { defaultConfig } from '@/config/defaults'
import { validateHiraConfig } from '@/config/validation'
import type { HiraConfig } from '@/types/config'

describe('Hira config validation', () => {
  it('accepts the default config', () => {
    expect(validateHiraConfig(defaultConfig)).toEqual([])
  })

  it('ships default_config/*.yaml files that pass schema validation verbatim', () => {
    const dir = path.resolve(process.cwd(), 'config', 'default_config')
    const loaded = Object.fromEntries(
      (Object.keys(defaultConfig) as Array<keyof HiraConfig>).map((name) => [
        name,
        YAML.parse(fs.readFileSync(path.join(dir, `${name}.yaml`), 'utf8'))
      ])
    ) as HiraConfig

    expect(validateHiraConfig(loaded)).toEqual([])
  })

  it('rejects invalid numeric ranges and enum values', () => {
    expect(validateHiraConfig({
      ...defaultConfig,
      music: {
        ...defaultConfig.music,
        pageSize: 0
      },
      resolver: {
        ...defaultConfig.resolver,
        bilibili: {
          ...defaultConfig.resolver.bilibili,
          codec: 'vp9' as never
        }
      },
      runtime: {
        ...defaultConfig.runtime,
        downloadTimeoutSeconds: 1
      }
    })).toEqual(expect.arrayContaining([
      'music.pageSize 必须在 1 到 20 之间',
      'resolver.bilibili.codec 必须是 auto、av1、hevc、avc 之一',
      'runtime.downloadTimeoutSeconds 必须在 5 到 600 之间'
    ]))
  })

  it('rejects unknown keys and unsafe API URLs while allowing proxy credentials', () => {
    const invalid = structuredClone(defaultConfig) as typeof defaultConfig & { unexpected?: boolean }
    invalid.unexpected = true
    invalid.ai.apiBaseUrl = 'file:///tmp/secret'

    expect(validateHiraConfig(invalid)).toEqual(expect.arrayContaining([
      'config.unexpected 不是受支持的配置项',
      'ai.apiBaseUrl 只允许 http 或 https 地址'
    ]))

    const withAuthenticatedProxy = structuredClone(defaultConfig)
    withAuthenticatedProxy.resolver.proxy = 'http://user:password@127.0.0.1:7890'
    expect(validateHiraConfig(withAuthenticatedProxy)).toEqual([])
  })

  it('returns shape errors instead of throwing on malformed input', () => {
    expect(() => validateHiraConfig({} as never)).not.toThrow()
    expect(validateHiraConfig({} as never)).toEqual(expect.arrayContaining([
      'config.app 不能为空',
      'config.music 不能为空'
    ]))
  })

  it('rejects the removed music.textFallback and resolver.priority options', () => {
    const legacy = structuredClone(defaultConfig) as unknown as
      { music: Record<string, unknown>, resolver: Record<string, unknown> } & typeof defaultConfig
    legacy.music.textFallback = true
    legacy.resolver.priority = 900

    expect(validateHiraConfig(legacy)).toEqual(expect.arrayContaining([
      'config.music.textFallback 不是受支持的配置项',
      'config.resolver.priority 不是受支持的配置项'
    ]))
  })

  it('validates meme count bounds, unique ids/triggers, and source/site invariants', () => {
    const valid = structuredClone(defaultConfig)
    valid.meme.defaultCount = 5
    valid.meme.maxCount = 5
    valid.meme.categories = [
      {
        id: 'doro',
        name: 'Doro',
        aliases: ['doro', '哆啰'],
        enabled: true,
        sources: [
          { type: 'github', repo: 'owner/repo', branch: 'main', paths: ['a'], url: '' },
          { type: 'direct', repo: '', branch: '', paths: [], url: 'https://example.com/1.gif' }
        ]
      }
    ]
    expect(validateHiraConfig(valid)).toEqual([])

    const invalid = structuredClone(defaultConfig)
    invalid.meme.defaultCount = 12
    invalid.meme.maxCount = 6
    invalid.meme.categories = [
      {
        id: 'cat',
        name: '猫猫',
        aliases: ['猫猫'],
        enabled: true,
        sources: [{ type: 'github', repo: 'badrepo', branch: '', paths: [], url: '' }]
      },
      {
        id: 'CAT',
        name: '重复猫',
        aliases: ['猫猫'],
        enabled: true,
        sources: [{ type: 'invalid' as never, repo: '', branch: '', paths: [], url: '' }]
      }
    ]
    invalid.meme.searchSources = [
      { name: '', type: 'owo', repo: '', branch: '', url: 'ftp://bad.example/owo.json' }
    ]
    invalid.meme.sites = [
      { name: '坏站', description: '', url: 'not-a-url', repoUrl: 'ftp://bad.example/repo' }
    ]

    expect(validateHiraConfig(invalid)).toEqual(expect.arrayContaining([
      'meme.defaultCount 不能大于最大发送张数（6）',
      'meme.categories[0].sources[0].repo 必须是 owner/repo 格式',
      'meme.categories[0].sources[0].branch 不能为空',
      'meme.categories[1].id 分类 id「CAT」与第 1 项重复',
      'meme.categories[1].aliases 触发词「猫猫」与分类「cat」冲突',
      'meme.categories[1].sources[0].type 必须是 github、json、direct 之一',
      'meme.searchSources[0].name 不能为空',
      'meme.searchSources[0].url 只允许 http 或 https 地址',
      'meme.sites[0].url 必须是有效的 http(s) 地址',
      'meme.sites[0].repoUrl 只允许 http 或 https 地址'
    ]))
  })
})
