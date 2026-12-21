import * as node_karin7 from "node-karin";
import { Message } from "node-karin";

//#region src/apps/meme.d.ts
declare const memeHandler: (e: Message, next?: () => unknown) => Promise<unknown>;
declare const meme: node_karin7.Command<keyof node_karin7.MessageEventMap>;
//# sourceMappingURL=meme.d.ts.map

//#endregion
export { meme, memeHandler };
//# sourceMappingURL=meme.d.ts.map