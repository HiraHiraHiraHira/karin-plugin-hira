import type { ConfigFileKey, SelectOption } from './types'

export const booleanText = {
  enabled: '已开启',
  disabled: '已关闭'
}

/** 编译期穷举约束：HiraConfig 新增顶层模块时必须同步补齐标签与页面 */
export const configFileLabels: Record<ConfigFileKey, string> = {
  app: '基础',
  music: '点歌',
  resolver: '多平台解析',
  runtime: '运行时',
  light: '轻量',
  meme: '表情包',
  translate: '翻译',
  antispam: '防刷屏',
  ai: 'AI'
}

export const configFiles: Array<{ key: ConfigFileKey; label: string }> = (
  Object.entries(configFileLabels) as Array<[ConfigFileKey, string]>
).map(([key, label]) => ({ key, label }))

export const musicSourceOptions: SelectOption[] = [
  { label: '网易云', value: 'netease' },
  { label: 'QQ音乐', value: 'qq' },
  { label: '酷我', value: 'kuwo' },
  { label: '酷狗', value: 'kugou' },
  { label: '哔哩哔哩', value: 'bilibili' }
]

export const bilibiliQualityOptions: SelectOption[] = [
  { label: '360P 流畅', value: '16' },
  { label: '480P 清晰', value: '32' },
  { label: '720P 高清', value: '64' },
  { label: '1080P 高清', value: '80' },
  { label: '1080P+ 高码率', value: '112' },
  { label: '1080P60 高帧率', value: '116' },
  { label: '4K 超清', value: '120' }
]

export const bilibiliCodecOptions: SelectOption[] = [
  { label: '自动选择', value: 'auto' },
  { label: 'AVC/H.264 兼容', value: 'avc' },
  { label: 'HEVC/H.265', value: 'hevc' },
  { label: 'AV1', value: 'av1' }
]

export const douyinQualityOptions: SelectOption[] = [
  { label: '自动选择', value: 'adapt' },
  { label: '标清 540p', value: '540p' },
  { label: '高清 720p', value: '720p' },
  { label: '高清 1080p', value: '1080p' },
  { label: '超清 2K', value: '2k' },
  { label: '超清 4K', value: '4k' }
]

export const secondsToMinutes = (seconds: unknown) => {
  const value = Number(seconds)
  return Number.isFinite(value) ? value / 60 : 0
}

export const minutesToSeconds = (minutes: string) => {
  const value = Number(minutes)
  return Number.isFinite(value) ? Math.round(value * 60) : 0
}
