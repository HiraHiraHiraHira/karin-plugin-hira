import karin from 'node-karin'

import { musicCookieReg, musicReg } from '@/music/commandParser'
import { handleMusicMessage } from '@/music/controller'
import { handleMusicCookieMessage } from '@/music/cookieController'

export { musicCookieReg, musicReg }

export const musicCookie = karin.command(musicCookieReg, handleMusicCookieMessage, {
  name: 'Hira-音乐Cookie'
})

export const music = karin.command(musicReg, handleMusicMessage, {
  name: 'Hira-点歌'
})
