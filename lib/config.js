import { t as Root } from "./root.js";
import { copyConfigSync, logger, requireFileSync } from "node-karin";
import fs from "node:fs";
import path from "node:path";
import { karinPathBase } from "node-karin/root";
import YAML from "yaml";
//#region src/runtime/atomicWrite.ts
/**
* 原子替换目标文件，兼容 Windows 上 renameSync 覆盖已存在文件偶发报 EEXIST / EPERM 的情况。
*/
const replaceFileAtomicSync = (source, target) => {
	try {
		fs.renameSync(source, target);
	} catch (error) {
		if (error && typeof error === "object" && "code" in error && (error.code === "EEXIST" || error.code === "EPERM")) {
			fs.rmSync(target, { force: true });
			fs.renameSync(source, target);
			return;
		}
		throw error;
	}
};
/**
* 原子写文件：先写同目录临时文件并 fsync，再 rename 替换目标文件。
*/
const atomicWriteFileSync = (file, content) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const temporaryFile = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
	try {
		const descriptor = fs.openSync(temporaryFile, "w");
		try {
			fs.writeFileSync(descriptor, content, "utf8");
			fs.fsyncSync(descriptor);
		} finally {
			fs.closeSync(descriptor);
		}
		replaceFileAtomicSync(temporaryFile, file);
	} finally {
		fs.rmSync(temporaryFile, { force: true });
	}
};
//#endregion
//#region src/shared/constants.ts
/**
* B站 Android 客户端的公开 appkey/secret（内置为默认值，装上即可用；
* 可在配置面板 `music.bilibili.appKey/appSecret` 或环境变量中覆盖）。
*/
const defaultBilibiliAppKey = "1d8b6e7d45233436";
const defaultBilibiliAppSecret = "560c52ccd288fed045859ed18bffd973";
//#endregion
//#region src/config/defaults.ts
const defaultConfig = {
	app: {
		enabled: true,
		helpCommand: "#Hira帮助",
		replyPrefix: "Hira",
		statusCommand: "#Hira状态",
		updateNotify: {
			enabled: true,
			notifyMasters: true,
			groupIds: "",
			intervalHours: 6
		}
	},
	music: {
		enabled: true,
		defaultSource: "qq",
		listModeDefault: false,
		pageSize: 20,
		sessionTtlSeconds: 180,
		voiceEnabled: true,
		highQuality: false,
		card: {
			channels: [
				"platform",
				"oidb",
				"ark",
				"music"
			],
			textFallback: true,
			platform: {
				enabled: true,
				types: {
					qq: "",
					netease: "163",
					kuwo: "",
					kugou: "",
					bilibili: ""
				}
			},
			ark: {
				apiUrl: "https://apii.xianyuw.cn/api/v1/qq-musicArk",
				key: "",
				timeoutMs: 3e3,
				retries: 0,
				attachCover: false,
				formats: {
					qq: "qq",
					netease: "netease",
					kuwo: "",
					kugou: "kugou",
					bilibili: "bilibili"
				}
			},
			oidb: { enabled: true },
			music: { enabled: true },
			breaker: {
				failThreshold: 3,
				cooldownSeconds: 600
			}
		},
		bilibili: {
			appKey: defaultBilibiliAppKey,
			appSecret: defaultBilibiliAppSecret
		},
		cookies: {
			netease: "",
			qq: "",
			kuwo: "",
			kugou: "",
			bilibili: ""
		},
		api: {
			neteaseBaseUrl: "https://music.163.com/api",
			qqTempApi: "https://www.hhlqilongzhu.cn/api/dg_QQmusicflac.php?msg={keyword}&n={index}&type=json",
			aggregatorUrl: "https://music.txqq.pro/",
			aggregatorEnabled: true
		}
	},
	resolver: {
		enabled: true,
		kkkCompat: true,
		commentsEnabled: true,
		maxVideoDurationSeconds: 480,
		platforms: {
			bilibili: true,
			douyin: true,
			kuaishou: true,
			weibo: true,
			tieba: true,
			xiaoheihe: true,
			xiaohongshu: true,
			general: true
		},
		sending: {
			contentForwardEnabled: true,
			videoFailureFallbackEnabled: true
		},
		media: {
			dedupeImages: true,
			filterLowQualityImages: true,
			inlinePreviewCover: true
		},
		diagnostics: {
			stageLogsEnabled: true,
			verboseLogsEnabled: true
		},
		bilibili: {
			maxVideoDurationSeconds: 480,
			quality: 112,
			codec: "auto"
		},
		douyin: {
			maxVideoDurationSeconds: 480,
			quality: "1080p"
		},
		proxy: "",
		cookies: {
			weibo: "",
			xiaoheihe: "",
			douyin: "",
			xiaohongshu: "",
			bilibili: ""
		},
		generalApis: [
			"http://47.99.158.118/video-crack/v2/parse?content={url}",
			"https://api.jkyai.top/API/jhspjx.php?url={url}",
			"https://api.yujn.cn/api/pipixia.php?url={url}",
			"https://api.bugpk.com/api/pipixia?url={url}"
		]
	},
	runtime: {
		tempRoot: "",
		cleanupEnabled: true,
		cleanupMaxAgeMinutes: 120,
		ffmpegPath: "ffmpeg",
		downloadTimeoutSeconds: 60,
		maxVideoFileSizeBytes: 200 * 1024 * 1024,
		maxAudioFileSizeBytes: 100 * 1024 * 1024,
		maxPreviewCoverBytes: 10 * 1024 * 1024,
		maxTempBytes: 2 * 1024 * 1024 * 1024
	},
	light: {
		enabled: true,
		catApis: ["https://shibe.online/api/cats?count=1", "https://api.thecatapi.com/v1/images/search?limit=1"],
		buyerShowApis: ["https://api.suyanw.cn/api/tbmjx.php?return=json"],
		tiredApis: ["https://imgapi.cn/cos2.php?return=jsonpro", "https://imgapi.cn/cos.php?return=jsonpro"],
		medicineApi: "https://server.dayi.org.cn/api/search?keyword={keyword}&pageNo=1&pageSize=10",
		softwareApi: ""
	},
	translate: {
		enabled: true,
		deeplxApi: "",
		tencentApi: "https://transmart.qq.com/api/imt",
		timeoutSeconds: 15
	},
	antispam: {
		enabled: false,
		groupIds: "",
		liveGroupIds: "",
		mode: "single",
		threshold: 4,
		burstSeconds: 3,
		textThreshold: 1e3,
		windowSeconds: 600,
		windowThreshold: 6,
		cooldownSeconds: 600,
		ignoreBots: true,
		dryRun: true,
		ignoreAdmins: true,
		text: "刷屏会影响群内正常交流，多图/长文合并转发一下吧"
	},
	ai: {
		summaryEnabled: false,
		apiBaseUrl: "https://api.openai.com/v1",
		apiKey: "",
		model: "gpt-4.1-mini",
		maxInputChars: 5e4,
		autoSummaryDomains: [
			"mp.weixin.qq.com",
			"arxiv.org",
			"sspai.com",
			"chinadaily.com.cn",
			"zhihu.com",
			"github.com",
			"v2ex.com"
		]
	}
};
//#endregion
//#region src/config/index.ts
const fallbackConfigDir = path.join(karinPathBase, Root.pluginName, "config");
const configRootDir = process.env.HIRA_CONFIG_ROOT?.trim() || fallbackConfigDir;
const defaultConfigDir = path.join(Root.pluginPath, "config", "default_config");
const clone = (value) => structuredClone(value);
/** 按文件 mtimeMs + size 缓存合并/迁移/裁剪后的配置，命中时直接 clone 返回，改文件后立即失效 */
const configCache = /* @__PURE__ */ new Map();
const merge = (base, override) => {
	const result = clone(base);
	for (const [key, value] of Object.entries(override || {})) {
		const baseValue = result[key];
		if (value && typeof value === "object" && !Array.isArray(value) && baseValue && typeof baseValue === "object" && !Array.isArray(baseValue)) result[key] = merge(baseValue, value);
		else if (value !== void 0) result[key] = clone(value);
	}
	return result;
};
const legacyTranslateApi = "https://api.interpreter.caiyunai.com/v1/translator";
const legacyLightApis = ["https://api.vvhan.com/api/tao", "https://api.vvhan.com/api/wallpaper/views"];
/**
* 升级迁移 (评审 R1): 旧版本 yaml 里的默认值会覆盖新 defaultConfig (merge 旧值优先),
* 而这些地址已下线或协议已变更, 不迁移会让升级用户"开箱必失败".
* 只替换"恰好等于旧默认值"的项, 用户自定义值保持不动; 不写盘, 下次 WebUI 保存自然落新值.
*/
const migrateLegacyDefaults = (name, config) => {
	if (name === "translate") {
		const translate = config;
		if (translate.tencentApi.trim() === legacyTranslateApi) translate.tencentApi = defaultConfig.translate.tencentApi;
	}
	if (name === "light") {
		const light = config;
		if (light.buyerShowApis.length === 1 && light.buyerShowApis[0] === legacyLightApis[0]) light.buyerShowApis = [...defaultConfig.light.buyerShowApis];
		if (light.tiredApis.length === 1 && light.tiredApis[0] === legacyLightApis[1]) light.tiredApis = [...defaultConfig.light.tiredApis];
	}
	return config;
};
const readConfig = (name) => {
	const fallback = defaultConfig[name];
	try {
		const file = path.join(configRootDir, `${name}.yaml`);
		if (!fs.existsSync(file)) {
			configCache.delete(name);
			return clone(fallback);
		}
		let stat;
		try {
			stat = fs.statSync(file);
		} catch {
			stat = void 0;
		}
		const cached = stat ? configCache.get(name) : void 0;
		if (stat && cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return clone(cached.resolved);
		const resolved = conformToDefaults(fallback, migrateLegacyDefaults(name, merge(fallback, requireFileSync(file, { force: true }))));
		if (stat) configCache.set(name, {
			mtimeMs: stat.mtimeMs,
			size: stat.size,
			resolved
		});
		return clone(resolved);
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 读取配置 ${name}.yaml 失败，使用默认配置: ${error}`);
		return clone(fallback);
	}
};
const writeConfig = (name, value) => {
	const file = path.join(configRootDir, `${name}.yaml`);
	const normalized = clone(value);
	atomicWriteFileSync(file, YAML.stringify(normalized));
	configCache.delete(name);
};
const readAllConfig = () => ({
	app: readConfig("app"),
	music: readConfig("music"),
	resolver: readConfig("resolver"),
	runtime: readConfig("runtime"),
	light: readConfig("light"),
	translate: readConfig("translate"),
	antispam: readConfig("antispam"),
	ai: readConfig("ai")
});
const saveAllConfig = (config) => {
	for (const name of Object.keys(defaultConfig)) writeConfig(name, conformToDefaults(defaultConfig[name], config[name]));
};
/** 以默认值为 schema 重建配置，丢掉旧版本遗留的键，避免已删除的配置项在保存时复活。 */
const conformToDefaults = (schema, value) => {
	if (Array.isArray(schema)) return Array.isArray(value) ? value : schema;
	if (!schema || typeof schema !== "object") {
		if (typeof schema === "number" && typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
		return value === void 0 || typeof value !== typeof schema ? schema : value;
	}
	const source = value && typeof value === "object" ? value : {};
	const result = {};
	for (const [key, item] of Object.entries(schema)) result[key] = conformToDefaults(item, source[key]);
	return result;
};
const saveConfigModule = (name, value) => {
	writeConfig(name, conformToDefaults(defaultConfig[name], value));
};
const initConfig = () => {
	try {
		copyConfigSync(defaultConfigDir, configRootDir);
	} catch (error) {
		logger.warn(`[karin-plugin-hira] 初始化配置失败: ${error}`);
	}
};
const updateMusicCookie = (source, cookie) => {
	const current = readConfig("music");
	saveConfigModule("music", {
		...current,
		cookies: {
			...current.cookies,
			[source]: cookie
		}
	});
};
const Config = {
	get app() {
		return readConfig("app");
	},
	get music() {
		return readConfig("music");
	},
	get resolver() {
		return readConfig("resolver");
	},
	get runtime() {
		return readConfig("runtime");
	},
	get light() {
		return readConfig("light");
	},
	get translate() {
		return readConfig("translate");
	},
	get antispam() {
		return readConfig("antispam");
	},
	get ai() {
		return readConfig("ai");
	}
};
//#endregion
export { saveConfigModule as a, defaultBilibiliAppKey as c, replaceFileAtomicSync as d, saveAllConfig as i, defaultBilibiliAppSecret as l, initConfig as n, updateMusicCookie as o, readAllConfig as r, defaultConfig as s, Config as t, atomicWriteFileSync as u };

//# sourceMappingURL=config.js.map