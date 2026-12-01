import type { Message } from 'node-karin'

import { Config } from '@/config'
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
export const isGroupModuleEnabled = (e: Message, moduleId: string) => {
  if (!isGroupMessage(e)) return true
  const groupId = groupIdOf(e)
  if (!groupId) return true
  return isModuleEnabled(e.selfId, groupId, moduleId)
}
