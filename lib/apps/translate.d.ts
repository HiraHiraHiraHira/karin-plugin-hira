import * as node_karin25 from "node-karin";
import { Message } from "node-karin";

//#region src/shared/quotedMessage.d.ts
/** 从消息元素里取引用段的 messageId：引用段只带 id，正文要再用 getMsg 取一次。 */
declare const findQuotedMessageId: (elements: unknown) => string | undefined;
/**
 * 取 getMsg 返回值里的正文元素。
 * karin 现行实现的返回体是 MessageResponse，正文在 elements；旧适配器只给 message。
 */

/**
 * 引用消息的纯文本：只拼 text 段并 trim，避免图片/表情占位串污染翻译等下游。
 */
declare const extractQuotedText: (e: Message) => Promise<string | undefined>;
//# sourceMappingURL=quotedMessage.d.ts.map
//#endregion
//#region src/apps/translate.d.ts
declare const translateReg: RegExp;
declare const translateHandler: (e: Message, next?: () => unknown) => Promise<unknown>;
declare const translate: node_karin25.Command<keyof node_karin25.MessageEventMap>;
//# sourceMappingURL=translate.d.ts.map

//#endregion
export { extractQuotedText, findQuotedMessageId as findReplyId, translate, translateHandler, translateReg };
//# sourceMappingURL=translate.d.ts.map