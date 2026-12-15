import { describe, expect, it, vi } from 'vitest'

const configMock = vi.hoisted(() => ({
  app: {
    enabled: false,
    helpCommand: '#菜单',
    statusCommand: '#状态',
    replyPrefix: 'Hira'
  }
}))

vi.mock('@/config', () => ({
  Config: configMock
}))

describe('app runtime config', () => {
  it('builds help and status patterns from configured commands plus aliases', async () => {
    const { createConfiguredCommandRegExp } = await import('@/shared/appRuntime')

    const helpReg = createConfiguredCommandRegExp(configMock.app.helpCommand, ['hira\\s*帮助', 'hi\\s*帮助'])
    const statusReg = createConfiguredCommandRegExp(configMock.app.statusCommand, ['hira\\s*状态', 'hi\\s*状态'])

    expect(helpReg.test('#菜单')).toBe(true)
    expect(helpReg.test('菜单')).toBe(true)
    expect(helpReg.test('#Hira帮助')).toBe(true)
    expect(helpReg.test('#状态')).toBe(false)

    expect(statusReg.test('#状态')).toBe(true)
    expect(statusReg.test('状态')).toBe(true)
    expect(statusReg.test('#hi状态')).toBe(true)
    expect(statusReg.test('#菜单')).toBe(false)
  })

  it('exposes the app enabled flag for handlers', async () => {
    const { isHiraAppEnabled } = await import('@/shared/appRuntime')

    expect(isHiraAppEnabled()).toBe(false)
  })

  it('guardHiraHandler short-circuits to next() when disabled or unauthorized and invokes handler when allowed', async () => {
    const { guardHiraHandler } = await import('@/shared/appRuntime')
    const inner = vi.fn(async () => 'handled')
    const next = vi.fn(() => 'passed')

    configMock.app.enabled = false
    const guarded = guardHiraHandler({ permission: 'master' }, inner)
    expect(await guarded({ isMaster: true } as never, next)).toBe('passed')
    expect(inner).not.toHaveBeenCalled()

    configMock.app.enabled = true
    expect(await guarded({ isMaster: false } as never, next)).toBe('passed')
    expect(inner).not.toHaveBeenCalled()

    expect(await guarded({ isMaster: true } as never, next)).toBe('handled')
    expect(inner).toHaveBeenCalledTimes(1)

    const onDenied = vi.fn(() => 'denied')
    const adminGuarded = guardHiraHandler({ permission: 'admin', onDenied }, inner)
    expect(await adminGuarded({ isMaster: false, isAdmin: false } as never, next)).toBe('denied')
    expect(onDenied).toHaveBeenCalledTimes(1)

    configMock.app.enabled = false
  })
})
