import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

import { getConfigPathValue } from '@/shared/configRules'

export type SourceEntry = {
  relPath: string
  content: string
}

export type PackageManifest = {
  main?: string
  types?: string
  files?: string[]
  engines?: { node?: string }
  karin?: {
    web?: string
    apps?: string[]
    'ts-apps'?: string[]
  }
}

export const collectRuntimeImports = (sourceFile: ts.SourceFile): string[] => {
  const specifiers: string[] = []
  for (const statement of sourceFile.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      const clause = statement.importClause
      if (clause?.isTypeOnly) continue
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

const isResolverHttpSpecifier = (specifier: string) => (
  specifier === '@/services/resolverHttp'
  || /(?:^|\/)resolverHttp(?:\.ts|\.js)?$/.test(specifier)
)

const isResolverProxyPropertyAccess = (node: ts.Node): boolean => (
  ts.isPropertyAccessExpression(node)
  && node.name.text === 'proxy'
  && ts.isPropertyAccessExpression(node.expression)
  && node.expression.name.text === 'resolver'
)

/**
 * 校验 resolver 代理边界：非解析域模块不得引入 resolverHttp 或读取 *.resolver.proxy。
 */
export const findResolverProxyBoundaryViolations = (
  files: readonly SourceEntry[],
  allowExact: ReadonlySet<string>,
  allowPrefixes: readonly string[] = ['src/resolvers/']
): string[] => {
  const violations: string[] = []

  for (const { relPath, content } of files) {
    const normalized = relPath.replace(/\\/g, '/')
    if (allowExact.has(normalized) || allowPrefixes.some(prefix => normalized.startsWith(prefix))) {
      continue
    }

    const sf = ts.createSourceFile(normalized, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    for (const specifier of collectRuntimeImports(sf)) {
      if (isResolverHttpSpecifier(specifier)) {
        violations.push(`${normalized}: runtime-imports ${specifier} outside resolver proxy allowlist`)
      }
    }

    const visit = (node: ts.Node) => {
      if (isResolverProxyPropertyAccess(node)) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
        violations.push(`${normalized}:${line}: reads resolver.proxy outside resolver proxy allowlist`)
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  return violations
}

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key])
    }
    return sorted
  }
  return value
}

const diffValues = (actual: unknown, expected: unknown, dotPath: string, diffs: string[]) => {
  if (JSON.stringify(canonicalize(actual)) === JSON.stringify(canonicalize(expected))) return
  if (
    actual && expected
    && typeof actual === 'object' && typeof expected === 'object'
    && !Array.isArray(actual) && !Array.isArray(expected)
  ) {
    const keys = new Set([
      ...Object.keys(actual as Record<string, unknown>),
      ...Object.keys(expected as Record<string, unknown>)
    ])
    for (const key of [...keys].sort()) {
      diffValues(
        (actual as Record<string, unknown>)[key],
        (expected as Record<string, unknown>)[key],
        `${dotPath}.${key}`,
        diffs
      )
    }
    return
  }
  diffs.push(`${dotPath}: yaml=${JSON.stringify(actual)} !== ts=${JSON.stringify(expected)}`)
}

/**
 * 校验 config/default_config/*.yaml 内容与 defaultConfig 深度一致。
 */
export const findDefaultConfigYamlDrift = (
  yamlByModule: Record<string, unknown>,
  expectedConfig: Record<string, unknown>
): string[] => {
  const diffs: string[] = []
  const expectedKeys = Object.keys(expectedConfig).sort()
  const actualKeys = Object.keys(yamlByModule).sort()

  for (const key of expectedKeys) {
    if (!(key in yamlByModule)) {
      diffs.push(`missing default_config/${key}.yaml`)
      continue
    }
    diffValues(yamlByModule[key], expectedConfig[key], key, diffs)
  }
  for (const key of actualKeys) {
    if (!(key in expectedConfig)) diffs.push(`unexpected default_config/${key}.yaml`)
  }
  return diffs
}

const yamlSecretPatterns: Array<{ name: string, pattern: RegExp }> = [
  { name: 'Bilibili SESSDATA cookie', pattern: /\bSESSDATA=[A-Za-z0-9%._-]{16,}/ },
  { name: 'Netease MUSIC_U cookie', pattern: /\bMUSIC_U=[A-Za-z0-9]{16,}/ },
  { name: 'OpenAI-style API key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{24,}/ },
  { name: 'GitHub PAT', pattern: /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}/ },
  { name: 'Private key block', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Embedded URL credentials', pattern: /https?:\/\/[^/\s:@{}]+:[^/\s:@{}]+@(?!(?:example(?:\.com|\.test)?|localhost|127\.0\.0\.1|host(?::\d+)?)\b)/i }
]

/**
 * 校验默认配置与默认 YAML 中不包含非豁免的敏感凭据。
 */
export const findDefaultSensitiveSecretLeaks = (
  config: Record<string, unknown>,
  yamlRawByModule: Record<string, string>,
  paths: readonly string[],
  exemptions: ReadonlySet<string>
): string[] => {
  const findings: string[] = []

  for (const dotPath of paths) {
    if (exemptions.has(dotPath)) continue
    const value = getConfigPathValue(config, dotPath)
    if (typeof value === 'string' && value.trim() !== '') {
      findings.push(`defaultConfig.${dotPath}: non-empty sensitive default`)
    }
  }

  for (const [moduleName, raw] of Object.entries(yamlRawByModule)) {
    for (const { name, pattern } of yamlSecretPatterns) {
      if (pattern.test(raw)) {
        findings.push(`config/default_config/${moduleName}.yaml: matched ${name}`)
      }
    }
  }

  return findings
}

const nodeEngineRangePattern = /^(?:>=|>|=|\^|~)?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\s+\|\|\s+(?:>=|>|=|\^|~)?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)*$/

/**
 * 校验 package.json 声明的入口、构建产物、发布清单与 engines.node 约束一致。
 */
export const findPackageEntrypointViolations = (repoRoot: string, pkg: PackageManifest): string[] => {
  const violations: string[] = []
  const mustExist = [
    pkg.main && { label: 'main', rel: pkg.main },
    pkg.types && { label: 'types', rel: pkg.types },
    pkg.karin?.web && { label: 'karin.web', rel: pkg.karin.web },
    { label: 'web index', rel: 'resources/web/index.html' }
  ].filter((entry): entry is { label: string, rel: string } => Boolean(entry))

  for (const { label, rel } of mustExist) {
    const full = path.join(repoRoot, rel)
    if (!fs.existsSync(full)) violations.push(`missing ${label}: ${rel}`)
  }

  for (const declared of pkg.files ?? []) {
    const full = path.join(repoRoot, declared)
    if (!fs.existsSync(full)) violations.push(`missing package.json files entry: ${declared}`)
  }

  const tsAppsDir = path.join(repoRoot, pkg.karin?.['ts-apps']?.[0] ?? 'src/apps')
  const jsAppsDir = path.join(repoRoot, pkg.karin?.apps?.[0] ?? 'lib/apps')
  if (fs.existsSync(tsAppsDir)) {
    const srcApps = fs.readdirSync(tsAppsDir)
      .filter(name => name.endsWith('.ts') && !name.endsWith('.d.ts'))
      .sort()
    for (const name of srcApps) {
      const stem = name.slice(0, -3)
      const builtJs = path.join(jsAppsDir, `${stem}.js`)
      const builtDts = path.join(jsAppsDir, `${stem}.d.ts`)
      if (!fs.existsSync(builtJs)) violations.push(`missing built app entry: lib/apps/${stem}.js`)
      if (!fs.existsSync(builtDts)) violations.push(`missing built app types: lib/apps/${stem}.d.ts`)
    }
  }

  const nodeEngine = pkg.engines?.node?.trim()
  if (!nodeEngine || !nodeEngineRangePattern.test(nodeEngine)) {
    violations.push(`invalid engines.node constraint: ${String(pkg.engines?.node)}`)
  }

  return violations
}
