import karin, { hooks } from 'node-karin'

import { createConfiguredCommandRegExp, guardHiraHandler } from '@/shared/appRuntime'
import { checkAndNotifyUpdate, handleHiraUpdate, handleHiraUpdateReply } from '@/update/service'
import { resolveGitUpdateTarget, resolveUpdateCheckSource } from '@/update/source'
import { UPDATE_LAST_CHECK_KEY, UPDATE_LOCK_KEY, UPDATE_MSGID_KEY } from '@/update/state'

export {
  UPDATE_LAST_CHECK_KEY,
  UPDATE_LOCK_KEY,
  UPDATE_MSGID_KEY,
  checkAndNotifyUpdate,
  handleHiraUpdate,
  handleHiraUpdateReply,
  resolveGitUpdateTarget,
  resolveUpdateCheckSource
}

export const updateReg = createConfiguredCommandRegExp('#Hira更新', ['hira\\s*更新', 'hi\\s*更新'])

export const hiraUpdateHook = hooks.message.friend(handleHiraUpdateReply, { priority: 100 })
export const hiraUpdateGroupHook = hooks.message.group(handleHiraUpdateReply, { priority: 100 })

export const hiraUpdateCommand = karin.command(updateReg, guardHiraHandler({
  permission: 'master'
}, async (e) => {
  await handleHiraUpdate(e)
  return true
}), {
  name: 'Hira-更新'
})

export const update = karin.task('hira-更新检测', '0 * * * *', () => checkAndNotifyUpdate({ scheduled: true }), {
  name: 'hira-更新检测',
  log: false
})
