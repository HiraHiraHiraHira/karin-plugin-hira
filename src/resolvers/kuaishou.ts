import { resolveResolverRedirectUrl } from '@/services/resolverHttp'

import { resolveByGeneralApis } from './general'
import type { ResolverResult } from './types'
import { hostnameOf } from './url'
import { matchesHost, resolverFailure } from './utils'

const kuaishouShortHosts = ['v.kuaishou.com', 'chenzhongtech.com'] as const

export const extractKuaishouVideoId = (url: string) => {
  try {
    const parsed = new URL(url)
    return parsed.pathname.match(/\/short-video\/([^/?]+)/)?.[1]
      || parsed.pathname.match(/\/fw\/(?:photo|long-video)\/([^/?]+)/)?.[1]
  } catch {
    return undefined
  }
}

export const normalizeKuaishouUrl = async (
  url: string,
  expandUrl: (url: string) => Promise<string> = async input => input
) => {
  const expanded = matchesHost(hostnameOf(url), kuaishouShortHosts) ? await expandUrl(url) : url
  const id = extractKuaishouVideoId(expanded)
  return id ? `https://www.kuaishou.com/short-video/${id}` : undefined
}

export const resolveKuaishou = async (url: string, generalApis: string[]): Promise<ResolverResult> => {
  let normalized: string | undefined
  try {
    normalized = await normalizeKuaishouUrl(url, input => resolveResolverRedirectUrl(input))
  } catch (error) {
    return resolverFailure('kuaishou', '快手', error instanceof Error ? error.message : String(error))
  }

  if (!normalized) {
    return resolverFailure('kuaishou', '快手', '无法识别快手视频 ID')
  }

  return resolveByGeneralApis('快手', normalized, generalApis, {
    platform: 'kuaishou',
    pageUrl: normalized
  })
}
