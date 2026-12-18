import * as node_karin15 from "node-karin";
import { Message } from "node-karin";

//#region src/apps/meme.d.ts
declare const memeHandler: (e: Message, next?: () => unknown) => Promise<unknown>;
declare const meme: node_karin15.Command<keyof node_karin15.MessageEventMap>;
//# sourceMappingURL=meme.d.ts.map

//#endregion
export { meme, memeHandler };
//# sourceMappingURL=meme.d.ts.map