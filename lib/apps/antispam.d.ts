import { GroupMessage } from "node-karin";

//#region src/apps/antispam.d.ts
/** 群号白名单：空 = 所有群；支持逗号/空格/换行分隔 */
declare const parseGroupIds: (raw: string) => string[];
declare const handleAntispam: (e: GroupMessage) => Promise<void>;
/** 只观察不拦截：先放行后续插件，再异步判断，避免拖慢正常命令 */
declare const antispam: number;
//# sourceMappingURL=antispam.d.ts.map

//#endregion
export { antispam, handleAntispam, parseGroupIds };
//# sourceMappingURL=antispam.d.ts.map