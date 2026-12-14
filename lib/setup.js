import { t as Root } from "./root.js";
import "./antispam.js";
import { a as saveConfigModule, i as saveAllConfig, n as initConfig, r as readAllConfig, s as defaultConfig } from "./config.js";
import { n as errorMessage } from "./appRuntime.js";
import "./apps/help.js";
import "./light.js";
import "./apps/maintenance.js";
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
// src/config/sensitive.ts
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
// src/config/validation.ts
const numberRules = [
	{
		path: "app.updateNotify.intervalHours",
		label: "app.updateNotify.intervalHours",
		min: 1,
		max: 168
	},
	{
		path: "music.pageSize",
		label: "music.pageSize",
		min: 1,
		max: 20
	},
	{
		path: "music.sessionTtlSeconds",
		label: "music.sessionTtlSeconds",
		min: 30,
		max: 3600
	},
	{
		path: "music.card.ark.timeoutMs",
		label: "music.card.ark.timeoutMs",
		min: 1e3,
		max: 3e4
	},
	{
		path: "music.card.ark.retries",
		label: "music.card.ark.retries",
		min: 0,
		max: 5
	},
	{
		path: "music.card.breaker.failThreshold",
		label: "music.card.breaker.failThreshold",
		min: 1,
		max: 20
	},
	{
		path: "music.card.breaker.cooldownSeconds",
		label: "music.card.breaker.cooldownSeconds",
		min: 10,
		max: 86400
	},
	{
		path: "resolver.maxVideoDurationSeconds",
		label: "resolver.maxVideoDurationSeconds",
		min: 0,
		max: 21600
	},
	{
		path: "resolver.bilibili.maxVideoDurationSeconds",
		label: "resolver.bilibili.maxVideoDurationSeconds",
		min: 0,
		max: 21600
	},
	{
		path: "resolver.douyin.maxVideoDurationSeconds",
		label: "resolver.douyin.maxVideoDurationSeconds",
		min: 0,
		max: 21600
	},
	{
		path: "runtime.cleanupMaxAgeMinutes",
		label: "runtime.cleanupMaxAgeMinutes",
		min: 1,
		max: 10080
	},
	{
		path: "runtime.downloadTimeoutSeconds",
		label: "runtime.downloadTimeoutSeconds",
		min: 5,
		max: 600
	},
	{
		path: "runtime.maxVideoFileSizeBytes",
		label: "runtime.maxVideoFileSizeBytes",
		min: 1048576,
		max: 2147483648
	},
	{
		path: "runtime.maxAudioFileSizeBytes",
		label: "runtime.maxAudioFileSizeBytes",
		min: 1048576,
		max: 1073741824
	},
	{
		path: "runtime.maxPreviewCoverBytes",
		label: "runtime.maxPreviewCoverBytes",
		min: 65536,
		max: 52428800
	},
	{
		path: "runtime.maxTempBytes",
		label: "runtime.maxTempBytes",
		min: 104857600,
		max: 21474836480
	},
	{
		path: "translate.timeoutSeconds",
		label: "translate.timeoutSeconds",
		min: 1,
		max: 120
	},
	{
		path: "antispam.threshold",
		label: "antispam.threshold",
		min: 1,
		max: 50
	},
	{
		path: "antispam.burstSeconds",
		label: "antispam.burstSeconds",
		min: 0,
		max: 60
	},
	{
		path: "antispam.textThreshold",
		label: "antispam.textThreshold",
		min: 0,
		max: 5e3
	},
	{
		path: "antispam.windowSeconds",
		label: "antispam.windowSeconds",
		min: 10,
		max: 86400
	},
	{
		path: "antispam.windowThreshold",
		label: "antispam.windowThreshold",
		min: 1,
		max: 100
	},
	{
		path: "antispam.cooldownSeconds",
		label: "antispam.cooldownSeconds",
		min: 10,
		max: 86400
	},
	{
		path: "ai.maxInputChars",
		label: "ai.maxInputChars",
		min: 1e3,
		max: 2e5
	}
];
const bilibiliCodecs = [
	"auto",
	"av1",
	"hevc",
	"avc"
];
const bilibiliQualities = [
	"16",
	"32",
	"64",
	"80",
	"112",
	"116",
	"120"
];
const douyinQualities = [
	"adapt",
	"540p",
	"720p",
	"1080p",
	"2k",
	"4k"
];
const musicSources = [
	"netease",
	"qq",
	"kuwo",
	"kugou",
	"bilibili"
];
const antispamModes = [
	"single",
	"window",
	"both"
];
const urlPaths = [
	{ path: "music.api.neteaseBaseUrl" },
	{ path: "music.api.qqTempApi" },
	{ path: "music.api.aggregatorUrl" },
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
	{
		path: "translate.deeplxApi",
		allowEmpty: true,
		commaSeparated: true
	},
	{ path: "translate.tencentApi" },
	{ path: "ai.apiBaseUrl" }
];
const getPathValue = (source, path) => {
	return path.split(".").reduce((current, key) => {
		return current && typeof current === "object" ? current[key] : void 0;
	}, source);
};
const isRecord$1 = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
	if (isRecord$1(schema)) {
		if (!isRecord$1(value)) {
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
	const value = Number(getPathValue(config, rule.path));
	if (!Number.isFinite(value)) return `${rule.label} 必须是数字`;
	if (rule.min !== void 0 && value < rule.min) return `${rule.label} 必须在 ${rule.min} 到 ${rule.max} 之间`;
	if (rule.max !== void 0 && value > rule.max) return `${rule.label} 必须在 ${rule.min} 到 ${rule.max} 之间`;
};
const validateEnum = (value, label, allowed) => {
	return allowed.includes(String(value)) ? void 0 : `${label} 必须是 ${allowed.join("、")} 之一`;
};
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
const validateCardChannels = (value) => {
	if (!Array.isArray(value) || value.length === 0) return "music.card.channels 必须是非空数组";
	const unknownChannel = value.find((item) => !cardChannels.includes(String(item)));
	return unknownChannel === void 0 ? void 0 : `music.card.channels 只支持 ${cardChannels.join("、")}，收到：${String(unknownChannel)}`;
};
/** platform 通道会把这些值直接当协议端的音乐平台名用，填错会被协议端静默丢弃，所以在配置层拦住 */
const validatePlatformCardTypes = (value) => {
	if (!isRecord$1(value)) return "music.card.platform.types 必须是对象";
	const invalid = Object.entries(value).find(([, item]) => String(item ?? "").trim() && !platformCardTypes.includes(String(item).trim()));
	return invalid ? `music.card.platform.types.${invalid[0]} 只支持 ${platformCardTypes.join("、")} 或留空` : void 0;
};
const normalizeUrlTemplate = (value) => value.replace(/\{[^}]+\}/g, "placeholder");
const validateHttpUrl = (value, label, allowEmpty, allowCredentials = false) => {
	if (typeof value !== "string") return `${label} 必须是字符串`;
	const trimmed = value.trim();
	if (!trimmed && allowEmpty) return void 0;
	if (!trimmed) return `${label} 不能为空`;
	try {
		const url = new URL(normalizeUrlTemplate(trimmed));
		if (!["http:", "https:"].includes(url.protocol)) return `${label} 只允许 http 或 https 地址`;
		if (!allowCredentials && (url.username || url.password)) return `${label} 不应在地址中直接包含账号密码`;
	} catch {
		return `${label} 必须是有效的 http(s) 地址`;
	}
};
const validateUrlPath = (config, rule) => {
	const value = getPathValue(config, rule.path);
	const check = (item, label) => validateHttpUrl(item, label, Boolean(rule.allowEmpty), Boolean(rule.allowCredentials));
	if (Array.isArray(value)) return value.map((item, index) => check(item, `${rule.path}[${index}]`));
	if (rule.commaSeparated && typeof value === "string" && value.includes(",")) return value.split(",").map((item, index) => check(item, `${rule.path}[${index}]`));
	return [check(value, rule.path)];
};
const validateHiraConfig = (config) => {
	const shapeErrors = [];
	validateShape(config, defaultConfig, "config", shapeErrors);
	return [
		...shapeErrors,
		...numberRules.map((rule) => validateNumberRule(config, rule)),
		validateEnum(getPathValue(config, "music.defaultSource"), "music.defaultSource", musicSources),
		validateCardChannels(getPathValue(config, "music.card.channels")),
		validatePlatformCardTypes(getPathValue(config, "music.card.platform.types")),
		validateEnum(getPathValue(config, "resolver.bilibili.quality"), "resolver.bilibili.quality", bilibiliQualities),
		validateEnum(getPathValue(config, "resolver.bilibili.codec"), "resolver.bilibili.codec", bilibiliCodecs),
		validateEnum(getPathValue(config, "resolver.douyin.quality"), "resolver.douyin.quality", douyinQualities),
		validateEnum(getPathValue(config, "antispam.mode"), "antispam.mode", antispamModes),
		...urlPaths.flatMap((rule) => validateUrlPath(config, rule))
	].filter((message) => Boolean(message));
};
// src/web/configAdapter.ts
const isRecord = (value) => {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
};
const unflattenConfig = (flat) => {
	const result = {};
	for (const [key, value] of Object.entries(flat)) {
		const parts = key.split(".").filter(Boolean);
		let cursor = result;
		for (const part of parts.slice(0, -1)) {
			const current = cursor[part];
			if (!isRecord(current)) cursor[part] = {};
			cursor = cursor[part];
		}
		const last = parts.at(-1);
		if (last) cursor[last] = value;
	}
	return result;
};
const deepMerge = (base, patch) => {
	const result = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		const oldValue = result[key];
		if (isRecord(oldValue) && isRecord(value)) result[key] = deepMerge(oldValue, value);
		else result[key] = value;
	}
	return result;
};
const mergeConfigPatch = (base, patch) => {
	const nested = Object.keys(patch).some((key) => key.includes(".")) ? unflattenConfig(patch) : patch;
	return deepMerge(base, nested);
};
// src/server/register.ts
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
	const nextConfig = req.body?.config ?? req.body;
	if (!nextConfig || typeof nextConfig !== "object" || Array.isArray(nextConfig)) {
		sendError(res, 400, "请求体必须是有效的配置对象");
		return;
	}
	try {
		const current = readAllConfig();
		const merged = restoreMaskedSecrets(current, mergeConfigPatch(current, moduleName ? { [moduleName]: nextConfig } : nextConfig));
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
apiRouter.put("/v1/config", authMiddleware, (req, res) => handleConfigSave(req, res));
const handleModuleConfigSave = (req, res) => {
	const moduleName = req.params.module;
	if (!isConfigModule(moduleName)) {
		sendError(res, 400, `配置模块 "${moduleName}" 不存在`);
		return;
	}
	handleConfigSave(req, res, moduleName);
};
apiRouter.post("/v1/config/:module", authMiddleware, handleModuleConfigSave);
apiRouter.put("/v1/config/:module", authMiddleware, handleModuleConfigSave);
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
// src/setup.ts
initConfig();
mkdirSync(`${karinPathBase}/${Root.pluginName}/data`);
const start = globalThis.__hiraLoadStart;
const elapsedMs = typeof start === "bigint" ? Number(process.hrtime.bigint() - start) / 1e6 : 0;
const timeText = elapsedMs >= 1e3 ? `${Number((elapsedMs / 1e3).toFixed(2))}s` : `${Math.round(elapsedMs)}ms`;
logger.info(`${logger.violet(`[插件:${Root.pluginName}]`)} ${logger.green(`v${Root.pluginVersion}`)} 初始化完成 ~ 耗时 ${logger.green(timeText)}`);
delete globalThis.__hiraLoadStart;
export {};

//# sourceMappingURL=setup.js.map