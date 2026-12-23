import https from "node:https";
import axios from "axios";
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
const errorMessage = (error) => redactUrlCredentials(error instanceof Error ? error.message : String(error));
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
			throw new RetryableHttpError(`网络请求失败：${errorMessage(error)}`, { cause: error });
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
		throw new RetryableHttpError(`网络请求失败：${errorMessage(error)}`, { cause: error });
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
export { readResponseBytes as a, toAxiosProxy as c, fetchText as i, fetchJson as n, redactUrlCredentials as o, fetchResponse as r, resolveRedirectUrl as s, DEFAULT_USER_AGENT as t };

//# sourceMappingURL=http.js.map