import { t as Root } from "./root.js";
import "./antispam.js";
import { a as saveConfigModule, i as saveAllConfig, n as initConfig, r as readAllConfig, s as defaultConfig } from "./config.js";
import { n as errorMessage } from "./appRuntime.js";
import "./apps/help.js";
import "./light.js";
import "./apps/maintenance.js";
import "./meme.js";
import "./music.js";
import "./apps/musicCardStatus.js";
import "./resolvers.js";
import "./apps/status.js";
import "./summary.js";
import "./apps/switches.js";
import "./translate.js";
import "./update.js";
import { app, authMiddleware, logger, mkdirSync } from "node-karin";
import fs from "node:fs";
import path from "node:path";
import { karinPathBase } from "node-karin/root";
import express from "node-karin/express";
//#region src/config/sensitive.ts
const SENSITIVE_CONFIG_MASK = "********";
const sensitivePaths = [
	"music.cookies.netease",
	"music.cookies.qq",
	"music.cookies.kuwo",
	"music.cookies.kugou",
	"music.cookies.bilibili",
	"music.card.ark.key",
	"music.bilibili.appKey",
	"music.bilibili.appSecret",
	"resolver.proxy",
	"resolver.cookies.weibo",
	"resolver.cookies.xiaoheihe",
	"resolver.cookies.douyin",
	"resolver.cookies.xiaohongshu",
	"resolver.cookies.bilibili",
	"translate.deeplxApi",
	"ai.apiKey"
];
const clone = (value) => structuredClone(value);
const getPath = (source, path) => path.split(".").reduce((current, key) => {
	return current && typeof current === "object" ? current[key] : void 0;
}, source);
const setPath = (source, path, value) => {
	const parts = path.split(".");
	let cursor = source;
	for (const part of parts.slice(0, -1)) {
		const next = cursor[part];
		if (!next || typeof next !== "object" || Array.isArray(next)) cursor[part] = {};
		cursor = cursor[part];
	}
	cursor[parts.at(-1)] = value;
};
const maskSensitiveConfig = (config) => {
	const masked = clone(config);
	for (const path of sensitivePaths) {
		const value = getPath(masked, path);
		if (typeof value === "string" && value.trim()) setPath(masked, path, SENSITIVE_CONFIG_MASK);
	}
	return masked;
};
const restoreMaskedSecrets = (current, incoming) => {
	const restored = clone(incoming);
	for (const path of sensitivePaths) {
		if (getPath(restored, path) !== "********") continue;
		const currentValue = getPath(current, path);
		if (typeof currentValue === "string") setPath(restored, path, currentValue);
	}
	return restored;
};
//#endregion
//#region src/shared/configRules.ts
const MiB = 1024 * 1024;
const githubRepoPattern = /^(?!\.{1,2}\/)[A-Za-z0-9._-]+\/(?!\.{1,2}$)[A-Za-z0-9._-]+$/;
const configNumberRules = [
	{
		path: "app.updateNotify.intervalHours",
		min: 1,
		max: 168
	},
	{
		path: "music.pageSize",
		min: 1,
		max: 20
	},
	{
		path: "music.sessionTtlSeconds",
		min: 30,
		max: 3600
	},
	{
		path: "music.card.ark.timeoutMs",
		min: 1e3,
		max: 3e4
	},
	{
		path: "music.card.ark.retries",
		min: 0,
		max: 5
	},
	{
		path: "music.card.breaker.failThreshold",
		min: 1,
		max: 20
	},
	{
		path: "music.card.breaker.cooldownSeconds",
		min: 10,
		max: 86400
	},
	{
		path: "resolver.maxVideoDurationSeconds",
		min: 0,
		max: 21600,
		webMessage: "必须在 0 到 360 分钟之间"
	},
	{
		path: "resolver.bilibili.maxVideoDurationSeconds",
		min: 0,
		max: 21600,
		webMessage: "必须在 0 到 360 分钟之间"
	},
	{
		path: "resolver.douyin.maxVideoDurationSeconds",
		min: 0,
		max: 21600,
		webMessage: "必须在 0 到 360 分钟之间"
	},
	{
		path: "runtime.cleanupMaxAgeMinutes",
		min: 1,
		max: 10080
	},
	{
		path: "runtime.downloadTimeoutSeconds",
		min: 5,
		max: 600
	},
	{
		path: "runtime.maxVideoFileSizeBytes",
		min: 1 * MiB,
		max: 2048 * MiB,
		webMessage: "必须在 1 到 2048 MiB 之间"
	},
	{
		path: "runtime.maxAudioFileSizeBytes",
		min: 1 * MiB,
		max: 1024 * MiB,
		webMessage: "必须在 1 到 1024 MiB 之间"
	},
	{
		path: "runtime.maxPreviewCoverBytes",
		min: 64 * 1024,
		max: 50 * MiB,
		webMessage: "必须在 64 KiB 到 50 MiB 之间"
	},
	{
		path: "runtime.maxTempBytes",
		min: 100 * MiB,
		max: 20480 * MiB,
		webMessage: "必须在 100 到 20480 MiB 之间"
	},
	{
		path: "meme.defaultCount",
		min: 1,
		max: 20
	},
	{
		path: "meme.maxCount",
		min: 1,
		max: 20
	},
	{
		path: "meme.cooldownSeconds",
		min: 0,
		max: 3600
	},
	{
		path: "meme.cacheTtlHours",
		min: 1,
		max: 168
	},
	{
		path: "translate.timeoutSeconds",
		min: 1,
		max: 120
	},
	{
		path: "antispam.threshold",
		min: 1,
		max: 50
	},
	{
		path: "antispam.smallImageMaxSide",
		min: 0,
		max: 2e3
	},
	{
		path: "antispam.burstSeconds",
		min: 0,
		max: 60
	},
	{
		path: "antispam.textThreshold",
		min: 0,
		max: 5e3
	},
	{
		path: "antispam.windowSeconds",
		min: 10,
		max: 86400
	},
	{
		path: "antispam.windowThreshold",
		min: 1,
		max: 100
	},
	{
		path: "antispam.cooldownSeconds",
		min: 10,
		max: 86400
	},
	{
		path: "ai.maxInputChars",
		min: 1e3,
		max: 2e5
	}
];
const configEnumRules = [
	{
		path: "music.defaultSource",
		values: [
			"netease",
			"qq",
			"kuwo",
			"kugou",
			"bilibili"
		]
	},
	{
		path: "resolver.bilibili.quality",
		values: [
			"16",
			"32",
			"64",
			"80",
			"112",
			"116",
			"120"
		]
	},
	{
		path: "resolver.bilibili.codec",
		values: [
			"auto",
			"av1",
			"hevc",
			"avc"
		]
	},
	{
		path: "resolver.douyin.quality",
		values: [
			"adapt",
			"540p",
			"720p",
			"1080p",
			"2k",
			"4k"
		]
	},
	{
		path: "antispam.mode",
		values: [
			"single",
			"window",
			"both"
		]
	}
];
const cardChannels = [
	"platform",
	"oidb",
	"ark",
	"music"
];
const platformCardTypes = [
	"qq",
	"163",
	"kugou",
	"kuwo",
	"migu"
];
const memeSourceTypes = [
	"github",
	"json",
	"direct"
];
const memeSearchSourceTypes = ["github_tree", "owo"];
const configUrlRules = [
	{ path: "music.api.neteaseBaseUrl" },
	{ path: "music.api.qqTempApi" },
	{
		path: "music.api.aggregatorUrl",
		allowEmpty: true
	},
	{ path: "music.card.ark.apiUrl" },
	{
		path: "resolver.proxy",
		allowEmpty: true,
		allowCredentials: true
	},
	{
		path: "resolver.generalApis",
		allowEmpty: true
	},
	{
		path: "light.catApis",
		allowEmpty: true
	},
	{
		path: "light.buyerShowApis",
		allowEmpty: true
	},
	{
		path: "light.tiredApis",
		allowEmpty: true
	},
	{ path: "light.medicineApi" },
	{
		path: "light.softwareApi",
		allowEmpty: true
	},
	{ path: "meme.githubCdnBase" },
	{
		path: "translate.deeplxApi",
		allowEmpty: true,
		commaSeparated: true
	},
	{ path: "translate.tencentApi" },
	{ path: "ai.apiBaseUrl" }
];
const isConfigRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const getConfigPathValue = (source, path) => {
	return path.split(".").reduce((current, key) => {
		return current && typeof current === "object" ? current[key] : void 0;
	}, source);
};
const normalizeUrlTemplate = (value) => value.replace(/\{[^}]+\}/g, "placeholder");
const validateHttpUrlReason = (value, options = {}) => {
	if (typeof value !== "string") return "必须是字符串";
	const trimmed = value.trim();
	if (!trimmed) return options.allowEmpty ? void 0 : "不能为空";
	if (options.allowMask && trimmed === options.allowMask) return void 0;
	try {
		const url = new URL(normalizeUrlTemplate(trimmed));
		if (!["http:", "https:"].includes(url.protocol)) return "只允许 http 或 https 地址";
		if (!options.allowCredentials && (url.username || url.password)) return "不应在地址中直接包含账号密码";
	} catch {
		return "必须是有效的 http(s) 地址";
	}
};
const validateCardChannelsReason = (value) => {
	if (!Array.isArray(value) || value.length === 0) return "必须是非空数组";
	const unknownChannel = value.find((item) => !cardChannels.includes(String(item)));
	return unknownChannel === void 0 ? void 0 : `只支持 ${cardChannels.join("、")}，收到：${String(unknownChannel)}`;
};
/** platform 通道会把这些值直接当协议端的音乐平台名用，填错会被协议端静默丢弃，所以在配置层拦住 */
const validatePlatformCardTypesEntry = (value) => {
	if (!isConfigRecord(value)) return { reason: "必须是对象" };
	const invalid = Object.entries(value).find(([, item]) => String(item ?? "").trim() && !platformCardTypes.includes(String(item).trim()));
	return invalid ? {
		key: invalid[0],
		reason: `只支持 ${platformCardTypes.join("、")} 或留空`
	} : void 0;
};
const validateMemeCountRangeReason = (defaultCount, maxCount) => {
	const def = Number(defaultCount);
	const max = Number(maxCount);
	if (!Number.isFinite(def) || !Number.isFinite(max)) return void 0;
	return def > max ? `不能大于最大发送张数（${max}）` : void 0;
};
const isValidGithubRepo = (value) => typeof value === "string" && githubRepoPattern.test(value.trim());
const validateMemeCategoriesIssues = (value) => {
	if (!Array.isArray(value)) return [{
		path: "meme.categories",
		reason: "必须是数组"
	}];
	const issues = [];
	const seenIds = /* @__PURE__ */ new Map();
	const seenTriggers = /* @__PURE__ */ new Map();
	value.forEach((category, index) => {
		const base = `meme.categories[${index}]`;
		if (!isConfigRecord(category)) {
			issues.push({
				path: base,
				reason: "必须是对象"
			});
			return;
		}
		const rawId = typeof category.id === "string" ? category.id.trim() : "";
		const rawName = typeof category.name === "string" ? category.name.trim() : "";
		if (!rawId) issues.push({
			path: `${base}.id`,
			reason: "不能为空"
		});
		else {
			const idKey = rawId.toLowerCase();
			const firstIndex = seenIds.get(idKey);
			if (firstIndex !== void 0) issues.push({
				path: `${base}.id`,
				reason: `分类 id「${rawId}」与第 ${firstIndex + 1} 项重复`
			});
			else seenIds.set(idKey, index);
		}
		if (!rawName) issues.push({
			path: `${base}.name`,
			reason: "不能为空"
		});
		const aliases = Array.isArray(category.aliases) ? category.aliases : void 0;
		if (!aliases) issues.push({
			path: `${base}.aliases`,
			reason: "必须是数组"
		});
		else aliases.forEach((alias, aliasIndex) => {
			if (typeof alias !== "string" || !alias.trim()) issues.push({
				path: `${base}.aliases[${aliasIndex}]`,
				reason: "不能为空"
			});
		});
		const triggerTokens = /* @__PURE__ */ new Map();
		for (const candidate of [
			rawId,
			rawName,
			...aliases ?? []
		]) {
			if (typeof candidate !== "string") continue;
			const trimmed = candidate.trim();
			if (!trimmed) continue;
			const key = trimmed.toLowerCase();
			if (!triggerTokens.has(key)) triggerTokens.set(key, trimmed);
		}
		for (const [key, display] of triggerTokens) {
			const owner = seenTriggers.get(key);
			if (owner && owner.index !== index) issues.push({
				path: `${base}.aliases`,
				reason: `触发词「${display}」与分类「${owner.id || `#${owner.index + 1}`}」冲突`
			});
			else if (!owner) seenTriggers.set(key, {
				index,
				id: rawId
			});
		}
		if (!Array.isArray(category.sources)) {
			issues.push({
				path: `${base}.sources`,
				reason: "必须是数组"
			});
			return;
		}
		category.sources.forEach((source, sourceIndex) => {
			const sourceBase = `${base}.sources[${sourceIndex}]`;
			if (!isConfigRecord(source)) {
				issues.push({
					path: sourceBase,
					reason: "必须是对象"
				});
				return;
			}
			const sourceType = String(source.type ?? "");
			if (!memeSourceTypes.includes(sourceType)) {
				issues.push({
					path: `${sourceBase}.type`,
					reason: `必须是 ${memeSourceTypes.join("、")} 之一`
				});
				return;
			}
			if (sourceType === "github") {
				if (!isValidGithubRepo(source.repo)) issues.push({
					path: `${sourceBase}.repo`,
					reason: "必须是 owner/repo 格式"
				});
				if (typeof source.branch !== "string" || !source.branch.trim()) issues.push({
					path: `${sourceBase}.branch`,
					reason: "不能为空"
				});
				return;
			}
			const urlReason = validateHttpUrlReason(source.url, { allowEmpty: false });
			if (urlReason) issues.push({
				path: `${sourceBase}.url`,
				reason: urlReason
			});
		});
	});
	return issues;
};
const validateMemeSearchSourcesIssues = (value) => {
	if (!Array.isArray(value)) return [{
		path: "meme.searchSources",
		reason: "必须是数组"
	}];
	const issues = [];
	value.forEach((source, index) => {
		const base = `meme.searchSources[${index}]`;
		if (!isConfigRecord(source)) {
			issues.push({
				path: base,
				reason: "必须是对象"
			});
			return;
		}
		if (typeof source.name !== "string" || !source.name.trim()) issues.push({
			path: `${base}.name`,
			reason: "不能为空"
		});
		const sourceType = String(source.type ?? "");
		if (!memeSearchSourceTypes.includes(sourceType)) {
			issues.push({
				path: `${base}.type`,
				reason: `必须是 ${memeSearchSourceTypes.join("、")} 之一`
			});
			return;
		}
		if (sourceType === "github_tree") {
			if (!isValidGithubRepo(source.repo)) issues.push({
				path: `${base}.repo`,
				reason: "必须是 owner/repo 格式"
			});
			if (typeof source.branch !== "string" || !source.branch.trim()) issues.push({
				path: `${base}.branch`,
				reason: "不能为空"
			});
			return;
		}
		const urlReason = validateHttpUrlReason(source.url, { allowEmpty: false });
		if (urlReason) issues.push({
			path: `${base}.url`,
			reason: urlReason
		});
	});
	return issues;
};
const validateMemeSitesIssues = (value) => {
	if (!Array.isArray(value)) return [{
		path: "meme.sites",
		reason: "必须是数组"
	}];
	const issues = [];
	value.forEach((site, index) => {
		const base = `meme.sites[${index}]`;
		if (!isConfigRecord(site)) {
			issues.push({
				path: base,
				reason: "必须是对象"
			});
			return;
		}
		if (typeof site.name !== "string" || !site.name.trim()) issues.push({
			path: `${base}.name`,
			reason: "不能为空"
		});
		const urlReason = validateHttpUrlReason(site.url, { allowEmpty: false });
		if (urlReason) issues.push({
			path: `${base}.url`,
			reason: urlReason
		});
		const repoReason = validateHttpUrlReason(site.repoUrl, { allowEmpty: true });
		if (repoReason) issues.push({
			path: `${base}.repoUrl`,
			reason: repoReason
		});
	});
	return issues;
};
const validateMemeConfigIssues = (meme) => {
	if (!isConfigRecord(meme)) return [];
	const issues = [];
	const countRangeReason = validateMemeCountRangeReason(meme.defaultCount, meme.maxCount);
	if (countRangeReason) issues.push({
		path: "meme.defaultCount",
		reason: countRangeReason
	});
	if (meme.categories !== void 0) issues.push(...validateMemeCategoriesIssues(meme.categories));
	if (meme.searchSources !== void 0) issues.push(...validateMemeSearchSourcesIssues(meme.searchSources));
	if (meme.sites !== void 0) issues.push(...validateMemeSitesIssues(meme.sites));
	return issues;
};
//#endregion
//#region src/config/validation.ts
const validateShape = (value, schema, path, errors) => {
	if (Array.isArray(schema)) {
		if (!Array.isArray(value)) {
			errors.push(`${path} 必须是数组`);
			return;
		}
		const itemSchema = schema[0];
		value.forEach((item, index) => validateShape(item, itemSchema, `${path}[${index}]`, errors));
		return;
	}
	if (isConfigRecord(schema)) {
		if (!isConfigRecord(value)) {
			errors.push(`${path} 必须是对象`);
			return;
		}
		for (const key of Object.keys(value)) if (!(key in schema)) errors.push(`${path}.${key} 不是受支持的配置项`);
		for (const [key, schemaValue] of Object.entries(schema)) {
			if (!(key in value)) {
				errors.push(`${path}.${key} 不能为空`);
				continue;
			}
			validateShape(value[key], schemaValue, `${path}.${key}`, errors);
		}
		return;
	}
	if (typeof value !== typeof schema) {
		errors.push(`${path} 类型错误`);
		return;
	}
	if (typeof value === "number" && !Number.isFinite(value)) errors.push(`${path} 必须是有限数字`);
};
const validateNumberRule = (config, rule) => {
	const value = Number(getConfigPathValue(config, rule.path));
	if (!Number.isFinite(value)) return `${rule.path} 必须是数字`;
	if (rule.integer !== false && !Number.isInteger(value)) return `${rule.path} 必须是整数`;
	if (value < rule.min || value > rule.max) return `${rule.path} 必须在 ${rule.min} 到 ${rule.max} 之间`;
};
const validateEnum = (value, label, allowed) => {
	return allowed.includes(String(value)) ? void 0 : `${label} 必须是 ${allowed.join("、")} 之一`;
};
const validateCardChannels = (value) => {
	const reason = validateCardChannelsReason(value);
	return reason ? `music.card.channels ${reason}` : void 0;
};
const validatePlatformCardTypes = (value) => {
	const invalid = validatePlatformCardTypesEntry(value);
	if (!invalid) return void 0;
	return invalid.key ? `music.card.platform.types.${invalid.key} ${invalid.reason}` : `music.card.platform.types ${invalid.reason}`;
};
const validateUrlPath = (config, rule) => {
	const value = getConfigPathValue(config, rule.path);
	const check = (item, label) => {
		const reason = validateHttpUrlReason(item, {
			allowEmpty: rule.allowEmpty,
			allowCredentials: rule.allowCredentials
		});
		return reason ? `${label} ${reason}` : void 0;
	};
	if (Array.isArray(value)) return value.map((item, index) => check(item, `${rule.path}[${index}]`));
	if (rule.commaSeparated && typeof value === "string" && value.includes(",")) return value.split(",").map((item, index) => check(item, `${rule.path}[${index}]`));
	return [check(value, rule.path)];
};
const validateHiraConfig = (config) => {
	const shapeErrors = [];
	validateShape(config, defaultConfig, "config", shapeErrors);
	return [
		...shapeErrors,
		...configNumberRules.map((rule) => validateNumberRule(config, rule)),
		...configEnumRules.map((rule) => validateEnum(getConfigPathValue(config, rule.path), rule.path, rule.values)),
		validateCardChannels(getConfigPathValue(config, "music.card.channels")),
		validatePlatformCardTypes(getConfigPathValue(config, "music.card.platform.types")),
		...configUrlRules.flatMap((rule) => validateUrlPath(config, rule)),
		...validateMemeConfigIssues(getConfigPathValue(config, "meme")).map((issue) => `${issue.path} ${issue.reason}`)
	].filter((message) => Boolean(message));
};
//#endregion
//#region src/web/configAdapter.ts
const isRecord = (value) => {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
};
const FORBIDDEN_KEYS = new Set([
	"__proto__",
	"constructor",
	"prototype"
]);
const isForbiddenKey = (key) => FORBIDDEN_KEYS.has(key);
const deepMerge = (base, patch) => {
	const result = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		if (isForbiddenKey(key)) continue;
		const oldValue = Object.hasOwn(result, key) ? result[key] : void 0;
		if (isRecord(oldValue) && isRecord(value)) result[key] = deepMerge(oldValue, value);
		else if (isRecord(value)) result[key] = deepMerge({}, value);
		else result[key] = value;
	}
	return result;
};
const unflattenConfig = (flat) => {
	const result = {};
	for (const [key, value] of Object.entries(flat)) {
		const parts = key.split(".").filter(Boolean);
		if (parts.length === 0 || parts.some(isForbiddenKey)) continue;
		let cursor = result;
		for (const part of parts.slice(0, -1)) {
			if (!isRecord(Object.hasOwn(cursor, part) ? cursor[part] : void 0)) cursor[part] = {};
			cursor = cursor[part];
		}
		const last = parts.at(-1);
		if (last && !isForbiddenKey(last)) {
			const existing = Object.hasOwn(cursor, last) ? cursor[last] : void 0;
			if (isRecord(existing) && isRecord(value)) cursor[last] = deepMerge(existing, value);
			else if (isRecord(value)) cursor[last] = deepMerge({}, value);
			else cursor[last] = value;
		}
	}
	return result;
};
const mergeConfigPatch = (base, patch) => {
	return deepMerge(base, Object.keys(patch).some((key) => key.includes(".")) ? unflattenConfig(patch) : patch);
};
//#endregion
//#region src/server/register.ts
const webDistPath = path.join(Root.pluginPath, "resources", "web");
const webIndexPath = path.join(webDistPath, "index.html");
const configModules = Object.keys(defaultConfig);
const isConfigModule = (value) => configModules.includes(value);
let cachedIndex;
const sendWebIndex = (res) => {
	try {
		const stat = fs.statSync(webIndexPath);
		if (!cachedIndex || cachedIndex.mtimeMs !== stat.mtimeMs) cachedIndex = {
			mtimeMs: stat.mtimeMs,
			html: fs.readFileSync(webIndexPath, "utf8")
		};
		res.setHeader("Cache-Control", "no-cache");
		res.type("html").send(cachedIndex.html);
	} catch (error) {
		const message = `[karin-plugin-hira] Failed to read Web UI entry: ${webIndexPath}`;
		logger.error(error instanceof Error ? `${message}\n${error.stack ?? error.message}` : `${message}\n${String(error)}`);
		res.status(500).type("text/plain").send(message);
	}
};
const sendError = (res, status, message) => {
	res.status(status).json({
		success: false,
		message,
		data: null
	});
};
const handleConfigSave = (req, res, moduleName) => {
	const body = req.body;
	const nextConfig = body && typeof body === "object" && !Array.isArray(body) && "config" in body ? body.config : body;
	if (!nextConfig || typeof nextConfig !== "object" || Array.isArray(nextConfig)) {
		sendError(res, 400, "请求体必须是有效的配置对象");
		return;
	}
	try {
		const current = readAllConfig();
		const merged = restoreMaskedSecrets(current, mergeConfigPatch(current, moduleName ? { [moduleName]: Object.keys(nextConfig).some((key) => key.includes(".")) ? unflattenConfig(nextConfig) : nextConfig } : nextConfig));
		const errors = validateHiraConfig(merged);
		if (errors.length > 0) {
			sendError(res, 400, errors.join("；"));
			return;
		}
		if (moduleName) {
			saveConfigModule(moduleName, merged[moduleName]);
			res.json({
				success: true,
				message: "配置更新成功",
				data: maskSensitiveConfig(readAllConfig())[moduleName]
			});
			return;
		}
		saveAllConfig(merged);
		res.json({
			success: true,
			message: "Hira 配置已保存",
			data: maskSensitiveConfig(readAllConfig())
		});
	} catch (error) {
		logger.error(`[karin-plugin-hira] 保存配置失败: ${errorMessage(error)}`);
		sendError(res, 500, `保存配置失败：${errorMessage(error)}`);
	}
};
const apiRouter = express.Router();
apiRouter.use(express.json({ limit: "2mb" }));
apiRouter.use(express.urlencoded({
	extended: true,
	limit: "2mb"
}));
apiRouter.get("/v1/config", authMiddleware, (_req, res) => {
	try {
		res.json({
			success: true,
			message: "获取配置成功",
			data: maskSensitiveConfig(readAllConfig())
		});
	} catch (error) {
		sendError(res, 500, `获取配置失败：${errorMessage(error)}`);
	}
});
apiRouter.get("/v1/config/:module", authMiddleware, (req, res) => {
	const moduleName = req.params.module;
	if (!isConfigModule(moduleName)) {
		sendError(res, 400, `配置模块 "${moduleName}" 不存在`);
		return;
	}
	try {
		res.json({
			success: true,
			message: "获取配置成功",
			data: maskSensitiveConfig(readAllConfig())[moduleName]
		});
	} catch (error) {
		sendError(res, 500, `获取配置失败：${errorMessage(error)}`);
	}
});
apiRouter.post("/v1/config", authMiddleware, (req, res) => handleConfigSave(req, res));
const handleModuleConfigSave = (req, res) => {
	const moduleName = req.params.module;
	if (!isConfigModule(moduleName)) {
		sendError(res, 400, `配置模块 "${moduleName}" 不存在`);
		return;
	}
	handleConfigSave(req, res, moduleName);
};
apiRouter.post("/v1/config/:module", authMiddleware, handleModuleConfigSave);
/**
* 显式导出真实（未脱敏）Cookie，仅在管理员鉴权通过后按需返回，供 Cookie 迁移面板使用。
*/
apiRouter.post("/v1/cookies/export", authMiddleware, (_req, res) => {
	try {
		const config = readAllConfig();
		logger.info("[karin-plugin-hira] 已通过 WebUI 导出 Cookie 迁移数据");
		res.json({
			success: true,
			message: "导出 Cookie 成功",
			data: {
				music: config.music.cookies,
				resolver: config.resolver.cookies
			}
		});
	} catch (error) {
		sendError(res, 500, `导出 Cookie 失败：${errorMessage(error)}`);
	}
});
const staticRouter = express.Router();
staticRouter.use(express.static(webDistPath, {
	redirect: false,
	setHeaders: (res, filePath) => {
		if (filePath.endsWith(".html")) {
			res.setHeader("Cache-Control", "no-cache");
			return;
		}
		res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
	}
}));
staticRouter.use((_req, res) => {
	sendWebIndex(res);
});
const registeredKey = "__hiraServerRegistered";
const registry = globalThis;
if (!registry[registeredKey]) {
	registry[registeredKey] = true;
	app.use("/hira", staticRouter);
	app.use("/api/hira", apiRouter);
}
//#endregion
//#region src/setup.ts
initConfig();
mkdirSync(`${karinPathBase}/${Root.pluginName}/data`);
const start = globalThis.__hiraLoadStart;
const elapsedMs = typeof start === "bigint" ? Number(process.hrtime.bigint() - start) / 1e6 : 0;
const timeText = elapsedMs >= 1e3 ? `${Number((elapsedMs / 1e3).toFixed(2))}s` : `${Math.round(elapsedMs)}ms`;
logger.info(`${logger.violet(`[插件:${Root.pluginName}]`)} ${logger.green(`v${Root.pluginVersion}`)} 初始化完成 ~ 耗时 ${logger.green(timeText)}`);
delete globalThis.__hiraLoadStart;
//#endregion
export {};

//# sourceMappingURL=setup.js.map