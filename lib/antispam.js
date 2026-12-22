import { t as Root } from "./root.js";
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
	/** 记录一条消息（图片数 + 正文字数），返回本轮判定结果 */
	record(key, metric, now, rule) {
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
		if (!bucket) {
			bucket = {
				hits: [],
				lastRemindAt: Number.NEGATIVE_INFINITY,
				cooldownUntil: Number.NEGATIVE_INFINITY
			};
			this.buckets.set(key, bucket);
		}
		const current = bucket;
		for (let index = 0; index < images; index += 1) current.hits.push(now);
		const burstMs = Math.max(0, rule.burstSeconds) * 1e3;
		const retentionMs = Math.max(windowMs, burstMs);
		const cutoff = now - retentionMs;
		let drop = 0;
		while (drop < current.hits.length && current.hits[drop] < cutoff) drop += 1;
		if (drop > 0) current.hits.splice(0, drop);
		const countSince = (from) => {
			let total = 0;
			for (let index = current.hits.length - 1; index >= 0; index -= 1) {
				if (current.hits[index] < from) break;
				total += 1;
			}
			return total;
		};
		const windowCount = countSince(now - windowMs);
		const burstCount = burstMs > 0 ? countSince(now - burstMs) : images;
		const hitSingle = images > 0 && rule.mode !== "window" && images >= Math.max(1, rule.threshold);
		const hitBurst = images > 0 && rule.mode !== "window" && burstMs > 0 && burstCount >= Math.max(1, rule.threshold);
		const hitWindow = images > 0 && rule.mode !== "single" && windowCount >= Math.max(1, rule.windowThreshold);
		const hitRule = hitSingle ? "single" : hitBurst ? "burst" : hitText ? "text" : hitWindow ? "window" : null;
		const cooling = Boolean(hitRule) && now - bucket.lastRemindAt < cooldownMs;
		const fire = Boolean(hitRule) && !cooling;
		if (fire) {
			bucket.lastRemindAt = now;
			bucket.cooldownUntil = now + cooldownMs;
		}
		if (this.buckets.size > staleBucketLimit && now >= this.nextAutoPruneAt) {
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
/** 统计一条消息里的图片段数量；合并转发卡片是单个 forward 段，不会被算进来 */
const countImageElements = (elements) => {
	if (!elements || elements.length === 0) return 0;
	let total = 0;
	for (const element of elements) if (element?.type === "image") total += 1;
	return total;
};
/** 解析 Bot 账号白名单（selfId）；空串表示所有接入 Bot 都参与统计 */
const parseSelfIds = (raw) => String(raw ?? "").split(/[\s,，]+/).map((item) => item.trim()).filter(Boolean);
/** 当前投递的 Bot 是否在统计白名单里：名单为空时全部放行，名单非空时只认名单里的 selfId */
const isSelfAllowed = (selfId, raw) => {
	const allow = parseSelfIds(raw);
	if (allow.length === 0) return true;
	return Boolean(selfId) && allow.includes(String(selfId));
};
/** 合并转发 / 节点消息：NapCat 是单个 forward 段，Milky 适配器会摊平成 N 个 image 段，一律不算刷屏 */
const hasForwardElements = (elements) => Boolean(elements?.some((element) => element?.type === "forward" || element?.type === "multiMessage" || element?.type === "node"));
/** 统计一条消息的正文长度：只算 text 段，@、表情、卡片都不算；按码点算，避免 emoji 被算成两个字 */
const countTextLength = (elements) => {
	if (!elements || elements.length === 0) return 0;
	let total = 0;
	for (const element of elements) if (element?.type === "text" && typeof element.text === "string") total += Array.from(element.text.trim()).length;
	return total;
};
/** 图片在不同协议端拿到的 url 里 rkey 不同，但 fileid/md5 是一致的，用它当身份 */
const imageIdentity = (element) => {
	const direct = element.md5 || element.fid;
	if (direct) return direct;
	const file = element.file ?? "";
	const fileid = /[?&]fileid=([^&]+)/.exec(file)?.[1];
	if (fileid) return fileid;
	return file.replace(/[?&](?:rkey|term|is_origin)=[^&]*/g, "");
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
//#region src/apps/antispam.ts
const tracker = new AntispamTracker();
const recentMessages = /* @__PURE__ */ new Map();
const dedupeTtlMs = 3e3;
const maxRecentMessages = 1e3;
const maxEventFileBytes = 5 * 1024 * 1024;
const resetAntispamRuntime = () => {
	tracker.reset();
	recentMessages.clear();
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
	if (hasForwardElements(e.elements)) return;
	const images = countImageElements(e.elements);
	const textLength = countTextLength(e.elements);
	const longMessage = e.elements?.some((element) => element.type === "longMsg") ?? false;
	const effectiveTextLength = longMessage && antispam.textThreshold > 0 ? Math.max(textLength, antispam.textThreshold) : textLength;
	if (images === 0 && effectiveTextLength === 0) return;
	const now = Date.now();
	const signature = messageSignature(e.elements);
	if (signature && isDuplicate(`${groupId}:${senderId}:${signature}`, String(e.selfId ?? ""), now)) return;
	const verdict = tracker.record(`${groupId}:${senderId}`, {
		images,
		textLength: effectiveTextLength
	}, now, {
		mode: antispam.mode,
		threshold: antispam.threshold,
		burstSeconds: antispam.burstSeconds,
		textThreshold: antispam.textThreshold,
		windowSeconds: antispam.windowSeconds,
		windowThreshold: antispam.windowThreshold,
		cooldownSeconds: antispam.cooldownSeconds
	});
	if (!verdict.hit) return;
	if (!verdict.fire) return;
	appendEvent({
		at: new Date(now).toISOString(),
		selfId: e.selfId,
		groupId,
		userId: senderId,
		name: e.sender?.name ?? "",
		images,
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