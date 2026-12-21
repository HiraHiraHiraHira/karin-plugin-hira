import * as node_karin11 from "node-karin";

//#region src/music/commandParser.d.ts

/**
 * 命令门禁与解析器共享同一套词表，避免 `apps/music.ts` 与 `commandParser.ts` 各自维护导致漂移。
 */
declare const musicReg: RegExp;
declare const musicCookieReg: RegExp;
/** 裸数字消息在无点歌会话时应放行给其他插件，避免误吞群聊里的普通数字。 */
//#endregion
//#region src/apps/music.d.ts
declare const musicCookie: node_karin11.Command<keyof node_karin11.MessageEventMap>;
declare const music: node_karin11.Command<keyof node_karin11.MessageEventMap>;
//# sourceMappingURL=music.d.ts.map

//#endregion
export { music, musicCookie, musicCookieReg, musicReg };
//# sourceMappingURL=music.d.ts.map