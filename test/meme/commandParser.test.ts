import { describe, expect, it } from 'vitest'

import { defaultConfig } from '@/config/defaults'
import { memeCommandReg, parseMemeCommand } from '@/meme/commandParser'

const categories = defaultConfig.meme.categories

describe('parseMemeCommand', () => {
  it('解析随机表情包命令与别名，可选带张数', () => {
    expect(parseMemeCommand('#随机猫猫', categories)).toEqual({ type: 'random', categoryId: 'cat_meme', count: undefined })
    expect(parseMemeCommand('随机猫meme 5', categories)).toEqual({ type: 'random', categoryId: 'cat_meme', count: 5 })
    expect(parseMemeCommand('#随机呆猫', categories)).toEqual({ type: 'random', categoryId: 'daimao', count: undefined })
    expect(parseMemeCommand('#随机艾露猫 3', categories)).toEqual({ type: 'random', categoryId: 'daimao', count: 3 })
    expect(parseMemeCommand('#随机DORO', categories)).toEqual({ type: 'random', categoryId: 'doro', count: undefined })
    expect(parseMemeCommand('#随机奶龙', categories)).toEqual({ type: 'random', categoryId: 'nailong', count: undefined })
    expect(parseMemeCommand('#随机capoo', categories)).toEqual({ type: 'random', categoryId: 'capoo', count: undefined })
    expect(parseMemeCommand('#随机吉伊卡哇', categories)).toEqual({ type: 'random', categoryId: 'chiikawa', count: undefined })
    expect(parseMemeCommand('#随机龙图 8', categories)).toEqual({ type: 'random', categoryId: 'dragon', count: 8 })
  })

  it('未注册的随机词或已禁用的分类返回 none', () => {
    expect(parseMemeCommand('#随机天气', categories)).toEqual({ type: 'none' })
    const disabled = categories.map(item => (item.id === 'daimao' ? { ...item, enabled: false } : item))
    expect(parseMemeCommand('#随机呆猫', disabled)).toEqual({ type: 'none' })
  })

  it('不与 #cat 真实猫图命令冲突', () => {
    expect(parseMemeCommand('#cat', categories)).toEqual({ type: 'none' })
    expect(memeCommandReg.test('#cat')).toBe(false)
  })

  it('解析搜索命令（支持空关键词、多词与尾部张数）', () => {
    expect(parseMemeCommand('#搜表情', categories)).toEqual({ type: 'search', keyword: '' })
    expect(parseMemeCommand('#搜表情 震惊猫', categories)).toEqual({ type: 'search', keyword: '震惊猫' })
    expect(parseMemeCommand('找表情 震惊 猫 6', categories)).toEqual({ type: 'search', keyword: '震惊 猫', count: 6 })
    expect(parseMemeCommand('#表情搜索 滑稽', categories)).toEqual({ type: 'search', keyword: '滑稽' })
  })

  it('解析图包源网站命令及粗筛正则', () => {
    expect(parseMemeCommand('#表情包图源', categories)).toEqual({ type: 'sources' })
    expect(parseMemeCommand('图包来源', categories)).toEqual({ type: 'sources' })
    expect(parseMemeCommand('#随机表情包', categories)).toEqual({ type: 'sources' })
    expect(memeCommandReg.test('#表情包图源')).toBe(true)
    expect(memeCommandReg.test('#搜表情')).toBe(true)
    expect(memeCommandReg.test('#随机猫猫 10')).toBe(true)
  })
})
