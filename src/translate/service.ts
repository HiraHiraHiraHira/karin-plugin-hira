import { Config } from '@/config'
import { fetchJson } from '@/services/http'
import { errorMessage } from '@/shared/appRuntime'
import type { TranslateTarget } from '@/translate/commandParser'

/**
 * 腾讯交互翻译（transmart）协议：
 * 1. `text_analysis` 先探测源语言；
 * 2. `auto_translation` 用探测到的源语言 + 目标语言出译文。
 */
const transmartClientKey = 'browser-firefox-111.0.0-Mac OS-d35fca23-eb48-45ba-9913-114f1177b02b-1679376552800'
const transmartUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:109.0) Gecko/20100101 Firefox/111.0'

/** 探测失败时回落到 `auto`，避免把中文正文按英文再翻一次。 */
const fallbackSourceLang = 'auto'

type TransmartResponse = {
  header?: { ret_code?: string }
  language?: string
  auto_translation?: unknown
}

type DeepLXResponse = {
  data?: string
}

const callTransmart = async <T>(apiUrl: string, body: unknown, timeoutMs: number) => fetchJson<T>(apiUrl, {
  timeoutMs,
  method: 'POST',
  body: JSON.stringify(body),
  headers: {
    'Content-Type': 'application/json',
    'User-Agent': transmartUserAgent
  }
})

/** 探测源语言，失败时返回 `auto`（由后端自行判断），不阻塞翻译主流程。 */
export const detectSourceLanguage = async (
  text: string,
  timeoutMs = Config.translate.timeoutSeconds * 1000,
  tencentApi = Config.translate.tencentApi.trim()
) => {
  if (!tencentApi) return fallbackSourceLang
  try {
    const payload = await callTransmart<TransmartResponse>(tencentApi, {
      header: { fn: 'text_analysis', client_key: transmartClientKey },
      text,
      type: 'plain',
      normalize: { merge_broken_line: false }
    }, timeoutMs)
    if (payload.header?.ret_code === 'succ' && typeof payload.language === 'string' && payload.language) {
      return payload.language
    }
  } catch {
    // 探测只是锦上添花，失败按 auto 继续走翻译。
  }
  return fallbackSourceLang
}

const translateWithTransmart = async (
  apiUrl: string,
  text: string,
  target: TranslateTarget,
  sourceLang: string,
  timeoutMs: number
) => {
  if (!apiUrl) throw new Error('未配置腾讯翻译接口')

  const payload = await callTransmart<TransmartResponse>(apiUrl, {
    header: { fn: 'auto_translation', client_key: transmartClientKey },
    type: 'plain',
    model_category: 'normal',
    text_domain: 'general',
    // R trans-strategy.js 的首尾空串占位：译文固定落在下标 1。
    source: { lang: sourceLang, text_list: ['', text, ''] },
    target: { lang: target }
  }, timeoutMs)

  if (payload.header?.ret_code !== 'succ') {
    throw new Error(`接口返回 ${payload.header?.ret_code || '未知状态'}`)
  }
  const translated = Array.isArray(payload.auto_translation) ? payload.auto_translation[1] : undefined
  if (typeof translated !== 'string' || !translated.trim()) throw new Error('接口没有返回译文')
  return translated.trim()
}

/** deeplxApi 允许逗号分隔多镜像，随机起始并依次故障转移。 */
export const resolveDeeplxUrls = (raw: string) => raw.split(',').map(url => url.trim()).filter(Boolean)

export const translateText = async (text: string, target: TranslateTarget) => {
  if (target === 'wyw') throw new Error('暂不支持翻译为文言文：当前翻译接口没有 wyw 语言支持。')

  const translateConfig = Config.translate
  const timeoutMs = translateConfig.timeoutSeconds * 1000
  const tencentApi = translateConfig.tencentApi.trim()
  const failures: string[] = []
  const sourceLang = await detectSourceLanguage(text, timeoutMs, tencentApi)

  const deeplxUrls = resolveDeeplxUrls(translateConfig.deeplxApi)
  if (deeplxUrls.length > 0) {
    const startIndex = Math.floor(Math.random() * deeplxUrls.length)
    for (let offset = 0; offset < deeplxUrls.length; offset += 1) {
      const url = deeplxUrls[(startIndex + offset) % deeplxUrls.length]
      try {
        const payload = await fetchJson<DeepLXResponse>(url, {
          timeoutMs,
          method: 'POST',
          body: JSON.stringify({
            text,
            source_lang: sourceLang === fallbackSourceLang ? sourceLang : sourceLang.toUpperCase(),
            target_lang: target.toUpperCase()
          }),
          headers: { 'Content-Type': 'application/json' }
        })
        const translated = typeof payload.data === 'string' ? payload.data.trim() : ''
        if (translated) return translated
        failures.push('DeepLX 没有返回译文')
      } catch (error) {
        failures.push(`DeepLX：${errorMessage(error)}`)
      }
    }
  }

  try {
    return await translateWithTransmart(tencentApi, text, target, sourceLang, timeoutMs)
  } catch (error) {
    failures.push(`腾讯翻译：${errorMessage(error)}`)
  }

  throw new Error([
    `翻译失败：${failures.join('；')}`,
    '请检查 translate.yaml 的 deeplxApi / tencentApi 配置，或稍后重试。',
    '用法：翻中 hello（目标语言后可以不加空格）'
  ].join('\n'))
}
