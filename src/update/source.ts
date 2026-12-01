import fs from 'node:fs'
import path from 'node:path'

import {
  checkGitPluginUpdate,
  checkPkgUpdate,
  exec,
  getLocalCommitHash,
  getRemoteCommitHash
} from 'node-karin'

import { Root } from '@/root'

import { isNpmRegistrySpec, readPackageDependencySpec } from './installSource'

export type NpmUpdateResult = Awaited<ReturnType<typeof checkPkgUpdate>>

export type GitUpdateResult = {
  status: 'yes'
  local: string
  remote: string
  count: number
  data: string
  path: string
  refreshInstall: boolean
  source: 'git'
} | {
  status: 'no'
  local: string
  path: string
  refreshInstall: boolean
  source: 'git'
} | {
  status: 'error'
  error: Error
  source: 'git'
}

export type HiraUpdateResult = NpmUpdateResult | GitUpdateResult

export const isGitUpdate = (
  update: HiraUpdateResult | Extract<NpmUpdateResult, { status: 'yes' | 'no' }>
): update is Extract<GitUpdateResult, { status: 'yes' | 'no' }> => (
  'source' in update && update.source === 'git'
)

const hasGitDir = (dir: string) => fs.existsSync(path.join(dir, '.git'))

export const resolveGitUpdateTarget = (pluginPath = Root.pluginPath, cwd = process.cwd()) => {
  if (hasGitDir(pluginPath)) return { path: pluginPath, refreshInstall: false }

  const spec = readPackageDependencySpec(Root.pluginName, cwd)
  if (spec?.startsWith('file:')) {
    const sourcePath = path.resolve(cwd, spec.slice('file:'.length))
    if (hasGitDir(sourcePath)) return { path: sourcePath, refreshInstall: true }
  }

  return undefined
}

export const resolveUpdateCheckSource = (pluginPath = Root.pluginPath, cwd = process.cwd()) => {
  if (isNpmRegistrySpec(readPackageDependencySpec(Root.pluginName, cwd))) return 'npm' as const
  return resolveGitUpdateTarget(pluginPath, cwd) ? 'git' as const : 'none' as const
}

export const refreshFileInstall = async (): Promise<{ ok: boolean, command: string }> => {
  const cwd = process.cwd()
  const command = fs.existsSync(path.join(cwd, 'pnpm-lock.yaml'))
    ? 'pnpm install --force'
    : 'npm install'
  const result = await exec(command, { cwd })
  const ok = typeof result === 'boolean' ? result : Boolean(result.status)
  return { ok, command }
}

const checkGitUpdate = async (): Promise<GitUpdateResult> => {
  const target = resolveGitUpdateTarget()
  if (!target) {
    return {
      status: 'error',
      error: new Error(`${Root.pluginName} 未发布到 npm，且当前安装目录不是 Git 仓库。请使用 Git 克隆安装，或在宿主项目 package.json 中使用 file: 指向源码仓库。`),
      source: 'git'
    }
  }

  const update = await checkGitPluginUpdate(target.path).catch((error: unknown) => ({
    status: 'error' as const,
    data: error instanceof Error ? error : new Error(String(error))
  }))
  // node-karin 的契约是必定返回对象，但它内部有分支只 clearTimeout 不返回，兜住 undefined。
  if (!update || typeof update !== 'object') {
    return {
      status: 'error',
      error: new Error(`${Root.pluginName} 的 Git 更新检查没有返回结果，请手动在 ${target.path} 执行 git fetch 排查。`),
      source: 'git'
    }
  }
  if (update.status === 'error') {
    return {
      status: 'error',
      error: update.data instanceof Error ? update.data : new Error(String(update.data)),
      source: 'git'
    }
  }

  const local = await getLocalCommitHash(target.path, { short: true }).catch(() => Root.pluginVersion)
  if (update.status === 'no') {
    return { status: 'no', local, path: target.path, refreshInstall: target.refreshInstall, source: 'git' }
  }

  const remote = await getRemoteCommitHash(target.path, { short: true }).catch(() => `origin +${update.count}`)
  return {
    status: 'yes',
    local,
    remote,
    count: update.count,
    data: update.data,
    path: target.path,
    refreshInstall: target.refreshInstall,
    source: 'git'
  }
}

export const checkAvailableUpdate = async (): Promise<HiraUpdateResult> => {
  const source = resolveUpdateCheckSource()
  if (source === 'npm') return checkPkgUpdate(Root.pluginName, { compare: 'semver' })
  if (source === 'git') return checkGitUpdate()

  return {
    status: 'error',
    error: new Error(`${Root.pluginName} 未声明为 npm 依赖，安装目录也不是 Git 仓库，无法检查更新。请使用 Git 克隆安装，或在宿主项目 package.json 中使用 file: 指向源码仓库。`),
    source: 'git'
  }
}
