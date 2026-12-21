import * as node_karin from "node-karin";

//#region src/apps/resolvers.d.ts
declare const resolverReg: RegExp;
declare const resolvers: node_karin.Command<keyof node_karin.MessageEventMap>;
//#endregion
export { resolverReg, resolvers };
