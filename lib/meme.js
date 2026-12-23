import { n as fetchJson } from "./http.js";
import { t as Config } from "./config.js";
import { i as guardHiraHandler, n as errorMessage, s as isGroupModuleEnabled } from "./appRuntime.js";
import { l as sendForwardOrFallback, r as replyPlainText, t as replyImage } from "./message.js";
import karin, { logger, segment } from "node-karin";
//#region src/meme/commandParser.ts
const parseOptionalCount = (raw) => {
	if (!raw) return void 0;
	const value = Number.parseInt(raw, 10);
	return Number.isFinite(value) && value > 0 ? value : void 0;
};
const findCategory = (token, categories) => {
	const normalized = token.trim().toLowerCase();
	if (!normalized) return void 0;
	return categories.find((category) => {
		if (!category.enabled) return false;
		if (category.id.toLowerCase() === normalized || category.name.toLowerCase() === normalized) return true;
		return category.aliases.some((alias) => alias.trim().toLowerCase() === normalized);
	});
};
const parseMemeCommand = (message, categories) => {
	const msg = message.trim();
	if (!msg) return { type: "none" };
	if (/^#?(?:表情包图源|图包来源|表情图库|随机表情包|表情包菜单)$/i.test(msg)) return { type: "sources" };
	const searchMatch = msg.match(/^#?(?:搜表情|找表情|表情搜索)(?:\s+([\s\S]*))?$/i);
	if (searchMatch) {
		const raw = (searchMatch[1] ?? "").trim();
		if (!raw) return {
			type: "search",
			keyword: ""
		};
		const trailingCount = raw.match(/^(.*\S)\s+(\d+)$/);
		if (trailingCount) return {
			type: "search",
			keyword: trailingCount[1].trim(),
			count: parseOptionalCount(trailingCount[2])
		};
		return {
			type: "search",
			keyword: raw
		};
	}
	const randomMatch = msg.match(/^#?随机([^\s]+)(?:\s+(\d+))?$/i);
	if (randomMatch) {
		const category = findCategory(randomMatch[1], categories);
		if (!category) return { type: "none" };
		return {
			type: "random",
			categoryId: category.id,
			count: parseOptionalCount(randomMatch[2])
		};
	}
	return { type: "none" };
};
/** 宽口径粗筛正则；未命中已启用分类时在 handler 内 `next?.()` 放行给其它插件。 */
const memeCommandReg = /^#?(?:随机[^\s]+(?:\s+\d+)?|(?:搜表情|找表情|表情搜索)(?:\s+[\s\S]*)?|表情包图源|图包来源|表情图库|表情包菜单)$/i;
//#endregion
//#region src/meme/service.ts
const IMAGE_EXTENSIONS = new Set([
	".gif",
	".png",
	".jpg",
	".jpeg",
	".webp"
]);
const IMAGE_URL_KEYS = [
	"imgurls",
	"imgurl",
	"images",
	"urls",
	"url",
	"image",
	"pic"
];
const CONTAINER_KEYS = [
	"data",
	"result",
	"list"
];
const MAX_HISTORY_PER_KEY = 40;
const MAX_HISTORY_KEYS = 500;
const MAX_COOLDOWN_KEYS = 1e3;
const MAX_CONCURRENT_JSON_FETCH = 6;
const MAX_INDEX_BYTES = 10 * 1024 * 1024;
const MAX_JSON_SOURCE_BYTES = 2 * 1024 * 1024;
const githubTreeCache = /* @__PURE__ */ new Map();
const inFlightGithubTrees = /* @__PURE__ */ new Map();
const owoIndexCache = /* @__PURE__ */ new Map();
const inFlightOwoIndexes = /* @__PURE__ */ new Map();
const recentHistory = /* @__PURE__ */ new Map();
const cooldownTimestamps = /* @__PURE__ */ new Map();
const pruneExpiredCache = (cache, now) => {
	for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);
};
const getCacheTtlMs = () => Math.max(1, Config.meme.cacheTtlHours) * 60 * 60 * 1e3;
const isImagePath = (filePath) => {
	const dot = filePath.lastIndexOf(".");
	if (dot < 0) return false;
	return IMAGE_EXTENSIONS.has(filePath.slice(dot).toLowerCase());
};
const normalizeCdnBase = (base) => base.trim().replace(/\/+$/, "");
const buildGithubCdnUrl = (repo, branch, filePath, cdnBase) => {
	const encodedPath = filePath.split("/").map((segment) => encodeURIComponent(segment)).join("/");
	return `${normalizeCdnBase(cdnBase)}/${repo}@${encodeURIComponent(branch)}/${encodedPath}`;
};
const normalizeUrl = (raw) => {
	const trimmed = raw.trim();
	if (!trimmed) return void 0;
	if (trimmed.startsWith("//")) return `https:${trimmed}`;
	return /^https?:\/\//i.test(trimmed) ? trimmed : void 0;
};
const collectImageUrls = (payload) => {
	if (typeof payload === "string") {
		const normalized = normalizeUrl(payload);
		return normalized ? [normalized] : [];
	}
	if (Array.isArray(payload)) return payload.flatMap((item) => collectImageUrls(item));
	if (!payload || typeof payload !== "object") return [];
	const record = payload;
	for (const key of [...IMAGE_URL_KEYS, ...CONTAINER_KEYS]) {
		if (!(key in record)) continue;
		const urls = collectImageUrls(record[key]);
		if (urls.length > 0) return urls;
	}
	return [];
};
const shuffle = (items) => {
	const copy = [...items];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy;
};
const fetchGithubTreePaths = async (repo, branch) => {
	const key = `${repo}@${branch}`;
	const now = Date.now();
	const cached = githubTreeCache.get(key);
	if (cached && cached.expiresAt > now) return cached.value;
	const existing = inFlightGithubTrees.get(key);
	if (existing) return existing;
	const request = (async () => {
		const payload = await fetchJson(`https://api.github.com/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, {
			headers: { Accept: "application/vnd.github+json" },
			timeoutMs: 2e4,
			maxBytes: MAX_INDEX_BYTES
		});
		if (!payload || typeof payload !== "object") throw new Error(`GitHub 图库 ${key} 返回格式异常`);
		const record = payload;
		if (record.truncated === true) logger.warn(`[karin-plugin-hira] GitHub 图库 ${key} 目录树被截断，将仅使用已返回条目`);
		if (!Array.isArray(record.tree)) throw new Error(`GitHub 图库 ${key} 缺少 tree 字段`);
		const paths = record.tree.filter((entry) => Boolean(entry) && typeof entry === "object" && entry.type === "blob" && typeof entry.path === "string").map((entry) => entry.path).filter(isImagePath);
		const fetchedAt = Date.now();
		pruneExpiredCache(githubTreeCache, fetchedAt);
		githubTreeCache.set(key, {
			expiresAt: fetchedAt + getCacheTtlMs(),
			value: paths
		});
		return paths;
	})().finally(() => {
		inFlightGithubTrees.delete(key);
	});
	inFlightGithubTrees.set(key, request);
	return request;
};
const matchesPrefixes = (filePath, prefixes) => {
	if (prefixes.length === 0) return true;
	return prefixes.some((prefix) => {
		const clean = prefix.replace(/^\/+|\/+$/g, "");
		if (!clean) return true;
		return filePath === clean || filePath.startsWith(`${clean}/`);
	});
};
const extractImgSrc = (icon) => {
	const match = icon.match(/<img[^>]+src=["']([^"']+)["']/i);
	return normalizeUrl(match ? match[1] : icon);
};
const fetchOwoIndex = async (sourceName, url) => {
	const now = Date.now();
	const cached = owoIndexCache.get(url);
	if (cached && cached.expiresAt > now) return cached.value;
	const existing = inFlightOwoIndexes.get(url);
	if (existing) return existing;
	const request = (async () => {
		const payload = await fetchJson(url, {
			timeoutMs: 2e4,
			maxBytes: MAX_INDEX_BYTES
		});
		if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error(`OwO 索引 ${sourceName} 返回格式异常`);
		const items = [];
		for (const [groupName, groupValue] of Object.entries(payload)) {
			if (!groupValue || typeof groupValue !== "object") continue;
			const group = groupValue;
			if (group.type !== "image" || !Array.isArray(group.container)) continue;
			for (const entry of group.container) {
				if (!entry || typeof entry !== "object") continue;
				const record = entry;
				if (typeof record.icon !== "string") continue;
				const imageUrl = extractImgSrc(record.icon);
				if (!imageUrl) continue;
				let pathname = "";
				try {
					pathname = new URL(imageUrl).pathname;
				} catch {
					continue;
				}
				if (!isImagePath(pathname)) continue;
				const text = typeof record.text === "string" ? record.text.trim() : "";
				const rawFileName = pathname.split("/").pop() ?? "";
				let fileName = rawFileName;
				try {
					fileName = decodeURIComponent(rawFileName);
				} catch {}
				items.push({
					url: imageUrl,
					label: [groupName, text || fileName].filter(Boolean).join(" "),
					source: sourceName
				});
			}
		}
		const fetchedAt = Date.now();
		pruneExpiredCache(owoIndexCache, fetchedAt);
		owoIndexCache.set(url, {
			expiresAt: fetchedAt + getCacheTtlMs(),
			value: items
		});
		return items;
	})().finally(() => {
		inFlightOwoIndexes.delete(url);
	});
	inFlightOwoIndexes.set(url, request);
	return request;
};
const fetchJsonSourceUrls = async (url, count) => {
	const times = Math.max(1, Math.min(count, MAX_CONCURRENT_JSON_FETCH * 2));
	const results = /* @__PURE__ */ new Set();
	for (let offset = 0; offset < times && results.size < count; offset += MAX_CONCURRENT_JSON_FETCH) {
		const batchSize = Math.min(MAX_CONCURRENT_JSON_FETCH, times - offset);
		const settled = await Promise.allSettled(Array.from({ length: batchSize }, () => fetchJson(url, {
			timeoutMs: 15e3,
			maxBytes: MAX_JSON_SOURCE_BYTES
		})));
		for (const item of settled) {
			if (item.status !== "fulfilled") continue;
			for (const found of collectImageUrls(item.value)) {
				results.add(found);
				if (results.size >= count) break;
			}
		}
		if (offset === 0 && results.size === 0) break;
	}
	return [...results];
};
const collectSourceUrls = async (source, count, cdnBase) => {
	if (source.type === "github") {
		if (!source.repo || !source.branch) return [];
		return (await fetchGithubTreePaths(source.repo, source.branch)).filter((filePath) => matchesPrefixes(filePath, source.paths)).map((filePath) => buildGithubCdnUrl(source.repo, source.branch, filePath, cdnBase));
	}
	if (source.type === "json") {
		if (!source.url) return [];
		return fetchJsonSourceUrls(source.url, count);
	}
	if (source.type === "direct") {
		const normalized = normalizeUrl(source.url);
		return normalized ? [normalized] : [];
	}
	return [];
};
const pickWithoutRecentRepeats = (candidates, count, historyKey) => {
	const unique = [...new Set(candidates)];
	if (unique.length === 0) return [];
	const recent = new Set(recentHistory.get(historyKey) ?? []);
	const fresh = shuffle(unique.filter((url) => !recent.has(url)));
	const stale = shuffle(unique.filter((url) => recent.has(url)));
	const picked = [...fresh, ...stale].slice(0, count);
	const nextHistory = [...picked, ...recentHistory.get(historyKey) ?? []].slice(0, MAX_HISTORY_PER_KEY);
	recentHistory.delete(historyKey);
	recentHistory.set(historyKey, nextHistory);
	while (recentHistory.size > MAX_HISTORY_KEYS) {
		const oldest = recentHistory.keys().next().value;
		if (oldest === void 0) break;
		recentHistory.delete(oldest);
	}
	return picked;
};
const resolveMemeCount = (requested) => {
	const maxCount = Math.max(1, Math.min(20, Config.meme.maxCount));
	const defaultCount = Math.max(1, Math.min(maxCount, Config.meme.defaultCount));
	if (requested === void 0) return defaultCount;
	return Math.max(1, Math.min(maxCount, requested));
};
const checkMemeCooldown = (scopeKey, categoryId) => {
	const cooldownSeconds = Config.meme.cooldownSeconds;
	if (cooldownSeconds <= 0) return 0;
	const key = `${scopeKey}:${categoryId}`;
	const last = cooldownTimestamps.get(key);
	if (!last) return 0;
	const remainingMs = cooldownSeconds * 1e3 - (Date.now() - last);
	if (remainingMs <= 0) {
		cooldownTimestamps.delete(key);
		return 0;
	}
	return Math.ceil(remainingMs / 1e3);
};
const recordMemeCooldown = (scopeKey, categoryId) => {
	const cooldownMs = Config.meme.cooldownSeconds * 1e3;
	if (cooldownMs <= 0) return;
	const now = Date.now();
	const key = `${scopeKey}:${categoryId}`;
	cooldownTimestamps.delete(key);
	cooldownTimestamps.set(key, now);
	if (cooldownTimestamps.size > MAX_COOLDOWN_KEYS) for (const [entryKey, ts] of cooldownTimestamps) {
		if (now - ts >= cooldownMs || cooldownTimestamps.size > MAX_COOLDOWN_KEYS) cooldownTimestamps.delete(entryKey);
		if (cooldownTimestamps.size <= MAX_COOLDOWN_KEYS) break;
	}
};
const getRandomMemeImages = async (category, count, scopeKey = "global") => {
	const cdnBase = Config.meme.githubCdnBase;
	const settled = await Promise.allSettled(category.sources.map((source) => collectSourceUrls(source, count, cdnBase)));
	const pool = [];
	for (const result of settled) if (result.status === "fulfilled") pool.push(...result.value);
	else logger.warn(`[karin-plugin-hira] 表情包分类「${category.name}」单个图源拉取失败: ${result.reason}`);
	return pickWithoutRecentRepeats(pool, count, `${scopeKey}:${category.id}`);
};
const loadSearchSourceItems = async (source, cdnBase) => {
	if (source.type === "github_tree") {
		if (!source.repo || !source.branch) return [];
		return (await fetchGithubTreePaths(source.repo, source.branch)).map((filePath) => ({
			url: buildGithubCdnUrl(source.repo, source.branch, filePath, cdnBase),
			label: filePath.replace(/\.[^.]+$/, "").replaceAll("/", " "),
			source: source.name
		}));
	}
	if (source.type === "owo") {
		if (!source.url) return [];
		return fetchOwoIndex(source.name, source.url);
	}
	return [];
};
const matchesTokens = (haystack, tokens) => {
	const lower = haystack.toLowerCase();
	return tokens.every((token) => lower.includes(token));
};
const searchMemeImages = async (keyword, count, scopeKey = "global") => {
	const tokens = Array.from(new Set(keyword.trim().toLowerCase().split(/\s+/).filter(Boolean))).sort();
	if (tokens.length === 0) return [];
	const cdnBase = Config.meme.githubCdnBase;
	const settled = await Promise.allSettled(Config.meme.searchSources.map((source) => loadSearchSourceItems(source, cdnBase)));
	const matchedUrls = [];
	for (const result of settled) if (result.status === "fulfilled") {
		for (const item of result.value) if (matchesTokens(item.label, tokens)) matchedUrls.push(item.url);
	} else logger.warn(`[karin-plugin-hira] 表情包检索图源拉取失败: ${result.reason}`);
	if (matchedUrls.length < count) {
		const matchedCategory = Config.meme.categories.find((category) => {
			if (!category.enabled) return false;
			return matchesTokens([
				category.id,
				category.name,
				...category.aliases
			].join(" "), tokens);
		});
		if (matchedCategory) {
			const extra = await getRandomMemeImages(matchedCategory, count - matchedUrls.length, scopeKey);
			matchedUrls.push(...extra);
		}
	}
	return pickWithoutRecentRepeats(matchedUrls, count, `${scopeKey}:search:${tokens.join("_")}`);
};
const formatMemeSourcesLines = () => {
	const enabledCategories = Config.meme.categories.filter((category) => category.enabled);
	const commandLines = [
		"📦 随机表情包指令（默认发 " + Config.meme.defaultCount + " 张，可加数量如 #随机呆猫 5）",
		...enabledCategories.map((category) => {
			const extraAliases = category.aliases.filter((alias) => alias.toLowerCase() !== category.name.toLowerCase()).map((alias) => `#随机${alias}`);
			return extraAliases.length > 0 ? `• #随机${category.name}（别名：${extraAliases.join(" / ")}）` : `• #随机${category.name}`;
		}),
		"• #搜表情 <关键词> [张数]（支持中文关键词检索，如 #搜表情 震惊猫）",
		"• #cat（保留：真实猫照片）"
	];
	const siteLines = Config.meme.sites.map((site) => {
		const parts = [`🔗 ${site.name}`];
		if (site.description) parts.push(site.description);
		if (site.url) parts.push(`在线/主页：${site.url}`);
		if (site.repoUrl && site.repoUrl !== site.url) parts.push(`仓库：${site.repoUrl}`);
		return parts.join("\n");
	});
	return [commandLines.join("\n"), ...siteLines.length > 0 ? ["懒得用命令搜？可以直接打开以下图包源网站：", ...siteLines] : []];
};
//#endregion
//#region src/apps/meme.ts
const MEME_MODULE_ID = "light:meme";
const inFlightMemeRequests = /* @__PURE__ */ new Set();
const resolveScopeKey = (e) => {
	const groupId = "groupId" in e && typeof e.groupId === "string" ? e.groupId : "";
	const userId = typeof e.userId === "string" ? e.userId : "";
	return groupId ? `group:${groupId}` : `user:${userId || "unknown"}`;
};
const sendMemeImages = async (e, urls, title) => {
	if (urls.length === 1) {
		await replyImage(e, urls[0]);
		return;
	}
	await sendForwardOrFallback(e, urls.map((url) => [segment.image(url)]), {
		title,
		prompt: `查看 ${urls.length} 张${title}`,
		fallback: async () => {
			for (const url of urls) await replyImage(e, url);
		}
	});
};
const memeHandler = guardHiraHandler({ enabled: () => Config.meme.enabled }, async (e, next) => {
	const config = Config.meme;
	const command = parseMemeCommand(e.msg, config.categories);
	if (command.type === "none") return next?.();
	if (!isGroupModuleEnabled(e, MEME_MODULE_ID)) return next?.();
	try {
		if (command.type === "sources") {
			const lines = formatMemeSourcesLines();
			await sendForwardOrFallback(e, lines.map((line) => [segment.text(line)]), {
				title: "表情包图源",
				prompt: "查看表情包指令与图源网站清单",
				fallback: async () => replyPlainText(e, lines.join("\n\n"))
			});
			return true;
		}
		const scopeKey = resolveScopeKey(e);
		if (command.type === "search") {
			if (!command.keyword) {
				await replyPlainText(e, "请提供搜索关键词，例如：#搜表情 震惊猫 或 #搜表情 震惊猫 5");
				return true;
			}
			const remaining = checkMemeCooldown(scopeKey, "search");
			if (remaining > 0) {
				await replyPlainText(e, `表情搜索冷却中，请 ${remaining} 秒后再试。`);
				return true;
			}
			const flightKey = `${scopeKey}:search`;
			if (inFlightMemeRequests.has(flightKey)) {
				await replyPlainText(e, "正在搜索表情包，请稍候。");
				return true;
			}
			inFlightMemeRequests.add(flightKey);
			try {
				const count = resolveMemeCount(command.count);
				const urls = await searchMemeImages(command.keyword, count, scopeKey);
				if (urls.length === 0) {
					await replyPlainText(e, `未找到与「${command.keyword}」相关的表情包；发送 #表情包图源 可直接访问在线图库网站。`);
					return true;
				}
				recordMemeCooldown(scopeKey, "search");
				await sendMemeImages(e, urls, `「${command.keyword}」表情包`);
			} finally {
				inFlightMemeRequests.delete(flightKey);
			}
			return true;
		}
		const category = config.categories.find((item) => item.id === command.categoryId && item.enabled);
		if (!category) return next?.();
		const remaining = checkMemeCooldown(scopeKey, category.id);
		if (remaining > 0) {
			await replyPlainText(e, `随机${category.name}冷却中，请 ${remaining} 秒后再试。`);
			return true;
		}
		const flightKey = `${scopeKey}:${category.id}`;
		if (inFlightMemeRequests.has(flightKey)) {
			await replyPlainText(e, `正在获取随机${category.name}，请稍候。`);
			return true;
		}
		inFlightMemeRequests.add(flightKey);
		try {
			const urls = await getRandomMemeImages(category, resolveMemeCount(command.count), scopeKey);
			if (urls.length === 0) throw new Error(`随机${category.name}图源暂时不可用，请稍后再试`);
			recordMemeCooldown(scopeKey, category.id);
			await sendMemeImages(e, urls, `${category.name}表情包`);
		} finally {
			inFlightMemeRequests.delete(flightKey);
		}
	} catch (error) {
		await replyPlainText(e, errorMessage(error));
	}
	return true;
});
const meme = karin.command(memeCommandReg, memeHandler, { name: "Hira-表情包" });
//#endregion
export { memeHandler as n, meme as t };

//# sourceMappingURL=meme.js.map