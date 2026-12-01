import karin, { type Message } from 'node-karin'

import { Config } from '@/config'
import { replyPlainText } from '@/services/message'
import { errorMessage, isGroupModuleEnabled, isHiraAppEnabled } from '@/shared/appRuntime'
import { extractQuotedText, findQuotedMessageId as findReplyId } from '@/shared/quotedMessage'
import { parseTranslateCommand, parseTranslateTargetOnly, translateCommandReg } from '@/translate/commandParser'
import { translateText } from '@/translate/service'

export { extractQuotedText, findReplyId }

// `#?` 与仓库内其它命令一致：部分部署会把 `#` 当别名剥掉，部分不会。
// 命令词与目标语言之间不需要空格（R tools.js 切片语义），正文/引用两种形态共用一个入口。
export const translateReg = translateCommandReg

export const translateHandler = async (e: Message, next?: () => unknown) => {
  if (!isHiraAppEnabled()) return next?.()
  if (!Config.translate.enabled) return next?.()
  if (!isGroupModuleEnabled(e, 'translate')) return next?.()

  let command = parseTranslateCommand(e.msg)
  // 无正文时取引用消息文字再翻（R 原版行为）
  if (command.type === 'none') {
    const target = parseTranslateTargetOnly(e.msg)
    if (!target) return next?.()
    const quoted = await extractQuotedText(e)
    if (!quoted) {
      await replyPlainText(e, '请附上要翻译的文本，或引用一条消息后重试')
      return true
    }
    command = { type: 'translate', target, text: quoted }
  }

  try {
    // R tools.js 的 `e.reply(result, true)`：引用回复且不带插件前缀。
    await e.reply(await translateText(command.text, command.target), { reply: true })
  } catch (error) {
    await replyPlainText(e, errorMessage(error))
  }
  return true
}

export const translate = karin.command(translateReg, translateHandler, {
  name: 'Hira-翻译'
})
