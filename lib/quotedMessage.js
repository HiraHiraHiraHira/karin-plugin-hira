//#region src/shared/quotedMessage.ts
/** 从消息元素里取引用段的 messageId：引用段只带 id，正文要再用 getMsg 取一次。 */
const findQuotedMessageId = (elements) => {
	if (!Array.isArray(elements)) return void 0;
	for (const el of elements) {
		if (!el || typeof el !== "object") continue;
		const record = el;
		if (record.type === "reply" && typeof record.messageId === "string" && record.messageId) return record.messageId;
	}
};
/**
* 取 getMsg 返回值里的正文元素。
* karin 现行实现的返回体是 MessageResponse，正文在 elements；旧适配器只给 message。
*/
const readMessageElements = (message) => {
	if (!message || typeof message !== "object") return void 0;
	const record = message;
	for (const key of ["elements", "message"]) {
		const value = record[key];
		if (Array.isArray(value)) return value;
	}
};
/**
* 引用消息的纯文本：只拼 text 段并 trim，避免图片/表情占位串污染翻译等下游。
*/
const extractQuotedText = async (e) => {
	const replyId = findQuotedMessageId(e.elements);
	if (!replyId) return void 0;
	try {
		const elements = readMessageElements(await e.bot.getMsg(e.contact, replyId));
		if (!elements) return void 0;
		return elements.filter((el) => el !== null && typeof el === "object" && "type" in el).filter((el) => el.type === "text").map((el) => typeof el.text === "string" ? el.text : "").join("").trim() || void 0;
	} catch {
		return;
	}
};
//#endregion
export { findQuotedMessageId as n, readMessageElements as r, extractQuotedText as t };

//# sourceMappingURL=quotedMessage.js.map