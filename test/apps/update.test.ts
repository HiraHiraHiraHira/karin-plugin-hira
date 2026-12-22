import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import type { Message } from 'node-karin'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { Root } from '@/root'
import { clearCardRenderCache } from '@/services/cardRender'

const karinMocks = vi.hoisted(() => {
  const command = vi.fn((_reg, handler, options) => ({ handler, options }))
  const task = vi.fn((_title, _cron, handler, options) => ({ handler, options }))
  const friendHook = vi.fn((handler, options) => ({ handler, options }))

  return {
    checkPkgUpdate: vi.fn(),
    checkGitPluginUpdate: vi.fn(),
    getLocalCommitHash: vi.fn(),
    getRemoteCommitHash: vi.fn(),
    updatePkg: vi.fn(),
    updateGitPlugin: vi.fn(),
    exec: vi.fn(),
    restart: vi.fn(),
    dbGet: vi.fn(),
    dbSet: vi.fn(),
    dbDel: vi.fn(),
    master: vi.fn(),
    getAllBotList: vi.fn(),
    sendMaster: vi.fn(),
    sendMsg: vi.fn(),
    contactGroup: vi.fn((peer: string) => ({ scene: 'group', peer })),
    render: vi.fn(async () => Buffer.from('update-card').toString('base64')),
    command,
    task,
    friendHook
  }
})

vi.mock('node-karin', async importOriginal => {
  const actual = await importOriginal<typeof import('node-karin')>()
  const mockedKarin = {
    ...actual.default,
    command: karinMocks.command,
    task: karinMocks.task,
    getAllBotList: karinMocks.getAllBotList,
    sendMaster: karinMocks.sendMaster,
    sendMsg: karinMocks.sendMsg,
    contactGroup: karinMocks.contactGroup
  }

  return {
    ...actual,
    default: mockedKarin,
    karin: mockedKarin,
    checkPkgUpdate: karinMocks.checkPkgUpdate,
    checkGitPluginUpdate: karinMocks.checkGitPluginUpdate,
    getLocalCommitHash: karinMocks.getLocalCommitHash,
    getRemoteCommitHash: karinMocks.getRemoteCommitHash,
    updatePkg: karinMocks.updatePkg,
    updateGitPlugin: karinMocks.updateGitPlugin,
    exec: karinMocks.exec,
    restart: karinMocks.restart,
    config: {
      ...actual.config,
      master: karinMocks.master
    },
    render: {
      ...actual.render,
      render: karinMocks.render
    },
    db: {
      ...actual.db,
      get: karinMocks.dbGet,
      set: karinMocks.dbSet,
      del: karinMocks.dbDel
    },
    hooks: {
      ...actual.hooks,
      message: {
        ...actual.hooks.message,
        friend: karinMocks.friendHook
      }
    }
  }
})

const importUpdate = async () => {
  vi.resetModules()
  return import('@/apps/update')
}

const createMessage = () => {
  const reply = vi.fn(async () => ({ messageId: 'reply-1' }))
  return {
    reply,
    selfId: 'bot-1',
    msg: '#Hira更新',
    isMaster: true,
    contact: { scene: 'friend', peer: 'owner-1' },
    replyId: ''
  } as unknown as Message & { reply: typeof reply, msg: string, replyId: string, isMaster: boolean }
}

const readFirstRenderedHtml = () => {
  const firstCall = karinMocks.render.mock.calls[0] as unknown as [{ file?: unknown }] | undefined
  const file = firstCall?.[0]?.file
  expect(file).toEqual(expect.any(String))
  return fs.readFileSync(String(file), 'utf-8')
}

vi.mock('@/update/installSource', async importOriginal => ({
  ...await importOriginal<typeof import('@/update/installSource')>(),
  isNpmRegistrySpec: (spec: string | undefined) => spec === '^0.1.0'
}))

const npmSpec = { dependencies: { 'karin-plugin-hira': '^0.1.0' } }

const useInstallSource = (pkg: object | undefined) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-update-cwd-'))
  if (pkg) fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify(pkg))
  vi.spyOn(process, 'cwd').mockReturnValue(tmp)
  return tmp
}

describe('update command', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearCardRenderCache()
    karinMocks.master.mockReturnValue(['owner-1'])
    karinMocks.getAllBotList.mockReturnValue([])
    karinMocks.dbGet.mockResolvedValue(undefined)
    karinMocks.dbSet.mockResolvedValue(undefined)
    karinMocks.dbDel.mockResolvedValue(undefined)
    karinMocks.getLocalCommitHash.mockResolvedValue('local123')
    karinMocks.getRemoteCommitHash.mockResolvedValue('remote456')
    karinMocks.exec.mockResolvedValue({ status: true, error: null, stdout: '', stderr: '' })
    defaultConfig.app.enabled = true
    defaultConfig.app.updateNotify.enabled = true
    defaultConfig.app.updateNotify.notifyMasters = true
    defaultConfig.app.updateNotify.groupIds = ''
    defaultConfig.app.updateNotify.intervalHours = 6
    useInstallSource(npmSpec)
  })

  it('accepts Hira update aliases', async () => {
    const { updateReg } = await importUpdate()

    expect(updateReg.test('#Hira更新')).toBe(true)
    expect(updateReg.test('hira更新')).toBe(true)
    expect(updateReg.test('#hi更新')).toBe(true)
    expect(updateReg.test('#kkk更新')).toBe(false)
  })

  it('silently passes non-master update commands to the next handler', async () => {
    const e = createMessage() as unknown as Message & { isMaster: boolean }
    e.isMaster = false
    const next = vi.fn()
    const { hiraUpdateCommand } = await importUpdate()
    const command = hiraUpdateCommand as unknown as {
      handler: (e: Message, next: () => unknown) => Promise<unknown>
      options: Record<string, unknown>
    }

    await command.handler(e, next)

    expect(command.options.perm).toBeUndefined()
    expect(next).toHaveBeenCalledTimes(1)
    expect(karinMocks.checkPkgUpdate).not.toHaveBeenCalled()
    expect(e.reply).not.toHaveBeenCalled()
  })

  it('resolves the git update target from a file dependency install', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-update-'))
    const appDir = path.join(tmp, 'karin-app')
    const sourceDir = path.join(tmp, 'karin-plugin-hira')
    const storeDir = path.join(appDir, 'node_modules', 'karin-plugin-hira')
    fs.mkdirSync(path.join(sourceDir, '.git'), { recursive: true })
    fs.mkdirSync(storeDir, { recursive: true })
    fs.mkdirSync(appDir, { recursive: true })
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
      dependencies: {
        'karin-plugin-hira': 'file:../karin-plugin-hira'
      }
    }))
    const { resolveGitUpdateTarget } = await importUpdate()

    expect(resolveGitUpdateTarget(storeDir, appDir)).toEqual({
      path: sourceDir,
      refreshInstall: true
    })
  })

  it('updates the plugin and restarts after a newer version is available', async () => {
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '0.1.0', remote: '0.2.0' })
    karinMocks.updatePkg.mockResolvedValue({ status: 'ok', data: 'ok', local: '0.1.0', remote: '0.2.0' })
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(karinMocks.updatePkg).toHaveBeenCalledWith('karin-plugin-hira')
    expect(karinMocks.dbDel).toHaveBeenCalledWith('hira:update:msgId')
    expect(karinMocks.dbDel).toHaveBeenCalledWith('hira:update:lock')
    expect(karinMocks.restart).toHaveBeenCalledWith('bot-1', e.contact, 'reply-1')
    expect(e.reply).toHaveBeenCalledWith(expect.stringContaining('karin-plugin-hira 更新成功'))
  })

  it('falls back to git update when the package is not published to npm', async () => {
    useInstallSource({ dependencies: { 'karin-plugin-hira': 'github:Hira/karin-plugin-hira' } })
    karinMocks.checkGitPluginUpdate.mockResolvedValue({ status: 'yes', data: 'abc123 fix update', count: 1 })
    karinMocks.updateGitPlugin.mockResolvedValue({ status: 'ok', data: '更新成功', commit: 'abc123 fix update' })
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(karinMocks.updatePkg).not.toHaveBeenCalled()
    expect(karinMocks.checkGitPluginUpdate).toHaveBeenCalled()
    expect(karinMocks.updateGitPlugin).toHaveBeenCalled()
    expect(karinMocks.restart).toHaveBeenCalledWith('bot-1', e.contact, 'reply-1')
    expect(karinMocks.render).toHaveBeenCalledWith(expect.objectContaining({
      name: 'karin-plugin-hira/card-update',
      selector: '#container',
      type: 'png'
    }))
    expect(e.reply).toHaveBeenCalledWith([
      expect.objectContaining({ type: 'image', file: `base64://${Buffer.from('update-card').toString('base64')}` })
    ], { reply: true })
    const html = readFirstRenderedHtml()
    expect(html).toMatch(/当前版本<\/div>\s*<div class="update-node-value">v0\.1\.0<\/div>/)
    expect(html).toContain('当前提交')
    expect(html).toContain('local123')
    expect(html).toContain('远程提交')
    expect(html).toContain('remote456')
    expect(html).not.toMatch(/当前版本<\/div>\s*<div class="update-node-value">local123<\/div>/)
    expect(e.reply).toHaveBeenCalledWith(expect.stringContaining('Git 更新成功'))
  })

  it('renders the git no-update result as a Hira update card', async () => {
    useInstallSource({ dependencies: { 'karin-plugin-hira': 'github:Hira/karin-plugin-hira' } })
    karinMocks.checkGitPluginUpdate.mockResolvedValue({ status: 'no', data: '', count: 0 })
    karinMocks.getLocalCommitHash.mockResolvedValue('d90d2e8')
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(karinMocks.updatePkg).not.toHaveBeenCalled()
    expect(karinMocks.updateGitPlugin).not.toHaveBeenCalled()
    expect(karinMocks.render).toHaveBeenCalledWith(expect.objectContaining({
      name: 'karin-plugin-hira/card-update',
      selector: '#container',
      type: 'png'
    }))
    expect(e.reply).toHaveBeenCalledWith([
      expect.objectContaining({ type: 'image', file: `base64://${Buffer.from('update-card').toString('base64')}` })
    ], { reply: true })
    const html = readFirstRenderedHtml()
    expect(html).toMatch(/当前版本<\/div>\s*<div class="update-node-value">v0\.1\.0<\/div>/)
    expect(html).toContain('当前提交')
    expect(html).toContain('d90d2e8')
    expect(html).not.toMatch(/当前版本<\/div>\s*<div class="update-node-value">d90d2e8<\/div>/)
    expect(e.reply).not.toHaveBeenCalledWith(expect.stringContaining('当前已是最新版本：d90d2e8'), { reply: true })
  })

  it('uses package version rather than commit hash in git no-update text fallback', async () => {
    useInstallSource({ dependencies: { 'karin-plugin-hira': 'github:Hira/karin-plugin-hira' } })
    karinMocks.render.mockRejectedValueOnce(new Error('render offline'))
    karinMocks.checkGitPluginUpdate.mockResolvedValue({ status: 'no', data: '', count: 0 })
    karinMocks.getLocalCommitHash.mockResolvedValue('d90d2e8')
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(e.reply).toHaveBeenCalledWith(expect.stringContaining('当前版本：v0.1.0'), { reply: true })
    expect(e.reply).toHaveBeenCalledWith(expect.stringContaining('当前提交：d90d2e8'), { reply: true })
    expect(e.reply).not.toHaveBeenCalledWith(expect.stringContaining('当前已是最新版本：d90d2e8'), { reply: true })
  })

  it('does not update when Karin reports yes but the remote semver is not newer', async () => {
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '1.0.0-beta.2', remote: '1.0.0-beta.1' })
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(karinMocks.updatePkg).not.toHaveBeenCalled()
    expect(karinMocks.render).toHaveBeenCalledWith(expect.objectContaining({
      name: 'karin-plugin-hira/card-update',
      selector: '#container',
      type: 'png'
    }))
    expect(e.reply).toHaveBeenCalledWith([
      expect.objectContaining({ type: 'image', file: `base64://${Buffer.from('update-card').toString('base64')}` })
    ], { reply: true })
    expect(e.reply).not.toHaveBeenCalledWith(expect.stringContaining('当前已是最新或预览版本：1.0.0-beta.2'), { reply: true })
  })

  it('pushes one update reminder to matched masters and stores the reply hook message id', async () => {
    const getFriendList = vi.fn(async () => [{ userId: 'owner-1' }])
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '0.1.0', remote: '0.2.0' })
    karinMocks.master.mockReturnValue(['owner-1', 'console'])
    karinMocks.getAllBotList.mockReturnValue([
      { bot: { account: { selfId: 'bot-1', name: 'bot' }, getFriendList } }
    ])
    karinMocks.sendMaster.mockResolvedValue({ messageId: 'notice-1' })
    const { checkAndNotifyUpdate } = await importUpdate()

    await checkAndNotifyUpdate()

    expect(karinMocks.dbSet).toHaveBeenCalledWith('hira:update:lock', '0.2.0')
    expect(karinMocks.sendMaster).toHaveBeenCalledWith('bot-1', 'owner-1', [
      expect.objectContaining({ type: 'text', text: expect.stringContaining('karin-plugin-hira 有新的更新') }),
      expect.objectContaining({ type: 'image', file: `base64://${Buffer.from('update-card').toString('base64')}` })
    ])
    expect(karinMocks.dbSet).toHaveBeenCalledWith('hira:update:msgId', 'notice-1')
  })

  it('keeps git update reminder text fallback semantically separate from commit hashes', async () => {
    useInstallSource({ dependencies: { 'karin-plugin-hira': 'github:Hira/karin-plugin-hira' } })
    karinMocks.render.mockRejectedValueOnce(new Error('render offline'))
    const getFriendList = vi.fn(async () => [{ userId: 'owner-1' }])
    karinMocks.checkGitPluginUpdate.mockResolvedValue({ status: 'yes', data: 'remote456 fix update', count: 2 })
    karinMocks.getLocalCommitHash.mockResolvedValue('local123')
    karinMocks.getRemoteCommitHash.mockResolvedValue('remote456')
    karinMocks.master.mockReturnValue(['owner-1', 'console'])
    karinMocks.getAllBotList.mockReturnValue([
      { bot: { account: { selfId: 'bot-1', name: 'bot' }, getFriendList } }
    ])
    const { checkAndNotifyUpdate } = await importUpdate()

    await checkAndNotifyUpdate()

    expect(karinMocks.sendMaster).toHaveBeenCalledWith('bot-1', 'owner-1', [
      expect.objectContaining({
        type: 'text',
        text: expect.stringContaining('当前版本：v0.1.0')
      })
    ])
    const text = karinMocks.sendMaster.mock.calls[0]?.[2]?.[0]?.text as string
    expect(text).toContain('当前提交：local123')
    expect(text).toContain('远程提交：remote456')
    expect(text).not.toContain('当前版本：local123')
    expect(text).not.toContain('最新版本：remote456')
  })

  it('runs update from a friend reply to the stored update reminder without falling through to next()', async () => {
    karinMocks.dbGet.mockResolvedValue('notice-1')
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '0.1.0', remote: '0.2.0' })
    karinMocks.updatePkg.mockResolvedValue({ status: 'ok', data: 'ok', local: '0.1.0', remote: '0.2.0' })
    const next = vi.fn()
    const e = createMessage()
    e.msg = '更新'
    e.replyId = 'notice-1'
    const { handleHiraUpdateReply } = await importUpdate()

    await handleHiraUpdateReply(e, next)

    expect(karinMocks.updatePkg).toHaveBeenCalledWith('karin-plugin-hira')
    expect(next).not.toHaveBeenCalled()
  })

  it('tracks multiple notice messageIds across masters and groups and guards concurrent updates with a mutex', async () => {
    const getFriendList = vi.fn(async () => [{ userId: 'owner-1' }, { userId: 'owner-2' }])
    const getGroupList = vi.fn(async () => [{ groupId: '10001' }])
    karinMocks.master.mockReturnValue(['owner-1', 'owner-2'])
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '0.1.0', remote: '0.2.0' })
    karinMocks.getAllBotList.mockReturnValue([
      { bot: { account: { selfId: 'bot-1', name: 'bot' }, getFriendList, getGroupList } }
    ])
    karinMocks.sendMaster
      .mockResolvedValueOnce({ messageId: 'master-1-msg' })
      .mockResolvedValueOnce({ messageId: 'master-2-msg' })
    karinMocks.sendMsg.mockResolvedValueOnce({ messageId: 'group-1-msg' })
    const { checkAndNotifyUpdate, handleHiraUpdate, handleHiraUpdateReply } = await importUpdate()
    const { defaultConfig: activeDefaults } = await import('@/config/defaults')
    activeDefaults.app.updateNotify.groupIds = '10001'

    await checkAndNotifyUpdate()
    expect(karinMocks.dbSet).toHaveBeenCalledWith(
      'hira:update:msgId',
      JSON.stringify(['master-1-msg', 'master-2-msg', 'group-1-msg'])
    )

    // 回复第二位主人或群通知的消息 ID 都能命中更新
    karinMocks.dbGet.mockResolvedValue(JSON.stringify(['master-1-msg', 'master-2-msg', 'group-1-msg']))
    let finishUpdate!: (v: unknown) => void
    karinMocks.updatePkg.mockImplementationOnce(() => new Promise(resolve => { finishUpdate = resolve }))
    const e1 = createMessage()
    e1.msg = '更新'
    e1.replyId = 'group-1-msg'
    const e2 = createMessage()
    const next = vi.fn()

    const firstRun = handleHiraUpdateReply(e1, next)
    await new Promise(resolve => setTimeout(resolve, 10))
    await handleHiraUpdate(e2)
    expect(e2.reply).toHaveBeenCalledWith(expect.stringContaining('正在执行更新'), { reply: true })

    finishUpdate({ status: 'ok', data: 'ok', local: '0.1.0', remote: '0.2.0' })
    await firstRun
    expect(karinMocks.updatePkg).toHaveBeenCalledTimes(1)
    expect(next).not.toHaveBeenCalled()
    activeDefaults.app.updateNotify.groupIds = ''
  })

  it('ignores negative group replies containing 更新 and handles numeric notice messageIds safely', async () => {
    const { handleHiraUpdateReply } = await importUpdate()
    const { storeUpdateNoticeMessageIds } = await import('@/update/state')

    await storeUpdateNoticeMessageIds([12345 as unknown as string, 'notice-str'])
    expect(karinMocks.dbSet).toHaveBeenCalledWith('hira:update:msgId', JSON.stringify(['12345', 'notice-str']))

    karinMocks.dbGet.mockResolvedValue(JSON.stringify(['12345', 'notice-str']))
    const negative = createMessage()
    negative.msg = '先别更新，等等看'
    negative.replyId = '12345'
    const next = vi.fn()

    await handleHiraUpdateReply(negative, next)

    expect(karinMocks.updatePkg).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('never queries npm for a tarball install that is not declared in the host package.json', async () => {
    useInstallSource({ dependencies: { 'node-karin': '^1.16.1' } })
    karinMocks.checkGitPluginUpdate.mockResolvedValue({ status: 'no', data: '', count: 0 })
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(karinMocks.checkPkgUpdate).not.toHaveBeenCalled()
    expect(karinMocks.updatePkg).not.toHaveBeenCalled()
    expect(karinMocks.checkGitPluginUpdate).toHaveBeenCalledWith(Root.pluginPath)
    expect(readFirstRenderedHtml()).toContain('当前已是最新版本')
  })

  it('reports an actionable error when the git check returns no result', async () => {
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'no', local: '0.1.0' })
    useInstallSource({ dependencies: { 'karin-plugin-hira': 'github:Hira/karin-plugin-hira' } })
    karinMocks.checkGitPluginUpdate.mockResolvedValue(undefined)
    const e = createMessage()
    const { handleHiraUpdate } = await importUpdate()

    await handleHiraUpdate(e)

    expect(e.reply).toHaveBeenCalledWith(expect.stringContaining('没有返回结果'))
  })

  it('resolves the update check source from the host manifest and plugin directory', async () => {
    const cwd = useInstallSource({ dependencies: { 'node-karin': '^1.16.1' } })
    const { resolveUpdateCheckSource } = await importUpdate()
    const noGit = path.join(cwd, 'plugin')

    expect(resolveUpdateCheckSource(noGit, cwd)).toBe('none')
    expect(resolveUpdateCheckSource(Root.pluginPath, cwd)).toBe('git')
    fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify(npmSpec))
    expect(resolveUpdateCheckSource(noGit, cwd)).toBe('npm')
  })

  it('silences the periodic check when the install source cannot be resolved', async () => {
    useInstallSource({ dependencies: { 'node-karin': '^1.16.1' } })
    const { checkAndNotifyUpdate } = await importUpdate()

    await expect(checkAndNotifyUpdate()).resolves.toBe(true)

    expect(karinMocks.checkPkgUpdate).not.toHaveBeenCalled()
    expect(karinMocks.sendMaster).not.toHaveBeenCalled()
  })

  it('deduplicates git update notifications by remote commit hash and notifies again on new commits', async () => {
    useInstallSource({ dependencies: { 'karin-plugin-hira': 'github:Hira/karin-plugin-hira' } })
    const getFriendList = vi.fn(async () => [{ userId: 'owner-1' }])
    karinMocks.checkGitPluginUpdate.mockResolvedValue({ status: 'yes', data: 'remote456 fix update', count: 1 })
    karinMocks.getLocalCommitHash.mockResolvedValue('local123')
    karinMocks.getRemoteCommitHash.mockResolvedValue('remote456')
    karinMocks.getAllBotList.mockReturnValue([
      { bot: { account: { selfId: 'bot-1', name: 'bot' }, getFriendList } }
    ])
    karinMocks.sendMaster.mockResolvedValue({ messageId: 'notice-git-1' })
    const { checkAndNotifyUpdate } = await importUpdate()

    // Already locked at remote456 -> should NOT re-notify
    karinMocks.dbGet.mockResolvedValueOnce('remote456')
    await checkAndNotifyUpdate()
    expect(karinMocks.sendMaster).not.toHaveBeenCalled()

    // Upstream advances to remote789 -> SHOULD notify and lock new hash
    karinMocks.getRemoteCommitHash.mockResolvedValue('remote789')
    karinMocks.dbGet.mockResolvedValueOnce('remote456')
    await checkAndNotifyUpdate()
    expect(karinMocks.sendMaster).toHaveBeenCalledTimes(1)
    expect(karinMocks.dbSet).toHaveBeenCalledWith('hira:update:lock', 'remote789')
  })

  it('does not lock the notified version when no bot delivers a message', async () => {
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '0.1.0', remote: '0.2.0' })
    karinMocks.getAllBotList.mockReturnValue([])
    const { checkAndNotifyUpdate } = await importUpdate()

    await checkAndNotifyUpdate()

    expect(karinMocks.sendMaster).not.toHaveBeenCalled()
    expect(karinMocks.dbSet).not.toHaveBeenCalledWith('hira:update:lock', expect.anything())
  })

  it('pushes update cards to configured groupIds and respects updateNotify.enabled', async () => {
    const getGroupList = vi.fn(async () => [{ groupId: '10001' }])
    karinMocks.checkPkgUpdate.mockResolvedValue({ status: 'yes', local: '0.1.0', remote: '0.2.0' })
    karinMocks.getAllBotList.mockReturnValue([
      { bot: { account: { selfId: 'bot-1', name: 'bot' }, getFriendList: vi.fn(async () => []), getGroupList } }
    ])
    karinMocks.sendMsg.mockResolvedValue({ messageId: 'group-msg-1' })
    const { checkAndNotifyUpdate } = await importUpdate()
    const { defaultConfig: activeDefaults } = await import('@/config/defaults')
    activeDefaults.app.updateNotify.notifyMasters = false
    activeDefaults.app.updateNotify.groupIds = '10001, 20002'

    await checkAndNotifyUpdate()

    expect(karinMocks.sendMaster).not.toHaveBeenCalled()
    expect(karinMocks.sendMsg).toHaveBeenCalledWith('bot-1', { scene: 'group', peer: '10001' }, expect.any(Array))
    expect(karinMocks.dbSet).toHaveBeenCalledWith('hira:update:lock', '0.2.0')

    vi.clearAllMocks()
    activeDefaults.app.updateNotify.enabled = false
    await checkAndNotifyUpdate()
    expect(karinMocks.checkPkgUpdate).not.toHaveBeenCalled()
    expect(karinMocks.sendMsg).not.toHaveBeenCalled()
  })

  it('resolves file dependency installs as git update source', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hira-update-file-'))
    const appDir = path.join(tmp, 'karin-app')
    const sourceDir = path.join(tmp, 'karin-plugin-hira')
    const storeDir = path.join(appDir, 'node_modules', 'karin-plugin-hira')
    fs.mkdirSync(path.join(sourceDir, '.git'), { recursive: true })
    fs.mkdirSync(storeDir, { recursive: true })
    fs.mkdirSync(appDir, { recursive: true })
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
      dependencies: { 'karin-plugin-hira': 'file:../karin-plugin-hira' }
    }))
    const { resolveUpdateCheckSource } = await importUpdate()

    expect(resolveUpdateCheckSource(storeDir, appDir)).toBe('git')
  })
})
