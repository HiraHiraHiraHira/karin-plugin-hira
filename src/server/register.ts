import fs from 'node:fs'
import path from 'node:path'

import { app as karinApp, authMiddleware, logger } from 'node-karin'
import express from 'node-karin/express'

import { readAllConfig, saveAllConfig, saveConfigModule } from '@/config'
import { defaultConfig } from '@/config/defaults'
import { maskSensitiveConfig, restoreMaskedSecrets } from '@/config/sensitive'
import { validateHiraConfig } from '@/config/validation'
import { Root } from '@/root'
import { errorMessage } from '@/shared/appRuntime'
import type { HiraConfig } from '@/types/config'
import { mergeConfigPatch, unflattenConfig } from '@/web/configAdapter'

type ConfigModule = keyof HiraConfig

const webDistPath = path.join(Root.pluginPath, 'resources', 'web')
const webIndexPath = path.join(webDistPath, 'index.html')
const configModules = Object.keys(defaultConfig) as ConfigModule[]

const isConfigModule = (value: string): value is ConfigModule => (
  configModules.includes(value as ConfigModule)
)

let cachedIndex: { mtimeMs: number, html: string } | undefined

const sendWebIndex = (res: express.Response) => {
  try {
    const stat = fs.statSync(webIndexPath)
    if (!cachedIndex || cachedIndex.mtimeMs !== stat.mtimeMs) {
      cachedIndex = { mtimeMs: stat.mtimeMs, html: fs.readFileSync(webIndexPath, 'utf8') }
    }
    res.setHeader('Cache-Control', 'no-cache')
    res.type('html').send(cachedIndex.html)
  } catch (error) {
    const message = `[karin-plugin-hira] Failed to read Web UI entry: ${webIndexPath}`
    logger.error(error instanceof Error ? `${message}\n${error.stack ?? error.message}` : `${message}\n${String(error)}`)
    res.status(500).type('text/plain').send(message)
  }
}

const sendError = (res: express.Response, status: number, message: string) => {
  res.status(status).json({ success: false, message, data: null })
}

const handleConfigSave = (req: express.Request, res: express.Response, moduleName?: ConfigModule) => {
  const body = req.body
  const nextConfig = body && typeof body === 'object' && !Array.isArray(body) && 'config' in body
    ? (body as Record<string, unknown>).config
    : body
  if (!nextConfig || typeof nextConfig !== 'object' || Array.isArray(nextConfig)) {
    sendError(res, 400, '请求体必须是有效的配置对象')
    return
  }

  try {
    const current = readAllConfig()
    const normalizedPatch = moduleName
      ? {
          [moduleName]: Object.keys(nextConfig as Record<string, unknown>).some(key => key.includes('.'))
            ? unflattenConfig(nextConfig as Record<string, unknown>)
            : nextConfig
        }
      : nextConfig
    const rawPatch = normalizedPatch as Partial<HiraConfig>
    const merged = restoreMaskedSecrets(current, mergeConfigPatch(current, rawPatch))
    const errors = validateHiraConfig(merged)
    if (errors.length > 0) {
      sendError(res, 400, errors.join('；'))
      return
    }

    if (moduleName) {
      saveConfigModule(moduleName, merged[moduleName])
      res.json({
        success: true,
        message: '配置更新成功',
        data: maskSensitiveConfig(readAllConfig())[moduleName]
      })
      return
    }

    saveAllConfig(merged)
    res.json({
      success: true,
      message: 'Hira 配置已保存',
      data: maskSensitiveConfig(readAllConfig())
    })
  } catch (error) {
    logger.error(`[karin-plugin-hira] 保存配置失败: ${errorMessage(error)}`)
    sendError(res, 500, `保存配置失败：${errorMessage(error)}`)
  }
}

const apiRouter = express.Router()
apiRouter.use(express.json({ limit: '2mb' }))
apiRouter.use(express.urlencoded({ extended: true, limit: '2mb' }))

apiRouter.get('/v1/config', authMiddleware, (_req: express.Request, res: express.Response) => {
  try {
    res.json({
      success: true,
      message: '获取配置成功',
      data: maskSensitiveConfig(readAllConfig())
    })
  } catch (error) {
    sendError(res, 500, `获取配置失败：${errorMessage(error)}`)
  }
})

apiRouter.get('/v1/config/:module', authMiddleware, (req: express.Request, res: express.Response) => {
  const moduleName = req.params.module
  if (!isConfigModule(moduleName)) {
    sendError(res, 400, `配置模块 "${moduleName}" 不存在`)
    return
  }

  try {
    res.json({
      success: true,
      message: '获取配置成功',
      data: maskSensitiveConfig(readAllConfig())[moduleName]
    })
  } catch (error) {
    sendError(res, 500, `获取配置失败：${errorMessage(error)}`)
  }
})

// Karin 的 authMiddleware 仅放行 GET / POST（PUT 会被框架直接拦截为 405），因此配置保存统一通过 POST 暴露。
apiRouter.post('/v1/config', authMiddleware, (req: express.Request, res: express.Response) => handleConfigSave(req, res))

const handleModuleConfigSave = (req: express.Request, res: express.Response) => {
  const moduleName = req.params.module
  if (!isConfigModule(moduleName)) {
    sendError(res, 400, `配置模块 "${moduleName}" 不存在`)
    return
  }
  handleConfigSave(req, res, moduleName)
}

apiRouter.post('/v1/config/:module', authMiddleware, handleModuleConfigSave)

/**
 * 显式导出真实（未脱敏）Cookie，仅在管理员鉴权通过后按需返回，供 Cookie 迁移面板使用。
 */
apiRouter.post('/v1/cookies/export', authMiddleware, (_req: express.Request, res: express.Response) => {
  try {
    const config = readAllConfig()
    logger.info('[karin-plugin-hira] 已通过 WebUI 导出 Cookie 迁移数据')
    res.json({
      success: true,
      message: '导出 Cookie 成功',
      data: {
        music: config.music.cookies,
        resolver: config.resolver.cookies
      }
    })
  } catch (error) {
    sendError(res, 500, `导出 Cookie 失败：${errorMessage(error)}`)
  }
})

const staticRouter = express.Router()
staticRouter.use(express.static(webDistPath, {
  redirect: false,
  setHeaders: (res: express.Response, filePath: string) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache')
      return
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  }
}))
staticRouter.use((_req: express.Request, res: express.Response) => {
  sendWebIndex(res)
})

const registeredKey = '__hiraServerRegistered' as const
const registry = globalThis as Record<string, unknown>
if (!registry[registeredKey]) {
  registry[registeredKey] = true
  karinApp.use('/hira', staticRouter)
  karinApp.use('/api/hira', apiRouter)
}
