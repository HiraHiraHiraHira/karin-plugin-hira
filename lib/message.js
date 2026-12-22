import { d as replaceFileAtomicSync, t as Config } from "./config.js";
import { a as dedupeImageUrls, c as isUsableImageUrl, i as buildResolverPreviewCardHtml, m as buildMusicListCardHtml, n as renderCardImage, o as dedupeRichContentBlocks, r as buildResolverCardHtml, s as imageQuality, t as logCardRenderFailure, u as buildErrorCardHtml } from "./cardRender.js";
import { a as withTempScope, n as createTempFilePath } from "./temp.js";
import { common, logger, segment } from "node-karin";
import * as fs$1 from "node:fs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import axios from "axios";
import https from "node:https";
import dns from "node:dns/promises";
import net from "node:net";
import { Buffer as Buffer$1 } from "node:buffer";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
//#region src/services/http.ts
const DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const defaultRequestHeaders = { "User-Agent": DEFAULT_USER_AGENT };
const insecureHttpsAgent = new https.Agent({ rejectUnauthorized: false });
var RetryableHttpError = class extends Error {
	constructor(message, options) {
		super(message, options);
		this.name = "RetryableHttpError";
	}
};
const buildHeaders = (options) => ({
	...options.defaultHeaders === false ? {} : defaultRequestHeaders,
	...options.headers
});
/** 脱敏 URL 中内嵌的账号密码（http(s)://user:pass@host -> http(s)://***@host），避免代理凭据泄露到日志或群消息。 */
const redactUrlCredentials = (text) => text.replace(/\b(https?:\/\/)([^/\s:@]+):([^/\s@]*)@/gi, "$1***@");
const errorMessage$1 = (error) => redactUrlCredentials(error instanceof Error ? error.message : String(error));
const isAbortLike = (error) => {
	if (!error || typeof error !== "object") return false;
	const { name, code } = error;
	return name === "AbortError" || name === "CanceledError" || code === "ERR_CANCELED";
};
const toAxiosProxy = (proxy) => {
	let parsed;
	try {
		parsed = new URL(proxy);
	} catch {
		throw new Error("代理地址无效");
	}
	if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("代理只支持 http 或 https 地址");
	return {
		protocol: parsed.protocol.slice(0, -1),
		host: parsed.hostname,
		port: Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80),
		...parsed.username || parsed.password ? { auth: {
			username: decodeURIComponent(parsed.username),
			password: decodeURIComponent(parsed.password)
		} } : {}
	};
};
const headersFromAxios = (value) => {
	const headers = new Headers();
	for (const [key, item] of Object.entries(value)) {
		if (item === void 0 || item === null) continue;
		headers.set(key, Array.isArray(item) ? item.join(", ") : String(item));
	}
	return headers;
};
const isAxiosSizeLimitError = (error) => {
	if (!error || typeof error !== "object") return false;
	const record = error;
	const message = typeof record.message === "string" ? record.message : "";
	return record.code === "ERR_BAD_RESPONSE" && /maxContentLength|maxBodyLength/i.test(message);
};
const nullBodyStatuses = new Set([
	101,
	204,
	205,
	304
]);
const readNodeStreamBytes = async (stream, maxBytes, signal) => {
	const chunks = [];
	let total = 0;
	return new Promise((resolve, reject) => {
		let settled = false;
		const cleanup = () => {
			signal?.removeEventListener("abort", onAbort);
			stream.off?.("data", onData);
			stream.off?.("end", onEnd);
			stream.off?.("error", onError);
			stream.off?.("close", onClose);
		};
		const fail = (err) => {
			if (settled) return;
			settled = true;
			cleanup();
			stream.destroy?.();
			reject(err);
		};
		const onAbort = () => {
			fail(new DOMException("The operation was aborted.", "AbortError"));
		};
		const onData = (chunk) => {
			if (settled) return;
			const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			total += buf.byteLength;
			if (maxBytes !== void 0 && total > maxBytes) {
				fail(/* @__PURE__ */ new Error(`响应超过 ${maxBytes} 字节限制`));
				return;
			}
			chunks.push(buf);
		};
		const onEnd = () => {
			if (settled) return;
			settled = true;
			cleanup();
			resolve(Buffer.concat(chunks, total));
		};
		const onError = (err) => {
			if (signal?.aborted) {
				onAbort();
				return;
			}
			fail(err instanceof Error ? err : new Error(String(err)));
		};
		const onClose = () => {
			if (settled) return;
			if (signal?.aborted) {
				onAbort();
				return;
			}
			fail(new RetryableHttpError("网络请求失败：响应流提前关闭"));
		};
		if (signal) {
			if (signal.aborted) {
				onAbort();
				return;
			}
			signal.addEventListener("abort", onAbort, { once: true });
		}
		stream.on("data", onData);
		stream.on("end", onEnd);
		stream.on("error", onError);
		stream.on("close", onClose);
	});
};
const requestViaAxios = async (url, options) => {
	const proxy = options.proxy?.trim();
	const timeoutMs = options.timeoutMs ?? 15e3;
	const { signal, didTimeout, cleanup } = createAbortSignal(timeoutMs, options.signal);
	try {
		const response = await axios.request({
			url,
			method: options.method || "GET",
			data: options.body,
			headers: buildHeaders(options),
			timeout: timeoutMs,
			...proxy ? { proxy: toAxiosProxy(proxy) } : {},
			...options.insecure ? { httpsAgent: insecureHttpsAgent } : {},
			responseType: "stream",
			maxContentLength: options.maxBytes ?? -1,
			maxBodyLength: options.maxBytes ?? -1,
			maxRedirects: options.maxRedirects ?? (options.redirect === "manual" ? 0 : 5),
			signal,
			validateStatus: () => true
		}).catch((error) => {
			if (didTimeout()) throw new RetryableHttpError(`请求超时（${timeoutMs} ms）`, { cause: error });
			if (isAbortLike(error)) throw error;
			if (isAxiosSizeLimitError(error) && options.maxBytes !== void 0) throw new Error(`响应超过 ${options.maxBytes} 字节限制`, { cause: error });
			throw new RetryableHttpError(`网络请求失败：${errorMessage$1(error)}`, { cause: error });
		});
		const rawData = response.data;
		const responseHeaders = headersFromAxios(response.headers);
		const contentLength = Number(responseHeaders.get("content-length"));
		if (options.maxBytes !== void 0 && Number.isFinite(contentLength) && contentLength > options.maxBytes) {
			if (rawData && typeof rawData === "object" && "destroy" in rawData && typeof rawData.destroy === "function") rawData.destroy();
			throw new Error(`响应超过 ${options.maxBytes} 字节限制`);
		}
		const isReadableStream = Boolean(rawData && typeof rawData === "object" && "on" in rawData && typeof rawData.on === "function");
		let data;
		try {
			data = isReadableStream ? await readNodeStreamBytes(rawData, options.maxBytes, signal) : Buffer.isBuffer(rawData) ? rawData : Buffer.from(rawData instanceof ArrayBuffer ? new Uint8Array(rawData) : String(rawData || ""));
		} catch (error) {
			if (didTimeout()) throw new RetryableHttpError(`请求超时（${timeoutMs} ms）`, { cause: error });
			throw error;
		}
		if (options.maxBytes !== void 0 && data.byteLength > options.maxBytes) throw new Error(`响应超过 ${options.maxBytes} 字节限制`);
		const body = nullBodyStatuses.has(response.status) ? null : new Uint8Array(data);
		return new Response(body, {
			status: response.status,
			statusText: response.statusText,
			headers: responseHeaders
		});
	} finally {
		cleanup();
	}
};
const createAbortSignal = (timeoutMs, external) => {
	const controller = new AbortController();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);
	const onExternalAbort = () => controller.abort();
	if (external) if (external.aborted) controller.abort();
	else external.addEventListener("abort", onExternalAbort, { once: true });
	return {
		signal: controller.signal,
		didTimeout: () => timedOut,
		cleanup: () => {
			clearTimeout(timer);
			external?.removeEventListener("abort", onExternalAbort);
		}
	};
};
const fetchResponseOnce = async (url, options = {}) => {
	if (options.insecure && options.proxy?.trim()) throw new Error("insecure 请求不支持代理，请二选一");
	if (options.proxy?.trim() || options.insecure) return requestViaAxios(url, options);
	const timeoutMs = options.timeoutMs ?? 15e3;
	const { signal, didTimeout, cleanup } = createAbortSignal(timeoutMs, options.signal);
	let response;
	try {
		response = await fetch(url, {
			method: options.method,
			body: options.body,
			headers: buildHeaders(options),
			redirect: options.redirect,
			signal
		});
	} catch (error) {
		if (didTimeout()) throw new RetryableHttpError(`请求超时（${timeoutMs} ms）`, { cause: error });
		if (isAbortLike(error)) throw error;
		throw new RetryableHttpError(`网络请求失败：${errorMessage$1(error)}`, { cause: error });
	} finally {
		cleanup();
	}
	const contentLength = Number(response.headers.get("content-length"));
	if (options.maxBytes !== void 0 && Number.isFinite(contentLength) && contentLength > options.maxBytes) {
		await response.body?.cancel();
		throw new Error(`响应超过 ${options.maxBytes} 字节限制`);
	}
	return response;
};
const httpRetryAttempts = 3;
const retryableStatus = (status) => status >= 500;
const sleepWithBackoff = (baseDelay, attempt) => {
	const ms = baseDelay * 2 ** attempt;
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolve) => setTimeout(resolve, ms));
};
/**
* fetch 只把网络层失败抛成 TypeError/AbortError, 其余(如体积超限、insecure+proxy 冲突)都是
* 确定性错误, 重试只会放大问题. axios/fetch 包装后的瞬时故障统一通过 RetryableHttpError 标记.
*/
const isRetryableNetworkError = (error) => {
	if (error instanceof RetryableHttpError) return true;
	if (!error || typeof error !== "object") return false;
	const { code, name } = error;
	if (typeof code === "string" && /^(?:ECONNRESET|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNABORTED|UND_ERR_)/.test(code)) return true;
	return name === "TypeError" || name === "AbortError" || name === "FetchError";
};
const isIdempotentMethod = (method) => {
	const normalized = (method || "GET").toUpperCase();
	return normalized === "GET" || normalized === "HEAD" || normalized === "OPTIONS";
};
/**
* 网络错误和 5xx 做 3 次指数退避重试; 4xx/业务体超限等确定性失败立即抛出.
* 非幂等方法（如 POST）默认不自动重试，避免 AI/翻译接口重复扣费或放大延迟。
*/
const fetchResponse = async (url, options = {}) => {
	const maxAttempts = options.retry ?? isIdempotentMethod(options.method) ? httpRetryAttempts : 1;
	const delay = Math.max(0, options.retryDelayMs ?? 200);
	for (let attempt = 0;; attempt++) {
		try {
			const response = await fetchResponseOnce(url, options);
			if (!retryableStatus(response.status) || attempt >= maxAttempts - 1) return response;
			try {
				await response.body?.cancel();
			} catch {}
		} catch (error) {
			if (options.signal?.aborted || !isRetryableNetworkError(error) || attempt >= maxAttempts - 1) throw error;
		}
		await sleepWithBackoff(delay, attempt);
	}
};
const readResponseBytes = async (response, maxBytes, signal) => {
	const contentLength = Number(response.headers.get("content-length"));
	if (maxBytes !== void 0 && Number.isFinite(contentLength) && contentLength > maxBytes) {
		await response.body?.cancel();
		throw new Error(`响应超过 ${maxBytes} 字节限制`);
	}
	if (!response.body || typeof response.body.getReader !== "function") {
		const bytes = Buffer.from(await response.arrayBuffer());
		if (maxBytes !== void 0 && bytes.byteLength > maxBytes) throw new Error(`响应超过 ${maxBytes} 字节限制`);
		return bytes;
	}
	const reader = response.body.getReader();
	const onAbort = () => {
		reader.cancel().catch(() => void 0);
	};
	if (signal) {
		if (signal.aborted) {
			onAbort();
			throw new DOMException("The operation was aborted.", "AbortError");
		}
		signal.addEventListener("abort", onAbort, { once: true });
	}
	const chunks = [];
	let total = 0;
	try {
		while (true) {
			if (signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
			const { done, value } = await reader.read();
			if (done) break;
			if (!value) continue;
			total += value.byteLength;
			if (maxBytes !== void 0 && total > maxBytes) {
				await reader.cancel().catch(() => void 0);
				throw new Error(`响应超过 ${maxBytes} 字节限制`);
			}
			chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
		}
		return Buffer.concat(chunks, total);
	} finally {
		signal?.removeEventListener("abort", onAbort);
		reader.releaseLock();
	}
};
const assertOk = (response) => {
	if (!response.ok) throw new Error(`接口返回 HTTP ${response.status}`);
};
const fetchResponseAndBytes = async (url, options = {}) => {
	const timeoutMs = options.timeoutMs ?? 15e3;
	const response = await fetchResponse(url, options);
	try {
		assertOk(response);
	} catch (error) {
		await response.body?.cancel().catch(() => void 0);
		throw error;
	}
	const { signal, didTimeout, cleanup } = createAbortSignal(timeoutMs, options.signal);
	try {
		return {
			response,
			bytes: await readResponseBytes(response, options.maxBytes, signal)
		};
	} catch (error) {
		if (didTimeout()) throw new Error(`请求超时（${timeoutMs} ms）`);
		throw error;
	} finally {
		cleanup();
	}
};
const fetchJson = async (url, options = {}) => {
	const { response, bytes } = await fetchResponseAndBytes(url, options);
	const text = bytes.toString("utf8");
	try {
		return JSON.parse(text);
	} catch {
		const preview = text.slice(0, 60).replace(/\s+/g, " ");
		throw new Error(`接口返回的不是 JSON（HTTP ${response.status}，开头：${preview}）`);
	}
};
const fetchText = async (url, options = {}) => {
	const { bytes } = await fetchResponseAndBytes(url, options);
	return bytes.toString("utf8");
};
const stripSensitiveHeaders = (headers) => {
	if (!headers) return void 0;
	const filtered = {};
	for (const [key, value] of Object.entries(headers)) {
		const lower = key.toLowerCase();
		if (lower === "cookie" || lower === "authorization") continue;
		filtered[key] = value;
	}
	return filtered;
};
const resolveRedirectUrl = async (url, options = {}) => {
	let current = url;
	let currentHeaders = options.headers;
	const maxRedirects = options.maxRedirects ?? 5;
	for (let count = 0; count <= maxRedirects; count++) {
		const response = await fetchResponse(current, {
			...options,
			headers: currentHeaders,
			redirect: "manual",
			maxRedirects: 0
		});
		try {
			if (response.status < 300 || response.status >= 400) {
				assertOk(response);
				return current;
			}
			const location = response.headers.get("location");
			if (!location) throw new Error(`HTTP ${response.status} 重定向缺少 Location`);
			const currentOrigin = new URL(current).origin;
			const nextUrl = new URL(location, current);
			if (!["http:", "https:"].includes(nextUrl.protocol)) throw new Error(`重定向目标协议不受支持：${nextUrl.protocol}`);
			if (nextUrl.origin !== currentOrigin) currentHeaders = stripSensitiveHeaders(currentHeaders);
			current = nextUrl.toString();
		} finally {
			await response.body?.cancel().catch(() => void 0);
		}
	}
	throw new Error("重定向次数超过限制");
};
//#endregion
//#region src/summary/urlSafety.ts
const maxRedirects = 5;
const maxPageBytes = 2 * 1024 * 1024;
const pageTimeoutMs = 2e4;
const ipv4ToNumber = (address) => address.split(".").reduce((total, part) => total * 256 + Number(part), 0);
const blockedIpv4Ranges = [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4]
].map(([base, prefix]) => {
	const start = ipv4ToNumber(base);
	return [start, start + 2 ** (32 - prefix)];
});
const isBlockedIpv4 = (address) => {
	const value = ipv4ToNumber(address);
	return blockedIpv4Ranges.some(([start, end]) => value >= start && value < end);
};
const expandIpv6 = (address) => {
	let clean = address.toLowerCase().split("%")[0];
	const lastColon = clean.lastIndexOf(":");
	if (lastColon !== -1 && clean.includes(".")) {
		const ipv4Tail = clean.slice(lastColon + 1);
		if (!net.isIPv4(ipv4Tail)) return void 0;
		const octets = ipv4Tail.split(".").map(Number);
		const high = (octets[0] << 8 | octets[1]).toString(16);
		const low = (octets[2] << 8 | octets[3]).toString(16);
		clean = `${clean.slice(0, lastColon + 1)}${high}:${low}`;
	}
	const halves = clean.split("::");
	if (halves.length > 2) return void 0;
	const head = halves[0] ? halves[0].split(":").filter(Boolean) : [];
	const tail = halves[1] ? halves[1].split(":").filter(Boolean) : [];
	const missing = halves.length === 2 ? 8 - head.length - tail.length : 0;
	if (missing < 0 || halves.length === 1 && head.length !== 8) return void 0;
	const parts = [
		...head,
		...Array.from({ length: missing }, () => "0"),
		...tail
	];
	if (parts.length !== 8 || parts.some((part) => !/^[0-9a-f]{1,4}$/.test(part))) return void 0;
	return parts.map((part) => Number.parseInt(part, 16));
};
const isBlockedIpv6 = (address) => {
	const parts = expandIpv6(address);
	if (!parts) return true;
	if (parts.slice(0, 7).every((part) => part === 0) && (parts[7] === 0 || parts[7] === 1)) return true;
	const first = parts[0];
	if ((first & 65024) === 64512) return true;
	if ((first & 65472) === 65152) return true;
	if ((first & 65472) === 65216) return true;
	if ((first & 65280) === 65280) return true;
	if (parts[0] === 8193 && parts[1] === 3512) return true;
	if (parts[0] === 16383 && (parts[1] & 61440) === 0) return true;
	if (parts[0] === 256 && parts[1] === 0 && parts[2] === 0 && parts[3] === 0) return true;
	if (parts[0] === 8193 && parts[1] === 2 && parts[2] === 0) return true;
	if (parts[0] === 8193 && ((parts[1] & 65520) === 16 || (parts[1] & 65520) === 32)) return true;
	if (parts.slice(0, 5).every((part) => part === 0) && (parts[5] === 65535 || parts[5] === 0)) return isBlockedIpv4(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
	if (parts.slice(0, 4).every((part) => part === 0) && parts[4] === 65535 && parts[5] === 0) return isBlockedIpv4(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
	if (parts[0] === 8193 && parts[1] === 0) return true;
	if (parts[0] === 100 && parts[1] === 65435 && parts[2] === 1) return true;
	if (parts[0] === 100 && parts[1] === 65435 && parts.slice(2, 6).every((part) => part === 0)) return isBlockedIpv4(`${parts[6] >> 8}.${parts[6] & 255}.${parts[7] >> 8}.${parts[7] & 255}`);
	if (parts[0] === 8194) return isBlockedIpv4(`${parts[1] >> 8}.${parts[1] & 255}.${parts[2] >> 8}.${parts[2] & 255}`);
	return false;
};
const isBlockedAddress = (address) => {
	const family = net.isIP(address);
	if (family === 4) return isBlockedIpv4(address);
	if (family === 6) return isBlockedIpv6(address);
	return true;
};
const validateHostname = (hostname) => {
	const normalized = hostname.toLowerCase().replace(/\.$/, "");
	if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "metadata" || normalized === "metadata.google.internal" || normalized.endsWith(".internal") || normalized.endsWith(".local")) throw new Error("网页地址指向受限主机");
};
const validatePublicUrl = async (input, options) => {
	let url;
	try {
		url = new URL(input);
	} catch {
		throw new Error("网页地址无效");
	}
	if (!["http:", "https:"].includes(url.protocol)) throw new Error("网页地址只允许 http 或 https");
	if (url.username || url.password) throw new Error("网页地址不能包含账号密码");
	const hostname = url.hostname.replace(/^\[|\]$/g, "");
	validateHostname(hostname);
	if (net.isIP(hostname) !== 0) {
		if (isBlockedAddress(hostname)) throw new Error("网页地址指向受限地址");
	} else if (!options?.skipDns) {
		let records;
		try {
			records = await dns.lookup(hostname, {
				all: true,
				verbatim: true
			});
		} catch {
			throw new Error("网页地址无法解析");
		}
		if (records.length === 0 || records.some((record) => isBlockedAddress(record.address))) throw new Error("网页地址解析到了受限地址");
	}
	return url;
};
const isRedirect = (status) => status >= 300 && status < 400;
const isAllowedPageContent = (response) => {
	const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
	if (!contentType) return true;
	return contentType === "text/html" || contentType === "application/xhtml+xml" || contentType === "text/plain" || contentType.startsWith("text/");
};
const fetchPublicPageText = async (input) => {
	let current = (await validatePublicUrl(input)).toString();
	for (let count = 0; count <= maxRedirects; count++) {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), pageTimeoutMs);
		try {
			const response = await fetch(current, {
				redirect: "manual",
				headers: { "User-Agent": DEFAULT_USER_AGENT },
				signal: controller.signal
			});
			if (isRedirect(response.status)) {
				const location = response.headers.get("location");
				await response.body?.cancel().catch(() => void 0);
				if (!location) throw new Error(`网页重定向缺少目标地址（HTTP ${response.status}）`);
				current = (await validatePublicUrl(new URL(location, current).toString())).toString();
				continue;
			}
			if (!response.ok) {
				await response.body?.cancel().catch(() => void 0);
				throw new Error(`网页请求失败：HTTP ${response.status}`);
			}
			if (!isAllowedPageContent(response)) {
				await response.body?.cancel().catch(() => void 0);
				throw new Error("目标地址不是可总结的文本网页");
			}
			return (await readResponseBytes(response, maxPageBytes, controller.signal)).toString("utf8");
		} finally {
			clearTimeout(timeout);
		}
	}
	throw new Error("网页重定向次数超过限制");
};
//#endregion
//#region src/runtime/downloader.ts
const maxDownloadRedirects = 5;
const redirectStatuses = new Set([
	301,
	302,
	303,
	307,
	308
]);
const isRejectedTextContentType = (value) => {
	const raw = Array.isArray(value) ? value[0] : value;
	if (typeof raw !== "string") return false;
	const mime = raw.split(";")[0]?.trim().toLowerCase() ?? "";
	if (!mime) return false;
	return mime.startsWith("text/") || mime === "application/json" || mime === "application/xml" || mime === "application/xhtml+xml";
};
const stripSensitiveHeadersOnCrossOrigin = (headers, fromUrl, toUrl) => {
	try {
		if (new URL(fromUrl).origin === new URL(toUrl).origin) return headers;
	} catch {}
	const next = {};
	for (const [key, value] of Object.entries(headers)) {
		const lower = key.toLowerCase();
		if (lower === "cookie" || lower === "authorization") continue;
		next[key] = value;
	}
	return next;
};
const contentLengthOf = (value) => {
	const parsed = Number(typeof value === "string" ? value : void 0);
	return Number.isFinite(parsed) ? parsed : void 0;
};
const byteLimit = (maxBytes) => {
	if (maxBytes === void 0) return void 0;
	let total = 0;
	return new Transform({ transform(chunk, _encoding, callback) {
		total += Buffer.byteLength(chunk);
		if (total > maxBytes) {
			callback(/* @__PURE__ */ new Error(`下载内容超过 ${maxBytes} 字节限制`));
			return;
		}
		callback(null, chunk);
	} });
};
const isWebReadableStream = (body) => typeof body.getReader === "function";
const writeDownloadedBody = async (body, output, maxBytes) => {
	const source = isWebReadableStream(body) ? Readable.fromWeb(body) : body;
	const limiter = byteLimit(maxBytes);
	if (limiter) {
		await pipeline(source, limiter, fs.createWriteStream(output));
		return;
	}
	await pipeline(source, fs.createWriteStream(output));
};
const downloadFile = async (options) => {
	const timeoutMs = options.timeoutMs ?? Math.max(5, Config.runtime.downloadTimeoutSeconds) * 1e3;
	const maxBytes = options.maxBytes;
	const temporaryOutput = `${options.output}.part-${process.pid}-${Math.random().toString(36).slice(2)}`;
	fs.mkdirSync(path.dirname(options.output), { recursive: true });
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);
	try {
		let requestHeaders = {
			"User-Agent": DEFAULT_USER_AGENT,
			...options.headers
		};
		const shouldValidate = Boolean(options.validatePublic);
		const validateOptions = options.validatePublic === "no-dns" ? { skipDns: true } : void 0;
		let currentUrl = shouldValidate ? (await validatePublicUrl(options.url, validateOptions)).toString() : options.url;
		if (options.proxy?.trim()) for (let hop = 0;; hop++) {
			const response = await axios.get(currentUrl, {
				headers: requestHeaders,
				timeout: timeoutMs,
				proxy: toAxiosProxy(options.proxy.trim()),
				responseType: "stream",
				maxRedirects: shouldValidate ? 0 : maxDownloadRedirects,
				signal: controller.signal,
				validateStatus: () => true
			});
			if (shouldValidate && redirectStatuses.has(response.status)) {
				response.data?.destroy?.();
				if (hop >= maxDownloadRedirects) throw new Error("下载重定向次数超过限制");
				const rawLocation = response.headers.location;
				const location = Array.isArray(rawLocation) ? rawLocation[0] : rawLocation;
				if (!location) throw new Error(`下载重定向缺少目标地址（HTTP ${response.status}）`);
				const nextUrl = (await validatePublicUrl(new URL(String(location), currentUrl).toString(), validateOptions)).toString();
				requestHeaders = stripSensitiveHeadersOnCrossOrigin(requestHeaders, currentUrl, nextUrl);
				currentUrl = nextUrl;
				continue;
			}
			if (response.status < 200 || response.status >= 300) {
				response.data?.destroy?.();
				throw new Error(`下载失败：HTTP ${response.status}`);
			}
			if (options.rejectTextResponse && isRejectedTextContentType(response.headers["content-type"])) {
				response.data?.destroy?.();
				throw new Error("下载失败：目标返回了网页或文本错误页而非媒体文件");
			}
			const contentLength = contentLengthOf(response.headers["content-length"]);
			if (maxBytes !== void 0 && contentLength !== void 0 && contentLength > maxBytes) {
				response.data?.destroy?.();
				throw new Error(`下载内容超过 ${maxBytes} 字节限制`);
			}
			await writeDownloadedBody(response.data, temporaryOutput, maxBytes);
			break;
		}
		else for (let hop = 0;; hop++) {
			const response = await fetch(currentUrl, {
				headers: requestHeaders,
				redirect: shouldValidate ? "manual" : "follow",
				signal: controller.signal
			});
			if (shouldValidate && redirectStatuses.has(response.status)) {
				await response.body?.cancel().catch(() => void 0);
				if (hop >= maxDownloadRedirects) throw new Error("下载重定向次数超过限制");
				const location = response.headers.get("location");
				if (!location) throw new Error(`下载重定向缺少目标地址（HTTP ${response.status}）`);
				const nextUrl = (await validatePublicUrl(new URL(location, currentUrl).toString(), validateOptions)).toString();
				requestHeaders = stripSensitiveHeadersOnCrossOrigin(requestHeaders, currentUrl, nextUrl);
				currentUrl = nextUrl;
				continue;
			}
			if (!response.ok || !response.body) {
				await response.body?.cancel().catch(() => void 0);
				throw new Error(`下载失败：HTTP ${response.status}`);
			}
			if (options.rejectTextResponse && isRejectedTextContentType(response.headers.get("content-type"))) {
				await response.body.cancel().catch(() => void 0);
				throw new Error("下载失败：目标返回了网页或文本错误页而非媒体文件");
			}
			const contentLength = contentLengthOf(response.headers.get("content-length"));
			if (maxBytes !== void 0 && contentLength !== void 0 && contentLength > maxBytes) {
				await response.body.cancel();
				throw new Error(`下载内容超过 ${maxBytes} 字节限制`);
			}
			await writeDownloadedBody(response.body, temporaryOutput, maxBytes);
			break;
		}
		replaceFileAtomicSync(temporaryOutput, options.output);
		return options.output;
	} catch (error) {
		fs.rmSync(temporaryOutput, { force: true });
		if (error instanceof Error) {
			const sanitized = redactUrlCredentials(error.message);
			if (sanitized !== error.message) throw new Error(sanitized, { cause: error });
		}
		throw error;
	} finally {
		clearTimeout(timeout);
	}
};
//#endregion
//#region src/services/mediaRetry.ts
/**
* 带签名的查询参数名(大小写不敏感, 覆盖 cos/oss/aws 的 `x-expires` / `X-Amz-Signature` 前缀写法).
* 这类 URL 追加任意参数都会让签名失效, 因此必须原样返回.
*/
const signedQueryKeyPattern = /(?:^|[-_])(?:sign|signature|sig|expires|auth_key|token)$/i;
const hasSignedQuery = (url) => {
	const queryIndex = url.indexOf("?");
	if (queryIndex < 0) return false;
	return url.slice(queryIndex + 1).split("#")[0].split("&").some((pair) => signedQueryKeyPattern.test(pair.split("=")[0]));
};
/**
* 风控重发:首次发送失败(常见图床风控)时,给图片 URL 追加随机查询字节改 hash 后重试一次.
* 参考 R `utils/retry.js` replyWithRetry.仅改 URL,不动本地文件.
* 签名 URL 追加参数只会破坏签名, 故原样返回.
*/
const withCacheBuster = (url) => hasSignedQuery(url) ? url : `${url}${url.includes("?") ? "&" : "?"}hira-retry=${Math.random().toString(36).slice(2, 8)}${Date.now() % 1e3}`;
const imageHttpUrlOf = (element) => {
	if (typeof element !== "object" || element === null) return void 0;
	const segment = element;
	if (segment.type !== "image") return void 0;
	const raw = typeof segment.file === "string" ? segment.file : typeof segment.url === "string" ? segment.url : void 0;
	if (!raw || !/^https?:/i.test(raw)) return void 0;
	return raw;
};
const replaceImageUrl = (element, url) => {
	const segment = element;
	return {
		...segment,
		...typeof segment.file === "string" ? { file: url } : { url }
	};
};
const MAX_CONCURRENT_IMAGE_RETRIES = 4;
/** Karin 适配器统一以 `file.replace('file://', '')` 解本地路径，按此协议约定补前缀。 */
const toImageMessageFile = (file) => {
	if (/^(?:https?:\/\/|file:\/\/|base64:)/i.test(file)) return file;
	return `file://${file.replace(/\\/g, "/")}`;
};
const createConcurrencyLimiter = (limit) => {
	const maxActive = Math.max(1, limit);
	let active = 0;
	const queue = [];
	const release = () => {
		active -= 1;
		queue.shift()?.();
	};
	return async (task) => {
		if (active >= maxActive) await new Promise((resolve) => queue.push(resolve));
		active += 1;
		try {
			return await task();
		} finally {
			release();
		}
	};
};
/**
* 递归改写消息中的图片 URL, 包括合并转发节点里的媒体, 返回是否真的改到了东西.
* 整棵消息树共享同一个并发上限，避免多节点嵌套导致并发指数放大.
*/
const rewriteImageUrls = async (payload, rewrite, concurrency = MAX_CONCURRENT_IMAGE_RETRIES) => {
	const runLimited = createConcurrencyLimiter(concurrency);
	const walk = async (nodePayload) => {
		if (Array.isArray(nodePayload)) {
			const results = await Promise.all(nodePayload.map((item) => walk(item)));
			return {
				value: results.map((result) => result.value),
				changed: results.some((result) => result.changed)
			};
		}
		if (typeof nodePayload === "object" && nodePayload !== null) {
			const node = nodePayload;
			if (node.type === "node" && Array.isArray(node.message)) {
				const inner = await walk(node.message);
				return inner.changed ? {
					value: {
						...nodePayload,
						message: inner.value
					},
					changed: true
				} : {
					value: nodePayload,
					changed: false
				};
			}
		}
		const url = imageHttpUrlOf(nodePayload);
		if (!url) return {
			value: nodePayload,
			changed: false
		};
		const next = await runLimited(() => rewrite(url));
		if (!next || next === url) return {
			value: nodePayload,
			changed: false
		};
		return {
			value: replaceImageUrl(nodePayload, next),
			changed: true
		};
	};
	return walk(payload);
};
const mediaReferer = (url) => {
	try {
		const parsed = new URL(url);
		return `${parsed.protocol}//${parsed.host}/`;
	} catch {
		return url;
	}
};
const imageExtension = (url) => {
	try {
		const ext = path.posix.extname(new URL(url).pathname).replace(/^\./, "").toLowerCase();
		return /^(?:jpe?g|png|webp|gif|bmp|avif)$/.test(ext) ? ext : "jpg";
	} catch {
		return "jpg";
	}
};
/**
* 下载图片到本地并追加随机字节, 让 QQ 侧看到新的文件 hash (参考 R utils/retry.js:220-283).
* 追加字节只改变 hash, 不破坏图片解码. 返回磁盘路径供临时作用域清理，发消息时统一转 file:// URI.
*/
const downloadImageToLocal = async (url, options = {}) => {
	const output = createTempFilePath("retry", imageExtension(url));
	const proxy = options.proxy?.trim() || void 0;
	await downloadFile({
		url,
		output,
		headers: {
			Referer: mediaReferer(url),
			Accept: "image/webp,image/apng,image/*,*/*;q=0.8"
		},
		timeoutMs: 3e4,
		maxBytes: Config.runtime.maxPreviewCoverBytes,
		proxy,
		validatePublic: proxy ? "no-dns" : true,
		rejectTextResponse: true
	});
	try {
		if (fs.statSync(output).size < 1024) throw new Error("图片内容过小");
		fs.appendFileSync(output, crypto.randomBytes(5));
		return output.replace(/\\/g, "/");
	} catch (error) {
		fs.rmSync(output, { force: true });
		throw error;
	}
};
/**
* 先正常发; 失败后把远程图片下载到本地(带域名 Referer + 随机字节)重发,
* 再失败则退回改查询参数改 hash 的轻量重试. 两条兜底都无效时抛首次错误.
*/
const sendWithMediaRetry = async (send, payload, options = {}) => {
	try {
		return await send(payload);
	} catch (firstError) {
		try {
			const sent = await withTempScope("retry", async (temp) => {
				const localized = await rewriteImageUrls(payload, async (url) => {
					try {
						return toImageMessageFile(temp.track(await downloadImageToLocal(url, options)));
					} catch {
						return;
					}
				});
				if (!localized.changed) return { ok: false };
				return {
					ok: true,
					value: await send(localized.value)
				};
			});
			if (sent.ok) return sent.value;
		} catch {}
		try {
			const busted = await rewriteImageUrls(payload, async (url) => withCacheBuster(url));
			if (busted.changed) return await send(busted.value);
		} catch {}
		throw firstError;
	}
};
//#endregion
//#region src/music/providers/helpers.ts
/** 基于 Map 插入顺序的轻量 TTL 缓存：过期自动丢弃，超限时 O(1) 淘汰最旧条目。 */
var TtlCache = class {
	ttlMs;
	maxSize;
	entries = /* @__PURE__ */ new Map();
	constructor(ttlMs, maxSize) {
		this.ttlMs = ttlMs;
		this.maxSize = maxSize;
	}
	get(key) {
		const entry = this.entries.get(key);
		if (!entry) return void 0;
		if (Date.now() - entry.at > this.ttlMs) {
			this.entries.delete(key);
			return;
		}
		return entry.value;
	}
	set(key, value) {
		this.entries.delete(key);
		this.entries.set(key, {
			at: Date.now(),
			value
		});
		if (this.entries.size > this.maxSize) {
			const oldestKey = this.entries.keys().next().value;
			if (oldestKey !== void 0) this.entries.delete(oldestKey);
		}
	}
	clear() {
		this.entries.clear();
	}
};
const formatArtists = (artists) => {
	const clean = artists.map((artist) => artist.trim()).filter(Boolean);
	return clean.length > 0 ? clean.join(" / ") : "未知歌手";
};
const normalizeDuration = (value) => {
	if (value === void 0) return void 0;
	if (typeof value === "number") return value > 1e4 ? Math.round(value / 1e3) : Math.round(value);
	const parts = value.split(":").map((part) => Number(part));
	if (parts.some((part) => Number.isNaN(part))) return void 0;
	if (parts.length === 2) return parts[0] * 60 + parts[1];
	if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
};
const requirePlayableUrl = (url) => {
	if (!url?.trim()) throw new Error("没有拿到可播放的音频链接，稍后再试或换个音乐源");
	return url;
};
/**
* 轻量校验直链能不能播：只看响应头，不下载音频。
* 网易云 `song/media/outer/url` 对会员/版权受限的歌会跳到 404 页面（text/html），
* 直接发出去就是一张点得出、点不动的卡。
*/
const isPlayableAudioUrl = async (url) => {
	if (!url?.trim()) return false;
	try {
		const response = await fetchResponse(url, {
			method: "HEAD",
			timeoutMs: 8e3
		});
		await response.body?.cancel().catch(() => void 0);
		const contentType = (response.headers.get("content-type") || "").toLowerCase();
		return response.ok && (contentType.startsWith("audio/") || contentType.includes("octet-stream"));
	} catch {
		return false;
	}
};
/** 统一 provider 报错文案: 源名 + 原因, 避免把底层英文错误直接甩给用户. */
const providerError = (label, reason) => {
	const message = reason instanceof Error ? reason.message : String(reason);
	return new Error(message.startsWith(`${label}：`) ? message : `${label}：${message}`);
};
//#endregion
//#region src/music/types.ts
const MUSIC_SOURCE_LABELS = {
	netease: "网易云",
	qq: "QQ音乐",
	kuwo: "酷我",
	kugou: "酷狗",
	bilibili: "哔哩哔哩"
};
const musicSourceLabel = (source) => source ? MUSIC_SOURCE_LABELS[source] : void 0;
const MUSIC_SOURCE_ALIASES = [
	[/^(?:网易云?|163)$/i, "netease"],
	[/^(?:QQ|扣扣|qqmusic)$/i, "qq"],
	[/^酷我$/i, "kuwo"],
	[/^酷狗$/i, "kugou"],
	[/^(?:哔哩哔哩|哔哩|B站|bilibili)$/i, "bilibili"]
];
const parseMusicSource = (word) => {
	if (!word) return void 0;
	const normalized = word.trim();
	return MUSIC_SOURCE_ALIASES.find(([pattern]) => pattern.test(normalized))?.[1];
};
//#endregion
//#region src/services/musicOidb.ts
const profiles = {
	qq: {
		appid: 100497308,
		appname: "com.tencent.qqmusic",
		appsign: "cbd27cd7c861227d013a25b2d10f0799"
	},
	netease: {
		appid: 100495085,
		appname: "com.netease.cloudmusic",
		appsign: "da6b069da1e2982db3e386233f68d76d"
	},
	kuwo: {
		appid: 100243533,
		appname: "cn.kuwo.player",
		appsign: "bf9ff4ffb4c558a34ee3fd52c223ebf5"
	},
	kugou: {
		appid: 205141,
		appname: "com.kugou.android",
		appsign: "fe4a24d80fcf253a00676a808f62c2c6"
	},
	bilibili: {
		appid: 100951776,
		appname: "tv.danmaku.bili",
		appsign: "7194d531cbe7960a22007b9f6bdaa38b"
	}
};
const oidbSupportedSource = (source) => Boolean(profiles[source]);
const encodeVarint = (value) => {
	let current = typeof value === "bigint" ? value : BigInt(Math.max(0, Math.trunc(value)));
	const bytes = [];
	while (current > 127n) {
		bytes.push(Number(current & 127n) | 128);
		current >>= 7n;
	}
	bytes.push(Number(current));
	return Buffer.from(bytes);
};
const pbKey = (field, wire) => encodeVarint(BigInt(field) << 3n | BigInt(wire));
const pbUint = (field, value) => Buffer.concat([pbKey(field, 0), encodeVarint(value)]);
const pbString = (field, value) => {
	const bytes = Buffer.from(value ?? "", "utf8");
	return Buffer.concat([
		pbKey(field, 2),
		encodeVarint(bytes.length),
		bytes
	]);
};
const pbMessage = (field, parts) => {
	const bytes = Buffer.concat(parts);
	return Buffer.concat([
		pbKey(field, 2),
		encodeVarint(bytes.length),
		bytes
	]);
};
const resolveTarget = (e) => {
	const peer = String(e.contact?.peer ?? e.userId ?? "").replace(/\D/g, "");
	if (!peer) throw new Error("拿不到发送目标");
	return {
		sendType: e.isGroup ? 1 : 0,
		peer: BigInt(peer)
	};
};
const buildOidbMusicPacket = (source, target, options) => {
	const profile = profiles[source];
	if (!profile) throw new Error(`平台 ${source} 不支持 OIDB 卡片`);
	const musicUrl = options.musicUrl.trim();
	const hasAudio = musicUrl.length > 0;
	const app = [
		pbUint(1, 1),
		pbString(2, "0.0.0"),
		pbString(3, profile.appname),
		pbString(4, profile.appsign)
	];
	const music = [
		pbString(10, options.title),
		pbString(11, options.singer),
		pbString(12, options.text || `[分享]${options.title}-${options.singer}`),
		pbString(13, options.jumpUrl),
		pbString(14, options.preview),
		pbString(16, musicUrl)
	];
	return Buffer.concat([
		pbUint(1, profile.appid),
		pbUint(2, 1),
		pbUint(3, hasAudio ? 4 : 0),
		pbMessage(5, app),
		pbString(6, ""),
		pbUint(10, target.sendType),
		pbUint(11, target.peer),
		pbMessage(12, music),
		pbUint(19, 0)
	]);
};
const readVarint = (buffer, offset) => {
	let result = 0n;
	let shift = 0n;
	let index = offset;
	while (index < buffer.length) {
		const byte = buffer[index];
		result |= BigInt(byte & 127) << shift;
		index += 1;
		if ((byte & 128) === 0) return [result, index];
		shift += 7n;
		if (shift > 70n) break;
	}
	throw new Error("protobuf varint 不完整");
};
/** OIDB 响应里 field 3 是 retcode（小飞同样用它判定） */
const readOidbRetcode = (bytes) => {
	let index = 0;
	while (index < bytes.length) {
		const [key, afterKey] = readVarint(bytes, index);
		index = afterKey;
		const field = Number(key >> 3n);
		const wire = Number(key & 7n);
		if (wire === 0) {
			const [value, afterValue] = readVarint(bytes, index);
			index = afterValue;
			if (field === 3) return Number(value);
		} else if (wire === 2) {
			const [length, afterLength] = readVarint(bytes, index);
			index = afterLength + Number(length);
		} else if (wire === 5) index += 4;
		else if (wire === 1) index += 8;
		else return;
	}
};
const sendPacket = async (e, cmd, data) => {
	const bot = e.bot;
	if (typeof bot.sendApi !== "function") throw new Error("当前协议端不支持 send_packet");
	const response = await bot.sendApi("send_packet", {
		cmd,
		data: data.toString("hex"),
		rsp: true
	});
	const record = response && typeof response === "object" ? response : void 0;
	if (record?.status === "failed" || typeof record?.retcode === "number" && record.retcode !== 0) {
		const detail = record.wording || record.message || record.status || "failed";
		throw new Error(`send_packet 失败（retcode=${record.retcode ?? "unknown"}，${detail}）`);
	}
	const nested = record?.data && typeof record.data === "object" && !Array.isArray(record.data) ? record.data : void 0;
	const payload = typeof response === "string" ? response : record?.result ?? (typeof record?.data === "string" ? record.data : nested?.result ?? nested?.data);
	if (payload === void 0 || payload === null || payload === "") return;
	if (typeof payload !== "string") throw new Error("OIDB 响应格式异常");
	const trimmed = payload.trim();
	if (!trimmed) return;
	if (!/^[0-9a-fA-F]+$/.test(trimmed) || trimmed.length % 2 !== 0) throw new Error(`OIDB 响应不是合法十六进制：${trimmed.slice(0, 60)}`);
	const retcode = readOidbRetcode(Buffer.from(trimmed, "hex"));
	if (retcode !== void 0 && retcode !== 0) throw new Error(`OIDB 返回 retcode=${retcode}`);
};
/** 发送 OIDB 音乐卡片；失败抛错，交给通道链降级 */
const sendOidbMusicCard = async (e, playable) => {
	if (!playable.audioUrl) throw new Error("缺少音频直链");
	const target = resolveTarget(e);
	await sendPacket(e, "OidbSvc.0xb77_9", buildOidbMusicPacket(playable.item.source, target, {
		title: playable.item.title,
		singer: formatArtists(playable.item.artists),
		jumpUrl: playable.item.pageUrl,
		preview: playable.item.coverUrl || "",
		musicUrl: playable.audioUrl
	}));
};
//#endregion
//#region src/services/musicCard.ts
const cardChannels = [
	"platform",
	"oidb",
	"ark",
	"music"
];
const arkRequiredFields = [
	"app",
	"meta",
	"prompt",
	"view"
];
const recentLimit = 20;
const causeLimit = 120;
const arkMaxBytes = 256 * 1024;
const breakers = /* @__PURE__ */ new Map();
const stats = {
	platform: {
		ok: 0,
		fail: 0,
		skip: 0
	},
	oidb: {
		ok: 0,
		fail: 0,
		skip: 0
	},
	ark: {
		ok: 0,
		fail: 0,
		skip: 0
	},
	music: {
		ok: 0,
		fail: 0,
		skip: 0
	}
};
const recent = [];
const now = () => Date.now();
/**
* `Config.music.card` 是 getter，每次访问都会重读 YAML（fs 读 + parse + merge）。
* 一次点歌要判断多个通道，所以入口快照一次往下传，别再各读各的。
*/
const cardConfig = () => Config.music.card;
const errorMessage = (error) => error instanceof Error ? error.message : String(error);
const sanitizeCause = (cause, secretKey) => {
	let cleaned = redactUrlCredentials(cause);
	const trimmedKey = secretKey?.trim();
	if (trimmedKey) {
		cleaned = cleaned.split(trimmedKey).join("***");
		const encoded = encodeURIComponent(trimmedKey);
		if (encoded !== trimmedKey) cleaned = cleaned.split(encoded).join("***");
	}
	return cleaned.replace(/([?&]key=)[^&\s]+/gi, "$1***");
};
const trimCause = (cause, secretKey) => sanitizeCause(cause, secretKey).replace(/\s+/g, " ").trim().slice(0, causeLimit);
const isCardChannel = (value) => cardChannels.includes(String(value));
/** 配置里的通道顺序，非法或为空时回落成只走 music */
const cardChannelOrder = (card = cardConfig()) => {
	const configured = card.channels;
	const order = (Array.isArray(configured) ? configured : []).filter(isCardChannel);
	return order.length ? order : ["music"];
};
/**
* 熔断只作用于可观测通道（oidb / ark）：它们有明确回执，连续失败说明上游确实坏了。
* platform / music 是哑通道，协议端静默丢弃元素时插件无从感知，只记失败计数、不参与熔断。
*/
const observableChannels = new Set(["oidb", "ark"]);
const breakerState = (channel) => {
	const current = breakers.get(channel);
	if (current) return current;
	const created = {
		failures: 0,
		blockedUntil: 0
	};
	breakers.set(channel, created);
	return created;
};
const channelBlocked = (channel, card = cardConfig()) => {
	if (!observableChannels.has(channel)) return false;
	const state = breakerState(channel);
	const { failThreshold } = card.breaker;
	if (state.failures < Math.max(1, failThreshold)) return false;
	if (now() < state.blockedUntil) return true;
	state.failures = 0;
	state.blockedUntil = 0;
	state.lastCause = void 0;
	logger.info(`[Hira-卡片] 通道=${channel} 熔断冷却结束，恢复尝试`);
	return false;
};
const pushRecent = (record) => {
	recent.unshift(record);
	if (recent.length > recentLimit) recent.length = recentLimit;
};
const recordSuccess = (channel, ms, title) => {
	const state = breakerState(channel);
	state.failures = 0;
	state.blockedUntil = 0;
	state.lastCause = void 0;
	stats[channel].ok += 1;
	pushRecent({
		at: now(),
		channel,
		ok: true,
		ms,
		title
	});
	logger.info(`[Hira-卡片] 通道=${channel} 结果=ok 耗时=${ms}ms 曲目=${title}`);
};
const recordFailure = (channel, cause, ms, title, card) => {
	const trimmed = trimCause(cause, card.ark.key);
	stats[channel].fail += 1;
	pushRecent({
		at: now(),
		channel,
		ok: false,
		ms,
		title,
		cause: trimmed
	});
	logger.warn(`[Hira-卡片] 通道=${channel} 结果=fail 耗时=${ms}ms 曲目=${title} cause=${trimmed}`);
	if (!observableChannels.has(channel)) return;
	const state = breakerState(channel);
	state.failures += 1;
	state.lastCause = trimmed;
	const { failThreshold, cooldownSeconds } = card.breaker;
	if (state.failures >= Math.max(1, failThreshold)) {
		const effectiveCooldown = Math.max(10, cooldownSeconds);
		state.blockedUntil = now() + effectiveCooldown * 1e3;
		logger.warn(`[Hira-卡片] 通道=${channel} 连续失败 ${state.failures} 次，熔断 ${effectiveCooldown}s`);
	}
};
const recordSkip = (channel, title, reason, log = true) => {
	stats[channel].skip += 1;
	if (log) logger.info(`[Hira-卡片] 通道=${channel} 结果=skip 曲目=${title} 原因=${reason}`);
};
const musicText = (playable) => {
	const artists = formatArtists(playable.item.artists);
	return `${playable.item.title} - ${artists}\n${playable.item.pageUrl}`;
};
const arkFormat = (source, card) => {
	const value = card.ark.formats[source];
	return typeof value === "string" && value.trim() ? value.trim() : void 0;
};
const platformType = (source, card) => {
	const value = card.platform.types[source];
	return typeof value === "string" && value.trim() ? value.trim() : void 0;
};
const platformSkipReason = (playable, card) => {
	if (!card.platform.enabled) return {
		reason: "通道已关闭",
		quiet: true
	};
	if (!platformType(playable.item.source, card)) return {
		reason: `平台 ${playable.item.source} 无标准卡片 ID`,
		quiet: true
	};
	const cleanId = String(playable.item.id ?? "").trim();
	if (!cleanId) return { reason: "缺少歌曲 ID" };
	if (playable.item.source === "netease" && !/^\d+$/.test(cleanId)) return { reason: "网易云歌曲 ID 非数字" };
};
/** 纯数字 ID 转成数字，其余保持字符串（协议端两种都收） */
const toPlatformId = (id) => /^\d+$/.test(id) ? Number(id) : id;
const arkSkipReason = (playable, card) => {
	if (!card.ark.key.trim()) return {
		reason: "未配置 key",
		quiet: true
	};
	if (!arkFormat(playable.item.source, card)) return { reason: `平台 ${playable.item.source} 未配置 format` };
	if (!playable.audioUrl) return { reason: "缺少音频直链" };
	if (!playable.item.coverUrl) return { reason: "缺少封面" };
	if (channelBlocked("ark", card)) return { reason: "熔断中" };
};
const oidbSkipReason = (playable, card) => {
	if (card.oidb?.enabled === false) return {
		reason: "通道已关闭",
		quiet: true
	};
	if (!oidbSupportedSource(playable.item.source)) return {
		reason: `平台 ${playable.item.source} 不支持 OIDB 卡片`,
		quiet: true
	};
	if (!playable.audioUrl) return { reason: "缺少音频直链" };
	if (channelBlocked("oidb", card)) return { reason: "熔断中" };
};
const musicSkipReason = (_playable, card) => card.music.enabled ? void 0 : { reason: "通道已关闭" };
const isArkCard = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value) && arkRequiredFields.every((field) => field in value);
const requestArkCard = async (playable, card) => {
	const ark = card.ark;
	const format = arkFormat(playable.item.source, card);
	if (!format) throw new Error(`平台 ${playable.item.source} 未配置签名 format`);
	const url = new URL(ark.apiUrl);
	url.searchParams.set("key", ark.key.trim());
	url.searchParams.set("url", playable.audioUrl);
	url.searchParams.set("song", playable.item.title);
	url.searchParams.set("singer", formatArtists(playable.item.artists));
	url.searchParams.set("cover", playable.item.coverUrl || "");
	url.searchParams.set("jump", playable.item.pageUrl);
	url.searchParams.set("format", format);
	const attempts = Math.max(0, Math.floor(ark.retries)) + 1;
	let lastError;
	for (let attempt = 1; attempt <= attempts; attempt += 1) try {
		const payload = await fetchJson(url.toString(), {
			timeoutMs: Math.max(1e3, ark.timeoutMs),
			maxBytes: arkMaxBytes
		});
		if (payload?.code !== 200) throw new Error(`签名服务返回 code=${payload?.code ?? "none"}`);
		if (!isArkCard(payload.data)) throw new Error("签名服务返回的卡片结构不完整");
		return payload.data;
	} catch (error) {
		lastError = error;
		if (attempt < attempts) logger.warn(`[Hira-卡片] 通道=ark 第 ${attempt} 次请求失败，重试：${trimCause(errorMessage(error), ark.key)}`);
	}
	throw lastError instanceof Error ? lastError : new Error(errorMessage(lastError));
};
/** ark 通道：第三方签名服务换回签好的 ark，用 json 段原样发出（协议端不再签名） */
const sendArkCard = async (e, playable, card) => {
	const arkCard = await requestArkCard(playable, card);
	const elements = [];
	if (card.ark.attachCover && playable.item.coverUrl) elements.push(segment.image(playable.item.coverUrl));
	elements.push(segment.json(JSON.stringify(arkCard)));
	if (card.textFallback) elements.push(segment.text(musicText(playable)));
	await e.reply(elements);
};
/** platform 通道：标准平台卡片，身份由平台决定（网易云就是网易云），签名由协议端完成 */
const sendPlatformCard = async (e, playable, card) => {
	const type = platformType(playable.item.source, card);
	if (!type) throw new Error(`平台 ${playable.item.source} 无标准卡片 ID`);
	const platform = type;
	const id = toPlatformId(String(playable.item.id ?? "").trim());
	const elements = [segment.music(platform, id)];
	if (card.textFallback) elements.push(segment.text(musicText(playable)));
	await e.reply(elements);
};
/** music 通道：标准 music 段，签名由协议端内置服务完成（失败时静默丢元素） */
const sendMusicSegment = async (e, playable, card) => {
	const { item } = playable;
	const artists = formatArtists(item.artists);
	const elements = [
		item.coverUrl ? segment.image(item.coverUrl) : void 0,
		segment.customMusic(item.pageUrl, playable.audioUrl, item.title, artists, item.coverUrl || ""),
		card.textFallback ? segment.text(musicText(playable)) : void 0
	].filter(Boolean);
	await e.reply(elements);
};
const channelHandlers = {
	platform: {
		skip: platformSkipReason,
		send: sendPlatformCard
	},
	oidb: {
		skip: oidbSkipReason,
		send: (e, playable) => sendOidbMusicCard(e, playable)
	},
	ark: {
		skip: arkSkipReason,
		send: sendArkCard
	},
	music: {
		skip: musicSkipReason,
		send: sendMusicSegment
	}
};
const sendMusicCard = async (e, playable) => {
	const card = cardConfig();
	const title = playable.item.title;
	const failures = [];
	const milky = e.bot?.adapter?.standard === "milky";
	for (const channel of cardChannelOrder(card)) {
		if (milky && channel !== "ark") {
			recordSkip(channel, title, "Milky 协议不支持该通道", false);
			continue;
		}
		const handler = channelHandlers[channel];
		const skip = handler.skip(playable, card);
		if (skip) {
			recordSkip(channel, title, skip.reason, !skip.quiet);
			continue;
		}
		const start = now();
		try {
			await handler.send(e, playable, card);
			recordSuccess(channel, now() - start, title);
			return;
		} catch (error) {
			const cause = errorMessage(error);
			failures.push(`${channel}: ${trimCause(cause, card.ark.key)}`);
			recordFailure(channel, cause, now() - start, title, card);
		}
	}
	logger.warn(`[Hira-卡片] 全部通道失败 曲目=${title} 详情=${failures.join(" | ") || "无可用通道"}`);
	await e.reply(musicText(playable));
};
const cardStatusSnapshot = () => {
	const card = cardConfig();
	const ark = breakerState("ark");
	const oidb = breakerState("oidb");
	return {
		order: cardChannelOrder(card),
		textFallback: card.textFallback,
		platformEnabled: card.platform.enabled,
		platformTypes: structuredClone(card.platform.types),
		musicEnabled: card.music.enabled,
		arkConfigured: Boolean(card.ark.key.trim()),
		arkApiUrl: card.ark.apiUrl,
		arkBlocked: channelBlocked("ark", card),
		arkFailures: ark.failures,
		arkLastCause: ark.lastCause,
		oidbEnabled: card.oidb?.enabled !== false,
		oidbBlocked: channelBlocked("oidb", card),
		oidbFailures: oidb.failures,
		oidbLastCause: oidb.lastCause,
		breaker: structuredClone(card.breaker),
		stats: structuredClone(stats),
		recent: structuredClone(recent)
	};
};
//#endregion
//#region src/services/musicMessage.ts
/**
* 出站本地音频要带 scheme：Milky 协议端（Yogurt）会拿裸路径去解 URI，
* 直接抛 `Unsupported URI scheme: /app/...mp3`。NapCat 也能吃 file://，
* 所以统一补前缀，不按协议分叉。
*/
const toRecordFile = (file) => {
	if (!file) return file;
	if (/^(?:https?:\/\/|file:\/\/|base64:)/i.test(file)) return file;
	return `file://${file.replace(/\\/g, "/")}`;
};
const replyMusicPlayable = sendMusicCard;
const untrustedVoiceFallbackText = (playable) => {
	const artists = formatArtists(playable.item.artists);
	return `${playable.item.title} - ${artists}\n${playable.item.pageUrl}`;
};
const replyVoiceFileOrAudio = async (e, playable, voiceFile) => {
	if (playable.validatePublic && !voiceFile) {
		await e.reply(untrustedVoiceFallbackText(playable));
		return;
	}
	try {
		return (await e.reply(segment.record(toRecordFile(voiceFile || playable.audioUrl))))?.messageId;
	} catch (error) {
		logger.warn(`[Hira-语音] 发送语音失败，尝试降级：${error instanceof Error ? error.message : String(error)}`);
		if (playable.validatePublic) {
			await e.reply(untrustedVoiceFallbackText(playable));
			return;
		}
		if (voiceFile && voiceFile !== playable.audioUrl) try {
			return (await e.reply(segment.record(toRecordFile(playable.audioUrl))))?.messageId;
		} catch (fallbackError) {
			logger.warn(`[Hira-语音] 直链语音兜底失败，退回音乐卡片：${fallbackError instanceof Error ? fallbackError.message : String(fallbackError)}`);
		}
		await sendMusicCard(e, playable);
		return;
	}
};
const createReplyMusicList = (replyText) => async (e, items, page, options) => {
	if (items.length === 0) {
		await replyText(e, "没有搜到相关歌曲");
		return;
	}
	const startIndex = Math.max(1, Math.floor(options?.startIndex ?? 1));
	const rows = items.map((item, offset) => {
		const duration = item.durationSeconds ? `${String(Math.floor(item.durationSeconds / 60)).padStart(2, "0")}:${String(item.durationSeconds % 60).padStart(2, "0")}` : "";
		return {
			index: startIndex + offset,
			title: item.title,
			artists: formatArtists(item.artists),
			duration,
			coverUrl: item.coverUrl,
			album: item.album,
			source: musicSourceLabel(item.source)
		};
	});
	const extractMessageId = (result) => {
		if (typeof result !== "object" || result === null || !("messageId" in result)) return void 0;
		const messageId = result.messageId;
		return typeof messageId === "string" && messageId ? messageId : void 0;
	};
	try {
		return extractMessageId(await sendWithMediaRetry((payload) => e.reply(payload), await renderCardImage({
			name: "music-list",
			html: buildMusicListCardHtml(rows, page, startIndex, {
				keyword: options?.keyword,
				source: musicSourceLabel(options?.source ?? items[0]?.source),
				coverUrl: items.find((item) => item.coverUrl)?.coverUrl,
				ttlSeconds: options?.ttlSeconds ?? Config.music.sessionTtlSeconds
			}),
			width: 920
		})));
	} catch (error) {
		logCardRenderFailure("music-list", error);
		const lines = rows.map((row) => `${row.index}. ${row.title} - ${row.artists}${row.duration ? ` ${row.duration}` : ""}`);
		return extractMessageId(await e.reply([
			`---点歌列表[第${page}页]---`,
			...lines,
			"----------------",
			"发送序号点歌，发送 #下一页 查看更多。"
		].join("\n")));
	}
};
//#endregion
//#region src/services/resolverHttp.ts
const withResolverProxy = (options = {}) => ({
	...options,
	proxy: options.proxy !== void 0 ? options.proxy : Config.resolver.proxy.trim() || void 0
});
const fetchResolverJson = (url, options = {}) => fetchJson(url, withResolverProxy(options));
const fetchResolverText = (url, options = {}) => fetchText(url, withResolverProxy(options));
const fetchResolverResponse = (url, options = {}) => fetchResponse(url, withResolverProxy(options));
const resolveResolverRedirectUrl = (url, options = {}) => resolveRedirectUrl(url, withResolverProxy(options));
//#endregion
//#region src/services/previewCover.ts
const renderableUrlRegExp = /^(?:data:image\/|base64:)/i;
const remoteHttpUrlRegExp = /^https?:\/\//i;
const coverReferer = {
	weibo: "https://weibo.com/",
	tieba: "https://tieba.baidu.com/"
};
const contentTypeFromUrl = (url) => {
	if (/\.png(?:[?#]|$)/i.test(url)) return "image/png";
	if (/\.webp(?:[?#]|$)/i.test(url)) return "image/webp";
	if (/\.gif(?:[?#]|$)/i.test(url)) return "image/gif";
	return "image/jpeg";
};
const headersFromInit = (headers) => {
	if (!headers) return void 0;
	if (headers instanceof Headers) return Object.fromEntries(headers.entries());
	if (Array.isArray(headers)) return Object.fromEntries(headers);
	return headers;
};
const maxCoverRedirects = 5;
const coverRedirectStatuses = new Set([
	301,
	302,
	303,
	307,
	308
]);
const defaultCoverFetcher = async (url, init) => {
	const skipDns = Boolean(Config.resolver.proxy.trim());
	let current = (await validatePublicUrl(url, { skipDns })).toString();
	const headers = headersFromInit(init?.headers);
	for (let hop = 0;; hop++) {
		const response = await fetchResolverResponse(current, {
			headers,
			signal: init?.signal ?? void 0,
			maxBytes: Config.runtime.maxPreviewCoverBytes,
			redirect: "manual",
			maxRedirects: 0
		});
		if (!coverRedirectStatuses.has(response.status)) return response;
		await response.body?.cancel().catch(() => void 0);
		if (hop >= maxCoverRedirects) throw new Error("封面重定向次数超过限制");
		const location = response.headers.get("location");
		if (!location) throw new Error(`封面重定向缺少目标地址（HTTP ${response.status}）`);
		current = (await validatePublicUrl(new URL(location, current).toString(), { skipDns })).toString();
	}
};
const coverFetchTimeoutMs = 8e3;
const inlineImageAsDataUrl = async (imageUrl, referer, fetcher, signal) => {
	if (!imageUrl || renderableUrlRegExp.test(imageUrl) || !remoteHttpUrlRegExp.test(imageUrl)) return void 0;
	try {
		const response = await fetcher(imageUrl, {
			signal,
			headers: {
				Referer: referer,
				"User-Agent": DEFAULT_USER_AGENT
			}
		});
		if (!response.ok) {
			await response.body?.cancel().catch(() => void 0);
			return;
		}
		const headerContentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
		if (headerContentType && !headerContentType.startsWith("image/")) {
			await response.body?.cancel().catch(() => void 0);
			return;
		}
		const bytes = await readResponseBytes(response, Config.runtime.maxPreviewCoverBytes, signal);
		return `data:${headerContentType || contentTypeFromUrl(imageUrl)};base64,${Buffer$1.from(bytes).toString("base64")}`;
	} catch {
		return;
	}
};
const inlinePreviewCover = async (post, fetcher = defaultCoverFetcher) => {
	const referer = coverReferer[post.platform];
	if (!referer) return post;
	const coverUrl = post.extras?.coverUrl || post.images[0];
	const avatarUrl = post.extras?.authorAvatar;
	const needsCover = Boolean(coverUrl && !renderableUrlRegExp.test(coverUrl) && remoteHttpUrlRegExp.test(coverUrl));
	const needsAvatar = Boolean(avatarUrl && !renderableUrlRegExp.test(avatarUrl) && remoteHttpUrlRegExp.test(avatarUrl));
	if (!needsCover && !needsAvatar) return post;
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), coverFetchTimeoutMs);
	try {
		const [inlinedCover, inlinedAvatar] = await Promise.all([needsCover ? inlineImageAsDataUrl(coverUrl, referer, fetcher, controller.signal) : Promise.resolve(void 0), needsAvatar ? inlineImageAsDataUrl(avatarUrl, referer, fetcher, controller.signal) : Promise.resolve(void 0)]);
		if (!inlinedCover && !inlinedAvatar) return post;
		return {
			...post,
			extras: {
				...post.extras,
				...inlinedCover ? { coverUrl: inlinedCover } : {},
				...inlinedAvatar ? { authorAvatar: inlinedAvatar } : {}
			}
		};
	} finally {
		clearTimeout(timeout);
	}
};
//#endregion
//#region src/services/resolverForward.ts
const resolverForwardCopy = (post) => {
	return {
		xiaoheihe: {
			contentPrompt: "小黑盒帖子正文",
			commentPrompt: "小黑盒帖子评论",
			commentUnit: "评论"
		},
		xiaohongshu: {
			contentPrompt: "小红书笔记正文",
			commentPrompt: "小红书笔记评论",
			commentUnit: "评论"
		},
		weibo: {
			contentPrompt: "微博正文",
			commentPrompt: "微博评论",
			commentUnit: "评论"
		},
		tieba: {
			contentPrompt: "贴吧帖子正文",
			commentPrompt: "贴吧回复",
			commentUnit: "回复"
		}
	}[post.platform] || {
		contentPrompt: `${post.displayName}正文`,
		commentPrompt: `${post.displayName}评论`,
		commentUnit: "评论"
	};
};
const resolveEventForwardIdentity = (e, fallbackName) => {
	const event = e;
	const id = event.sender?.userId || event.sender?.user_id || event.userId || event.user_id || e.selfId || "";
	const name = event.sender?.card || event.sender?.nickname || (id ? String(id) : fallbackName);
	return {
		id: String(id),
		name
	};
};
/**
* 合并转发可用性探测: 适配器必须实现 sendForwardMsg, 且当前事件必须带得动 contact.
* 真正的发送失败仍由调用方 catch 兜底为直发, 这里只挡掉必然失败的情况.
*/
const canSendResolverForward = (e) => {
	if (!e.contact) return false;
	return typeof e.bot?.sendForwardMsg === "function";
};
const buildFakeForwardNode = (message, userId, nickname) => ({
	type: "node",
	subType: "fake",
	userId,
	nickname,
	message
});
const richContentElements = (blocks, options) => dedupeRichContentBlocks(blocks, options).map((block) => block.type === "text" ? segment.text(block.text) : segment.image(block.url));
const buildResolverContentNodes = (e, post, blocks, options) => {
	const identity = resolveEventForwardIdentity(e, post.displayName);
	return [buildFakeForwardNode(richContentElements(blocks, options), identity.id, identity.name)];
};
const formatResolverCommentBlock = (comment) => {
	return [
		comment.replyTo ? `${comment.author} 回复 ${comment.replyTo}` : comment.author,
		[
			typeof comment.floor === "number" ? `${comment.floor}楼` : void 0,
			comment.location,
			comment.time,
			typeof comment.likeCount === "number" && comment.likeCount > 0 ? `👍 ${comment.likeCount}` : void 0,
			typeof comment.replyCount === "number" && comment.replyCount > 0 ? `💬 ${comment.replyCount}` : void 0
		].filter(Boolean).join(" · "),
		"",
		comment.text
	].filter((line, index) => line || index === 2).join("\n");
};
/**
* 评论节点用触发者的 id 承载转发身份(避免出现灰头像), 昵称仍显示评论作者;
* 作者信息已同时写在正文首行, 不会丢失.
*/
const buildResolverCommentNodes = (comments, identity) => comments.map((comment) => buildFakeForwardNode([segment.text(formatResolverCommentBlock(comment)), ...dedupeImageUrls(comment.images).map((url) => segment.image(url))], identity?.id || "", comment.author));
const sendResolverForward = async (e, post, nodes, prompt, summary) => {
	await sendWithMediaRetry((payload) => e.bot.sendForwardMsg(e.contact, payload, {
		source: post.displayName,
		summary,
		prompt,
		news: [{ text: "点击查看完整内容" }]
	}), nodes, { proxy: Config.resolver.proxy.trim() || void 0 });
};
/**
* 通用合并转发：适配器不支持或群聊拒收时记录日志并自动回退到 fallback。
*/
const sendForwardOrFallback = async (e, messages, options) => {
	if (canSendResolverForward(e)) {
		const identity = resolveEventForwardIdentity(e, options.title);
		try {
			await e.bot.sendForwardMsg(e.contact, common.makeForward(messages, identity.id, identity.name), {
				source: options.title,
				summary: options.prompt,
				prompt: options.prompt,
				news: [{ text: options.newsText ?? "点击查看完整内容" }]
			});
			return;
		} catch (error) {
			logger.warn(`[karin-plugin-hira] 合并转发失败（${options.title}），已退回直发: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	await options.fallback();
};
//#endregion
//#region src/runtime/ffmpeg.ts
const execFileAsync = promisify(execFile);
const buildFfmpegArgs = (options) => {
	if (options.format === "merge") return [
		"-y",
		"-i",
		options.videoInput,
		"-stream_loop",
		"-1",
		"-i",
		options.audioInput,
		"-map",
		"0:v:0",
		"-map",
		"1:a:0",
		"-c",
		"copy",
		"-shortest",
		options.output
	];
	if (options.format === "copy") return [
		"-y",
		"-i",
		options.input,
		"-c",
		"copy",
		options.output
	];
	if (options.format === "qq-video") return [
		"-y",
		"-i",
		options.input,
		"-map",
		"0:v:0",
		"-map",
		"0:a?",
		"-c:v",
		"copy",
		"-c:a",
		"aac",
		"-profile:a",
		"aac_low",
		"-b:a",
		"128k",
		"-movflags",
		"+faststart",
		options.output
	];
	if (options.format === "wav") return [
		"-y",
		"-i",
		options.input,
		"-vn",
		"-ac",
		"1",
		"-ar",
		"24000",
		"-codec:a",
		"pcm_s16le",
		options.output
	];
	if (options.format === "voice") return [
		"-y",
		"-i",
		options.input,
		"-vn",
		"-ac",
		options.highQuality ? "2" : "1",
		"-codec:a",
		"libmp3lame",
		"-b:a",
		options.highQuality ? "128k" : "32k",
		"-ar",
		options.highQuality ? "48000" : "24000",
		options.output
	];
	return [
		"-y",
		"-i",
		options.input,
		"-vn",
		"-codec:a",
		"libmp3lame",
		"-b:a",
		"192k",
		options.output
	];
};
const runFfmpeg = async (options) => {
	const args = [
		"-nostdin",
		"-loglevel",
		"error",
		...buildFfmpegArgs(options)
	];
	await execFileAsync(Config.runtime.ffmpegPath || "ffmpeg", args, {
		windowsHide: true,
		maxBuffer: 10 * 1024 * 1024,
		timeout: Math.max(120, Config.runtime.downloadTimeoutSeconds * 2) * 1e3
	});
	return options.output;
};
//#endregion
//#region src/services/videoMessage.ts
const videoMessageLimitBytes = 100 * 1024 * 1024;
const filenameFromPath = (file) => path.posix.basename(file.replace(/\\/g, "/")) || "video.mp4";
const toVideoMessageFile = (file) => {
	if (/^(?:https?:|base64:|file:)/i.test(file)) return file;
	return `file://${file.replace(/\\/g, "/")}`;
};
const formatFileSize = (bytes) => {
	const mb = bytes / 1024 / 1024;
	return `${mb >= 10 ? Math.round(mb) : Number(mb.toFixed(1))}MB`;
};
const getLocalFileSize = (file) => {
	try {
		if (!fs$1.existsSync(file)) return void 0;
		const stats = fs$1.statSync(file);
		if (typeof stats.isFile === "function" && !stats.isFile()) return void 0;
		return stats.size;
	} catch {
		return;
	}
};
const errorText = (error) => {
	const parts = [];
	let current = error;
	for (let i = 0; i < 4 && current; i++) {
		if (current instanceof Error) {
			parts.push(current.message);
			current = current.cause;
			continue;
		}
		if (typeof current === "object") {
			try {
				parts.push(JSON.stringify(current));
			} catch {
				parts.push(String(current));
			}
			break;
		}
		parts.push(String(current));
		break;
	}
	return parts.join("\n");
};
const isVideoTooLargeError = (error) => /video file too large|upload_group_file|upload_private_file/i.test(errorText(error));
const canUploadFile = (e) => ["group", "friend"].includes(e.contact.scene) && typeof e.bot.uploadFile === "function";
const isRemoteMedia = (url) => /^https?:\/\//i.test(url);
/**
* CDN 直链需要平台页面作为 Referer; B站/抖音按完整页面 URL, 其余用页面源站.
*/
const videoReferer = (post) => {
	const pageUrl = post.pageUrl?.trim();
	if (pageUrl) try {
		const parsed = new URL(pageUrl);
		return post.platform === "bilibili" || post.platform === "douyin" ? pageUrl : `${parsed.protocol}//${parsed.host}/`;
	} catch {}
	return {
		bilibili: "https://www.bilibili.com/",
		douyin: "https://www.douyin.com/",
		xiaohongshu: "https://www.xiaohongshu.com/",
		weibo: "https://weibo.com/",
		kuaishou: "https://www.kuaishou.com/",
		tieba: "https://tieba.baidu.com/",
		xiaoheihe: "https://www.xiaoheihe.cn/"
	}[post.platform];
};
const videoExtension = (url) => {
	try {
		const ext = path.posix.extname(new URL(url).pathname).replace(/^\./, "").toLowerCase();
		return /^(?:mp4|m4v|mov|webm|flv|mkv|m4s)$/.test(ext) ? ext : "mp4";
	} catch {
		return "mp4";
	}
};
/**
* resolve 阶段只登记直链, 真正的下载/合并/转封装留到发送时按需执行,
* 避免解析阶段长时间阻塞首条回复, 也避免用户没等到结果却已下载大文件.
*/
const downloadResolverMedia = async (temp, url, ext, referer) => {
	const runtimeConfig = Config.runtime;
	const output = temp.createPath(ext);
	const proxy = Config.resolver.proxy.trim() || void 0;
	await downloadFile({
		url,
		output,
		headers: {
			...referer ? { Referer: referer } : {},
			Accept: "*/*"
		},
		timeoutMs: Math.max(5, runtimeConfig.downloadTimeoutSeconds) * 1e3,
		maxBytes: runtimeConfig.maxVideoFileSizeBytes,
		proxy,
		validatePublic: proxy ? "no-dns" : true,
		rejectTextResponse: true
	});
	return output;
};
/** 按主链 → 备用 CDN 线路顺序尝试下载，解决 B站单节点返回 403/567 导致整体下载失败的问题。 */
const downloadResolverMediaWithFallback = async (temp, urls, ext, referer) => {
	const candidates = Array.from(new Set(urls.map((item) => item.trim()).filter(Boolean)));
	let lastError;
	for (let index = 0; index < candidates.length; index += 1) try {
		return await downloadResolverMedia(temp, candidates[index], ext, referer);
	} catch (error) {
		lastError = error;
		if (index + 1 < candidates.length) logger.warn(`[hira] media download failed on candidate ${index + 1}/${candidates.length}, trying backup CDN: ${error instanceof Error ? error.message : String(error)}`);
	}
	throw lastError instanceof Error ? lastError : new Error(String(lastError || "下载失败"));
};
const tryFfmpeg = async (options) => {
	try {
		return await runFfmpeg(options);
	} catch (error) {
		logger.warn(`[hira] ffmpeg ${options.format} failed: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
};
/**
* 发送时准备视频: 远程直链先下载(沿用 runtime 体积上限), 有独立音轨则合并,
* 再按需做 QQ 兼容转封装; 本地视频保持原样, 不重复转码.
* 所有中间产物（原始分轨、未转封装视频、失败半成品）均由 `withTempScope` 自动回收，只保留最终发出的文件。
*/
const audioTrackOrDefault = async (temp, audioUrl, audioBackupUrls, referer) => {
	if (!audioUrl) return void 0;
	if (!isRemoteMedia(audioUrl)) return audioUrl;
	try {
		return await downloadResolverMediaWithFallback(temp, [audioUrl, ...audioBackupUrls ?? []], "m4a", referer);
	} catch (error) {
		logger.warn(`[hira] audio track download failed, sending video only: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
};
const prepareResolverVideo = async (video, options) => {
	const sourceUrl = video.url?.trim();
	if (!sourceUrl) return void 0;
	if (/\.m3u8(?:$|[?#])/i.test(sourceUrl)) throw new Error("暂不支持 HLS (m3u8) 直链，请点击原链接观看");
	return withTempScope("video", async (temp) => {
		const audioFile = await audioTrackOrDefault(temp, video.audioUrl?.trim(), video.audioBackupUrls, options?.referer);
		if (!isRemoteMedia(sourceUrl)) {
			if (!audioFile) return sourceUrl;
			const merged = await tryFfmpeg({
				format: "merge",
				videoInput: sourceUrl,
				audioInput: audioFile,
				output: temp.createPath("mp4")
			});
			return merged ? temp.retain(merged) : sourceUrl;
		}
		let videoFile = await downloadResolverMediaWithFallback(temp, [sourceUrl, ...video.backupUrls ?? []], videoExtension(sourceUrl), options?.referer);
		if (audioFile) {
			const merged = await tryFfmpeg({
				format: "merge",
				videoInput: videoFile,
				audioInput: audioFile,
				output: temp.createPath("mp4")
			});
			if (merged) {
				temp.release(videoFile);
				videoFile = merged;
			}
		}
		const remuxed = await tryFfmpeg({
			format: "qq-video",
			input: videoFile,
			output: temp.createPath("mp4")
		});
		if (remuxed) {
			temp.release(videoFile);
			return temp.retain(remuxed);
		}
		return temp.retain(videoFile);
	});
};
const uploadVideoFile = async (e, file, replyText, size) => {
	if (!canUploadFile(e)) {
		await replyText(e, size ? `视频文件 ${formatFileSize(size)}，超过 100MB，当前场景无法作为视频消息发送。` : "视频文件超过 100MB，当前场景无法作为视频消息发送。");
		return;
	}
	await replyText(e, size ? `视频文件 ${formatFileSize(size)}，超过 100MB，改为上传群文件。` : "视频文件超过 100MB，改为上传群文件。");
	try {
		await e.bot.uploadFile(e.contact, file, filenameFromPath(file));
	} catch (error) {
		await replyText(e, `上传群文件失败：${errorText(error) || "未知错误"}\n可以调低下载画质或缩短下载上限后重试。`);
	}
};
const replyVideo = async (e, file, replyText, pageUrl) => {
	const size = getLocalFileSize(file);
	if (size && size > videoMessageLimitBytes) {
		await uploadVideoFile(e, file, replyText, size);
		return;
	}
	try {
		await e.reply(segment.video(toVideoMessageFile(file)));
	} catch (error) {
		if (isVideoTooLargeError(error)) {
			await uploadVideoFile(e, file, replyText, size);
			return;
		}
		if (Config.resolver.sending.videoFailureFallbackEnabled !== false) await replyText(e, `视频发送失败：${error instanceof Error ? error.message : String(error)}${pageUrl ? `\n原链接：${pageUrl}` : ""}`);
	}
};
const replyResolverVideo = async (e, video, replyText, pageUrl, referer) => {
	if (isRemoteMedia(video.url)) await replyText(e, "视频下载中，请稍候…", { recallMsg: 30 }).catch(() => void 0);
	let file;
	try {
		file = await prepareResolverVideo(video, { referer });
	} catch (error) {
		if (Config.resolver.sending.videoFailureFallbackEnabled !== false) await replyText(e, `视频下载失败：${errorText(error) || "未知错误"}${pageUrl ? `\n原链接：${pageUrl}` : ""}`);
		return;
	}
	if (!file) return;
	await replyVideo(e, file, replyText, pageUrl);
};
const createReplyResolverVideos = (replyText) => async (e, post) => {
	const referer = videoReferer(post);
	for (const video of post.videos.slice(0, 9)) await replyResolverVideo(e, video, replyText, post.pageUrl, referer);
};
//#endregion
//#region src/services/message.ts
const resolverLongTextLength = 400;
const prefix = () => Config.app.replyPrefix;
const replyOptions = (options) => {
	const at = options?.reply === false ? { reply: false } : { reply: true };
	return options?.recallMsg ? {
		...at,
		recallMsg: options.recallMsg
	} : at;
};
const replyText = async (e, text, options) => {
	await e.reply(`${prefix()}：${text}`, replyOptions(options));
};
const replyPlainText = async (e, text, options) => {
	await e.reply(text, replyOptions(options));
};
const replyImage = async (e, url, title) => {
	const elements = [title ? segment.text(`${prefix()}：${title}`) : void 0, segment.image(url)].filter(Boolean);
	try {
		await sendWithMediaRetry((payload) => e.reply(payload), elements);
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 发送图片失败，已退回链接文本: ${error instanceof Error ? error.message : String(error)}`);
		await replyText(e, `${title ? `${title}\n` : ""}${url}`);
	}
};
const replyResolverVideos = createReplyResolverVideos(replyText);
const replyMusicList = createReplyMusicList(replyText);
const isFailure = (result) => "ok" in result && result.ok === false;
const resolverCommentsEnabled = (resolverConfig = Config.resolver) => resolverConfig.commentsEnabled !== false;
const resolvedPostText = (post) => {
	const title = post.title ? `，${post.title}` : "";
	return `识别：${post.displayName}${title}${post.description ? `\n${post.description}` : ""}${post.pageUrl ? `\n${post.pageUrl}` : ""}`;
};
const resolverImageUrls = (images, resolverConfig = Config.resolver) => {
	const media = resolverConfig.media;
	if (media.dedupeImages !== false) return dedupeImageUrls(images, { filterLowQuality: media.filterLowQualityImages !== false });
	const urls = images.map((url) => url.trim()).filter(Boolean);
	if (media.filterLowQualityImages === false) return urls;
	const usable = urls.filter(isUsableImageUrl);
	if (usable.length > 0) return usable;
	return urls.filter((url) => imageQuality(url) !== "blurred");
};
const resolverImageDedupeOptions = (resolverConfig = Config.resolver) => ({
	dedupe: resolverConfig.media.dedupeImages !== false,
	filterLowQuality: resolverConfig.media.filterLowQualityImages !== false
});
/** 转发按 50 条分批,超限分多条发出(参考 R sendImagesInBatches). */
const FORWARD_BATCH_SIZE = 50;
const sendForwardBatched = async (e, post, nodes, prompt, summary) => {
	for (let i = 0; i < nodes.length; i += FORWARD_BATCH_SIZE) await sendResolverForward(e, post, nodes.slice(i, i + FORWARD_BATCH_SIZE), prompt, `${summary}${nodes.length > FORWARD_BATCH_SIZE ? `(${Math.floor(i / FORWARD_BATCH_SIZE) + 1}/${Math.ceil(nodes.length / FORWARD_BATCH_SIZE)})` : ""}`);
};
const directResolvedPost = async (e, post, text, resolverConfig) => {
	const imageUrls = resolverImageUrls(post.images, resolverConfig).slice(0, 9);
	const elements = [segment.text(text), ...imageUrls.map((url) => segment.image(url))];
	try {
		await sendWithMediaRetry((payload) => e.reply(payload), elements);
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 直发解析图文失败，已退回纯文本: ${error instanceof Error ? error.message : String(error)}`);
		await replyPlainText(e, [text, ...imageUrls].join("\n"));
	}
};
const cardResolvedPost = async (e, post, text, resolverConfig) => {
	try {
		await sendWithMediaRetry((payload) => e.reply(payload), [...await renderCardImage({
			name: `resolver-${post.platform}`,
			html: buildResolverCardHtml(post),
			width: 920
		}), ...resolverImageUrls(post.images, resolverConfig).slice(0, 9).map((url) => segment.image(url))]);
	} catch (error) {
		logCardRenderFailure(`resolver-${post.platform}`, error);
		await directResolvedPost(e, post, text, resolverConfig);
	}
};
const resolverPreviewCardPost = async (e, post, text, resolverConfig) => {
	try {
		const renderPost = resolverConfig.media.inlinePreviewCover === false ? post : await inlinePreviewCover(post);
		await sendWithMediaRetry((payload) => e.reply(payload), await renderCardImage({
			name: `resolver-${post.platform}-preview`,
			html: buildResolverPreviewCardHtml(renderPost, void 0, { commentsEnabled: resolverCommentsEnabled(resolverConfig) }),
			width: 840
		}));
	} catch (error) {
		logCardRenderFailure(`resolver-${post.platform}-preview`, error);
		await directResolvedPost(e, post, text, resolverConfig);
	}
};
const replyResolvedPostForward = async (e, post, text, resolverConfig) => {
	const identity = resolveEventForwardIdentity(e, post.displayName);
	const imageUrls = resolverImageUrls(post.images, resolverConfig);
	const nodes = [buildFakeForwardNode([segment.text(text), ...imageUrls.map((url) => segment.image(url))], identity.id, identity.name)];
	const isLongText = (post.description?.length || 0) > resolverLongTextLength;
	const summary = imageUrls.length > 1 ? `查看${imageUrls.length}张图片` : isLongText ? "查看完整解析内容" : "查看解析内容";
	await sendForwardBatched(e, post, nodes, `${post.displayName}解析结果`, summary);
};
const richResolverPlatforms = new Set([
	"bilibili",
	"kuaishou",
	"xiaoheihe",
	"xiaohongshu",
	"weibo",
	"tieba",
	"general"
]);
const hasRichResolverExtras = (post, resolverConfig) => richResolverPlatforms.has(post.platform) && Boolean(post.extras?.contentBlocks?.length || resolverCommentsEnabled(resolverConfig) && post.extras?.commentBlocks?.length);
const replyRichResolverPost = async (e, post, text, resolverConfig) => {
	await resolverPreviewCardPost(e, post, text, resolverConfig);
	if (!canSendResolverForward(e)) {
		await directResolvedPost(e, post, text, resolverConfig);
		return;
	}
	const copy = resolverForwardCopy(post);
	const contentBlocks = post.extras?.contentBlocks || [];
	let contentSent = false;
	if (resolverConfig.sending.contentForwardEnabled !== false && contentBlocks.length > 0) try {
		await sendForwardBatched(e, post, buildResolverContentNodes(e, post, contentBlocks, resolverImageDedupeOptions(resolverConfig)), copy.contentPrompt, "查看完整图文");
		contentSent = true;
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 发送解析正文合并转发失败，已退回直发: ${error instanceof Error ? error.message : String(error)}`);
		await directResolvedPost(e, post, text, resolverConfig);
		return;
	}
	const commentBlocks = resolverCommentsEnabled(resolverConfig) ? post.extras?.commentBlocks || [] : [];
	if (commentBlocks.length > 0) try {
		await sendForwardBatched(e, post, buildResolverCommentNodes(commentBlocks, resolveEventForwardIdentity(e, post.displayName)), copy.commentPrompt, `查看${commentBlocks.length}条${copy.commentUnit}`);
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 发送解析评论合并转发失败: ${error instanceof Error ? error.message : String(error)}`);
		if (!contentSent) await directResolvedPost(e, post, text, resolverConfig);
	}
};
const replyResolvedPost = async (e, result) => {
	if (isFailure(result)) {
		try {
			await sendWithMediaRetry((payload) => e.reply(payload), await renderCardImage({
				name: `resolver-error-${result.platform}`,
				html: buildErrorCardHtml({
					title: `${result.displayName}解析失败`,
					subtitle: result.displayName,
					reason: result.reason,
					suggestion: "可以检查 Cookie、代理和平台接口状态；渲染不可用时会自动退回文本提示。",
					details: [`platform=${result.platform}`]
				}),
				width: 920
			}));
		} catch (error) {
			logCardRenderFailure(`resolver-error-${result.platform}`, error);
			await replyPlainText(e, `${result.displayName}解析失败：${result.reason}`);
		}
		return;
	}
	const resolverConfig = Config.resolver;
	const post = result;
	const text = resolvedPostText(post);
	if (hasRichResolverExtras(post, resolverConfig)) {
		await replyRichResolverPost(e, post, text, resolverConfig);
		await replyResolverVideos(e, post);
		return;
	}
	if ((post.images.length > 1 || (post.description?.length || 0) > resolverLongTextLength) && canSendResolverForward(e)) try {
		await replyResolvedPostForward(e, post, text, resolverConfig);
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 发送解析合并转发失败，已退回直发: ${error instanceof Error ? error.message : String(error)}`);
		await directResolvedPost(e, post, text, resolverConfig);
	}
	else await cardResolvedPost(e, post, text, resolverConfig);
	await replyResolverVideos(e, post);
};
//#endregion
export { requirePlayableUrl as C, fetchJson as D, validatePublicUrl as E, resolveRedirectUrl as O, providerError as S, fetchPublicPageText as T, parseMusicSource as _, replyText as a, isPlayableAudioUrl as b, resolveEventForwardIdentity as c, fetchResolverText as d, resolveResolverRedirectUrl as f, MUSIC_SOURCE_LABELS as g, cardStatusSnapshot as h, replyResolvedPost as i, sendForwardOrFallback as l, replyVoiceFileOrAudio as m, replyMusicList as n, runFfmpeg as o, replyMusicPlayable as p, replyPlainText as r, canSendResolverForward as s, replyImage as t, fetchResolverJson as u, TtlCache as v, downloadFile as w, normalizeDuration as x, formatArtists as y };

//# sourceMappingURL=message.js.map