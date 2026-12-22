import { t as Root } from "./root.js";
import { t as Config, u as atomicWriteFileSync } from "./config.js";
import { logger } from "node-karin";
import fs from "node:fs";
import path from "node:path";
import { karinPathBase } from "node-karin/root";
//#region src/switches/modules.ts
/**
* 顺序即 `#开关` 状态列表顺序。
*
* 解析拆成「平台级」而不是一个整体：群里往往只想关抖音，不想关 B站。
* `resolve` 作为上位模块保留，`#解析关闭` 一次关掉下面全部平台。
*/
const switchModules = [
	{
		id: "music",
		label: "点歌",
		aliases: [
			"点歌",
			"音乐",
			"点歌功能"
		]
	},
	{
		id: "resolve",
		label: "解析（全部平台）",
		aliases: [
			"解析",
			"链接解析",
			"解析功能"
		]
	},
	{
		id: "resolve:bilibili",
		label: "B站解析",
		aliases: [
			"B站",
			"b站",
			"哔哩哔哩",
			"哔哩",
			"bilibili"
		],
		parent: "resolve"
	},
	{
		id: "resolve:douyin",
		label: "抖音解析",
		aliases: ["抖音", "douyin"],
		parent: "resolve"
	},
	{
		id: "resolve:kuaishou",
		label: "快手解析",
		aliases: ["快手", "kuaishou"],
		parent: "resolve"
	},
	{
		id: "resolve:xiaohongshu",
		label: "小红书解析",
		aliases: [
			"小红书",
			"xhs",
			"xiaohongshu"
		],
		parent: "resolve"
	},
	{
		id: "resolve:weibo",
		label: "微博解析",
		aliases: ["微博", "weibo"],
		parent: "resolve"
	},
	{
		id: "resolve:tieba",
		label: "贴吧解析",
		aliases: ["贴吧", "tieba"],
		parent: "resolve"
	},
	{
		id: "resolve:xiaoheihe",
		label: "小黑盒解析",
		aliases: ["小黑盒", "xiaoheihe"],
		parent: "resolve"
	},
	{
		id: "resolve:general",
		label: "通用解析",
		aliases: [
			"通用解析",
			"通用",
			"其他平台"
		],
		parent: "resolve"
	},
	{
		id: "light",
		label: "轻量功能",
		aliases: ["轻量", "轻量功能"]
	},
	{
		id: "light:fun",
		label: "娱乐（全部）",
		aliases: ["娱乐"],
		parent: "light"
	},
	{
		id: "light:cat",
		label: "猫图",
		aliases: ["猫图", "cat"],
		parent: "light:fun"
	},
	{
		id: "light:meme",
		label: "表情包",
		aliases: [
			"表情包",
			"随机表情包",
			"搜表情",
			"meme"
		],
		parent: "light:fun"
	},
	{
		id: "light:buyer",
		label: "买家秀",
		aliases: ["买家秀"],
		parent: "light:fun"
	},
	{
		id: "light:tired",
		label: "累了",
		aliases: ["累了"],
		parent: "light:fun"
	},
	{
		id: "light:query",
		label: "查询（医药/软件）",
		aliases: [
			"查询",
			"医药",
			"医药查询",
			"推荐软件"
		],
		parent: "light"
	},
	{
		id: "translate",
		label: "翻译",
		aliases: ["翻译", "translate"]
	},
	{
		id: "antispam",
		label: "防刷屏提醒",
		aliases: [
			"防刷屏",
			"刷屏提醒",
			"防刷图"
		]
	},
	{
		id: "summary",
		label: "AI 总结",
		aliases: [
			"总结",
			"AI总结",
			"ai总结",
			"网页总结"
		]
	}
];
/** 命令里可用的「关」动词，长的在前，保证 `打开` 不会被 `开` 抢先切掉。 */
const offVerbs = [
	"关闭",
	"禁用",
	"停用",
	"关掉",
	"关"
];
const onVerbs = [
	"开启",
	"启用",
	"打开",
	"开"
];
/** 模块 id → 定义 */
const moduleById = new Map(switchModules.map((module) => [module.id, module]));
/** 命令词（小写）→ 模块 id；同一命令词只允许指向一个模块 */
const moduleByAlias = /* @__PURE__ */ new Map();
for (const module of switchModules) for (const alias of module.aliases) moduleByAlias.set(alias.toLowerCase(), module.id);
/** 顶层根模块（无上位模块），`#全部关闭` 禁用这些即可覆盖全部子模块 */
const rootModuleIds = switchModules.filter((module) => !("parent" in module)).map((module) => module.id);
switchModules.filter((module) => !switchModules.some((child) => "parent" in child && child.parent === module.id)).map((module) => module.id);
/** 递归收集某个模块的所有子孙模块 id（不含自身） */
const collectDescendantIds = (moduleId) => {
	const result = [];
	const queue = [moduleId];
	const seen = new Set([moduleId]);
	while (queue.length > 0) {
		const parentId = queue.shift();
		for (const candidate of switchModules) if ("parent" in candidate && candidate.parent === parentId && !seen.has(candidate.id)) {
			seen.add(candidate.id);
			result.push(candidate.id);
			queue.push(candidate.id);
		}
	}
	return result;
};
switchModules.map((module) => module.id);
//#endregion
//#region src/switches/store.ts
const dataDir = () => path.join(karinPathBase, Root.pluginName, "data");
const file = () => path.join(dataDir(), "group-switches.json");
let cache;
const emptyFile = () => ({});
/** 读文件，按 mtime + size 缓存；手改文件后立刻生效，不用重启。strict=true 时解析损坏直接抛错，避免写回空对象清空其他群配置。 */
const readFile = (strict = false) => {
	try {
		const target = file();
		const stat = fs.statSync(target);
		if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.data;
		const parsed = JSON.parse(fs.readFileSync(target, "utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("群开关配置文件不是有效的 JSON 对象");
		const data = parsed;
		cache = {
			mtimeMs: stat.mtimeMs,
			size: stat.size,
			data
		};
		return data;
	} catch (error) {
		if (error?.code === "ENOENT") {
			cache = void 0;
			return emptyFile();
		}
		if (strict) throw new Error(`群开关配置文件读取失败，已阻止覆盖以保护现有配置：${error instanceof Error ? error.message : String(error)}`);
		cache = void 0;
		logger.warn(`[karin-plugin-hira] 读取群开关配置失败，已回退为空状态: ${error}`);
		return emptyFile();
	}
};
/** 原子写：先写临时文件再 rename，兼容 Windows 覆盖冲突，避免进程被杀时留下半个 JSON */
const writeFile = (data) => {
	atomicWriteFileSync(file(), `${JSON.stringify(data, null, 2)}\n`);
	cache = void 0;
};
const groupSwitchKey = (selfId, groupId) => `${selfId}:${groupId}`;
const getGroupProfile = (selfId, groupId) => {
	const entry = readFile()[groupSwitchKey(selfId, groupId)];
	return {
		disabled: Array.isArray(entry?.disabled) ? entry.disabled.filter((id) => typeof id === "string") : [],
		updatedAt: entry?.updatedAt,
		updatedBy: entry?.updatedBy
	};
};
/**
* 模块是否生效：自己没被关，且链路上任何一个上位模块也没被关。
* 例如关掉 `解析` 后，`resolve:bilibili` 即使没写进 disabled 也算关闭。
*/
const isModuleEnabled = (selfId, groupId, moduleId) => {
	const disabled = getGroupProfile(selfId, groupId).disabled;
	if (!disabled.length) return true;
	let current = moduleId;
	const seen = /* @__PURE__ */ new Set();
	while (current && !seen.has(current)) {
		if (disabled.includes(current)) return false;
		seen.add(current);
		current = moduleById.get(current)?.parent;
	}
	return true;
};
/**
* 批量改开关。返回值里带上真正发生变化的条目，命令层用它拼回执。
* 关一个上位模块时，把下位模块里的同向记录清掉，避免「先关B站再关解析再开解析」留下历史残留。
*/
const applySwitchChanges = (selfId, groupId, changes, operator) => {
	const data = structuredClone(readFile(true));
	const key = groupSwitchKey(selfId, groupId);
	const current = new Set(data[key]?.disabled ?? []);
	const before = new Set(current);
	for (const change of changes) {
		if (change.enabled) {
			current.delete(change.moduleId);
			continue;
		}
		current.add(change.moduleId);
		for (const descendantId of collectDescendantIds(change.moduleId)) current.delete(descendantId);
	}
	const changed = changes.filter((change) => before.has(change.moduleId) === change.enabled).map((change) => ({
		moduleId: change.moduleId,
		enabled: change.enabled
	}));
	if (!changed.length) return [];
	data[key] = {
		disabled: [...current],
		updatedAt: Date.now(),
		updatedBy: operator
	};
	if (!data[key].disabled.length) delete data[key];
	writeFile(data);
	return changed;
};
const setAllModules = (selfId, groupId, enabled, operator) => {
	const data = structuredClone(readFile(true));
	const key = groupSwitchKey(selfId, groupId);
	if (enabled) {
		if (!data[key]) return false;
		delete data[key];
		writeFile(data);
		return true;
	}
	const current = new Set(data[key]?.disabled ?? []);
	if (rootModuleIds.every((id) => current.has(id)) && current.size === rootModuleIds.length) return false;
	data[key] = {
		disabled: [...rootModuleIds],
		updatedAt: Date.now(),
		updatedBy: operator
	};
	writeFile(data);
	return true;
};
const snapshotGroupSwitches = (selfId, groupId) => {
	const direct = new Set(getGroupProfile(selfId, groupId).disabled);
	return switchModules.map((module) => {
		let mutedBy;
		let current = "parent" in module ? module.parent : void 0;
		const seen = /* @__PURE__ */ new Set();
		while (current && !seen.has(current)) {
			if (direct.has(current)) {
				mutedBy = moduleById.get(current)?.label ?? current;
				break;
			}
			seen.add(current);
			current = moduleById.get(current)?.parent;
		}
		return {
			id: module.id,
			label: module.label,
			enabled: !direct.has(module.id) && !mutedBy,
			mutedBy
		};
	});
};
//#endregion
//#region src/shared/appRuntime.ts
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const errorMessage = (error) => error instanceof Error ? error.message : String(error);
const configuredCommandToPattern = (command) => {
	const normalized = command.trim().replace(/^#/, "");
	if (!normalized) return void 0;
	return escapeRegExp(normalized).replace(/\\ /g, "\\s*");
};
const createConfiguredCommandRegExp = (command, aliases) => {
	const patterns = [configuredCommandToPattern(command), ...aliases].filter(Boolean);
	return new RegExp(`^#?(?:${patterns.join("|")})$`, "i");
};
const isHiraAppEnabled = () => Config.app.enabled;
const isGroupMessage = (e) => Boolean(e.isGroup);
const groupIdOf = (e) => {
	const ctx = e;
	return ctx.groupId ?? ctx.contact?.peer ?? "";
};
const isAdminOrMaster = (e) => {
	const ctx = e;
	const role = ctx.sender?.role;
	return Boolean(ctx.isMaster || ctx.isAdmin || role === "owner" || role === "admin");
};
/**
* 群级功能开关：私聊/频道没有群号，直接按开启处理；
* 群聊按 `data/group-switches.json` 里该群的记录判断（含上位模块连带关闭）。
*/
const isGroupModuleEnabled = (e, moduleId) => {
	if (!isGroupMessage(e)) return true;
	const groupId = groupIdOf(e);
	if (!groupId) return true;
	return isModuleEnabled(e.selfId, groupId, moduleId);
};
/**
* 命令入口统一守卫原语：集中收敛插件总开关、功能开关、群级模块开关和权限判断，
* 避免每个 `src/apps/*.ts` 重复手写前置 `if (...) return next?.()` 漏判。
*/
const guardHiraHandler = (options, handler) => async (e, next) => {
	if (!isHiraAppEnabled()) return next?.();
	if (options.enabled && !options.enabled()) return next?.();
	if (options.module && !isGroupModuleEnabled(e, options.module)) return next?.();
	if (options.permission === "master" && !e.isMaster) return options.onDenied ? options.onDenied(e, next) : next?.();
	if (options.permission === "admin" && !isAdminOrMaster(e)) return options.onDenied ? options.onDenied(e, next) : next?.();
	return handler(e, next);
};
//#endregion
export { isAdminOrMaster as a, isHiraAppEnabled as c, snapshotGroupSwitches as d, moduleByAlias as f, onVerbs as h, guardHiraHandler as i, applySwitchChanges as l, offVerbs as m, errorMessage as n, isGroupMessage as o, moduleById as p, groupIdOf as r, isGroupModuleEnabled as s, createConfiguredCommandRegExp as t, setAllModules as u };

//# sourceMappingURL=appRuntime.js.map