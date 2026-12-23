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
	meme: {
		enabled: true,
		defaultCount: 10,
		maxCount: 10,
		cooldownSeconds: 5,
		cacheTtlHours: 12,
		githubCdnBase: "https://cdn.jsdmirror.com/gh",
		categories: [
			{
				id: "cat_meme",
				name: "猫猫",
				aliases: [
					"猫猫",
					"猫meme",
					"猫猫表情包"
				],
				enabled: true,
				sources: [
					{
						type: "github",
						repo: "HiraHiraHiraHira/hira-memes",
						branch: "main",
						paths: ["cat"],
						url: ""
					},
					{
						type: "github",
						repo: "zhaoolee/ChineseBQB",
						branch: "master",
						paths: ["010Cat_是喵星人啦🐱BQB"],
						url: ""
					},
					{
						type: "github",
						repo: "shiywhh/astrbot_plugin_sticker",
						branch: "main",
						paths: ["meme"],
						url: ""
					}
				]
			},
			{
				id: "daimao",
				name: "呆猫",
				aliases: [
					"呆猫",
					"艾露猫",
					"呆喵"
				],
				enabled: true,
				sources: [
					{
						type: "github",
						repo: "HiraHiraHiraHira/hira-memes",
						branch: "main",
						paths: ["daimao"],
						url: ""
					},
					{
						type: "github",
						repo: "lijunlin66/taffy_meme",
						branch: "main",
						paths: ["呆猫"],
						url: ""
					},
					{
						type: "github",
						repo: "shiywhh/astrbot_plugin_sticker",
						branch: "main",
						paths: ["ailucat"],
						url: ""
					}
				]
			},
			{
				id: "doro",
				name: "Doro",
				aliases: ["doro"],
				enabled: true,
				sources: [{
					type: "github",
					repo: "1143520/doro",
					branch: "main",
					paths: ["loop"],
					url: ""
				}, {
					type: "github",
					repo: "shiywhh/astrbot_plugin_sticker",
					branch: "main",
					paths: ["doro"],
					url: ""
				}]
			},
			{
				id: "nailong",
				name: "奶龙",
				aliases: ["奶龙"],
				enabled: true,
				sources: [{
					type: "github",
					repo: "GeorgeNaNN/nailong-memes",
					branch: "main",
					paths: ["gif", "images"],
					url: ""
				}]
			},
			{
				id: "capoo",
				name: "咖波",
				aliases: [
					"咖波",
					"capoo",
					"猫猫虫"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "shiywhh/astrbot_plugin_sticker",
					branch: "main",
					paths: ["capoo"],
					url: ""
				}]
			},
			{
				id: "chiikawa",
				name: "Chiikawa",
				aliases: [
					"chiikawa",
					"吉伊卡哇",
					"吉伊",
					"乌萨奇"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "shiywhh/astrbot_plugin_sticker",
					branch: "main",
					paths: ["chiikawa"],
					url: ""
				}]
			},
			{
				id: "dragon",
				name: "龙图",
				aliases: ["龙图"],
				enabled: true,
				sources: [{
					type: "json",
					repo: "",
					branch: "",
					paths: [],
					url: "https://oiapi.net/api/FunBoxEmoji?0=dragon"
				}]
			},
			{
				id: "maodie",
				name: "耄耋",
				aliases: [
					"耄耋",
					"猫爹",
					"圆头猫",
					"哈气猫"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["maodie"],
					url: ""
				}]
			},
			{
				id: "dog",
				name: "狗狗",
				aliases: [
					"狗狗",
					"狗",
					"大狗叫",
					"大狗",
					"柴犬",
					"叮咚鸡"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["dog"],
					url: ""
				}]
			},
			{
				id: "seal",
				name: "海豹",
				aliases: [
					"海豹",
					"胖海豹",
					"竖琴海豹"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["seal"],
					url: ""
				}]
			},
			{
				id: "bird",
				name: "鸟鸟",
				aliases: [
					"鸟鸟",
					"鸟",
					"企鹅",
					"夜鹭",
					"鹦鹉",
					"小鸟"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["bird"],
					url: ""
				}]
			},
			{
				id: "animal",
				name: "动物",
				aliases: [
					"动物",
					"萌宠",
					"水獭",
					"泰迪熊"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["animal"],
					url: ""
				}]
			},
			{
				id: "cartoon",
				name: "卡通",
				aliases: [
					"卡通",
					"手绘",
					"黄豆",
					"团子"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["cartoon"],
					url: ""
				}]
			},
			{
				id: "anime",
				name: "二次元",
				aliases: ["二次元", "动漫"],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["anime"],
					url: ""
				}]
			},
			{
				id: "meme",
				name: "抽象",
				aliases: [
					"抽象",
					"梗图",
					"抽象梗图",
					"沙雕"
				],
				enabled: true,
				sources: [{
					type: "github",
					repo: "HiraHiraHiraHira/hira-memes",
					branch: "main",
					paths: ["meme"],
					url: ""
				}]
			}
		],
		searchSources: [
			{
				name: "Hira 自建图库",
				type: "github_tree",
				repo: "HiraHiraHiraHira/hira-memes",
				branch: "main",
				url: ""
			},
			{
				name: "ChineseBQB",
				type: "github_tree",
				repo: "zhaoolee/ChineseBQB",
				branch: "master",
				url: ""
			},
			{
				name: "Augenstern-O/Stickers",
				type: "owo",
				repo: "",
				branch: "",
				url: "https://cdn.jsdmirror.com/gh/Augenstern-O/Stickers@main/OwO.json"
			}
		],
		sites: [
			{
				name: "Hira 自建表情包图库",
				description: "耄耋、大狗叫、海豹等自收集表情包（可直接往对应目录上传）",
				url: "https://github.com/HiraHiraHiraHira/hira-memes",
				repoUrl: "https://github.com/HiraHiraHiraHira/hira-memes"
			},
			{
				name: "ChineseBQB 在线搜图斗图站",
				description: "5800+ 中文表情包与分类在线检索（猫/狗/鹦鹉/滑稽/热门梗图）",
				url: "https://zhaoolee.com/ChineseBQB/v2fy/",
				repoUrl: "https://github.com/zhaoolee/ChineseBQB"
			},
			{
				name: "Capoo Vault 咖波在线搜索站",
				description: "10000+ 咖波 GIF 贴纸语义检索与合集预览",
				url: "https://cst-cat.github.io/capoo-gallery/",
				repoUrl: "https://github.com/CST-Cat/capoo-vault"
			},
			{
				name: "thun888 表情包站",
				description: "社交平台与 Telegram 表情包（含咖波、猫猫、酷安等）",
				url: "https://emoticons-gh.assets.hzchu.top",
				repoUrl: "https://github.com/thun888/emoticons"
			},
			{
				name: "Augenstern-O 社交平台表情包",
				description: "QQ、B站、抖音、小红书、酷安等表情包与 OwO 索引",
				url: "https://github.com/Augenstern-O/Stickers",
				repoUrl: "https://github.com/Augenstern-O/Stickers"
			},
			{
				name: "哈基米德",
				description: "耄耋、呆猫等哈基米社区表情包分享站",
				url: "https://hajimi.de",
				repoUrl: ""
			},
			{
				name: "怪猎呆猫 / 塔菲 / 牢大 GitHub 图库",
				description: "165 张怪猎呆猫 GIF 及塔菲、牢大合集",
				url: "https://github.com/lijunlin66/taffy_meme",
				repoUrl: "https://github.com/lijunlin66/taffy_meme"
			},
			{
				name: "Doro GitHub 图库",
				description: "Doro 静态与动态表情包集合",
				url: "https://github.com/1143520/doro",
				repoUrl: "https://github.com/1143520/doro"
			},
			{
				name: "奶龙 GitHub 图库",
				description: "奶龙 GIF 与静态图合集",
				url: "https://github.com/GeorgeNaNN/nailong-memes",
				repoUrl: "https://github.com/GeorgeNaNN/nailong-memes"
			},
			{
				name: "AstrBot Sticker 多角色图库",
				description: "含艾露猫、猫meme、咖波、柴郡、Chiikawa、Doro",
				url: "https://github.com/shiywhh/astrbot_plugin_sticker",
				repoUrl: "https://github.com/shiywhh/astrbot_plugin_sticker"
			}
		]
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
		selfIds: "",
		mode: "single",
		threshold: 4,
		smallImageMaxSide: 300,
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
	meme: readConfig("meme"),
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
	get meme() {
		return readConfig("meme");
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