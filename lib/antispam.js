import { t as Root } from "./root.js";
import { a as readResponseBytes, r as fetchResponse } from "./http.js";
import { t as Config } from "./config.js";
import { a as isAdminOrMaster, c as isHiraAppEnabled, o as isGroupMessage, r as groupIdOf, s as isGroupModuleEnabled } from "./appRuntime.js";
import { getAllBotID, hooks, logger, segment } from "node-karin";
import fs from "node:fs";
import path from "node:path";
import { karinPathBase } from "node-karin/root";
import { createHash } from "node:crypto";
//#region src/antispam/service.ts
/**
* 防刷屏判定：纯计算，不读配置也不发消息，方便单测。
*
* 三个统计维度：
* - 单条消息里的图片数（QQ 多选发图会合成一条多 image 段的消息）
* - 单条消息的正文字数（超长文本一样占屏）
* - 时间窗内的图片总数（图片散着发也能抓，代价是更容易误伤）
*/
const staleBucketLimit = 5e3;
const autoPruneThrottleMs = 3e4;
var AntispamTracker = class {
	buckets = /* @__PURE__ */ new Map();
	nextAutoPruneAt = 0;
	get size() {
		return this.buckets.size;
	}
	/** 只读预判一条消息是否会命中规则，不修改任何桶、冷却或回收状态 */
	preview(key, metric, now, rule) {
		return this.evaluate(key, metric, now, rule, false);
	}
	/** 记录一条消息（图片数 + 正文字数），返回本轮判定结果 */
	record(key, metric, now, rule) {
		return this.evaluate(key, metric, now, rule, true);
	}
	/** 检查某个 key 当前是否处于提醒冷却期 */
	isCooling(key, now) {
		const bucket = this.buckets.get(key);
		return Boolean(bucket && bucket.cooldownUntil > now);
	}
	evaluate(key, metric, now, rule, mutate) {
		const images = Math.max(0, Math.trunc(metric.images));
		const textCount = Math.max(0, Math.trunc(metric.textLength));
		const windowMs = Math.max(1, rule.windowSeconds) * 1e3;
		const cooldownMs = Math.max(0, rule.cooldownSeconds) * 1e3;
		const hitText = rule.textThreshold > 0 && textCount >= rule.textThreshold;
		const existing = this.buckets.get(key);
		if (images === 0 && !hitText && !existing) return {
			hit: false,
			rule: null,
			singleCount: 0,
			burstCount: 0,
			textCount,
			windowCount: 0,
			cooling: false,
			fire: false
		};
		let bucket = existing;
		if (!bucket && mutate) {
			bucket = {
				hits: [],
				lastRemindAt: Number.NEGATIVE_INFINITY,
				cooldownUntil: Number.NEGATIVE_INFINITY
			};
			this.buckets.set(key, bucket);
		}
		const burstMs = Math.max(0, rule.burstSeconds) * 1e3;
		const retentionMs = Math.max(windowMs, burstMs);
		const cutoff = now - retentionMs;
		let hits;
		if (mutate && bucket) {
			for (let index = 0; index < images; index += 1) bucket.hits.push(now);
			let drop = 0;
			while (drop < bucket.hits.length && bucket.hits[drop] < cutoff) drop += 1;
			if (drop > 0) bucket.hits.splice(0, drop);
			hits = bucket.hits;
		} else hits = existing ? existing.hits : [];
		const countSince = (from) => {
			let total = 0;
			for (let index = hits.length - 1; index >= 0; index -= 1) {
				if (hits[index] < from) break;
				total += 1;
			}
			return mutate ? total : total + images;
		};
		const windowCount = countSince(now - windowMs);
		const burstCount = burstMs > 0 ? countSince(now - burstMs) : images;
		const hitSingle = images > 0 && rule.mode !== "window" && images >= Math.max(1, rule.threshold);
		const hitBurst = images > 0 && rule.mode !== "window" && burstMs > 0 && burstCount >= Math.max(1, rule.threshold);
		const hitWindow = images > 0 && rule.mode !== "single" && windowCount >= Math.max(1, rule.windowThreshold);
		const hitRule = hitSingle ? "single" : hitBurst ? "burst" : hitText ? "text" : hitWindow ? "window" : null;
		const lastRemindAt = bucket?.lastRemindAt ?? Number.NEGATIVE_INFINITY;
		const cooling = Boolean(hitRule) && now - lastRemindAt < cooldownMs;
		const fire = Boolean(hitRule) && !cooling;
		if (mutate && fire && bucket) {
			bucket.lastRemindAt = now;
			bucket.cooldownUntil = now + cooldownMs;
		}
		if (mutate && this.buckets.size > staleBucketLimit && now >= this.nextAutoPruneAt) {
			this.prune(now, Math.max(retentionMs, cooldownMs) * 2);
			this.nextAutoPruneAt = this.buckets.size > staleBucketLimit ? now + autoPruneThrottleMs : 0;
		}
		return {
			hit: Boolean(hitRule),
			rule: hitRule,
			singleCount: images,
			burstCount,
			textCount,
			windowCount,
			cooling,
			fire
		};
	}
	/** 丢掉长时间没有新图且不在冷却期的人，避免群多时 Map 无限增长 */
	prune(now, maxAgeMs) {
		for (const [key, bucket] of this.buckets) {
			if (bucket.cooldownUntil > now) continue;
			const last = bucket.hits[bucket.hits.length - 1];
			if (last === void 0 || now - last > maxAgeMs) this.buckets.delete(key);
		}
	}
	/** 测试用 */
	reset(key) {
		if (key === void 0) {
			this.buckets.clear();
			this.nextAutoPruneAt = 0;
		} else this.buckets.delete(key);
	}
};
/** 解析 Bot 账号白名单（selfId）；空串表示所有接入 Bot 都参与统计 */
const parseSelfIds = (raw) => String(raw ?? "").split(/[\s,，]+/).map((item) => item.trim()).filter(Boolean);
/** 当前投递的 Bot 是否在统计白名单里：名单为空时全部放行，名单非空时只认名单里的 selfId */
const isSelfAllowed = (selfId, raw) => {
	const allow = parseSelfIds(raw);
	if (allow.length === 0) return true;
	return Boolean(selfId) && allow.includes(String(selfId));
};
/** 合并转发 / 节点消息：部分适配器或自定义事件会直接保留 forward/multiMessage/node 元素，一律不算刷屏 */
const hasForwardElements = (elements) => Boolean(elements?.some((element) => element?.type === "forward" || element?.type === "multiMessage" || element?.type === "node"));
/**
* 回原始事件里找合并转发（跨适配器主判定）：
* - Milky 会把 forward 摊平成多个 image/text 段，原始段在 `rawEvent.data.segments`（或 `rawEvent.segments`）
* - node-karin 内置 OneBot 没实现 forward 转换，原始段在 `rawEvent.message`（数组或 OneBot11 转义后的 CQ 串）
*/
const hasRawForward = (rawEvent) => {
	if (!rawEvent || typeof rawEvent !== "object") return false;
	const raw = rawEvent;
	if ([
		raw.segments,
		raw.message,
		raw.data?.segments,
		raw.data?.message
	].some((candidate) => Array.isArray(candidate) && hasForwardElements(candidate))) return true;
	return typeof raw.message === "string" && /\[CQ:(?:forward|node)[,\]]/.test(raw.message);
};
/** 统计一条消息的正文长度：只算 text 段，@、表情、卡片都不算；按码点算，避免 emoji 被算成两个字 */
const countTextLength = (elements) => {
	if (!elements || elements.length === 0) return 0;
	let total = 0;
	for (const element of elements) if (element?.type === "text" && typeof element.text === "string") total += Array.from(element.text.trim()).length;
	return total;
};
/** 短边口径：宽或高任一 <= maxSide 视为小图；maxSide <= 0 或取不到有效尺寸时按正常图算 */
const isSmallImage = (dims, maxSide) => {
	if (!dims || maxSide <= 0) return false;
	if (!Number.isFinite(dims.width) || !Number.isFinite(dims.height)) return false;
	if (dims.width <= 0 || dims.height <= 0) return false;
	return dims.width <= maxSide || dims.height <= maxSide;
};
const stripVolatileQuery = (raw) => {
	const fileid = /[?&]fileid=([^&]+)/.exec(raw)?.[1];
	if (fileid) return fileid;
	return raw.replace(/[?&](?:rkey|term|is_origin)=[^&]*/g, "");
};
/** 图片在不同协议端拿到的 url 里 rkey 不同，但 fileid/md5 是一致的，用它当身份 */
const imageIdentity = (element) => {
	const direct = element.md5 || element.fid;
	if (direct) return direct;
	const file = element.file ?? "";
	if (file) return stripVolatileQuery(file);
	const url = element.url ?? "";
	if (url) return stripVolatileQuery(url);
	return "";
};
/**
* 消息内容指纹。
* 同一个群挂了多个 Bot 时，一条消息会被每个 Bot 各投递一次，
* 靠指纹 + 短 TTL 去重，避免张数翻倍、提醒发两条。
*/
const messageSignature = (elements) => {
	if (!elements || elements.length === 0) return "";
	const parts = [];
	for (const element of elements) {
		if (element.type === "image") {
			const identity = imageIdentity(element);
			if (!identity) return "";
			parts.push(`i:${identity}`);
			continue;
		}
		if (element.type === "text") {
			parts.push(`t:${(element.text ?? "").trim()}`);
			continue;
		}
		if (element.type === "at") {
			parts.push(`a:${element.targetId ?? ""}`);
			continue;
		}
		if (element.type === "longMsg") {
			parts.push(`l:${String(element.id ?? "")}`);
			continue;
		}
		parts.push(`o:${element.type ?? ""}`);
	}
	return createHash("md5").update(parts.join("|")).digest("hex");
};
//#endregion
//#region src/antispam/imageSize.ts
const maxImageDimension = 2e4;
const rangeHeader = "bytes=0-4095";
const fetchTimeoutMs = 2500;
const maxReadBytes = 128 * 1024;
const successTtlMs = 1800 * 1e3;
const failureTtlMs = 60 * 1e3;
const maxCacheEntries = 1e3;
const sizeCache = /* @__PURE__ */ new Map();
const inflightRequests = /* @__PURE__ */ new Map();
const resetImageSizeCache = () => {
	sizeCache.clear();
	inflightRequests.clear();
};
const validDimensions = (width, height) => {
	if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width > maxImageDimension || height > maxImageDimension) return null;
	return {
		width,
		height
	};
};
const readUInt16LE = (buf, offset) => buf[offset] | buf[offset + 1] << 8;
const readUInt16BE = (buf, offset) => buf[offset] << 8 | buf[offset + 1];
const readUInt24LE = (buf, offset) => buf[offset] | buf[offset + 1] << 8 | buf[offset + 2] << 16;
const readUInt32BE = (buf, offset) => (buf[offset] << 24 >>> 0) + (buf[offset + 1] << 16) + (buf[offset + 2] << 8) + buf[offset + 3];
const isAsciiAt = (buf, offset, text) => {
	if (offset + text.length > buf.length) return false;
	for (let i = 0; i < text.length; i += 1) if (buf[offset + i] !== text.charCodeAt(i)) return false;
	return true;
};
const parseGifDimensions = (buf) => {
	if (buf.length < 10) return null;
	if (!isAsciiAt(buf, 0, "GIF87a") && !isAsciiAt(buf, 0, "GIF89a")) return null;
	return validDimensions(readUInt16LE(buf, 6), readUInt16LE(buf, 8));
};
const parsePngDimensions = (buf) => {
	if (buf.length < 24) return null;
	if (buf[0] !== 137 || buf[1] !== 80 || buf[2] !== 78 || buf[3] !== 71 || buf[4] !== 13 || buf[5] !== 10 || buf[6] !== 26 || buf[7] !== 10) return null;
	if (!isAsciiAt(buf, 12, "IHDR")) return null;
	return validDimensions(readUInt32BE(buf, 16), readUInt32BE(buf, 20));
};
const parseWebpDimensions = (buf) => {
	if (buf.length < 16) return null;
	if (!isAsciiAt(buf, 0, "RIFF") || !isAsciiAt(buf, 8, "WEBP")) return null;
	if (isAsciiAt(buf, 12, "VP8 ")) {
		if (buf.length < 30) return null;
		if ((buf[20] & 1) !== 0 || buf[23] !== 157 || buf[24] !== 1 || buf[25] !== 42) return null;
		return validDimensions(readUInt16LE(buf, 26) & 16383, readUInt16LE(buf, 28) & 16383);
	}
	if (isAsciiAt(buf, 12, "VP8L")) {
		if (buf.length < 25 || buf[20] !== 47) return null;
		const b0 = buf[21];
		const b1 = buf[22];
		const b2 = buf[23];
		const b3 = buf[24];
		return validDimensions(1 + (b0 | (b1 & 63) << 8), 1 + ((b1 & 192) >> 6 | b2 << 2 | (b3 & 15) << 10));
	}
	if (isAsciiAt(buf, 12, "VP8X")) {
		if (buf.length < 30) return null;
		return validDimensions(1 + readUInt24LE(buf, 24), 1 + readUInt24LE(buf, 27));
	}
	return null;
};
const isSofMarker = (marker) => marker >= 192 && marker <= 195 || marker >= 197 && marker <= 199 || marker >= 201 && marker <= 203 || marker >= 205 && marker <= 207;
const parseJpegDimensions = (buf) => {
	if (buf.length < 4 || buf[0] !== 255 || buf[1] !== 216) return null;
	let offset = 2;
	while (offset < buf.length) {
		if (buf[offset] !== 255) return null;
		while (offset < buf.length && buf[offset] === 255) offset += 1;
		if (offset >= buf.length) return null;
		const marker = buf[offset];
		offset += 1;
		if (marker === 0 || marker === 217 || marker === 218) return null;
		if (marker === 1 || marker === 216 || marker >= 208 && marker <= 215) continue;
		if (offset + 2 > buf.length) return null;
		const segmentLength = readUInt16BE(buf, offset);
		if (segmentLength < 2) return null;
		if (isSofMarker(marker)) {
			if (segmentLength < 7 || offset + 7 > buf.length) return null;
			const height = readUInt16BE(buf, offset + 3);
			return validDimensions(readUInt16BE(buf, offset + 5), height);
		}
		offset += segmentLength;
	}
	return null;
};
/** 从图片文件头字节解析宽高（纯函数无依赖），支持 GIF / PNG / JPEG / WebP */
const parseImageDimensions = (buf) => {
	if (!buf || buf.byteLength < 4) return null;
	const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	return parseGifDimensions(bytes) ?? parsePngDimensions(bytes) ?? parseWebpDimensions(bytes) ?? parseJpegDimensions(bytes);
};
const extractElementDimensions = (element) => {
	if (typeof element.width !== "number" || typeof element.height !== "number") return null;
	if (!Number.isFinite(element.width) || !Number.isFinite(element.height)) return null;
	return validDimensions(Math.trunc(element.width), Math.trunc(element.height));
};
const extractHttpImageUrl = (element) => {
	for (const raw of [element.url, element.file]) {
		if (typeof raw !== "string") continue;
		const trimmed = raw.trim();
		if (!/^https?:\/\//i.test(trimmed)) continue;
		try {
			const parsed = new URL(trimmed);
			if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password) return parsed.toString();
		} catch {
			continue;
		}
	}
	return null;
};
const isCacheEntryExpired = (entry, now) => now - entry.at >= (entry.dims ? successTtlMs : failureTtlMs);
const readCachedDimensions = (key, now) => {
	const entry = sizeCache.get(key);
	if (!entry) return { hit: false };
	if (isCacheEntryExpired(entry, now)) {
		sizeCache.delete(key);
		return { hit: false };
	}
	return {
		hit: true,
		dims: entry.dims
	};
};
const writeCachedDimensions = (key, dims, now) => {
	sizeCache.delete(key);
	sizeCache.set(key, {
		dims,
		at: now
	});
	if (sizeCache.size <= maxCacheEntries) return;
	for (const [entryKey, entry] of sizeCache) if (isCacheEntryExpired(entry, now)) sizeCache.delete(entryKey);
	while (sizeCache.size > maxCacheEntries) {
		const oldest = sizeCache.keys().next().value;
		if (oldest === void 0) break;
		sizeCache.delete(oldest);
	}
};
const fetchImageDimensions = async (url) => {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), fetchTimeoutMs);
	try {
		const res = await fetchResponse(url, {
			headers: { Range: rangeHeader },
			timeoutMs: fetchTimeoutMs,
			retry: false,
			signal: controller.signal
		});
		if (!res.ok) {
			await res.body?.cancel().catch(() => void 0);
			return null;
		}
		return parseImageDimensions(await readResponseBytes(res, maxReadBytes, controller.signal));
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
};
/**
* 按优先级获取单张图片尺寸：
* 1. element.width / element.height（Milky 等协议端自带，零请求）
* 2. 进程内缓存（按 imageIdentity 索引）
* 3. Range 请求前 4KB 解析图片头
*/
const resolveImageDimensions = async (element) => {
	const direct = extractElementDimensions(element);
	if (direct) return direct;
	const now = Date.now();
	const identity = imageIdentity(element);
	if (identity) {
		const cached = readCachedDimensions(identity, now);
		if (cached.hit) return cached.dims;
	}
	const url = extractHttpImageUrl(element);
	if (!url) return null;
	const cacheKey = identity || url;
	const cachedByUrl = cacheKey !== identity ? readCachedDimensions(cacheKey, now) : { hit: false };
	if (cachedByUrl.hit) return cachedByUrl.dims;
	const pending = inflightRequests.get(cacheKey);
	if (pending) return pending;
	const task = fetchImageDimensions(url).then((dims) => {
		writeCachedDimensions(cacheKey, dims, Date.now());
		return dims;
	}).finally(() => {
		inflightRequests.delete(cacheKey);
	});
	inflightRequests.set(cacheKey, task);
	return task;
};
//#endregion
//#region src/apps/antispam.ts
const tracker = new AntispamTracker();
const recentMessages = /* @__PURE__ */ new Map();
const dedupeTtlMs = 3e3;
const maxRecentMessages = 1e3;
const maxEventFileBytes = 5 * 1024 * 1024;
const resetAntispamRuntime = () => {
	tracker.reset();
	recentMessages.clear();
	resetImageSizeCache();
};
const isDuplicate = (fingerprint, selfId, now) => {
	const existing = recentMessages.get(fingerprint);
	if (existing && now - existing.at < dedupeTtlMs) {
		const nextCount = (existing.counts.get(selfId) ?? 0) + 1;
		existing.counts.set(selfId, nextCount);
		if (nextCount <= existing.maxCount) return true;
		existing.maxCount = nextCount;
		existing.at = now;
		recentMessages.delete(fingerprint);
		recentMessages.set(fingerprint, existing);
		return false;
	}
	recentMessages.delete(fingerprint);
	recentMessages.set(fingerprint, {
		at: now,
		counts: new Map([[selfId, 1]]),
		maxCount: 1
	});
	if (recentMessages.size > maxRecentMessages) {
		for (const [key, entry] of recentMessages) if (now - entry.at > dedupeTtlMs) recentMessages.delete(key);
		while (recentMessages.size > maxRecentMessages) {
			const oldest = recentMessages.keys().next().value;
			if (oldest === void 0) break;
			recentMessages.delete(oldest);
		}
	}
	return false;
};
const dataDir = () => path.join(karinPathBase, Root.pluginName, "data");
const eventFile = () => path.join(dataDir(), "antispam-events.jsonl");
/** 群号白名单：空 = 所有群；支持逗号/空格/换行分隔 */
const parseGroupIds = (raw) => raw.split(/[\s,，]+/).map((item) => item.trim()).filter(Boolean);
/** 实验期把命中落盘，超过 5 MiB 自动轮转单份备份，避免长期运行撑爆磁盘 */
const appendEvent = (payload) => {
	try {
		fs.mkdirSync(dataDir(), { recursive: true });
		const target = eventFile();
		try {
			if (fs.statSync(target).size >= maxEventFileBytes) fs.renameSync(target, `${target}.1`);
		} catch {}
		fs.appendFileSync(target, `${JSON.stringify(payload)}\n`, "utf8");
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 防刷屏事件写入失败: ${error}`);
	}
};
const buildNotice = (template, verdict) => {
	const count = verdict.rule === "text" ? verdict.textCount : verdict.rule === "window" ? verdict.windowCount : verdict.rule === "burst" ? verdict.burstCount : verdict.singleCount;
	return template.replace(/\{count\}/g, String(count));
};
const handleAntispam = async (e) => {
	const antispam = Config.antispam;
	if (!antispam.enabled || !isHiraAppEnabled()) return;
	if (!isGroupMessage(e)) return;
	if (!isSelfAllowed(e.selfId, antispam.selfIds)) return;
	const groupId = groupIdOf(e);
	if (!groupId) return;
	const allowGroups = parseGroupIds(antispam.groupIds);
	if (allowGroups.length > 0 && !allowGroups.includes(groupId)) return;
	if (!isGroupModuleEnabled(e, "antispam")) return;
	const liveGroups = parseGroupIds(antispam.liveGroupIds);
	const dryRun = antispam.dryRun || liveGroups.length > 0 && !liveGroups.includes(groupId);
	const senderId = e.sender?.userId;
	if (!senderId || senderId === "0" || senderId === e.selfId) return;
	if (antispam.ignoreBots && getAllBotID().includes(senderId)) return;
	if (antispam.ignoreAdmins && isAdminOrMaster(e)) return;
	if (hasForwardElements(e.elements) || hasRawForward(e.rawEvent)) return;
	const imageElements = [];
	for (const element of e.elements ?? []) if (element?.type === "image") imageElements.push(element);
	const rawImages = imageElements.length;
	const textLength = countTextLength(e.elements);
	const longMessage = e.elements?.some((element) => element.type === "longMsg") ?? false;
	const effectiveTextLength = longMessage && antispam.textThreshold > 0 ? Math.max(textLength, antispam.textThreshold) : textLength;
	let smallImages = 0;
	let knownNormalImages = 0;
	const unknownSizeImages = [];
	if (antispam.smallImageMaxSide > 0) for (const element of imageElements) {
		const dims = extractElementDimensions(element);
		if (!dims) unknownSizeImages.push(element);
		else if (isSmallImage(dims, antispam.smallImageMaxSide)) smallImages += 1;
		else knownNormalImages += 1;
	}
	else knownNormalImages = rawImages;
	const candidateImages = knownNormalImages + unknownSizeImages.length;
	if (candidateImages === 0 && effectiveTextLength === 0) return;
	const now = Date.now();
	const signature = messageSignature(e.elements);
	if (signature && isDuplicate(`${groupId}:${senderId}:${signature}`, String(e.selfId ?? ""), now)) return;
	const key = `${groupId}:${senderId}`;
	const rule = {
		mode: antispam.mode,
		threshold: antispam.threshold,
		burstSeconds: antispam.burstSeconds,
		textThreshold: antispam.textThreshold,
		windowSeconds: antispam.windowSeconds,
		windowThreshold: antispam.windowThreshold,
		cooldownSeconds: antispam.cooldownSeconds
	};
	let images = candidateImages;
	const preview = tracker.preview(key, {
		images: candidateImages,
		textLength: effectiveTextLength
	}, now, rule);
	if (preview.hit && preview.rule !== "text" && antispam.smallImageMaxSide > 0 && unknownSizeImages.length > 0) {
		const dimensions = await Promise.all(unknownSizeImages.map((element) => resolveImageDimensions(element)));
		let resolvedNormalImages = 0;
		for (const dims of dimensions) if (isSmallImage(dims, antispam.smallImageMaxSide)) smallImages += 1;
		else resolvedNormalImages += 1;
		images = knownNormalImages + resolvedNormalImages;
	}
	const verdict = tracker.record(key, {
		images,
		textLength: effectiveTextLength
	}, now, rule);
	if (preview.hit && !verdict.hit && !preview.cooling && !tracker.isCooling(key, now)) tracker.reset(key);
	if (!verdict.hit) return;
	if (!verdict.fire) return;
	appendEvent({
		at: new Date(now).toISOString(),
		selfId: e.selfId,
		groupId,
		userId: senderId,
		name: e.sender?.name ?? "",
		images,
		rawImages,
		smallImages,
		textLength,
		longMessage,
		mode: antispam.mode,
		rule: verdict.rule,
		singleCount: verdict.singleCount,
		burstCount: verdict.burstCount,
		textCount: verdict.textCount,
		windowCount: verdict.windowCount,
		cooling: verdict.cooling,
		fire: verdict.fire,
		dryRun
	});
	const notice = buildNotice(antispam.text, verdict);
	if (dryRun) {
		logger.info(`[防刷屏][dryRun] ${groupId} ${senderId} 命中 ${verdict.rule}（图 ${verdict.singleCount} / 字 ${verdict.textCount} / 窗口 ${verdict.windowCount}）：${notice}`);
		return;
	}
	try {
		await e.reply([
			segment.reply(e.messageId),
			segment.at(senderId),
			segment.text(` ${notice}`)
		], { reply: false });
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 防刷屏提醒发送失败: ${error}`);
	}
};
/** 只观察不拦截：先放行后续插件，再异步判断，避免拖慢正常命令 */
const antispam = hooks.message.group((e, next) => {
	next();
	handleAntispam(e).catch((error) => logger.warn(`[karin-plugin-hira] 防刷屏处理失败: ${error}`));
}, { priority: 100 });
//#endregion
export { resetAntispamRuntime as i, handleAntispam as n, parseGroupIds as r, antispam as t };

//# sourceMappingURL=antispam.js.map