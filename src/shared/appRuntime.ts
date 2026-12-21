import type { Message } from 'node-karin'

import { Config } from '@/config'
import type { SwitchModuleId } from '@/switches/modules'
import { isModuleEnabled } from '@/switches/store'

export const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))

const configuredCommandToPattern = (command: string) => {
  const normalized = command.trim().replace(/^#/, '')
  if (!normalized) return undefined
  return escapeRegExp(normalized).replace(/\\ /g, '\\s*')
}

export const createConfiguredCommandRegExp = (command: string, aliases: string[]) => {
  const patterns = [
    configuredCommandToPattern(command),
    ...aliases
  ].filter(Boolean)

  return new RegExp(`^#?(?:${patterns.join('|')})$`, 'i')
}

export const isHiraAppEnabled = () => Config.app.enabled

export const isGroupMessage = (e: Message) => Boolean((e as Message & { isGroup?: boolean }).isGroup)

export const groupIdOf = (e: Message) => {
  const ctx = e as Message & { groupId?: string, contact?: { peer?: string } }
  return ctx.groupId ?? ctx.contact?.peer ?? ''
}

export const isAdminOrMaster = (e: Message) => {
  const ctx = e as Message & { isMaster?: boolean, isAdmin?: boolean, sender?: { role?: string } }
  const role = ctx.sender?.role
  return Boolean(ctx.isMaster || ctx.isAdmin || role === 'owner' || role === 'admin')
}

/**
 * 群级功能开关：私聊/频道没有群号，直接按开启处理；
 * 群聊按 `data/group-switches.json` 里该群的记录判断（含上位模块连带关闭）。
 */
export const isGroupModuleEnabled = (e: Message, moduleId: SwitchModuleId) => {
  if (!isGroupMessage(e)) return true
  const groupId = groupIdOf(e)
  if (!groupId) return true
  return isModuleEnabled(e.selfId, groupId, moduleId)
}

export type HiraGuardOptions = {
  /** 功能级配置开关（如 `() => Config.translate.enabled`） */
  enabled?: () => boolean
  /** 群级功能开关模块 id（如 `'translate'` / `'summary'`）；细粒度子模块可在 handler 内自行再判 */
  module?: SwitchModuleId
  /** 权限门禁：`'admin'`（群管/群主/主人）或 `'master'`（仅主人） */
  permission?: 'admin' | 'master'
  /** 权限不足时的自定义处理（如回复提示并返回 true）；未提供则静默放行 `next?.()` */
  onDenied?: (e: Message, next?: () => unknown) => Promise<unknown> | unknown
}

/**
 * 命令入口统一守卫原语：集中收敛插件总开关、功能开关、群级模块开关和权限判断，
 * 避免每个 `src/apps/*.ts` 重复手写前置 `if (...) return next?.()` 漏判。
 */
export const guardHiraHandler = (
  options: HiraGuardOptions,
  handler: (e: Message, next?: () => unknown) => Promise<unknown> | unknown
) => async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  if (options.enabled && !options.enabled()) return next?.()
  if (options.module && !isGroupModuleEnabled(e, options.module)) return next?.()

  if (options.permission === 'master' && !e.isMaster) {
    return options.onDenied ? options.onDenied(e, next) : next?.()
  }
  if (options.permission === 'admin' && !isAdminOrMaster(e)) {
    return options.onDenied ? options.onDenied(e, next) : next?.()
  }

  return handler(e, next)
}
