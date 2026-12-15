import * as node_karin19 from "node-karin";
import { Message, checkPkgUpdate } from "node-karin";

//#region src/update/service.d.ts
type HookNext = () => unknown | Promise<unknown>;
declare const handleHiraUpdate: (e: Message) => Promise<void>;
declare const checkAndNotifyUpdate: (options?: {
  scheduled?: boolean;
}) => Promise<boolean>;
declare const handleHiraUpdateReply: (e: Message, next?: HookNext) => Promise<void>;
//#endregion
//#region src/update/source.d.ts

declare const resolveGitUpdateTarget: (pluginPath?: string, cwd?: string) => {
  path: string;
  refreshInstall: boolean;
} | undefined;
declare const resolveUpdateCheckSource: (pluginPath?: string, cwd?: string) => "none" | "npm" | "git";
//#endregion
//#region src/update/state.d.ts
declare const UPDATE_LOCK_KEY = "hira:update:lock";
declare const UPDATE_MSGID_KEY = "hira:update:msgId";
declare const UPDATE_LAST_CHECK_KEY = "hira:update:lastCheckAt";
//#endregion
//#region src/apps/update.d.ts
declare const updateReg: RegExp;
declare const hiraUpdateHook: number;
declare const hiraUpdateCommand: node_karin19.Command<keyof node_karin19.MessageEventMap>;
declare const update: node_karin19.Task;
//# sourceMappingURL=update.d.ts.map

//#endregion
export { UPDATE_LAST_CHECK_KEY, UPDATE_LOCK_KEY, UPDATE_MSGID_KEY, checkAndNotifyUpdate, handleHiraUpdate, handleHiraUpdateReply, hiraUpdateCommand, hiraUpdateHook, resolveGitUpdateTarget, resolveUpdateCheckSource, update, updateReg };
//# sourceMappingURL=update.d.ts.map