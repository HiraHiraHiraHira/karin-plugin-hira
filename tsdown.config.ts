import ts from 'typescript'
import { defineConfig } from 'tsdown'

const numberedNamespacePattern = /^([A-Za-z_$][A-Za-z0-9_$]*?)(\d+)$/

/**
 * 归一化 rolldown-plugin-dts 并发构建时为 `import * as <name><N>` 生成的非确定性编号后缀，
 * 确保 `lib/**\/*.d.ts` 在任意 CPU/线程调度顺序下字节级一致。
 */
export const normalizeDtsNamespaceAliases = (code: string): string => {
  const sf = ts.createSourceFile('chunk.d.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const usedNames = new Set<string>()
  const collectNames = (node: ts.Node) => {
    if (ts.isIdentifier(node)) usedNames.add(node.text)
    ts.forEachChild(node, collectNames)
  }
  collectNames(sf)

  const renames = new Map<string, string>()
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt)) continue
    const namedBindings = stmt.importClause?.namedBindings
    if (!namedBindings || !ts.isNamespaceImport(namedBindings)) continue
    const currentName = namedBindings.name.text
    const match = currentName.match(numberedNamespacePattern)
    if (!match) continue

    const base = match[1]
    let nextName = base
    if (usedNames.has(nextName) && nextName !== currentName) {
      let suffix = 1
      while (usedNames.has(`${base}_${suffix}`)) suffix += 1
      nextName = `${base}_${suffix}`
    }
    if (nextName !== currentName) {
      renames.set(currentName, nextName)
      usedNames.add(nextName)
    }
  }

  let output = code
  if (renames.size > 0) {
    const edits: Array<{ start: number, end: number, replacement: string }> = []
    const visit = (node: ts.Node) => {
      if (ts.isIdentifier(node)) {
        const replacement = renames.get(node.text)
        if (replacement) {
          const parent = node.parent
          const isPropertyMemberName =
            (ts.isPropertyAccessExpression(parent) && parent.name === node)
            || (ts.isQualifiedName(parent) && parent.right === node)
            || ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent)) && parent.name === node)
          if (!isPropertyMemberName) {
            edits.push({ start: node.getStart(sf), end: node.getEnd(), replacement })
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(sf)
    edits.sort((left, right) => right.start - left.start)
    for (const edit of edits) {
      output = `${output.slice(0, edit.start)}${edit.replacement}${output.slice(edit.end)}`
    }
  }

  return output.replace(/^[ \t]*\/\/# sourceMappingURL=[^\r\n]+\.d\.ts\.map[ \t]*\r?\n?/gm, '')
}

const deterministicDtsPlugin = () => ({
  name: 'hira-deterministic-dts',
  generateBundle(_options: unknown, bundle: Record<string, { type: string, fileName: string, code?: string }>) {
    for (const chunk of Object.values(bundle)) {
      if (chunk.type === 'chunk' && chunk.fileName.endsWith('.d.ts') && typeof chunk.code === 'string') {
        chunk.code = normalizeDtsNamespaceAliases(chunk.code)
      }
    }
  }
})

export default defineConfig({
  entry: ['src/index.ts', 'src/apps/*.ts', 'src/web.config.ts'],
  sourcemap: true,
  dts: {
    sourcemap: false
  },
  clean: true,
  format: ['esm'],
  hash: false,
  target: 'node20',
  outDir: 'lib',
  external: ['node-karin'],
  plugins: [deterministicDtsPlugin()],
  // tsdown 0.12.9 still emits these Rolldown transform options at the input root.
  // Normalize them before Rolldown 1.1 validates the input schema.
  inputOptions: (options) => {
    const legacyOptions = options as typeof options & {
      define?: Record<string, string>
      inject?: Record<string, string | [string, string]>
    }
    const define = legacyOptions.define
    const inject = legacyOptions.inject

    delete legacyOptions.define
    delete legacyOptions.inject
    legacyOptions.transform = {
      ...legacyOptions.transform,
      define,
      inject
    }

    return legacyOptions
  }
})
