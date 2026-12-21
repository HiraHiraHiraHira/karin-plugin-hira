import * as node_karin from "node-karin";
import { Message } from "node-karin";

//#region src/apps/meme.d.ts
declare const memeHandler: (e: Message, next?: () => unknown) => Promise<unknown>;
declare const meme: node_karin.Command<keyof node_karin.MessageEventMap>;
//#endregion
export { meme, memeHandler };
