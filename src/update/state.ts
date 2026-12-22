import { db, logger } from 'node-karin'

import { Root } from '@/root'
import { isSemverGreater } from '@/runtime/semver'
import { errorMessage } from '@/shared/appRuntime'

import { isGitUpdate, type HiraUpdateResult } from './source'

export const UPDATE_LOCK_KEY = 'hira:update:lock'
export const UPDATE_MSGID_KEY = 'hira:update:msgId'
export const UPDATE_LAST_CHECK_KEY = 'hira:update:lastCheckAt'

export const clearUpdateNoticeState = async () => {
  try {
    await db.del(UPDATE_MSGID_KEY)
    await db.del(UPDATE_LOCK_KEY)
  } catch (error) {
    logger.warn(`[Hira-更新] 清理更新通知状态失败：${errorMessage(error)}`)
  }
}

export const shouldNotifyForLockedVersion = async (update: Extract<HiraUpdateResult, { status: 'yes' }>) => {
  try {
    const lockedVersion = await db.get(UPDATE_LOCK_KEY)
    if (typeof lockedVersion !== 'string' || lockedVersion.length === 0) return true

    // Git 模式以远程短 commit hash 去重：同一 commit 已推过则不再重复刷屏，出现新 commit 再推。
    if (isGitUpdate(update)) {
      return lockedVersion !== update.remote
    }

    if (!isSemverGreater(lockedVersion, Root.pluginVersion)) {
      await db.del(UPDATE_LOCK_KEY)
      return true
    }

    return isSemverGreater(update.remote, lockedVersion)
  } catch (error) {
    logger.warn(`[Hira-更新] 读取去重锁失败，将允许本次提醒：${errorMessage(error)}`)
    return true
  }
}

export const lockNotifiedVersion = async (remoteVersion: string) => {
  try {
    await db.set(UPDATE_LOCK_KEY, remoteVersion)
  } catch (error) {
    logger.warn(`[Hira-更新] 写入去重锁失败：${errorMessage(error)}`)
  }
}

const MAX_STORED_NOTICE_MSG_IDS = 30

export const storeUpdateNoticeMessageId = async (messageId: string) => {
  await storeUpdateNoticeMessageIds([messageId])
}

export const storeUpdateNoticeMessageIds = async (messageIds: readonly unknown[]) => {
  try {
    const unique = Array.from(
      new Set(
        messageIds
          .map(id => (typeof id === 'string' || typeof id === 'number') ? String(id).trim() : '')
          .filter(Boolean)
      )
    ).slice(0, MAX_STORED_NOTICE_MSG_IDS)
    if (unique.length === 0) return
    // 单条时沿用纯字符串存储保持兼容，多条（多主人/群通知）序列化为 JSON 数组
    await db.set(UPDATE_MSGID_KEY, unique.length === 1 ? unique[0] : JSON.stringify(unique))
  } catch (error) {
    logger.warn(`[Hira-更新] 记录通知消息 ID 失败：${errorMessage(error)}`)
  }
}

export const readUpdateNoticeMessageIds = async (): Promise<string[]> => {
  try {
    const raw = await db.get(UPDATE_MSGID_KEY)
    if (typeof raw !== 'string' || !raw) return []
    const trimmed = raw.trim()
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        if (Array.isArray(parsed)) {
          return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
        }
      } catch {
        // 非合法 JSON 时退回按单个 ID 匹配
      }
    }
    return [trimmed]
  } catch (error) {
    logger.warn(`[Hira-更新] 读取通知消息 ID 失败：${errorMessage(error)}`)
    return []
  }
}

export const readUpdateNoticeMessageId = async (): Promise<string | undefined> => {
  const ids = await readUpdateNoticeMessageIds()
  return ids[0]
}

export const isScheduledCheckDue = async (intervalHours: number) => {
  const intervalMs = Math.max(1, intervalHours) * 3600_000
  try {
    const raw = await db.get(UPDATE_LAST_CHECK_KEY)
    const last = typeof raw === 'number' ? raw : Number(raw)
    if (Number.isFinite(last) && last > 0 && Date.now() - last < intervalMs) {
      return false
    }
  } catch (error) {
    logger.debug(`[Hira-更新] 读取上次检查时间失败：${errorMessage(error)}`)
  }
  return true
}

export const recordLastCheckAt = async () => {
  try {
    await db.set(UPDATE_LAST_CHECK_KEY, String(Date.now()))
  } catch (error) {
    logger.warn(`[Hira-更新] 记录上次检查时间失败：${errorMessage(error)}`)
  }
}
