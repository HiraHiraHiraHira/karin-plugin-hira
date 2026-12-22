export type ResolverPlatform =
  | 'bilibili'
  | 'douyin'
  | 'kuaishou'
  | 'weibo'
  | 'tieba'
  | 'xiaoheihe'
  | 'xiaohongshu'
  | 'general'

export type ResolverMatch = {
  platform: ResolverPlatform
  displayName: string
  url: string
}

/** 视频来源: url 为视频流直链(远程或本地路径); backupUrls 为同流备用 CDN 地址; audioUrl / audioBackupUrls 为需合并的独立音频流(如 B 站 DASH 音轨 / 抖音动图 BGM), 合并由发送侧负责. */
export type ResolverVideo = {
  url: string
  backupUrls?: string[]
  audioUrl?: string
  audioBackupUrls?: string[]
}

export type ResolvedPost = {
  platform: ResolverPlatform
  displayName: string
  title?: string
  description?: string
  author?: string
  pageUrl?: string
  videos: ResolverVideo[]
  images: string[]
  extras?: ResolverExtras
}

export type RichContentBlock =
  | { type: 'text', text: string }
  | { type: 'image', url: string }

export type RichCommentBlock = {
  author: string
  replyTo?: string
  floor?: number
  location?: string
  time?: string
  text: string
  images: string[]
  likeCount?: number
  replyCount?: number
}

export type ResolverExtras = {
  contentBlocks?: RichContentBlock[]
  commentBlocks?: RichCommentBlock[]
  tags?: string[]
  coverUrl?: string
  authorAvatar?: string
  location?: string
  createdAt?: string | number
}

export type ResolverFailure = {
  platform: ResolverPlatform
  displayName: string
  ok: false
  reason: string
}

export type ResolverResult = ResolvedPost | ResolverFailure
