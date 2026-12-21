import * as node_karin from "node-karin";

//#region src/apps/musicCardStatus.d.ts
declare const musicCardStatusReg: RegExp;
declare const musicCardStatusText: () => string;
declare const musicCardStatus: node_karin.Command<keyof node_karin.MessageEventMap>;
//#endregion
export { musicCardStatus, musicCardStatusReg, musicCardStatusText };
