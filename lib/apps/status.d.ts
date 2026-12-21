import * as node_karin from "node-karin";
import { Message } from "node-karin";

//#region src/apps/status.d.ts
declare const statusReg: RegExp;
declare const cleanupReg: RegExp;
declare const statusText: () => string;
declare const replyStatus: (e: Message) => Promise<void>;
declare const status: node_karin.Command<keyof node_karin.MessageEventMap>;
declare const cleanup: node_karin.Command<keyof node_karin.MessageEventMap>;
//#endregion
export { cleanup, cleanupReg, replyStatus, status, statusReg, statusText };
