import * as node_karin from "node-karin";
import { Message } from "node-karin";

//#region src/apps/light.d.ts
declare const lightHandler: (e: Message, next?: () => unknown) => Promise<unknown>;
declare const light: node_karin.Command<keyof node_karin.MessageEventMap>;
//#endregion
export { light, lightHandler };
