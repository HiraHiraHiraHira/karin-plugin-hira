export type DeviceLayout = 'mobile' | 'desktop'

const mobilePageWidthBreakpoint = 768

const getPageWidth = (): number => document.documentElement.clientWidth || window.innerWidth

const hasMobileUserAgent = (): boolean => {
  const userAgent = navigator.userAgent.toLowerCase()
  const mobileKeywords = [
    'android',
    'webos',
    'iphone',
    'ipad',
    'ipod',
    'blackberry',
    'windows phone',
    'mobile'
  ]

  return mobileKeywords.some(keyword => userAgent.includes(keyword))
}

export const detectDevice = (): DeviceLayout => {
  if (hasMobileUserAgent() || getPageWidth() <= mobilePageWidthBreakpoint) {
    return 'mobile'
  }
  return 'desktop'
}
