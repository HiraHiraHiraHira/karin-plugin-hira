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

const resolveVirtualImport = (
  fromRelPath: string,
  specifier: string,
  sourcesByPath: ReadonlyMap<string, ts.SourceFile>
): string | undefined => {
  let candidateBase: string
  if (specifier.startsWith('@/')) {
    candidateBase = `src/${specifier.slice(2)}`
  } else if (specifier.startsWith('.')) {
    candidateBase = path.posix.normalize(path.posix.join(path.posix.dirname(fromRelPath), specifier))
  } else {
    return undefined
  }

  for (const candidate of [`${candidateBase}.ts`, `${candidateBase}/index.ts`, candidateBase]) {
    if (sourcesByPath.has(candidate)) return candidate
  }
  return undefined
}

const collectNamedImports = (sf: ts.SourceFile): Map<string, { specifier: string, importedName: string }> => {
  const result = new Map<string, { specifier: string, importedName: string }>()
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
    const clause = stmt.importClause
    if (!clause || clause.isTypeOnly || !clause.namedBindings || !ts.isNamedImports(clause.namedBindings)) continue
    for (const element of clause.namedBindings.elements) {
      if (element.isTypeOnly) continue
      result.set(element.name.text, {
        specifier: stmt.moduleSpecifier.text,
        importedName: element.propertyName?.text ?? element.name.text
      })
    }
  }
  return result
}

const findTopLevelDeclNode = (sf: ts.SourceFile, name: string): ts.Node | undefined => {
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) return stmt
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer) {
          return decl.initializer
        }
      }
    }
  }
  return undefined
}

const resolveRegisteredHandlerArg = (call: ts.CallExpression): ts.Expression | undefined => {
  const expr = call.expression
  if (!ts.isPropertyAccessExpression(expr)) return undefined
  if (ts.isIdentifier(expr.expression) && expr.expression.text === 'karin') {
    if (expr.name.text === 'command') return call.arguments[1]
    if (expr.name.text === 'task') return call.arguments[2]
    return undefined
  }
  if (
    ts.isPropertyAccessExpression(expr.expression)
    && ts.isIdentifier(expr.expression.expression)
    && expr.expression.expression.text === 'hooks'
    && expr.expression.name.text === 'message'
  ) {
    return call.arguments[0]
  }
  return undefined
}

const findEnclosingExportName = (node: ts.Node): string | undefined => {
  let cursor: ts.Node | undefined = node.parent
  while (cursor) {
    if (ts.isVariableDeclaration(cursor) && ts.isIdentifier(cursor.name)) {
      return cursor.name.text
    }
    cursor = cursor.parent
  }
  return undefined
}

/**
 * 校验 `src/apps/*.ts` 注册的命令、消息钩子与定时任务均经过插件总开关守卫
 * （`guardHiraHandler` 或调用 `isHiraAppEnabled`，支持同文件 helper 与跨文件 controller 委托）。
 */
export const findUnguardedAppEntryViolations = (
  files: readonly SourceEntry[],
  exemptEntries: ReadonlySet<string> = new Set()
): string[] => {
  const sourcesByPath = new Map<string, ts.SourceFile>()
  const importsByPath = new Map<string, Map<string, { specifier: string, importedName: string }>>()

  for (const { relPath, content } of files) {
    const normalized = relPath.replace(/\\/g, '/')
    const sf = ts.createSourceFile(normalized, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    sourcesByPath.set(normalized, sf)
    importsByPath.set(normalized, collectNamedImports(sf))
  }

  const resolvesToAppGuard = (
    relPath: string,
    node: ts.Node,
    visited: Set<string>
  ): boolean => {
    const sf = sourcesByPath.get(relPath)
    if (!sf) return false

    const resolveSymbol = (symbolName: string): boolean => {
      const visitKey = `${relPath}#${symbolName}`
      if (visited.has(visitKey)) return false
      visited.add(visitKey)

      const localNode = findTopLevelDeclNode(sf, symbolName)
      if (localNode) return resolvesToAppGuard(relPath, localNode, visited)

      const imported = importsByPath.get(relPath)?.get(symbolName)
      if (!imported) return false
      const targetPath = resolveVirtualImport(relPath, imported.specifier, sourcesByPath)
      if (!targetPath) return false
      const targetSf = sourcesByPath.get(targetPath)
      if (!targetSf) return false
      const targetNode = findTopLevelDeclNode(targetSf, imported.importedName)
      if (!targetNode) return false
      return resolvesToAppGuard(targetPath, targetNode, visited)
    }

    if (ts.isIdentifier(node)) {
      return resolveSymbol(node.text)
    }

    let found = false
    const visit = (current: ts.Node) => {
      if (found) return
      if (ts.isCallExpression(current) && ts.isIdentifier(current.expression)) {
        const callee = current.expression.text
        if (callee === 'guardHiraHandler' || callee === 'isHiraAppEnabled') {
          found = true
          return
        }
        if (resolveSymbol(callee)) {
          found = true
          return
        }
      }
      ts.forEachChild(current, visit)
    }
    visit(node)
    return found
  }

  const violations: string[] = []
  for (const [relPath, sf] of sourcesByPath) {
    if (!relPath.startsWith('src/apps/')) continue

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const handlerArg = resolveRegisteredHandlerArg(node)
        if (handlerArg) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1
          const exportName = findEnclosingExportName(node) ?? `line:${line}`
          const entryKey = `${relPath}#${exportName}`
          if (!exemptEntries.has(entryKey) && !resolvesToAppGuard(relPath, handlerArg, new Set())) {
            violations.push(`${relPath}:${line} (${exportName}): missing isHiraAppEnabled() / guardHiraHandler() guard`)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
  }

  return violations
}
