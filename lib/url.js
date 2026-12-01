//#region src/resolvers/utils.ts
const asRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value) ? value : void 0;
const recordList = (value) => Array.isArray(value) ? value.map(asRecord).filter((item) => Boolean(item)) : [];
const firstString = (...values) => {
	for (const value of values) {
		if (typeof value === "string" && value.trim()) return value.trim();
		if (typeof value === "number" && Number.isFinite(value)) return String(value);
	}
};
const firstText = (...values) => {
	for (const value of values) if (typeof value === "string" && value.trim()) return value.trim();
};
const firstInt = (...values) => {
	for (const value of values) {
		if (typeof value === "number" && Number.isFinite(value)) return value;
		if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number.parseInt(value.trim(), 10);
	}
};
const toFiniteNumber = (value, fallback) => {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
};
const pushUnique = (items, value) => {
	const text = firstText(value);
	if (text && !items.includes(text)) items.push(text);
};
const uniqueStrings = (values) => {
	const seen = /* @__PURE__ */ new Set();
	return values.filter((value) => {
		if (seen.has(value)) return false;
		seen.add(value);
		return true;
	});
};
const matchesHost = (hostname, domains) => {
	if (!hostname) return false;
	const host = hostname.toLowerCase();
	return (typeof domains === "string" ? [domains] : domains).some((domain) => host === domain || host.endsWith(`.${domain}`));
};
const resolverFailure = (platform, displayName, reason) => ({
	platform,
	displayName,
	ok: false,
	reason
});
const decodeHtmlEntities = (text) => text.replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, "\"").replace(/&#39;/gi, "'").replace(/&amp;/gi, "&");
const stripHtmlText = (html) => decodeHtmlEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")).trim();
/**
* 从 start 起找到第一个 `{` 并做括号配平扫描，跳过字符串字面量内的括号与转义引号。
*/
const extractBalancedJson = (text, start = 0) => {
	const open = text.indexOf("{", start);
	if (open < 0) return void 0;
	let depth = 0;
	let inString = false;
	let escaped = false;
	for (let index = open; index < text.length; index++) {
		const char = text[index];
		if (inString) {
			if (escaped) escaped = false;
			else if (char === "\\") escaped = true;
			else if (char === "\"") inString = false;
			continue;
		}
		if (char === "\"") {
			inString = true;
			continue;
		}
		if (char === "{") depth++;
		else if (char === "}") {
			depth--;
			if (depth === 0) return text.slice(open, index + 1);
		}
	}
};
const parseJsonObjectFrom = (text, start = 0) => {
	const slice = extractBalancedJson(text, start);
	if (!slice) return void 0;
	try {
		return asRecord(JSON.parse(slice));
	} catch {
		return;
	}
};
/**
* 仅将 JSON 字符串字面量之外的裸标识符 `undefined` 替换为 `null`，
* 避免全局 `.replace(/undefined/g, 'null')` 破坏正文/标题/URL 里的正常文本。
*/
const replaceUndefinedJsonValues = (raw) => {
	let out = "";
	let inString = false;
	let escaped = false;
	for (let i = 0; i < raw.length;) {
		const ch = raw[i];
		if (inString) {
			out += ch;
			if (escaped) escaped = false;
			else if (ch === "\\") escaped = true;
			else if (ch === "\"") inString = false;
			i += 1;
			continue;
		}
		if (ch === "\"") {
			inString = true;
			out += ch;
			i += 1;
			continue;
		}
		if (raw.startsWith("undefined", i) && (i === 0 || !/[A-Za-z0-9_$]/.test(raw[i - 1])) && (i + 9 >= raw.length || !/[A-Za-z0-9_$]/.test(raw[i + 9]))) {
			out += "null";
			i += 9;
			continue;
		}
		out += ch;
		i += 1;
	}
	return out;
};
//#endregion
//#region src/resolvers/url.ts
const trailingPunctuation = /[，。！？、；;,.!?]+$/;
const cjkBoundary = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
const normalizeSharedUrl = (url) => {
	return url.replaceAll("\\/", "/").replace(/^https:(?!\/\/)\//, "https://").replace(/^http:(?!\/\/)\//, "http://").replace(trailingPunctuation, "");
};
/**
* QQ 分享卡片会把自己的登录凭据塞进 jumpUrl，解析请求和对外回显都不能带出去。
* 只作用于分享卡 jumpUrl；裸 `key`/`token` 是许多站点链接的功能参数，删掉会改坏链接，因此不收。
*/
const trackingCredential = /^(?:p_skey|skey|access_token|pass_ticket|ticket|clientkey|wxuin)$/i;
const stripTrackingCredentials = (url) => {
	try {
		const parsed = new URL(url);
		const credentials = [...parsed.searchParams.keys()].filter((key) => trackingCredential.test(key));
		if (credentials.length === 0) return url;
		for (const key of credentials) parsed.searchParams.delete(key);
		return parsed.toString();
	} catch {
		return url;
	}
};
const stringField = (value) => typeof value === "string" && value ? value : void 0;
const extractShareCardMeta = (message) => {
	const marker = message.indexOf("[json:");
	const news = asRecord(asRecord(parseJsonObjectFrom(message, marker >= 0 ? marker + 6 : 0)?.meta)?.news);
	if (!news) return void 0;
	const jumpUrl = stringField(news.jumpUrl || news.url);
	const meta = {
		jumpUrl: jumpUrl ? stripTrackingCredentials(normalizeSharedUrl(jumpUrl)) : void 0,
		title: stringField(news.title),
		desc: stringField(news.desc),
		preview: stringField(news.preview),
		tag: stringField(news.tag)
	};
	return Object.values(meta).some(Boolean) ? meta : void 0;
};
/** `[^\s"'<>]+` 会把中文正文一起吃进 token，所以先按首个中文标点或汉字截断。 */
const trimUrlToken = (token) => {
	const boundaryIndex = token.search(cjkBoundary);
	return (boundaryIndex >= 0 ? token.slice(0, boundaryIndex) : token).replace(trailingPunctuation, "");
};
const bareBvidPattern = /(?<![\p{L}\p{N}])BV[1-9A-HJ-NP-Za-km-z]{10}(?![\p{L}\p{N}_])(?!\.\w{1,4}\b)/u;
const bareAcPattern = /(?<![\p{L}\p{N}])ac\d{6,}(?![\p{L}\p{N}_])/u;
/** 聊天里常见的裸 ID（无链接纯文本分享）：补全成可解析的完整 URL。 */
const expandBareShareId = (message) => {
	const bvid = message.match(bareBvidPattern)?.[0];
	if (bvid) return `https://www.bilibili.com/video/${bvid.replace(/^bv/i, "BV")}`;
	const ac = message.match(bareAcPattern)?.[0];
	if (ac) return `https://www.acfun.cn/v/${ac}`;
};
const extractFirstUrl = (message) => {
	const shareMeta = extractShareCardMeta(message);
	if (shareMeta?.jumpUrl) return shareMeta.jumpUrl;
	const normalized = normalizeSharedUrl(message);
	const token = normalized.match(/https?:\/\/[^\s"'<>]+/)?.[0];
	if (token) return trimUrlToken(token);
	return expandBareShareId(normalized);
};
const hostnameOf = (url) => {
	try {
		return new URL(url).hostname.toLowerCase();
	} catch {
		return;
	}
};
//#endregion
export { toFiniteNumber as _, decodeHtmlEntities as a, firstString as c, parseJsonObjectFrom as d, pushUnique as f, stripHtmlText as g, resolverFailure as h, asRecord as i, firstText as l, replaceUndefinedJsonValues as m, extractShareCardMeta as n, extractBalancedJson as o, recordList as p, hostnameOf as r, firstInt as s, extractFirstUrl as t, matchesHost as u, uniqueStrings as v };

//# sourceMappingURL=url.js.map