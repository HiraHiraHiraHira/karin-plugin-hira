import type { Message } from 'node-karin'

/** 从消息元素里取引用段的 messageId：引用段只带 id，正文要再用 getMsg 取一次。 */
export const findQuotedMessageId = (elements: unknown): string | undefined => {
  if (!Array.isArray(elements)) return undefined
  for (const el of elements) {
    if (!el || typeof el !== 'object') continue
    const record = el as Record<string, unknown>
    if (record.type === 'reply' && typeof record.messageId === 'string' && record.messageId) {
      return record.messageId
    }
  }
  return undefined
}

/**
 * 取 getMsg 返回值里的正文元素。
 * karin 现行实现的返回体是 MessageResponse，正文在 elements；旧适配器只给 message。
 */
export const readMessageElements = (message: unknown): unknown[] | undefined => {
  if (!message || typeof message !== 'object') return undefined
  const record = message as Record<string, unknown>
  for (const key of ['elements', 'message']) {
    const value = record[key]
    if (Array.isArray(value)) return value
  }
  return undefined
}

/**
 * 引用消息的纯文本：只拼 text 段并 trim，避免图片/表情占位串污染翻译等下游。
 */
export const extractQuotedText = async (e: Message): Promise<string | undefined> => {
  const replyId = findQuotedMessageId(e.elements)
  if (!replyId) return undefined
  try {
    const elements = readMessageElements(await e.bot.getMsg(e.contact, replyId))
    if (!elements) return undefined
    const text = elements
      .filter((el): el is { type: string, text?: unknown } => el !== null && typeof el === 'object' && 'type' in el)
      .filter(el => el.type === 'text')
      .map(el => (typeof el.text === 'string' ? el.text : ''))
      .join('')
      .trim()
    return text || undefined
  } catch {
    return undefined
  }
}
