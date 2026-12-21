import karin, { segment, type Message } from 'node-karin'

import { Config } from '@/config'
import { lightCommandReg, parseLightCommand } from '@/light/commandParser'
import {
  getBuyerShowImage,
  getCatImages,
  getTiredImages,
  queryMedicine,
  querySoftware,
  tiredPrompt
} from '@/light/service'
import { replyImage, replyPlainText } from '@/services/message'
import { sendForwardOrFallback } from '@/services/resolverForward'
import { errorMessage, guardHiraHandler, isGroupModuleEnabled } from '@/shared/appRuntime'
import type { SwitchModuleId } from '@/switches/modules'

const CAT_COUNT = 10

const lightCommandModules: Record<string, SwitchModuleId> = {
  cat: 'light:cat',
  buyerShow: 'light:buyer',
  tired: 'light:tired',
  medicine: 'light:query',
  software: 'light:query'
}

const sendImagesForward = async (e: Message, urls: string[], title: string) => {
  await sendForwardOrFallback(e, urls.map(url => [segment.image(url)]), {
    title,
    prompt: `查看 ${urls.length} 张图片`,
    fallback: async () => {
      for (const url of urls) await replyImage(e, url)
    }
  })
}

export const lightHandler = guardHiraHandler({
  enabled: () => Config.light.enabled
}, async (e: Message, next?: () => unknown) => {
  const command = parseLightCommand(e.msg)
  if (command.type === 'none') return next?.()

  const lightModule = lightCommandModules[command.type]
  if (lightModule && !isGroupModuleEnabled(e, lightModule)) return next?.()

  try {
    // 猫图/累了：先取图再发文案，接口全挂时只回一条报错，不会先抖机灵再报错
    if (command.type === 'cat') {
      const urls = await getCatImages(CAT_COUNT)
      if (urls.length === 0) throw new Error('猫图接口暂时不可用')
      await replyPlainText(e, '涩图也不看了，就看猫是吧')
      await sendImagesForward(e, urls, '猫图')
      return true
    }

    if (command.type === 'tired') {
      const urls = await getTiredImages()
      await replyPlainText(e, tiredPrompt)
      await sendImagesForward(e, urls, '累了')
      return true
    }

    if (command.type === 'buyerShow') {
      const result = await getBuyerShowImage()
      if (result.type === 'image') await replyImage(e, result.url, result.title)
      return true
    }

    const result = command.type === 'medicine'
      ? await queryMedicine(command.keyword)
      : await querySoftware(command.keyword)

    if (result.type === 'forward') {
      const { title, prompt, lines } = result
      await sendForwardOrFallback(e, lines.map(line => [segment.text(line)]), {
        title,
        prompt,
        fallback: async () => replyPlainText(e, lines.join('\n\n'))
      })
    } else if (result.type === 'image') {
      await replyImage(e, result.url, result.title)
    } else {
      await replyPlainText(e, `${result.title}\n${result.text}`)
    }
  } catch (error) {
    await replyPlainText(e, errorMessage(error))
  }
  return true
})

export const light = karin.command(lightCommandReg, lightHandler, {
  name: 'Hira-轻量命令'
})
