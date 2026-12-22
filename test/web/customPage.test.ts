import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { webConfig } from '@/web.config'
import { configFiles } from '../../web/src/components/common/config-panel/options'

describe('Hira custom config page', () => {
  const readPageSource = () => {
    const pagesRoot = path.join(process.cwd(), 'web', 'src', 'components', 'common', 'config-panel', 'pages')
    return fs.readdirSync(pagesRoot)
      .filter((name) => name.endsWith('ConfigPage.tsx'))
      .map((name) => fs.readFileSync(path.join(pagesRoot, name), 'utf8'))
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
  }

  const renderedFieldPattern = (fieldPath: string) => {
    const parts = fieldPath.split('.').map((part) => `'${part}'`).join('\\s*,\\s*')
    return new RegExp(`render(?:Switch|TextField|SelectField|ListField)\\(\\s*\\[\\s*${parts}\\s*\\]`)
  }

  it('exposes a KKK-style custom Karin config page', () => {
    expect(webConfig).toMatchObject({
      page: {
        url: '/hira/karin-config',
        title: 'Hira 配置管理',
        description: '使用 Hira 插件自带的配置管理页面'
      }
    })
  })

  it('ships the custom WebUI entry as a static resource', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'resources', 'web', 'index.html'), 'utf8')
    const apiSource = fs.readFileSync(path.join(process.cwd(), 'web', 'src', 'api', 'config.ts'), 'utf8')
    const panelSource = fs.readFileSync(path.join(process.cwd(), 'web', 'src', 'components', 'common', 'ConfigPanel.tsx'), 'utf8')

    expect(html).toContain('<div id="root"></div>')
    expect(html).toContain('/hira/assets/')
    expect(apiSource).toContain('/api/hira/v1')
    expect(panelSource).toContain('@heroui/react')
    expect(panelSource).toContain('Tabs.List')
  })

  it('wires Cookie migration into the custom WebUI without chat commands', () => {
    const panelSource = fs.readFileSync(path.join(process.cwd(), 'web', 'src', 'components', 'common', 'ConfigPanel.tsx'), 'utf8')
    const resolverPageSource = fs.readFileSync(path.join(process.cwd(), 'web', 'src', 'components', 'common', 'config-panel', 'pages', 'ResolverConfigPage.tsx'), 'utf8')
    const migrationSource = fs.readFileSync(path.join(process.cwd(), 'web', 'src', 'components', 'common', 'config-panel', 'CookieMigrationPanel.tsx'), 'utf8')

    expect(panelSource).not.toContain('CookieMigrationPanel')
    expect(resolverPageSource).toContain('CookieMigrationPanel')
    expect(resolverPageSource.indexOf('平台 Cookie（可选）')).toBeLessThan(resolverPageSource.indexOf('<CookieMigrationPanel'))
    expect(migrationSource).toContain('Cookie 迁移')
    expect(migrationSource).toContain('exportCookieMigrationPayload')
    expect(migrationSource).toContain('importCookieMigrationPayload')
    expect(migrationSource).toContain('检查无误后点击保存写入配置')
  })

  it('exposes a tab for every top-level module in defaultConfig', () => {
    expect(configFiles.map((item) => item.key).sort()).toEqual(Object.keys(defaultConfig).sort())
  })

  it('exposes every default config field in the custom page (except explicitly YAML-managed lists)', () => {
    const source = readPageSource()
    // 复杂对象列表在 MemeConfigPage 显式说明由 meme.yaml 管理
    const yamlManagedPaths = new Set([
      'meme.categories',
      'meme.searchSources',
      'meme.sites'
    ])
    const collectLeafPaths = (node: unknown, prefix = ''): string[] => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) {
        return prefix ? [prefix] : []
      }
      return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => {
        const nextPath = prefix ? `${prefix}.${key}` : key
        if (yamlManagedPaths.has(nextPath)) return []
        return collectLeafPaths(value, nextPath)
      })
    }

    const requiredPaths = collectLeafPaths(defaultConfig)
    expect(requiredPaths.length).toBeGreaterThan(100)

    const missing = requiredPaths.filter((fieldPath) => !renderedFieldPattern(fieldPath).test(source))
    expect(missing).toEqual([])
  })
})
