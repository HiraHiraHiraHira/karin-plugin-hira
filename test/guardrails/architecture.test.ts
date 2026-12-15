import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'
import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { validateHiraConfig } from '@/config/validation'
import { matchResolver, PLATFORM_DOMAINS } from '@/resolvers/matcher'
import type { ResolverPlatform } from '@/resolvers/types'
import {
  configEnumRules,
  configNumberRules,
  configUrlRules,
  getConfigPathValue
} from '@/shared/configRules'
import { moduleById, switchModules } from '@/switches/modules'
import type { HiraConfig } from '@/types/config'

import { validateConfig as validateWebConfig } from '../../web/src/components/common/config-panel/validation'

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

const collectRuntimeImports = (sourceFile: ts.SourceFile): string[] => {
  const specifiers: string[] = []
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause
      if (clause?.isTypeOnly) continue
      // `import { type Foo } from '...'` — skip if every named specifier is type-only.
      if (
        clause
        && !clause.name
        && clause.namedBindings
        && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.length > 0
        && clause.namedBindings.elements.every(el => el.isTypeOnly)
      ) {
        continue
      }
      specifiers.push(statement.moduleSpecifier.text)
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
      if (statement.isTypeOnly) continue
      if (
        statement.exportClause
        && ts.isNamedExports(statement.exportClause)
        && statement.exportClause.elements.length > 0
        && statement.exportClause.elements.every(el => el.isTypeOnly)
      ) {
        continue
      }
      specifiers.push(statement.moduleSpecifier.text)
    }
  }
  return specifiers
}

describe('architecture & verification guardrails', () => {
  describe('config single source of truth & backend/web parity', () => {
    it('keeps default_config/*.yaml file set aligned with defaultConfig keys', () => {
      const yamlDir = path.join(repoRoot, 'config', 'default_config')
      const yamlNames = fs.readdirSync(yamlDir)
        .filter(name => name.endsWith('.yaml'))
        .map(name => name.replace(/\.yaml$/, ''))
        .sort()
      const configNames = Object.keys(defaultConfig).sort()
      expect(yamlNames).toEqual(configNames)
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
        let parentId = mod.parent
        while (parentId) {
          expect(moduleById.has(parentId), `unknown parent "${parentId}" on ${mod.id}`).toBe(true)
          expect(visited.has(parentId), `cycle detected in switch parent chain starting at ${mod.id}`).toBe(false)
          visited.add(parentId)
          parentId = moduleById.get(parentId)?.parent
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
})
