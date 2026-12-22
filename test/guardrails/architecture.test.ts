import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import YAML from 'yaml'

import { defaultConfig } from '@/config/defaults'
import { sensitivePaths } from '@/config/sensitive'
import { validateHiraConfig } from '@/config/validation'
import { matchResolver, PLATFORM_DOMAINS } from '@/resolvers/matcher'
import type { ResolverPlatform } from '@/resolvers/types'
import {
  configEnumRules,
  configNumberRules,
  configUrlRules,
  getConfigPathValue,
  type HiraConfigNumberPath,
  type HiraConfigStringPath,
  type HiraConfigUrlPath
} from '@/shared/configRules'
import { moduleById, switchModules, type SwitchModuleId } from '@/switches/modules'
import type { HiraConfig } from '@/types/config'

import { validateConfig as validateWebConfig } from '../../web/src/components/common/config-panel/validation'
import {
  collectRuntimeImports,
  findDefaultConfigYamlDrift,
  findDefaultSensitiveSecretLeaks,
  findResolverProxyBoundaryViolations,
  findUnguardedAppEntryViolations
} from './helpers'

const repoRoot = path.resolve(__dirname, '../..')
const srcRoot = path.join(repoRoot, 'src')

const listTsFiles = (dir: string): string[] => {
  const result: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      result.push(...listTsFiles(full))
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      result.push(full)
    }
  }
  return result
}

const toRepoRel = (filePath: string) => path.relative(repoRoot, filePath).replace(/\\/g, '/')

const parseSource = (filePath: string) => {
  const text = fs.readFileSync(filePath, 'utf8')
  return ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}

const setPathValue = (target: Record<string, unknown>, dotPath: string, value: unknown) => {
  const parts = dotPath.split('.')
  let cursor: Record<string, unknown> = target
  for (let i = 0; i < parts.length - 1; i++) {
    cursor = cursor[parts[i]] as Record<string, unknown>
  }
  cursor[parts[parts.length - 1]] = value
}

const resolveLocalImport = (fromFile: string, specifier: string): string | undefined => {
  let candidateBase: string
  if (specifier.startsWith('@/')) {
    candidateBase = path.join(srcRoot, specifier.slice(2))
  } else if (specifier.startsWith('.')) {
    candidateBase = path.resolve(path.dirname(fromFile), specifier)
  } else {
    return undefined
  }

  const candidates = [
    `${candidateBase}.ts`,
    path.join(candidateBase, 'index.ts'),
    candidateBase
  ]
  return candidates.find(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
}

describe('architecture & verification guardrails', () => {
  describe('config single source of truth & backend/web parity', () => {
    it('keeps default_config/*.yaml file set and values deeply aligned with defaultConfig', () => {
      const yamlDir = path.join(repoRoot, 'config', 'default_config')
      const yamlFiles = fs.readdirSync(yamlDir).filter(name => name.endsWith('.yaml'))
      const yamlByModule: Record<string, unknown> = {}
      for (const file of yamlFiles) {
        yamlByModule[file.replace(/\.yaml$/, '')] = YAML.parse(fs.readFileSync(path.join(yamlDir, file), 'utf8'))
      }
      expect(findDefaultConfigYamlDrift(yamlByModule, defaultConfig as unknown as Record<string, unknown>)).toEqual([])
    })

    it('keeps defaultConfig and default_config/*.yaml free of non-exempt sensitive secrets', () => {
      const yamlDir = path.join(repoRoot, 'config', 'default_config')
      const yamlRawByModule: Record<string, string> = {}
      for (const file of fs.readdirSync(yamlDir).filter(name => name.endsWith('.yaml'))) {
        yamlRawByModule[file.replace(/\.yaml$/, '')] = fs.readFileSync(path.join(yamlDir, file), 'utf8')
      }
      // 唯一刻意内置的是 B站 Android 客户端公开 appKey/appSecret（见 src/shared/constants.ts）。
      const exemptions = new Set(['music.bilibili.appKey', 'music.bilibili.appSecret'])
      expect(findDefaultSensitiveSecretLeaks(
        defaultConfig as unknown as Record<string, unknown>,
        yamlRawByModule,
        sensitivePaths,
        exemptions
      )).toEqual([])
    })

    it('enforces compile-time dot-path and switch module invariants via TypeScript types', () => {
      const validNumberPath: HiraConfigNumberPath = 'meme.defaultCount'
      const validStringPath: HiraConfigStringPath = 'ai.apiKey'
      const validUrlPath: HiraConfigUrlPath = 'light.catApis'
      const validSwitchId: SwitchModuleId = 'light:meme'

      // @ts-expect-error nonexistent config path must be rejected at compile time
      const badPath: HiraConfigNumberPath = 'meme.nonexistent'
      // @ts-expect-error string field cannot be used as a numeric rule path
      const badNumberType: HiraConfigNumberPath = 'meme.githubCdnBase'
      // @ts-expect-error numeric field cannot be used as a sensitive string path
      const badSensitiveType: HiraConfigStringPath = 'meme.defaultCount'
      // @ts-expect-error unknown switch module id must be rejected at compile time
      const badSwitchId: SwitchModuleId = 'light:nonexistent'

      expect([validNumberPath, validStringPath, validUrlPath, validSwitchId]).toHaveLength(4)
      expect([badPath, badNumberType, badSensitiveType, badSwitchId]).toHaveLength(4)
    })

    it('ensures every shared config validation rule targets a real defaultConfig path', () => {
      const allPaths = [
        ...configNumberRules.map(rule => rule.path),
        ...configEnumRules.map(rule => rule.path),
        ...configUrlRules.map(rule => rule.path),
        'music.card.channels',
        'music.card.platform.types'
      ]
      for (const dotPath of allPaths) {
        expect(getConfigPathValue(defaultConfig, dotPath), `orphaned rule path: ${dotPath}`).not.toBeUndefined()
      }
    })

    it('enforces every number, enum, URL, and card rule identically across backend and WebUI', () => {
      for (const rule of configNumberRules) {
        for (const badValue of [rule.min - 1, rule.max + 1]) {
          const mutated = structuredClone(defaultConfig) as unknown as Record<string, unknown>
          setPathValue(mutated, rule.path, badValue)
          const cfg = mutated as unknown as HiraConfig
          expect(validateHiraConfig(cfg).length, `backend missed ${rule.path}=${badValue}`).toBeGreaterThan(0)
          expect(validateWebConfig(cfg)[rule.path], `web missed ${rule.path}=${badValue}`).toBeTruthy()
        }
      }

      for (const rule of configEnumRules) {
        const mutated = structuredClone(defaultConfig) as unknown as Record<string, unknown>
        setPathValue(mutated, rule.path, '__invalid_enum__')
        const cfg = mutated as unknown as HiraConfig
        expect(validateHiraConfig(cfg).length, `backend missed enum ${rule.path}`).toBeGreaterThan(0)
        expect(validateWebConfig(cfg)[rule.path], `web missed enum ${rule.path}`).toBeTruthy()
      }

      for (const rule of configUrlRules) {
        const mutated = structuredClone(defaultConfig) as unknown as Record<string, unknown>
        const current = getConfigPathValue(defaultConfig, rule.path)
        setPathValue(mutated, rule.path, Array.isArray(current) ? ['ftp://bad.example'] : 'ftp://bad.example')
        const cfg = mutated as unknown as HiraConfig
        expect(validateHiraConfig(cfg).length, `backend missed url ${rule.path}`).toBeGreaterThan(0)
        expect(validateWebConfig(cfg)[rule.path], `web missed url ${rule.path}`).toBeTruthy()
      }

      const badChannels = structuredClone(defaultConfig)
      badChannels.music.card.channels = ['unknown' as never]
      expect(validateHiraConfig(badChannels).length).toBeGreaterThan(0)
      expect(validateWebConfig(badChannels)['music.card.channels']).toBeTruthy()

      const badPlatformType = structuredClone(defaultConfig)
      badPlatformType.music.card.platform.types.qq = 'invalid-platform'
      expect(validateHiraConfig(badPlatformType).length).toBeGreaterThan(0)
      expect(validateWebConfig(badPlatformType)['music.card.platform.types.qq']).toBeTruthy()

      const badMemeCountRange = structuredClone(defaultConfig)
      badMemeCountRange.meme.defaultCount = 12
      badMemeCountRange.meme.maxCount = 8
      expect(validateHiraConfig(badMemeCountRange).length).toBeGreaterThan(0)
      expect(validateWebConfig(badMemeCountRange)['meme.defaultCount']).toBeTruthy()

      const dupMemeId = structuredClone(defaultConfig)
      dupMemeId.meme.categories[1].id = dupMemeId.meme.categories[0].id
      expect(validateHiraConfig(dupMemeId).length).toBeGreaterThan(0)
      expect(validateWebConfig(dupMemeId)['meme.categories[1].id']).toBeTruthy()

      const dupMemeAlias = structuredClone(defaultConfig)
      dupMemeAlias.meme.categories[1].aliases = [dupMemeAlias.meme.categories[0].aliases[0]]
      expect(validateHiraConfig(dupMemeAlias).length).toBeGreaterThan(0)
      expect(validateWebConfig(dupMemeAlias)['meme.categories[1].aliases']).toBeTruthy()

      const badMemeSource = structuredClone(defaultConfig)
      badMemeSource.meme.categories[0].sources[0] = {
        type: 'json',
        repo: '',
        branch: '',
        paths: [],
        url: 'ftp://bad.example/meme.json'
      }
      expect(validateHiraConfig(badMemeSource).length).toBeGreaterThan(0)
      expect(validateWebConfig(badMemeSource)['meme.categories[0].sources[0].url']).toBeTruthy()

      const badMemeSearchSource = structuredClone(defaultConfig)
      badMemeSearchSource.meme.searchSources[0].repo = 'not-owner-slash-repo'
      expect(validateHiraConfig(badMemeSearchSource).length).toBeGreaterThan(0)
      expect(validateWebConfig(badMemeSearchSource)['meme.searchSources[0].repo']).toBeTruthy()

      const badMemeSite = structuredClone(defaultConfig)
      badMemeSite.meme.sites[0].url = 'javascript:alert(1)'
      expect(validateHiraConfig(badMemeSite).length).toBeGreaterThan(0)
      expect(validateWebConfig(badMemeSite)['meme.sites[0].url']).toBeTruthy()
    })
  })

  describe('resolver platforms & group switch registry integrity', () => {
    it('keeps PLATFORM_DOMAINS, defaultConfig.resolver.platforms, switchModules, and matchResolver aligned', () => {
      const platforms = Object.keys(PLATFORM_DOMAINS) as ResolverPlatform[]
      expect(Object.keys(defaultConfig.resolver.platforms).sort()).toEqual([...platforms].sort())

      for (const platform of platforms) {
        const sw = moduleById.get(`resolve:${platform}`)
        expect(sw, `missing switch module resolve:${platform}`).toBeDefined()
        expect(sw?.parent).toBe('resolve')

        for (const domain of PLATFORM_DOMAINS[platform]) {
          const sampleUrl = platform === 'tieba'
            ? `https://${domain}/p/123456`
            : `https://${domain}/item/123`
          const matched = matchResolver(sampleUrl)
          expect(matched?.platform, `domain ${domain} should route to ${platform}`).toBe(platform)
        }
      }
    })

    it('guarantees switchModules has unique ids, unique aliases, valid parents, and zero parent cycles', () => {
      const ids = new Set<string>()
      const aliases = new Map<string, string>()

      for (const mod of switchModules) {
        expect(ids.has(mod.id), `duplicate switch id: ${mod.id}`).toBe(false)
        ids.add(mod.id)

        for (const alias of mod.aliases) {
          const normalized = alias.toLowerCase()
          const existing = aliases.get(normalized)
          expect(
            existing && existing !== mod.id,
            `duplicate switch alias "${alias}" between ${existing} and ${mod.id}`
          ).toBeFalsy()
          aliases.set(normalized, mod.id)
        }
      }

      for (const mod of switchModules) {
        const visited = new Set<string>([mod.id])
        let parentId: string | undefined = 'parent' in mod ? mod.parent : undefined
        while (parentId) {
          expect(moduleById.has(parentId), `unknown parent "${parentId}" on ${mod.id}`).toBe(true)
          expect(visited.has(parentId), `cycle detected in switch parent chain starting at ${mod.id}`).toBe(false)
          visited.add(parentId)
          parentId = moduleById.get(parentId)?.parent
        }
      }
    })

    it('guarantees defaultConfig.meme has unique category ids, zero cross-category trigger collisions, and valid count bounds', () => {
      expect(defaultConfig.meme.defaultCount).toBeLessThanOrEqual(defaultConfig.meme.maxCount)
      const ids = new Set<string>()
      const triggers = new Map<string, string>()

      for (const category of defaultConfig.meme.categories) {
        const idKey = category.id.trim().toLowerCase()
        expect(idKey).not.toBe('')
        expect(ids.has(idKey), `duplicate meme category id: ${category.id}`).toBe(false)
        ids.add(idKey)

        const ownTriggers = new Set(
          [category.id, category.name, ...category.aliases].map(token => token.trim().toLowerCase()).filter(Boolean)
        )
        for (const trigger of ownTriggers) {
          const owner = triggers.get(trigger)
          expect(
            owner && owner !== category.id,
            `duplicate meme trigger "${trigger}" between ${owner} and ${category.id}`
          ).toBeFalsy()
          triggers.set(trigger, category.id)
        }
      }
    })
  })

  describe('static module boundaries & security guardrails', () => {
    const srcFiles = listTsFiles(srcRoot)

    it('forbids raw fetch() or axios outside approved transport primitives', () => {
      const allowTransport = new Set([
        'src/services/http.ts',
        'src/runtime/downloader.ts',
        // SSRF-hardened manual-redirect page fetcher (with timeout + readResponseBytes cap)
        'src/summary/urlSafety.ts'
      ])
      const violations: string[] = []

      for (const file of srcFiles) {
        const rel = toRepoRel(file)
        if (allowTransport.has(rel)) continue
        const sf = parseSource(file)

        for (const specifier of collectRuntimeImports(sf)) {
          if (specifier === 'axios') violations.push(`${rel}: imports axios directly`)
        }

        const visit = (node: ts.Node) => {
          if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'fetch') {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
            violations.push(`${rel}:${line}: calls global fetch() directly`)
          }
          ts.forEachChild(node, visit)
        }
        visit(sf)
      }

      expect(violations).toEqual([])
    })

    it('forces all src/resolvers/* modules to route HTTP through resolverHttp (preserving proxy & limits)', () => {
      const violations: string[] = []
      const resolverFiles = srcFiles.filter(file => toRepoRel(file).startsWith('src/resolvers/'))

      for (const file of resolverFiles) {
        const rel = toRepoRel(file)
        const sf = parseSource(file)
        for (const specifier of collectRuntimeImports(sf)) {
          if (specifier === '@/services/http' || specifier.endsWith('/services/http')) {
            violations.push(`${rel}: imports ${specifier} directly instead of @/services/resolverHttp`)
          }
        }
      }

      expect(violations).toEqual([])
    })

    it('prevents non-resolver modules (music, light, summary, translate, meme, update) from using resolver proxy', () => {
      const allowExact = new Set([
        'src/services/resolverHttp.ts',
        'src/services/resolverForward.ts',
        'src/services/previewCover.ts',
        'src/services/videoMessage.ts'
      ])
      const entries = srcFiles.map(file => ({
        relPath: toRepoRel(file),
        content: fs.readFileSync(file, 'utf8')
      }))
      expect(findResolverProxyBoundaryViolations(entries, allowExact)).toEqual([])
    })

    it('ensures every src/apps/*.ts command, hook, and task enforces the plugin enabled switch', () => {
      // 定时清理临时文件由 runtime.cleanupEnabled 控制，不随对话命令总开关关闭
      const exemptEntries = new Set(['src/apps/maintenance.ts#tempCleanup'])
      const entries = srcFiles.map(file => ({
        relPath: toRepoRel(file),
        content: fs.readFileSync(file, 'utf8')
      }))
      expect(findUnguardedAppEntryViolations(entries, exemptEntries)).toEqual([])
    })

    it('keeps browser-shared config modules free of Node and node-karin imports', () => {
      const browserShared = [
        path.join(srcRoot, 'shared', 'configRules.ts'),
        path.join(srcRoot, 'types', 'config.ts')
      ]
      const violations: string[] = []

      for (const file of browserShared) {
        const rel = toRepoRel(file)
        const sf = parseSource(file)
        for (const specifier of collectRuntimeImports(sf)) {
          if (specifier.startsWith('node:') || specifier.startsWith('node-karin')) {
            violations.push(`${rel}: runtime-imports ${specifier}`)
          }
        }
      }

      expect(violations).toEqual([])
    })

    it('has zero static runtime circular dependencies across src/', () => {
      const graph = new Map<string, string[]>()
      for (const file of srcFiles) {
        const sf = parseSource(file)
        const deps = collectRuntimeImports(sf)
          .map(specifier => resolveLocalImport(file, specifier))
          .filter((resolved): resolved is string => Boolean(resolved))
        graph.set(file, deps)
      }

      const state = new Map<string, 'visiting' | 'visited'>()
      const stack: string[] = []
      const cycles: string[] = []

      const dfs = (node: string) => {
        state.set(node, 'visiting')
        stack.push(node)
        for (const dep of graph.get(node) ?? []) {
          const depState = state.get(dep)
          if (depState === 'visiting') {
            const idx = stack.indexOf(dep)
            cycles.push([...stack.slice(idx), dep].map(toRepoRel).join(' -> '))
          } else if (!depState) {
            dfs(dep)
          }
        }
        stack.pop()
        state.set(node, 'visited')
      }

      for (const file of srcFiles) {
        if (!state.has(file)) dfs(file)
      }

      expect(cycles).toEqual([])
    })

    it('scans src/ string literals for accidentally hardcoded secrets or credentials', () => {
      const secretPatterns: Array<{ name: string, pattern: RegExp }> = [
        { name: 'Bilibili SESSDATA cookie', pattern: /\bSESSDATA=[A-Za-z0-9%._-]{16,}/ },
        { name: 'Netease MUSIC_U cookie', pattern: /\bMUSIC_U=[A-Za-z0-9]{16,}/ },
        { name: 'OpenAI-style API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}/ },
        { name: 'GitHub PAT', pattern: /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}/ },
        { name: 'Private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
        { name: 'Embedded URL credentials', pattern: /https?:\/\/[^/\s:@{}]+:[^/\s:@{}]+@(?!(?:example|localhost|127\.0\.0\.1))/i }
      ]
      const findings: string[] = []

      for (const file of srcFiles) {
        const rel = toRepoRel(file)
        const sf = parseSource(file)
        const visit = (node: ts.Node) => {
          if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
            const value = node.text
            for (const { name, pattern } of secretPatterns) {
              if (pattern.test(value)) {
                const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
                findings.push(`${rel}:${line} (${name})`)
              }
            }
          }
          ts.forEachChild(node, visit)
        }
        visit(sf)
      }

      expect(findings).toEqual([])
    })
  })

  describe('guardrail self-tests (positive & negative edge cases)', () => {
    it('findResolverProxyBoundaryViolations accepts allowlisted/type-only/comment usages and rejects leaks', () => {
      const allowExact = new Set([
        'src/services/resolverHttp.ts',
        'src/services/resolverForward.ts',
        'src/services/previewCover.ts',
        'src/services/videoMessage.ts'
      ])

      const validEntries = [
        { relPath: 'src/resolvers/bilibili.ts', content: "import { fetchResolverJson } from '@/services/resolverHttp'\nexport const x = fetchResolverJson" },
        { relPath: 'src/services/videoMessage.ts', content: 'export const p = (cfg: any) => cfg.resolver.proxy' },
        { relPath: 'src/music/types.ts', content: "import type { fetchResolverJson } from '@/services/resolverHttp'\nexport type F = typeof fetchResolverJson" },
        { relPath: 'src/config/sensitive.ts', content: "export const paths = ['resolver.proxy'] // Config.resolver.proxy comment" }
      ]
      expect(findResolverProxyBoundaryViolations(validEntries, allowExact)).toEqual([])

      const invalidEntries = [
        { relPath: 'src/music/controller.ts', content: "import { resolveResolverRedirectUrl } from '@/services/resolverHttp'\nexport const go = resolveResolverRedirectUrl" },
        { relPath: 'src/light/service.ts', content: 'export const read = (Config: any) => Config.resolver.proxy' },
        { relPath: 'src/summary/service.ts', content: "export { fetchResolverText } from '../services/resolverHttp'" }
      ]
      const violations = findResolverProxyBoundaryViolations(invalidEntries, allowExact)
      expect(violations).toHaveLength(3)
      expect(violations[0]).toContain('src/music/controller.ts')
      expect(violations[1]).toContain('src/light/service.ts')
      expect(violations[2]).toContain('src/summary/service.ts')
    })

    it('findDefaultConfigYamlDrift accepts reordered keys and rejects drifted values or missing/extra modules', () => {
      expect(findDefaultConfigYamlDrift(
        { app: { b: 2, a: 1 } },
        { app: { a: 1, b: 2 } }
      )).toEqual([])

      const diffs = findDefaultConfigYamlDrift(
        { app: { a: 2 }, extra: {} },
        { app: { a: 1 }, missing: { x: true } }
      )
      expect(diffs).toEqual([
        'app.a: yaml=2 !== ts=1',
        'missing default_config/missing.yaml',
        'unexpected default_config/extra.yaml'
      ])
    })

    it('findDefaultSensitiveSecretLeaks honors valid exemptions/placeholders and rejects real secrets', () => {
      const exemptions = new Set(['music.bilibili.appKey', 'music.bilibili.appSecret'])
      const clean = {
        ai: { apiKey: '' },
        music: { card: { ark: { key: '' } }, bilibili: { appKey: 'public-key', appSecret: 'public-secret' } }
      }
      const cleanYaml = {
        resolver: '# Example: http://user:password@host:port or http://user:password@example.com:7890\nproxy: ""\n'
      }
      expect(findDefaultSensitiveSecretLeaks(
        clean,
        cleanYaml,
        ['ai.apiKey', 'music.card.ark.key', 'music.bilibili.appKey', 'music.bilibili.appSecret'],
        exemptions
      )).toEqual([])

      const dirty = {
        ai: { apiKey: 'sk-live-secret' },
        music: { card: { ark: { key: 'real-ark-key' } }, bilibili: { appKey: 'public-key', appSecret: 'public-secret' } }
      }
      const dirtyYaml = {
        resolver: 'proxy: "http://alice:s3cr3t@10.0.0.9:7890"\ncookies:\n  bilibili: "SESSDATA=abcdef0123456789abcdef"\n'
      }
      const findings = findDefaultSensitiveSecretLeaks(
        dirty,
        dirtyYaml,
        ['ai.apiKey', 'music.card.ark.key', 'music.bilibili.appKey', 'music.bilibili.appSecret'],
        exemptions
      )
      expect(findings).toEqual(expect.arrayContaining([
        'defaultConfig.ai.apiKey: non-empty sensitive default',
        'defaultConfig.music.card.ark.key: non-empty sensitive default',
        'config/default_config/resolver.yaml: matched Bilibili SESSDATA cookie',
        'config/default_config/resolver.yaml: matched Embedded URL credentials'
      ]))
    })

    it('findUnguardedAppEntryViolations accepts guarded/delegated/exempt entries and rejects unguarded registrations', () => {
      const exempt = new Set(['src/apps/maintenance.ts#tempCleanup'])
      const validFiles = [
        {
          relPath: 'src/apps/guarded.ts',
          content: [
            "import karin, { hooks } from 'node-karin'",
            "import { guardHiraHandler, isHiraAppEnabled } from '@/shared/appRuntime'",
            "import { handleDelegated } from '@/demo/controller'",
            'const localHelper = () => { if (!isHiraAppEnabled()) return }',
            'export const cmd1 = karin.command(/^#a$/, guardHiraHandler({}, async () => true))',
            'export const cmd2 = karin.command(/^#b$/, async (_e, next) => { if (!isHiraAppEnabled()) return next?.(); return true })',
            'export const cmd3 = karin.command(/^#c$/, handleDelegated)',
            'export const hook1 = hooks.message.group((_e, next) => { next(); localHelper() })'
          ].join('\n')
        },
        {
          relPath: 'src/demo/controller.ts',
          content: "import { isHiraAppEnabled } from '@/shared/appRuntime'\nexport const handleDelegated = () => { if (!isHiraAppEnabled()) return }"
        },
        {
          relPath: 'src/apps/maintenance.ts',
          content: "import karin from 'node-karin'\nexport const tempCleanup = karin.task('clean', '0 * * * *', () => {})"
        }
      ]
      expect(findUnguardedAppEntryViolations(validFiles, exempt)).toEqual([])

      const invalidFiles = [
        {
          relPath: 'src/apps/leaky.ts',
          content: [
            "import karin, { hooks } from 'node-karin'",
            "import { handleLeaky } from '@/demo/leakyController'",
            'export const cmdInline = karin.command(/^#x$/, async () => true)',
            'export const cmdDelegated = karin.command(/^#y$/, handleLeaky)',
            'export const hookLeaky = hooks.message.group((_e, next) => { next() })',
            "export const taskLeaky = karin.task('t', '0 * * * *', () => {})"
          ].join('\n')
        },
        {
          relPath: 'src/demo/leakyController.ts',
          content: 'export const handleLeaky = async () => true'
        }
      ]
      const violations = findUnguardedAppEntryViolations(invalidFiles, exempt)
      expect(violations).toHaveLength(4)
      expect(violations).toEqual(expect.arrayContaining([
        expect.stringContaining('(cmdInline)'),
        expect.stringContaining('(cmdDelegated)'),
        expect.stringContaining('(hookLeaky)'),
        expect.stringContaining('(taskLeaky)')
      ]))
    })
  })
})
