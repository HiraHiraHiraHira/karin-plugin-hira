import { n as fetchJson, s as resolveRedirectUrl } from "./http.js";
import { o as updateMusicCookie, t as Config } from "./config.js";
import { c as isHiraAppEnabled, s as isGroupModuleEnabled } from "./appRuntime.js";
import { f as buildStatusCardHtml, n as renderCardImage, t as logCardRenderFailure } from "./cardRender.js";
import { C as requirePlayableUrl, E as validatePublicUrl, S as providerError, _ as parseMusicSource, a as replyText, b as isPlayableAudioUrl, c as resolveEventForwardIdentity, g as MUSIC_SOURCE_LABELS, m as replyVoiceFileOrAudio, n as replyMusicList, o as runFfmpeg, p as replyMusicPlayable, r as replyPlainText, s as canSendResolverForward, v as TtlCache, w as downloadFile, x as normalizeDuration, y as formatArtists } from "./message.js";
import { i as getTempRoot, n as createTempFilePath, r as ensureTempDir } from "./temp.js";
import { t as notSwitchCommandSource } from "./commandParser.js";
import { n as findQuotedMessageId, r as readMessageElements } from "./quotedMessage.js";
import karin, { common, logger, segment } from "node-karin";
import fs from "node:fs";
import path from "node:path";
import crypto, { createHash } from "node:crypto";
import fs$1 from "node:fs/promises";
import { encode, getWavFileInfo, isSilk, isWav } from "silk-wasm";
//#region src/music/commandParser.ts
const sourceWords = [
	"网易云?",
	"163",
	"QQ",
	"qq",
	"qqmusic",
	"扣扣",
	"酷我",
	"酷狗",
	"哔哩哔哩",
	"哔哩",
	"B站",
	"bilibili"
];
const actionWords = [
	"点歌",
	"点播音乐",
	"点播",
	"播放",
	"放一首",
	"放首",
	"来一首",
	"来首"
];
const personalizedWords = [
	"每日推荐",
	"每日30首",
	"日推",
	"个性电台",
	"我的收藏",
	"我喜欢的歌"
];
const bilibiliUrlPattern = /https?:\/\/[^\s"'<>]*(?:bilibili\.com|b23\.tv|bili2233\.cn)[^\s"'<>]*/i;
const sourcePattern = sourceWords.join("|");
const actionPattern = actionWords.join("|");
const personalizedPatternText = personalizedWords.join("|");
const commandPrefix = `#?(?:多选)?(?:${sourcePattern})?(?:多选)?`;
const cookieCommand = "#?(?:(?:点歌|音乐)(?:ck|cookie)(?:检查|状态)|提交(?:音乐|点歌)(?:ck|cookie))";
/**
* 命令门禁与解析器共享同一套词表，避免 `apps/music.ts` 与 `commandParser.ts` 各自维护导致漂移。
*/
const musicReg = new RegExp(`^${notSwitchCommandSource}(?!${cookieCommand})(${commandPrefix}(?:${actionPattern})\\s*[\\s\\S]*|#?(?:听|播放)?[1-9]\\d*|#?下一页|#?歌词\\s*(?:[1-9]\\d*)?|#?(?:高清)?语音\\s*(?:[1-9]\\d*)?|#?下载音乐\\s*(?:[1-9]\\d*)?|#?音乐\\s+https?:\\/\\/[^\\s]+|${commandPrefix}(?:${personalizedPatternText})\\s*\\d*)$`, "i");
const musicCookieReg = new RegExp(`^${cookieCommand}[\\s\\S]*$`, "i");
const musicCookieCommandPattern = new RegExp(`^${cookieCommand}`, "i");
const personalizedPattern = new RegExp(`^(?:多选)?(?:${sourcePattern})?(?:多选)?(${personalizedPatternText})\\s*(\\d+)?$`, "i");
const searchPattern = new RegExp(`^(多选)?(${sourcePattern})?(多选)?(?:${actionPattern})\\s*([\\s\\S]*)$`, "i");
const stripHash = (msg) => msg.trim().replace(/^#/, "").trim();
/** 裸数字消息在无点歌会话时应放行给其他插件，避免误吞群聊里的普通数字。 */
const shouldDeferSelection = (message, hasSession) => /^\s*[1-9]\d*\s*$/.test(message) && !hasSession;
const parseMusicCommand = (message) => {
	const msg = message.trim();
	if (!msg) return { type: "none" };
	const bilibiliLink = msg.match(/^#?音乐\s+(.+)$/)?.[1]?.match(bilibiliUrlPattern)?.[0];
	if (bilibiliLink) return {
		type: "bilibiliLink",
		url: bilibiliLink
	};
	const select = msg.match(/^(?:#?(?:听|播放))?([1-9]\d*)$/);
	if (select) return {
		type: "select",
		index: Number(select[1])
	};
	if (/^#?下一页$/.test(msg)) return { type: "nextPage" };
	const lyrics = msg.match(/^#?歌词\s*([1-9]\d*)?$/);
	if (lyrics) return lyrics[1] ? {
		type: "lyrics",
		index: Number(lyrics[1])
	} : { type: "lyrics" };
	const voice = msg.match(/^#?(高清)?语音\s*([1-9]\d*)?$/);
	if (voice) return {
		type: "voice",
		...voice[2] ? { index: Number(voice[2]) } : {},
		...voice[1] ? { highQuality: true } : {}
	};
	const download = msg.match(/^#?下载音乐\s*([1-9]\d*)?$/);
	if (download) return download[1] ? {
		type: "download",
		index: Number(download[1])
	} : { type: "download" };
	const clean = stripHash(msg);
	if (musicCookieCommandPattern.test(clean)) return { type: "none" };
	const personalized = clean.match(personalizedPattern);
	if (personalized) {
		const word = personalized[1];
		const page = personalized[2] ? Number(personalized[2]) : void 0;
		if (word === "个性电台") return { type: "radio" };
		if (word === "我的收藏" || word === "我喜欢的歌") return {
			type: "favorites",
			...page ? { page } : {}
		};
		return { type: "dailyRecommend" };
	}
	if (/^(?:来一首|来首|放一首|放首)歌$/.test(clean)) return { type: "random" };
	const search = clean.match(searchPattern);
	if (!search) return { type: "none" };
	const keyword = search[4]?.trim() ?? "";
	const keywordLink = keyword.match(bilibiliUrlPattern)?.[0];
	if (keywordLink) return {
		type: "bilibiliLink",
		url: keywordLink
	};
	const keywordBv = keyword.match(/BV[1-9A-HJ-NP-Za-km-z]{10}/)?.[0];
	if (keywordBv && keyword.replace(keywordBv, "").replace(/[\s,，、@]/g, "") === "") return {
		type: "bilibiliLink",
		url: `https://www.bilibili.com/video/${keywordBv}`
	};
	return {
		type: "search",
		keyword,
		source: parseMusicSource(search[2]),
		listMode: Boolean(search[1] || search[3])
	};
};
//#endregion
//#region src/music/providers/bilibili.ts
const bvPattern = /\bBV[1-9A-HJ-NP-Za-km-z]{10}\b/;
/** 搜索结果里的 param/uri 字段常带额外前缀，视频链接里的 BV 号偶尔使用旧字符集，这里做宽松提取。 */
const extractBvFromText = (value) => {
	if (!value) return void 0;
	return value.match(bvPattern)?.[0] || value.match(/BV[0-9A-Za-z]{10}/)?.[0];
};
const bilibiliAppHeaders = { "User-Agent": "Dalvik/2.1.0 (Linux; U; Android 12; MI 9 Build/SKQ1.211230.001)" };
const bilibiliMirrorHost = "https://upos-sz-mirrorhw.bilivideo.com/";
const ipHostPattern = /^https?:\/\/\d+\.\d+\.\d+\.\d+\//;
/**
* 小飞的做法：优先挑 IP 型直链（CDN 直连，不吃 DNS/鉴权），
* 再把 host 统一换成 bilivideo 镜像域名，否则协议端/QQ 那边经常拉不到或很快失效。
*/
const toPlayableBilibiliUrl = (url, backups = []) => {
	if (!url) return url;
	return ([url, ...backups].find((item) => item && ipHostPattern.test(item)) ?? url).replace(/^https?:\/\/\d+\.\d+\.\d+\.\d+\/\/?/, bilibiliMirrorHost);
};
const stripHtml = (value) => (value ?? "").replace(/<[^>]+>/g, "").trim();
const normalizeCover = (url) => {
	if (!url) return void 0;
	return url.startsWith("//") ? `https:${url}` : url;
};
const signedBilibiliAppUrl = (url, params, appSecret) => {
	const param = Object.entries(params).sort(([left], [right]) => left.localeCompare(right)).map(([key, value]) => `${key}=${value}`).join("&");
	return `${url}?${param}&sign=${createHash("md5").update(`${param}${appSecret}`).digest("hex")}`;
};
const bilibiliAppParams = (appKey, extra) => ({
	access_key: "",
	appkey: appKey,
	build: 7210300,
	buvid: "XU973E09237CC101E74F6E24CCF3DE3300D0B",
	c_locale: "zh_CN",
	channel: "xiaomi",
	disable_rcmd: 0,
	fnval: 16,
	fnver: 0,
	fourk: 1,
	is_dolby: 0,
	is_h265: 0,
	is_proj: 1,
	live_extra: "",
	mobi_app: "android",
	mobile_access_key: "",
	platform: "android",
	playurl_type: 1,
	protocol: 1,
	qn: 64,
	s_locale: "zh_CN",
	statistics: "%7B%22appId%22%3A1%2C%22platform%22%3A3%2C%22version%22%3A%227.21.0%22%2C%22abtest%22%3A%22%22%7D",
	sys_ver: 31,
	ts: Math.floor(Date.now() / 1e3),
	video_type: 0,
	...extra
});
const getItemBvid = (item) => {
	return item.share?.video?.bvid || extractBvFromText(item.param) || extractBvFromText(item.uri);
};
const selectBilibiliAudio = (payload) => {
	const selected = (payload.data?.dash?.audio ?? []).map((item) => ({
		id: item.id ?? 0,
		url: item.baseUrl || item.base_url || item.backupUrl?.[0] || item.backup_url?.[0] || "",
		backups: [...item.backupUrl ?? [], ...item.backup_url ?? []]
	})).filter((item) => item.url).sort((a, b) => b.id - a.id)[0];
	if (selected) return {
		id: selected.id,
		url: toPlayableBilibiliUrl(selected.url, selected.backups)
	};
	const durl = payload.data?.durl?.find((item) => item.url || item.backup_url?.length);
	const durlUrl = durl?.url || durl?.backup_url?.[0];
	if (!durlUrl) return void 0;
	return {
		id: 0,
		url: toPlayableBilibiliUrl(durlUrl, durl?.backup_url ?? [])
	};
};
var BilibiliMusicProvider = class {
	source = "bilibili";
	cookie;
	appKey;
	appSecret;
	requestJson;
	constructor(options = {}) {
		this.cookie = options.cookie ?? "";
		this.appKey = options.appKey?.trim() || process.env.HIRA_BILIBILI_APP_KEY?.trim() || "1d8b6e7d45233436";
		this.appSecret = options.appSecret?.trim() || process.env.HIRA_BILIBILI_APP_SECRET?.trim() || "560c52ccd288fed045859ed18bffd973";
		this.requestJson = options.fetchJson ?? fetchJson;
	}
	signedAppUrl(url, extra) {
		return signedBilibiliAppUrl(url, bilibiliAppParams(this.appKey, extra), this.appSecret);
	}
	requestOptions(referer) {
		return { headers: {
			...bilibiliAppHeaders,
			...referer ? { Referer: referer } : {},
			...this.cookie ? { Cookie: this.cookie } : {}
		} };
	}
	async search(keyword, page, pageSize) {
		const url = this.signedAppUrl("https://app.bilibili.com/x/v2/search/type", {
			keyword: encodeURIComponent(keyword),
			type: 10,
			pn: page,
			ps: pageSize
		});
		let data;
		try {
			data = await this.requestJson(url, this.requestOptions());
		} catch (error) {
			throw providerError("哔哩哔哩", error);
		}
		return (data.data?.items ?? []).map((item) => {
			const bvid = getItemBvid(item);
			if (!bvid) return void 0;
			const author = stripHtml(item.author);
			return {
				id: bvid,
				source: "bilibili",
				title: stripHtml(item.title) || "B站视频音频",
				artists: author ? [author] : [],
				durationSeconds: normalizeDuration(item.duration),
				coverUrl: normalizeCover(item.cover),
				pageUrl: item.share?.video?.short_link || `https://www.bilibili.com/video/${bvid}`,
				raw: item
			};
		}).filter((item) => Boolean(item));
	}
	async resolveVideoInfo(item) {
		const raw = item.raw;
		if (raw?.aid && raw?.cid) return raw;
		const bvid = extractBvFromText(item.id) || extractBvFromText(item.pageUrl);
		if (!bvid) return {};
		return (await this.requestJson(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, this.requestOptions(`https://www.bilibili.com/video/${bvid}`))).data ?? {};
	}
	async getPlayable(item) {
		const info = await this.resolveVideoInfo(item);
		if (!info.aid || !info.cid) throw new Error("哔哩哔哩：无法解析该视频（缺少 aid/cid），请使用 音乐 <B站链接> 或重新搜索");
		const playUrl = this.signedAppUrl("https://api.bilibili.com/x/tv/playurl", {
			cid: info.cid,
			object_id: info.aid
		});
		const audio = selectBilibiliAudio(await this.requestJson(playUrl, {
			defaultHeaders: false,
			...this.cookie ? { headers: { Cookie: this.cookie } } : {}
		}));
		if (!audio) throw new Error("哔哩哔哩：未返回可用音频流（可尝试配置 music.cookies.bilibili 或稍后重试）");
		return {
			item,
			audioUrl: audio.url,
			quality: String(audio.id)
		};
	}
	async fromLink(url) {
		const bvid = extractBvFromText(url);
		if (!bvid) throw new Error("哔哩哔哩：未在链接中识别到 BV 号，请使用 BV 号链接或可在浏览器打开的 b23.tv 短链");
		const data = await this.requestJson(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, this.requestOptions(`https://www.bilibili.com/video/${bvid}`));
		if (!data.data?.aid || !data.data?.cid) throw new Error("哔哩哔哩：视频信息不完整（缺少 aid/cid），可能已失效或需要配置 music.cookies.bilibili");
		return {
			id: bvid,
			source: "bilibili",
			title: data.data?.title || "B站视频音频",
			artists: data.data?.owner?.name ? [data.data.owner.name] : ["哔哩哔哩"],
			coverUrl: data.data?.pic,
			durationSeconds: data.data?.duration,
			pageUrl: `https://www.bilibili.com/video/${bvid}`,
			raw: {
				...data.data,
				aid: data.data?.aid,
				cid: data.data?.cid
			}
		};
	}
};
//#endregion
//#region src/music/providers/aggregator.ts
const platformType = {
	qq: "qq",
	netease: "netease",
	kugou: "kugou",
	kuwo: "kuwo"
};
const aggregatorUrl = () => Config.music.api.aggregatorUrl?.trim() || "";
const isEnabled = () => Boolean(Config.music.api.aggregatorEnabled) && aggregatorUrl().startsWith("http");
/** 只认标题完全一致的命中，避免兜底搜出别的歌还照发 */
const normalizeText = (value) => value.toLowerCase().replace(/[\s\-_/（）()【】[\]·,，.。!！?？'"]/g, "");
/** 单次请求超时、兜底查询总预算、结果缓存：上游不稳，既别把命令拖死，也别把人家打爆 */
const requestTimeoutMs = 5e3;
const overallBudgetMs = 6e3;
const cache = new TtlCache(12e4, 200);
const cacheKey = (type, keyword, page) => `${type}:${page}:${keyword.trim().toLowerCase()}`;
const request = async (keyword, type, page, requestJson, timeoutMs = requestTimeoutMs) => {
	const base = aggregatorUrl();
	if (!base) return [];
	const key = cacheKey(type, keyword, page);
	const cached = cache.get(key);
	if (cached) return cached;
	const origin = new URL(base).origin;
	const data = await requestJson(base, {
		method: "POST",
		body: new URLSearchParams({
			input: keyword,
			filter: "name",
			type,
			page: String(page)
		}).toString(),
		headers: {
			"Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
			"X-Requested-With": "XMLHttpRequest",
			Origin: origin,
			Referer: base
		},
		timeoutMs,
		maxBytes: 512 * 1024
	});
	const songs = Array.isArray(data?.data) ? data.data : [];
	if (songs.length > 0) cache.set(key, songs);
	return songs;
};
const isAudioUrl = (value) => typeof value === "string" && /^https?:\/\//i.test(value);
const aggregatorSearch = async (source, keyword, page, pageSize, requestJson = fetchJson) => {
	const type = platformType[source];
	if (!type || !isEnabled()) return [];
	try {
		return (await request(keyword, type, page, requestJson)).filter((song) => isAudioUrl(song.url)).slice(0, pageSize).map((song) => ({
			id: String(song.songid ?? ""),
			source,
			title: song.title || "未知歌曲",
			artists: song.author ? [song.author] : [],
			coverUrl: song.pic || void 0,
			pageUrl: song.link || String(song.url),
			raw: {
				aggregator: true,
				aggregatorUrl: song.url
			}
		})).filter((item) => item.id && item.pageUrl);
	} catch {
		return [];
	}
};
/** 拿音频直链：搜索结果自带就直接用，否则按「标题 + 歌手」再查一次并要求标题对得上 */
const aggregatorAudioUrl = async (item, requestJson = fetchJson) => {
	const cached = item.raw?.aggregatorUrl;
	if (isAudioUrl(cached)) return cached;
	const type = platformType[item.source];
	if (!type || !isEnabled()) return void 0;
	const keywords = [[item.title, ...item.artists].filter(Boolean).join(" "), item.title].filter((keyword, index, list) => keyword && list.indexOf(keyword) === index);
	const targetTitle = normalizeText(item.title);
	const targetArtists = item.artists.map(normalizeText).filter(Boolean);
	const sameArtist = (song) => {
		const author = normalizeText(song.author || "");
		return Boolean(author) && targetArtists.some((artist) => artist && (author.includes(artist) || artist.includes(author)));
	};
	const startedAt = Date.now();
	const withinBudget = () => Date.now() - startedAt < overallBudgetMs;
	const remainingBudgetTimeout = () => Math.max(1e3, Math.min(requestTimeoutMs, overallBudgetMs - (Date.now() - startedAt)));
	const maxAttempts = 2;
	for (let kwIdx = 0; kwIdx < keywords.length; kwIdx += 1) {
		const keyword = keywords[kwIdx];
		for (let attempt = 1; attempt <= maxAttempts && withinBudget(); attempt += 1) {
			const hasMoreTries = attempt < maxAttempts || kwIdx < keywords.length - 1;
			try {
				const usable = (await request(keyword, type, 1, requestJson, remainingBudgetTimeout())).filter((song) => isAudioUrl(song.url));
				const exact = targetTitle ? usable.filter((song) => normalizeText(song.title || "") === targetTitle) : [];
				const prefixed = targetTitle ? usable.filter((song) => normalizeText(song.title || "").startsWith(targetTitle)) : [];
				const candidates = exact.length > 0 ? exact : prefixed;
				if (candidates.length === 0) {
					if (hasMoreTries && withinBudget()) await new Promise((resolve) => setTimeout(resolve, 120));
					continue;
				}
				return (candidates.find(sameArtist) ?? candidates[0]).url;
			} catch {
				if (hasMoreTries && withinBudget()) await new Promise((resolve) => setTimeout(resolve, 120));
			}
		}
	}
};
//#endregion
//#region src/music/providers/kugou.ts
var KugouProvider = class {
	source = "kugou";
	requestJson;
	constructor(options = {}) {
		this.requestJson = options.fetchJson ?? fetchJson;
	}
	async search(keyword, page, pageSize) {
		const url = `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(keyword)}&page=${page}&pagesize=${pageSize}&showtype=1`;
		let data;
		try {
			data = await this.requestJson(url);
		} catch (error) {
			const aggregated = await aggregatorSearch("kugou", keyword, page, pageSize, this.requestJson).catch(() => []);
			if (aggregated.length > 0) return aggregated;
			throw providerError("酷狗", error);
		}
		const items = (data.data?.info ?? []).map((item) => ({
			id: item.hash,
			source: "kugou",
			title: item.songname || item.filename || "未知歌曲",
			artists: item.singername ? [item.singername] : [],
			durationSeconds: normalizeDuration(item.duration),
			coverUrl: item.imgurl?.replace("/{size}", ""),
			pageUrl: `https://www.kugou.com/song/#hash=${item.hash}`,
			raw: item
		}));
		if (items.length > 0) return items;
		return aggregatorSearch("kugou", keyword, page, pageSize, this.requestJson);
	}
	async getPlayable(item) {
		let data;
		try {
			data = await this.requestJson(`https://m.kugou.com/app/i/getSongInfo.php?hash=${encodeURIComponent(item.id)}&cmd=playInfo`);
		} catch {
			data = void 0;
		}
		if (data?.url && /^https?:/i.test(data.url)) return {
			item: {
				...item,
				title: data.fileName && !data.fileName.includes(" - ") ? data.fileName : item.title
			},
			audioUrl: requirePlayableUrl(data.url)
		};
		const aggregatedUrl = await aggregatorAudioUrl(item, this.requestJson);
		if (aggregatedUrl) return {
			item,
			audioUrl: aggregatedUrl
		};
		throw new Error(`酷狗：未获取到《${item.title}》的可播放链接（该歌曲可能已下架或需要会员）`);
	}
	async getLyrics(item) {
		try {
			return (await this.requestJson(`https://m.kugou.com/app/i/getSongInfo.php?hash=${encodeURIComponent(item.id)}&cmd=playInfo`)).lyrics?.trim() || void 0;
		} catch (error) {
			throw providerError("酷狗", error);
		}
	}
};
//#endregion
//#region src/music/providers/kuwo.ts
var KuwoProvider = class {
	source = "kuwo";
	requestJson;
	constructor(options = {}) {
		this.requestJson = options.fetchJson ?? fetchJson;
	}
	async search(keyword, page, pageSize) {
		const url = `https://www.kuwo.cn/api/www/search/searchMusicBykeyWord?key=${encodeURIComponent(keyword)}&pn=${page}&rn=${pageSize}&httpsStatus=1`;
		let data;
		try {
			data = await this.requestJson(url, { headers: { Referer: "https://www.kuwo.cn/search/list" } });
		} catch (error) {
			const aggregated = await aggregatorSearch("kuwo", keyword, page, pageSize, this.requestJson).catch(() => []);
			if (aggregated.length > 0) return aggregated;
			throw providerError("酷我", error);
		}
		const items = (data.data?.list ?? []).map((item) => ({
			id: String(item.rid),
			source: "kuwo",
			title: item.name,
			artists: item.artist ? [item.artist] : [],
			album: item.album,
			durationSeconds: normalizeDuration(item.duration),
			coverUrl: item.pic,
			pageUrl: `https://www.kuwo.cn/play_detail/${item.rid}`,
			raw: item
		}));
		if (items.length > 0) return items;
		return aggregatorSearch("kuwo", keyword, page, pageSize, this.requestJson);
	}
	async getPlayable(item) {
		let audioUrl;
		try {
			const data = await this.requestJson(`https://www.kuwo.cn/api/v1/www/music/playUrl?mid=${encodeURIComponent(item.id)}&type=convert_url&httpsStatus=1&reqId=${crypto.randomUUID()}`);
			audioUrl = typeof data.data === "string" ? data.data : data.data?.url;
		} catch {}
		if (!audioUrl?.trim()) {
			const legacyUrl = `http://antiserver.kuwo.cn/anti.s?useless=/resource/&format=mp3&rid=${encodeURIComponent(item.id)}&response=res&type=convert_url3&br=128kmp3`;
			try {
				audioUrl = (await this.requestJson(legacyUrl)).url;
			} catch {
				audioUrl = void 0;
			}
		}
		if (audioUrl?.trim()) return {
			item,
			audioUrl: requirePlayableUrl(audioUrl)
		};
		const aggregatedUrl = await aggregatorAudioUrl(item, this.requestJson);
		if (aggregatedUrl) return {
			item,
			audioUrl: aggregatedUrl
		};
		throw new Error(`酷我：未获取到《${item.title}》的可播放链接（该歌曲可能已下架或需要会员）`);
	}
	async getLyrics(item) {
		try {
			const lines = (await this.requestJson(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(item.id)}`)).data?.lrclist?.map((line) => line.lineLyric).filter(Boolean) ?? [];
			return lines.length > 0 ? lines.join("\n") : void 0;
		} catch (error) {
			throw providerError("酷我", error);
		}
	}
};
//#endregion
//#region src/music/providers/netease.ts
const isOfficialNeteaseApiBase = (baseUrl) => {
	try {
		const url = new URL(baseUrl);
		return url.hostname === "music.163.com" && url.pathname.replace(/\/$/, "") === "/api";
	} catch {
		return false;
	}
};
var NeteaseProvider = class {
	source = "netease";
	baseUrl;
	cookie;
	level;
	requestJson;
	constructor(options) {
		this.baseUrl = options.baseUrl.replace(/\/$/, "");
		this.cookie = options.cookie ?? "";
		this.level = options.highQuality ? "lossless" : "exhigh";
		this.requestJson = options.fetchJson ?? fetchJson;
	}
	async search(keyword, page, pageSize) {
		try {
			return await this.searchUnsafe(keyword, page, pageSize);
		} catch (error) {
			throw providerError("网易云", error);
		}
	}
	async searchUnsafe(keyword, page, pageSize) {
		const offset = Math.max(0, page - 1) * pageSize;
		let nativeError;
		try {
			if (isOfficialNeteaseApiBase(this.baseUrl)) {
				const items = ((await this.requestJson(`${this.baseUrl}/cloudsearch/pc`, {
					method: "POST",
					body: new URLSearchParams({
						offset: String(offset),
						limit: String(pageSize),
						type: "1",
						s: keyword
					}).toString(),
					headers: {
						"Content-Type": "application/x-www-form-urlencoded",
						Referer: "https://music.163.com/",
						...this.cookie ? { Cookie: this.cookie } : {}
					}
				})).result?.songs ?? []).map((song) => this.toItem(song));
				if (items.length > 0) return items;
			} else {
				const url = `${this.baseUrl}/cloudsearch?keywords=${encodeURIComponent(keyword)}&limit=${pageSize}&offset=${offset}`;
				const items = ((await this.requestJson(url, this.cookie ? { headers: { Cookie: this.cookie } } : {})).result?.songs ?? []).map((song) => this.toItem(song));
				if (items.length > 0) return items;
			}
		} catch (error) {
			nativeError = error;
		}
		const aggregated = await aggregatorSearch("netease", keyword, page, pageSize, this.requestJson);
		if (aggregated.length > 0) return aggregated;
		if (nativeError) throw nativeError;
		return [];
	}
	async getPlayable(item) {
		const fallbackUrl = isOfficialNeteaseApiBase(this.baseUrl) ? `https://music.163.com/song/media/outer/url?id=${encodeURIComponent(item.id)}` : void 0;
		if (this.cookie.includes("MUSIC_U=")) try {
			const request = buildNeteaseHighQualityRequest(item.id, this.level);
			const playable = (await this.requestJson(request.url, {
				method: "POST",
				body: request.body,
				headers: {
					Cookie: this.cookie,
					"Content-Type": "application/x-www-form-urlencoded"
				}
			})).data?.[0];
			if (playable?.url) return {
				item,
				audioUrl: playable.url,
				quality: playable.level
			};
		} catch {}
		const raw = item.raw;
		if (raw?.aggregatorUrl) {
			const aggregatedUrl = await aggregatorAudioUrl(item, this.requestJson);
			if (aggregatedUrl && await isPlayableAudioUrl(aggregatedUrl)) return {
				item,
				audioUrl: aggregatedUrl
			};
		}
		const fee = Number(raw?.fee ?? 0);
		const canTrustFallback = !raw?.aggregator && fee === 0;
		const fallbackUsable = fallbackUrl && (canTrustFallback || await isPlayableAudioUrl(fallbackUrl));
		if (fallbackUrl && fallbackUsable) return {
			item,
			audioUrl: fallbackUrl
		};
		if (!raw?.aggregatorUrl) {
			const aggregatedUrl = await aggregatorAudioUrl(item, this.requestJson);
			if (aggregatedUrl && await isPlayableAudioUrl(aggregatedUrl)) return {
				item,
				audioUrl: aggregatedUrl
			};
		}
		if (fallbackUrl) {
			logger.warn(`[Hira-网易云] 直链校验未通过，仅平台卡片可用 曲目=${item.title} id=${item.id}`);
			return {
				item,
				audioUrl: fallbackUrl,
				cardOnly: true
			};
		}
		const url = `${this.baseUrl}/song/url/v1?id=${encodeURIComponent(item.id)}&level=${this.level}`;
		let data;
		try {
			data = await this.requestJson(url, this.cookie ? { headers: { Cookie: this.cookie } } : {});
		} catch (error) {
			throw providerError("网易云", error);
		}
		const playable = data.data?.[0];
		if (!playable?.url?.trim()) throw new Error(`网易云：未获取到《${item.title}》的可播放链接（可能需要会员或该歌曲已下架）`);
		return {
			item,
			audioUrl: requirePlayableUrl(playable.url),
			quality: playable.level
		};
	}
	async getLyrics(item) {
		try {
			const data = await this.requestJson(`${this.baseUrl}/lyric?id=${encodeURIComponent(item.id)}`);
			return [data.lrc?.lyric, data.tlyric?.lyric].filter((value) => Boolean(value?.trim()));
		} catch (error) {
			throw providerError("网易云", error);
		}
	}
	async checkCookie() {
		if (!this.cookie.trim()) return {
			ok: false,
			message: "未配置 Cookie"
		};
		return normalizeNeteaseCookieStatus(await this.requestJson("https://interface.music.163.com/api/nuser/account/get", { headers: { Cookie: this.cookie } }));
	}
	toItem(song) {
		const artists = song.artists ?? song.ar ?? [];
		const album = song.album ?? song.al;
		return {
			id: String(song.id),
			source: "netease",
			title: song.name,
			artists: artists.map((item) => item.name || "").filter(Boolean),
			album: album?.name,
			durationSeconds: normalizeDuration(song.duration ?? song.dt),
			coverUrl: album?.picUrl,
			pageUrl: `https://music.163.com/#/song?id=${song.id}`,
			raw: song
		};
	}
};
const buildNeteaseHighQualityRequest = (id, level = "exhigh") => ({
	url: "https://interface3.music.163.com/api/song/enhance/player/url/v1",
	body: new URLSearchParams({
		ids: `[${id}]`,
		level,
		encodeType: "mp3"
	}).toString()
});
const normalizeNeteaseCookieStatus = (payload) => {
	const data = payload && typeof payload === "object" ? payload : {};
	if (data.code === 200 && data.profile?.nickname) return {
		ok: true,
		message: data.profile.nickname,
		...data.account ? { vip: Number(data.account.vipType ?? 0) !== 0 } : {}
	};
	return {
		ok: false,
		message: "Cookie 失效或未登录"
	};
};
//#endregion
//#region src/music/providers/qq.ts
const musicuUrl = "https://u.y.qq.com/cgi-bin/musicu.fcg";
const profileUrl = "https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?format=json";
/** 旧版搜索接口：不需要登录态，musicu 桌面搜索未登录时返回 2001 空列表，用它兜底 */
const legacySearchUrl = "https://c.y.qq.com/soso/fcgi-bin/client_search_cp";
const playableCache = new TtlCache(10 * 6e4, 300);
const cookieCacheTag = (cookie) => {
	const trimmed = cookie.trim();
	if (!trimmed) return "anon";
	return crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 12);
};
const playableCacheKey = (item, cookieTag) => {
	const aggregator = item.raw?.aggregatorUrl;
	return `${item.id}:${aggregator ? "aggregator" : "native"}:${cookieTag}`;
};
const asRecord$1 = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
/** 搜索结果（桌面/旧版）、每日推荐、电台、收藏的歌曲结构统一映射. */
const normalizeQQTracks = (tracks) => {
	return (tracks ?? []).map((item) => {
		const mid = (item.mid || item.songmid || String(item.id ?? item.songid ?? "")).trim();
		const albumMid = item.album?.pmid || item.album?.mid || item.albummid || "";
		return {
			id: mid,
			source: "qq",
			title: item.name || item.songname || item.title || "未知歌曲",
			artists: (item.singer ?? []).map((singer) => singer.name || "").filter(Boolean),
			album: item.album?.name ?? item.albumname,
			durationSeconds: normalizeDuration(item.interval),
			coverUrl: albumMid ? `https://y.qq.com/music/photo_new/T002R300x300M000${albumMid}.jpg` : void 0,
			pageUrl: `https://y.qq.com/n/ryqq/songDetail/${mid}`,
			raw: item
		};
	}).filter((item) => item.id);
};
/** 旧搜索接口的返回结构：data.song.list[] */
const normalizeQQClientSearchResult = (payload) => {
	const song = asRecord$1(asRecord$1(asRecord$1(payload).data).song);
	return normalizeQQTracks(Array.isArray(song.list) ? song.list : []);
};
/** 官方桌面搜索的返回结构：req_1.data.body.song.list[] */
const normalizeQQSearchResult = (payload) => {
	const song = asRecord$1(asRecord$1(asRecord$1(asRecord$1(asRecord$1(payload).req_1).data).body).song);
	return normalizeQQTracks(Array.isArray(song.list) ? song.list : []);
};
const pickQQPlayableUrl = (payload) => {
	const data = asRecord$1(asRecord$1(asRecord$1(payload).req_0).data);
	const sip = Array.isArray(data.sip) ? String(data.sip[0] ?? "") : "";
	const purl = (Array.isArray(data.midurlinfo) ? data.midurlinfo : []).find((item) => item.purl)?.purl;
	if (!purl) return void 0;
	if (/^https?:\/\//i.test(purl)) return purl;
	return `${sip}${purl}`;
};
const decodeQQLyric = (value) => {
	if (!value) return void 0;
	return Buffer.from(value, "base64").toString("utf8");
};
const normalizeQQCookieStatus = (payload, vip) => {
	const data = asRecord$1(payload);
	const nick = data.data?.creator?.nick?.trim();
	if (data.code === 0 && nick) return {
		ok: true,
		message: nick,
		...vip === void 0 ? {} : { vip }
	};
	return {
		ok: false,
		message: "Cookie 失效或未登录"
	};
};
const qqCookieValue = (cookie, keys) => {
	for (const part of cookie.split(";")) {
		const [key, ...rest] = part.split("=");
		if (keys.includes(key.trim().toLowerCase())) return rest.join("=").trim();
	}
};
/** QQ 音乐个性化接口需要 uin; 微信登录的 Cookie 只有 wxuin. */
const parseQQCookieUin = (cookie) => qqCookieValue(cookie, ["uin", "wxuin"]);
const qqCookieMusicKey = (cookie) => qqCookieValue(cookie, ["qm_keyst", "qqmusic_key"]);
const buildQQSearchBody = (keyword, page, pageSize) => ({ req_1: {
	method: "DoSearchForQQMusicDesktop",
	module: "music.search.SearchCgiService",
	param: {
		query: keyword,
		page_num: page,
		num_per_page: pageSize,
		search_type: 0
	}
} });
/** 云崽的音质阶梯: 320mp3 > 192ogg > 128mp3 > 96aac, 请求时按可用档位一次全带上. */
const qqQualityTiers = [
	[
		"size_320mp3",
		"M800",
		"mp3"
	],
	[
		"size_192ogg",
		"O600",
		"ogg"
	],
	[
		"size_128mp3",
		"M500",
		"mp3"
	],
	[
		"size_96aac",
		"C400",
		"m4a"
	]
];
/**
* 文件名必须用 file.media_mid(部分歌曲与 songmid 不同), 否则 vkey 返回空 purl.
* 档位信息缺失时(例如只有搜索结果 mid)退回 320mp3 单档.
*/
const buildQQVkeyFilenames = (songmid, file) => {
	const mediaMid = file?.media_mid?.trim() || songmid;
	const filenames = qqQualityTiers.filter(([sizeKey]) => Number(file?.[sizeKey] ?? 0) > 0).map(([, prefix, ext]) => `${prefix}${mediaMid}.${ext}`);
	return filenames.length > 0 ? filenames : [`M800${mediaMid}.mp3`];
};
const buildQQVkeyBody = (songmid, file) => {
	const filenames = buildQQVkeyFilenames(songmid, file);
	return { req_0: {
		module: "vkey.GetVkeyServer",
		method: "CgiGetVkey",
		param: {
			guid: "10000",
			songmid: filenames.map(() => songmid),
			songtype: filenames.map(() => 0),
			uin: "0",
			loginflag: 1,
			platform: "20",
			filename: filenames
		}
	} };
};
const qqSongmidPattern = /^[0-9A-Za-z]{14}$/;
const qqShareSalt = "q;z(&l~sdf2!nK";
const buildLegacyQQShareMusicUrl = (songmid, uin = "0") => {
	if (!qqSongmidPattern.test(songmid)) return void 0;
	return `http://c6.y.qq.com/rsc/fcgi-bin/fcg_pyq_play.fcg?songid=&songmid=${songmid}&songtype=1&fromtag=50&uin=${uin}&code=${crypto.createHash("md5").update(`${songmid}${qqShareSalt}`).digest("hex").slice(0, 5).toUpperCase()}`;
};
var QQProvider = class {
	source = "qq";
	tempApi;
	cookie;
	cookieTag;
	requestJson;
	constructor(options) {
		this.tempApi = options.tempApi ?? "";
		this.cookie = options.cookie ?? "";
		this.cookieTag = cookieCacheTag(this.cookie);
		this.requestJson = options.fetchJson ?? fetchJson;
	}
	qqHeaders(includeJson = false) {
		return {
			...includeJson ? { "Content-Type": "application/json" } : {},
			Referer: "https://y.qq.com/",
			...this.cookie ? { Cookie: this.cookie } : {}
		};
	}
	postMusicu(payload) {
		return this.requestJson(musicuUrl, {
			method: "POST",
			headers: this.qqHeaders(true),
			body: JSON.stringify(payload)
		});
	}
	/** 官方桌面搜索：未登录态下可能返回 code 2001 空列表 */
	async searchOfficial(keyword, page, pageSize) {
		try {
			return normalizeQQSearchResult(await this.postMusicu(buildQQSearchBody(keyword, page, pageSize)));
		} catch {
			return [];
		}
	}
	/** 旧搜索接口：不需要登录态，官方接口拿不到结果时兜底 */
	async searchLegacy(keyword, page, pageSize) {
		try {
			const url = `${legacySearchUrl}?w=${encodeURIComponent(keyword)}&format=json&n=${pageSize}&p=${page}&cr=1&g_tk=5381`;
			return normalizeQQClientSearchResult(await this.requestJson(url, { headers: this.qqHeaders() }));
		} catch {
			return [];
		}
	}
	async search(keyword, page, pageSize) {
		const [official, legacy] = await Promise.all([this.searchOfficial(keyword, page, pageSize), this.searchLegacy(keyword, page, pageSize)]);
		if (official.length > 0) return official;
		if (legacy.length > 0) return legacy;
		const aggregated = await aggregatorSearch("qq", keyword, page, pageSize, this.requestJson);
		if (aggregated.length > 0) return aggregated;
		throw new Error("QQ音乐搜索暂时不可用，可以试试「#网易点歌 歌名」或稍后再试");
	}
	async resolvePlayable(item) {
		const track = item.raw;
		try {
			const audioUrl = pickQQPlayableUrl(await this.postMusicu(buildQQVkeyBody(item.id, track?.file)));
			if (audioUrl) return {
				playable: {
					item,
					audioUrl
				},
				cacheable: true
			};
		} catch {}
		const aggregatedUrl = await aggregatorAudioUrl(item, this.requestJson);
		if (aggregatedUrl) return {
			playable: {
				item,
				audioUrl: aggregatedUrl
			},
			cacheable: true
		};
		const legacyUrl = buildLegacyQQShareMusicUrl(item.id);
		if (legacyUrl) return {
			playable: {
				item,
				audioUrl: legacyUrl
			},
			cacheable: false
		};
		if (!this.tempApi) throw new Error(`QQ音乐：未获取到《${item.title}》的可播放链接（可能需要配置 Cookie 或该歌曲需付费）`);
		const url = this.tempApi.replace("{keyword}", encodeURIComponent(item.title)).replace("{index}", "1");
		const data = await this.requestJson(url);
		return {
			playable: {
				item,
				audioUrl: requirePlayableUrl(data.music_url || data.url || data.data?.music_url || data.data?.url)
			},
			cacheable: true
		};
	}
	async getPlayable(item) {
		const key = playableCacheKey(item, this.cookieTag);
		const cached = playableCache.get(key);
		if (cached) return {
			item,
			audioUrl: cached
		};
		const { playable, cacheable } = await this.resolvePlayable(item);
		if (cacheable) playableCache.set(key, playable.audioUrl);
		return playable;
	}
	async getLyrics(item) {
		try {
			const url = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(item.id)}&format=json&nobase64=0`;
			const data = await this.requestJson(url, { headers: this.qqHeaders() });
			return [decodeQQLyric(data.lyric), decodeQQLyric(data.trans)].filter((value) => Boolean(value?.trim()));
		} catch (error) {
			throw providerError("QQ音乐", error);
		}
	}
	async checkCookie() {
		if (!this.cookie.trim()) return {
			ok: false,
			message: "未配置 Cookie"
		};
		const data = await this.requestJson(profileUrl, { headers: this.qqHeaders() });
		const uin = parseQQCookieUin(this.cookie);
		return normalizeQQCookieStatus(data, uin ? await this.isVip(uin) : void 0);
	}
	/** QQ 音乐 VIP 判定, 失败按非 VIP 处理(状态回显不应因 VIP 查询失败而报错). */
	async isVip(uin) {
		try {
			const data = await this.postMusicu({
				comm: {
					cv: 4747474,
					ct: 24,
					format: "json",
					inCharset: "utf-8",
					outCharset: "utf-8",
					notice: 0,
					platform: "yqq.json",
					needNewCode: 1,
					uin: 0,
					g_tk_new_20200303: 5381,
					g_tk: 5381
				},
				req_0: {
					module: "userInfo.VipQueryServer",
					method: "SRFVipQuery_V2",
					param: { uin_list: [uin] }
				}
			});
			if (String(data.req_0?.code ?? "0") !== "0") return false;
			const info = data.req_0?.data?.infoMap?.[uin];
			if (!info) return false;
			return [
				info.iVipFlag,
				info.iSuperVip,
				info.iNewVip,
				info.iNewSuperVip
			].some((flag) => flag === 1);
		} catch {
			return false;
		}
	}
	requirePersonalizedCookie(action) {
		if (!this.cookie.trim()) throw new Error(`QQ音乐：${action}需要先配置 Cookie（发送 #提交音乐ck 粘贴 QQ 音乐 Cookie）`);
		const uin = parseQQCookieUin(this.cookie);
		if (!uin) throw new Error(`QQ音乐：${action}的 Cookie 缺少 uin/wxuin，请重新获取完整 Cookie`);
		return uin;
	}
	requestMusicu(req, uin) {
		return this.postMusicu({
			comm: {
				g_tk: 5381,
				uin,
				format: "json",
				ct: 20,
				cv: 1803,
				platform: "wk_v17",
				guid: crypto.createHash("md5").update(String(Date.now())).digest("hex"),
				tmeLoginType: 2,
				psrf_qqunionid: "",
				authst: qqCookieMusicKey(this.cookie) ?? ""
			},
			...req
		});
	}
	/** 云崽 dirid: 201=我喜欢, 202=每日推荐. */
	async getDissTracks(dirid, page, pageSize) {
		const uin = this.requirePersonalizedCookie(dirid === 202 ? "每日推荐" : "我的收藏");
		const data = await this.requestMusicu({ req_0: {
			module: "srf_diss_info.DissInfoServer",
			method: "CgiGetDiss",
			param: {
				disstid: 0,
				dirid,
				onlysonglist: 0,
				song_begin: (Math.max(page, 1) - 1) * pageSize,
				song_num: pageSize,
				userinfo: 1,
				pic_dpi: 800,
				orderlist: 1
			}
		} }, uin);
		if (String(data.req_0?.code ?? "0") !== "0") throw new Error(`QQ音乐：${dirid === 202 ? "每日推荐" : "收藏"}获取失败（登录态可能已失效）`);
		return normalizeQQTracks(data.req_0?.data?.songlist);
	}
	async getPersonalized(kind, options) {
		const page = options?.page ?? 1;
		const pageSize = options?.pageSize ?? 20;
		if (kind === "favorites") return this.getDissTracks(201, page, pageSize);
		if (kind === "dailyRecommend") return this.getDissTracks(202, page, pageSize);
		if (kind === "radio") {
			const uin = this.requirePersonalizedCookie("个性电台");
			const data = await this.requestMusicu({ req_0: {
				method: "get_radio_track",
				module: "pc_track_radio_svr",
				param: {
					id: 99,
					num: pageSize
				}
			} }, uin);
			if (String(data.req_0?.code ?? "0") !== "0") throw new Error("QQ音乐：个性电台获取失败（登录态可能已失效）");
			return normalizeQQTracks(data.req_0?.data?.tracks);
		}
		const uin = this.requirePersonalizedCookie("随机推荐");
		const feed = await this.requestMusicu({ req_0: {
			module: "recommend.RecommendFeedServer",
			method: "get_recommend_feed",
			param: {
				direction: 1,
				page: 1,
				v_cache: [],
				v_uniq: [],
				s_num: 0
			}
		} }, uin);
		if (String(feed.req_0?.code ?? "0") !== "0") throw new Error("QQ音乐：获取推荐歌曲失败，请重试");
		const ids = [];
		for (const shelf of feed.req_0?.data?.v_shelf ?? []) {
			if (shelf.style !== 1) continue;
			for (const niche of shelf.v_niche ?? []) for (const card of niche.v_card ?? []) if (card.id !== void 0 && ids.length < pageSize) ids.push(String(card.id));
		}
		if (ids.length === 0) throw new Error("QQ音乐：获取推荐歌曲失败，请重试");
		const tracks = normalizeQQTracks((await this.requestMusicu({ req_0: {
			module: "track_info.UniformRuleCtrlServer",
			method: "GetTrackInfo",
			param: {
				ids: ids.map(Number),
				types: ids.map(() => 200)
			}
		} }, uin)).req_0?.data?.tracks);
		if (tracks.length === 0) throw new Error("QQ音乐：获取推荐歌曲失败，请重试");
		return [tracks[Math.floor(Math.random() * tracks.length)]];
	}
};
//#endregion
//#region src/music/providers/index.ts
let cachedFingerprint = "";
let cachedProviders;
const createMusicProviders = () => {
	const music = Config.music;
	const fingerprint = JSON.stringify({
		neteaseBaseUrl: music.api?.neteaseBaseUrl,
		qqTempApi: music.api?.qqTempApi,
		highQuality: music.highQuality,
		cookies: music.cookies,
		bilibili: music.bilibili
	});
	if (cachedProviders && cachedFingerprint === fingerprint) return cachedProviders;
	const providers = /* @__PURE__ */ new Map();
	providers.set("netease", new NeteaseProvider({
		baseUrl: music.api.neteaseBaseUrl,
		cookie: music.cookies.netease,
		highQuality: music.highQuality
	}));
	providers.set("qq", new QQProvider({
		tempApi: music.api.qqTempApi,
		cookie: music.cookies.qq
	}));
	providers.set("kuwo", new KuwoProvider());
	providers.set("kugou", new KugouProvider());
	providers.set("bilibili", new BilibiliMusicProvider({
		cookie: music.cookies.bilibili,
		appKey: music.bilibili.appKey,
		appSecret: music.bilibili.appSecret
	}));
	cachedFingerprint = fingerprint;
	cachedProviders = providers;
	return providers;
};
//#endregion
//#region src/music/quotedCard.ts
const asRecord = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : void 0;
/**
* 解析 json 段的音乐卡片. 云崽只看 `view === 'music'` 的 `meta.music`.
* 这里接受 data 为字符串或对象, 并容忍跳转链接缺失.
*/
const extractQuotedMusicCard = (elements) => {
	if (!Array.isArray(elements)) return void 0;
	for (const el of elements) {
		const record = asRecord(el);
		if (record?.type !== "json") continue;
		const raw = record.data;
		let payload = raw;
		if (typeof raw === "string") try {
			payload = JSON.parse(raw);
		} catch {
			continue;
		}
		const card = asRecord(payload);
		const music = asRecord(asRecord(card?.meta)?.music);
		const musicUrl = typeof music?.musicUrl === "string" ? music.musicUrl : "";
		if (card?.view !== "music" || !musicUrl.trim()) continue;
		return {
			title: typeof music?.title === "string" && music.title.trim() ? music.title : "未知歌曲",
			desc: typeof music?.desc === "string" ? music.desc : "",
			musicUrl,
			...typeof music?.jumpUrl === "string" && music.jumpUrl ? { jumpUrl: music.jumpUrl } : {}
		};
	}
};
//#endregion
//#region src/music/session.ts
/** 内存中最多保留的会话数，超出后按 expiresAt 最旧淘汰，避免只增不减 */
const defaultMaxSessions = 500;
var MusicSessionStore = class {
	getTtlMs;
	now;
	maxSessions;
	onExpire;
	sessions = /* @__PURE__ */ new Map();
	nextToken = 1;
	constructor(options) {
		this.getTtlMs = options.getTtlMs ?? (() => options.ttlMs ?? 0);
		this.now = options.now ?? Date.now;
		this.maxSessions = Math.max(1, options.maxSessions ?? defaultMaxSessions);
		this.onExpire = options.onExpire;
	}
	/** 当前保留的会话数量，主要供容量/清扫观测 */
	get size() {
		return this.sessions.size;
	}
	set(key, items, meta) {
		const existing = this.sessions.get(key);
		if (existing) this.expire(key, existing);
		const token = this.nextToken++;
		this.sessions.set(key, {
			token,
			items: [...items],
			meta,
			expiresAt: this.now() + Math.max(0, this.getTtlMs()),
			listMessages: []
		});
		this.evictOverflow();
		return token;
	}
	/**
	* 追加下一页并续期 TTL,返回新页的全局起始序号.
	* 会话缺失或已过期时返回 undefined.
	*/
	appendPage(key, items, page) {
		const session = this.takeIfAlive(key);
		if (!session) return void 0;
		const startIndex = session.items.length + 1;
		session.items.push(...items);
		session.meta = {
			...session.meta,
			page
		};
		session.expiresAt = this.now() + Math.max(0, this.getTtlMs());
		return {
			startIndex,
			items,
			token: session.token
		};
	}
	get(key) {
		return this.takeIfAlive(key);
	}
	/** 按全局序号(1-based，跨页连续)取歌,越界返回 undefined */
	select(key, oneBasedIndex) {
		const session = this.takeIfAlive(key);
		if (!session || oneBasedIndex < 1) return void 0;
		const item = session.items[oneBasedIndex - 1];
		if (!item) return void 0;
		session.lastSelected = item;
		return item;
	}
	getLastSelected(key) {
		return this.takeIfAlive(key)?.lastSelected;
	}
	/**
	* 记住一首单曲（贴 B站链接直接播放等场景），让后续 #语音 / #下载音乐 能取到。
	* 已有会话只替换曲目并续期，避免顺手清掉待撤回的列表消息。
	*/
	remember(key, item) {
		if (!this.takeIfAlive(key)) this.set(key, [item], {
			keyword: "",
			source: item.source,
			page: 1
		});
		const session = this.sessions.get(key);
		if (!session) return;
		session.items = [item];
		session.lastSelected = item;
		session.expiresAt = this.now() + Math.max(0, this.getTtlMs());
	}
	/** 记录刚发出的列表消息,用于换歌/过期时整批撤回(翻页会保留旧页的 id) */
	addListMessage(key, target, expectedToken) {
		const session = this.takeIfAlive(key);
		if (!session) return false;
		if (expectedToken !== void 0 && session.token !== expectedToken) return false;
		if (session.listMessages.some((item) => item.messageId === target.messageId)) return true;
		session.listMessages.push(target);
		return true;
	}
	/** 取出本会话所有待撤回的列表消息并清空(每条只撤一次) */
	takeListMessages(key) {
		const session = this.takeIfAlive(key);
		if (!session || session.listMessages.length === 0) return [];
		const targets = session.listMessages;
		session.listMessages = [];
		return targets;
	}
	/**
	* 主动清理所有已过期会话并返回清理条数.
	* 由定时器调用:否则过期会话只有在用户再次交互时才会被发现,
	* 列表卡片不会按时撤回,Map 也会随用户数无限增长.
	*/
	sweep() {
		let removed = 0;
		for (const [key, session] of this.sessions) {
			if (session.expiresAt > this.now()) continue;
			this.expire(key, session);
			removed += 1;
		}
		return removed;
	}
	takeIfAlive(key) {
		const session = this.sessions.get(key);
		if (!session) return void 0;
		if (session.expiresAt <= this.now()) {
			this.expire(key, session);
			return;
		}
		return session;
	}
	/**
	* 删除会话,列表消息可定位时触发一次过期回调.
	* takeIfAlive、sweep、evictOverflow 与覆写共用,保证所有淘汰路径的撤回语义一致.
	*/
	expire(key, session) {
		this.sessions.delete(key);
		if (session.listMessages.length === 0) return;
		const targets = session.listMessages;
		session.listMessages = [];
		try {
			this.onExpire?.(targets);
		} catch {}
	}
	evictOverflow() {
		if (this.sessions.size <= this.maxSessions) return;
		this.sweep();
		if (this.sessions.size <= this.maxSessions) return;
		const overflow = this.sessions.size - this.maxSessions;
		const oldest = [...this.sessions.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt).slice(0, overflow);
		for (const [key, session] of oldest) this.expire(key, session);
	}
};
//#endregion
//#region src/music/silk.ts
/**
* 把下载好的音频转成 QQ 语音端原生的 SILK.
* 已是 SILK 的文件直接落盘, 避免重复编码; 其它非 WAV 输入无法编码, 交给调用方降级.
* @returns 写出的 SILK 文件路径
*/
const encodeSilkFile = async (inputPath, outputPath) => {
	const input = await fs$1.readFile(inputPath);
	if (isSilk(input)) {
		await fs$1.writeFile(outputPath, input);
		return outputPath;
	}
	if (!isWav(input)) throw new Error("silk 编码需要 WAV 输入");
	const { sampleRate } = getWavFileInfo(input).fmt;
	const result = await encode(input, sampleRate);
	await fs$1.writeFile(outputPath, result.data);
	return outputPath;
};
//#endregion
//#region src/music/voice.ts
const buildVoiceTempPaths = (root = getTempRoot()) => {
	const dir = ensureTempDir(root, "music-voice");
	const base = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;
	return {
		source: path.join(dir, `${base()}.audio`),
		wav: path.join(dir, `${base()}.wav`),
		silk: path.join(dir, `${base()}.silk`),
		/**
		* silk 不可用时的兜底产物，用 mp3 而不是 opus/ogg：
		* Yogurt（Milky 协议端）的解码器只认 mp3，opus 会 no decoder found。
		*/
		output: path.join(dir, `${base()}.mp3`)
	};
};
/** 语音展示标签, 占位文案与日志共用: `[歌名-歌手]`. */
const voiceFileLabel = (playable) => `[${playable.item.title}-${formatArtists(playable.item.artists)}]`;
/** 上传前占位文案: `开始上传[歌名-歌手]…`. */
const voiceUploadPlaceholder = (playable) => `开始上传${voiceFileLabel(playable)}…`;
/** 高清语音发送后的 PCQQ 兼容提示, 需引用发出. */
const pcqqVoiceWarning = (playable) => `${voiceFileLabel(playable)} 高清语音已发送, PCQQ 可能无法播放, 请用手机 QQ 收听.`;
/**
* 普通语音: 下载 → WAV(24k 单声道) → SILK.
* SILK 是 QQ 语音端原生格式, 发送后是真语音条(等价云崽 uploadRecord 的转码路径).
* silk-wasm 不可用时退回 mp3，保证至少能发出语音.
*/
const transcodePlayableToVoice = async (playable, options = {}) => {
	const paths = buildVoiceTempPaths();
	try {
		await downloadFile({
			url: playable.audioUrl,
			output: paths.source,
			maxBytes: Config.runtime.maxAudioFileSizeBytes,
			validatePublic: playable.validatePublic,
			rejectTextResponse: true
		});
		try {
			await runFfmpeg({
				input: paths.source,
				output: paths.wav,
				format: "wav"
			});
			return await encodeSilkFile(paths.wav, paths.silk);
		} catch (silkError) {
			logger.warn(`[Hira-语音] SILK 编码失败，降级 mp3：${silkError instanceof Error ? silkError.message : String(silkError)}`);
			await runFfmpeg({
				input: paths.source,
				output: paths.output,
				format: "voice",
				highQuality: options.highQuality
			});
			return paths.output;
		}
	} catch (error) {
		for (const file of [
			paths.wav,
			paths.silk,
			paths.output
		]) fs.rmSync(file, { force: true });
		throw error;
	} finally {
		fs.rmSync(paths.source, { force: true });
		fs.rmSync(paths.wav, { force: true });
	}
};
/**
* 解析语音上行文件.
* - 高清 (`highQuality`): 返回 `undefined`, 由 `replyVoiceFileOrAudio` 直传原音质直链
*   (等价云崽 uploadRecord 的 `transcoding=false`); 直传失败由调用方降级到 SILK.
* - 普通语音: 转成 SILK 真语音条.
*
* 不变量: 高清才允许直传原音质; 普通语音必须转码成语音端原生格式.
* 失败时抛给调用方走直链兜底.
*/
const resolveVoiceFile = async (playable, options) => {
	if (options?.highQuality) return void 0;
	return transcodePlayableToVoice(playable, options);
};
//#endregion
//#region src/music/controller.ts
/** 撤回一条列表消息,失败静默(过期/无权限/已被撤都属正常). */
const recallListMessage = async (target) => {
	try {
		await karin.getBot(target.selfId)?.recallMsg(target.contact, target.messageId);
	} catch {}
};
/** 换歌/超时时整批撤回历史列表图,避免聊天区残留旧页码. */
const recallListMessages = async (targets) => {
	for (const target of targets) await recallListMessage(target);
};
const store = new MusicSessionStore({
	getTtlMs: () => Config.music.sessionTtlSeconds * 1e3,
	onExpire: (targets) => {
		recallListMessages(targets);
	}
});
/**
* 启动会话清理定时器并返回它(便于测试或热重载时清除).
* unref 让定时器不阻止进程退出,否则插件卸载后进程仍会因它驻留.
*/
const startSessionSweeper = (targetStore, intervalMs = 6e4) => {
	const timer = setInterval(() => {
		targetStore.sweep();
	}, intervalMs);
	timer.unref?.();
	return timer;
};
startSessionSweeper(store);
/** B站短链（b23.tv/bili2233.cn）和带追踪参数的链接先还原成含 BV 号的落地页。 */
const expandBilibiliLink = async (url) => {
	if (extractBvFromText(url)) return url;
	try {
		return await resolveRedirectUrl(url);
	} catch {
		return url;
	}
};
/** 会话按人隔离:群聊 group_群_用户_bot,私聊 friend_用户_bot,保留 selfId 区分多 Bot. */
const sessionKey = (e) => {
	return `${e.isGroup ? `group_${e.contact.peer}` : "friend"}_${e.userId || e.contact.peer}_${e.selfId}`;
};
const PERSONALIZED_LABELS = {
	dailyRecommend: "每日推荐",
	radio: "个性电台",
	favorites: "我的收藏",
	random: "随机推荐"
};
const getProvider = (source) => {
	const provider = createMusicProviders().get(source);
	if (!provider) throw new Error(`未启用音乐源：${MUSIC_SOURCE_LABELS[source]}`);
	return provider;
};
const selectItem = (e, index) => {
	const key = sessionKey(e);
	if (index) return store.select(key, index);
	return store.getLastSelected(key) ?? store.select(key, 1);
};
const musicUsage = [
	"------点歌说明------",
	"格式：#点歌 歌名 / #多选点歌 歌名",
	"支持：QQ音乐、网易云、酷我、酷狗、哔哩哔哩",
	"示例：#QQ点歌 晴天、#多选网易点歌 青花",
	"QQ 个性化：#每日推荐、#个性电台、#我的收藏、#来首歌"
].join("\n");
/** 去掉 LRC 时间轴, 只留可读歌词(云崽转发正文). */
const stripLyricsTimeline = (lyrics) => lyrics.split(/\r?\n/).map((line) => line.match(/^\[.*\](.*)$/)?.[1] ?? line).map((line) => line.trim()).filter(Boolean).join("\n");
const lyricsForwardNodes = (e, item, blocks) => {
	const identity = resolveEventForwardIdentity(e, "音乐");
	const header = `${item.title}-${formatArtists(item.artists)}`;
	const nodes = [];
	for (const block of blocks) {
		const plain = stripLyricsTimeline(block);
		if (plain && plain !== block.trim()) nodes.push(...common.makeForward([segment.text(`---${header}---\n${plain}`)], identity.id, identity.name));
		nodes.push(...common.makeForward([segment.text(`---${header}---\n${block}`)], identity.id, identity.name));
	}
	return nodes;
};
/**
* 歌词转发: 完整歌词 + 去掉时间轴的正文(网易云带翻译)各占一层, 不截断.
* 适配器不支持转发时回纯文本, 仍然不截断.
*/
const replyLyrics = async (e, item, blocks) => {
	const nodes = lyricsForwardNodes(e, item, blocks);
	if (canSendResolverForward(e)) try {
		await e.bot.sendForwardMsg(e.contact, nodes, {
			source: "音乐歌词",
			summary: `${item.title} 歌词`,
			prompt: `${item.title} 歌词`,
			news: [{ text: "点击查看完整歌词" }]
		});
		return;
	} catch (error) {
		logger.warn(`[Hira-点歌] 歌词合并转发失败，退回纯文本：${error instanceof Error ? error.message : String(error)}`);
	}
	await replyPlainText(e, blocks.map((block) => `---${item.title}-${formatArtists(item.artists)}---\n${block}`).join("\n\n"));
};
const playableOfCard = (card) => ({
	item: {
		id: card.musicUrl,
		source: "qq",
		title: card.title,
		artists: card.desc ? [card.desc] : [],
		pageUrl: card.jumpUrl || card.musicUrl
	},
	audioUrl: card.musicUrl,
	validatePublic: true
});
const readQuotedMusicCard = async (e) => {
	const replyId = findQuotedMessageId(e.elements);
	if (!replyId) return void 0;
	try {
		return extractQuotedMusicCard(readMessageElements(await e.bot.getMsg(e.contact, replyId)));
	} catch {
		return;
	}
};
const safeRemoveFile = (file) => {
	if (!file || /^(?:https?:\/\/|base64:|file:\/\/)/i.test(file)) return;
	try {
		fs.rmSync(file, { force: true });
	} catch {}
};
/**
* 发送语音: 普通=真语音条(SILK), 高清=原音质直传, 直传失败降级 SILK.
* 高清直传成功才提示 PCQQ 兼容性.
*/
const sendPlayableVoice = async (e, playable, highQuality = false) => {
	if (playable.cardOnly) {
		await replyText(e, `《${playable.item.title}》暂无可用音频直链（可能需要会员或受版权限制），暂不支持发送语音`);
		return;
	}
	try {
		await replyPlainText(e, voiceUploadPlaceholder(playable), { recallMsg: 30 });
	} catch {}
	if (highQuality && !playable.validatePublic) {
		let directMessageId;
		try {
			directMessageId = (await e.reply(segment.record(playable.audioUrl)))?.messageId;
		} catch (error) {
			logger.warn(`[Hira-语音] 高清直传失败，降级 SILK 转码：${error instanceof Error ? error.message : String(error)}`);
			directMessageId = void 0;
		}
		if (directMessageId) {
			try {
				await e.reply([segment.reply(directMessageId), segment.text(pcqqVoiceWarning(playable))]);
			} catch {
				await replyPlainText(e, pcqqVoiceWarning(playable));
			}
			return;
		}
	}
	let voiceFile;
	try {
		voiceFile = await resolveVoiceFile(playable);
	} catch (error) {
		logger.warn(`[Hira-语音] 音频转码失败，改用直链兜底：${error instanceof Error ? error.message : String(error)}`);
		voiceFile = void 0;
	}
	try {
		await replyVoiceFileOrAudio(e, playable, voiceFile);
	} finally {
		safeRemoveFile(voiceFile);
	}
};
const musicFileExtension = (url) => {
	try {
		const ext = path.extname(new URL(url).pathname).replace(/^\./, "");
		return /^[a-zA-Z0-9]{2,5}$/.test(ext) ? ext : "mp3";
	} catch {
		return "mp3";
	}
};
const windowsReservedFilename = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const truncateUtf8Bytes = (text, maxBytes) => {
	let bytes = 0;
	let result = "";
	for (const char of text) {
		const size = Buffer.byteLength(char, "utf8");
		if (bytes + size > maxBytes) break;
		bytes += size;
		result += char;
	}
	return result;
};
const sanitizeDownloadFilename = (title, artists, ext) => {
	const artistText = formatArtists(artists).trim();
	let safeStem = truncateUtf8Bytes((artistText ? `${title}-${artistText}` : title).replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, "_").trim() || "music", 180).replace(/[. ]+$/g, "").trim();
	if (!safeStem || safeStem === "." || safeStem === ".." || windowsReservedFilename.test(safeStem)) safeStem = "music";
	return `${safeStem}.${ext}`;
};
/** 引用卡片下载音乐: 先校验公网地址并限制体积，落盘后用 uploadFile 发群文件并清理临时文件。 */
const downloadPlayableAudio = async (e, playable) => {
	if (playable.cardOnly) throw new Error(`《${playable.item.title}》暂无可用音频直链（可能需要会员或受版权限制），暂不支持下载`);
	await validatePublicUrl(playable.audioUrl);
	const ext = musicFileExtension(playable.audioUrl);
	const filename = sanitizeDownloadFilename(playable.item.title, playable.item.artists, ext);
	if (!(["group", "friend"].includes(e.contact.scene) && typeof e.bot.uploadFile === "function")) {
		await replyPlainText(e, `${filename}\n${playable.audioUrl}`);
		return;
	}
	const output = createTempFilePath("music-download", ext);
	try {
		await downloadFile({
			url: playable.audioUrl,
			output,
			maxBytes: Config.runtime.maxAudioFileSizeBytes,
			validatePublic: true,
			rejectTextResponse: true
		});
		await e.bot.uploadFile(e.contact, output, filename);
	} finally {
		fs.rmSync(output, { force: true });
	}
};
const replyNoSongs = async (e, personalized = false) => {
	await replyText(e, personalized ? "获取推荐歌曲失败，请重试！" : "没有找到歌曲！");
};
const sendAndTrackList = async (e, key, token, items, page, options) => {
	const listMessageId = await replyMusicList(e, items, page, options);
	if (!listMessageId) return;
	const target = {
		contact: e.contact,
		selfId: e.selfId,
		messageId: listMessageId
	};
	if (!store.addListMessage(key, target, token)) recallListMessage(target);
};
const handleSearchCommand = async (e, command) => {
	if (!command.keyword) {
		await replyPlainText(e, musicUsage);
		return true;
	}
	const musicConfig = Config.music;
	const source = command.source ?? musicConfig.defaultSource;
	const page = 1;
	const provider = getProvider(source);
	const items = await provider.search(command.keyword, page, musicConfig.pageSize);
	if (items.length === 0) {
		await replyNoSongs(e);
		return true;
	}
	const key = sessionKey(e);
	await recallListMessages(store.takeListMessages(key));
	const token = store.set(key, items, {
		keyword: command.keyword,
		source,
		page
	});
	if (command.listMode || musicConfig.listModeDefault) {
		await sendAndTrackList(e, key, token, items, page, {
			startIndex: 1,
			keyword: command.keyword,
			source,
			ttlSeconds: musicConfig.sessionTtlSeconds
		});
		return true;
	}
	const first = store.select(key, 1);
	if (!first) {
		await replyNoSongs(e);
		return true;
	}
	await replyMusicPlayable(e, await provider.getPlayable(first));
	return true;
};
const handleSelectCommand = async (e, command, next) => {
	const key = sessionKey(e);
	const session = store.get(key);
	if (shouldDeferSelection(e.msg, Boolean(session))) return next?.();
	if (!session) {
		await replyText(e, "当前没有可选择的点歌列表，先发送 #点歌 歌名");
		return true;
	}
	const item = selectItem(e, command.index);
	if (!item) return next?.();
	await replyMusicPlayable(e, await getProvider(item.source).getPlayable(item));
	return true;
};
const handleNextPageCommand = async (e) => {
	const key = sessionKey(e);
	const session = store.get(key);
	if (!session) {
		await replyText(e, "当前没有点歌列表，先发送 #点歌 歌名");
		return true;
	}
	const musicConfig = Config.music;
	const page = session.meta.page + 1;
	const personalizedKind = session.meta.personalizedKind;
	const provider = getProvider(session.meta.source);
	const items = personalizedKind && typeof provider.getPersonalized === "function" ? await provider.getPersonalized(personalizedKind, {
		page,
		pageSize: personalizedKind === "dailyRecommend" ? 30 : musicConfig.pageSize
	}) : await provider.search(session.meta.keyword, page, musicConfig.pageSize);
	if (items.length === 0) {
		await replyNoSongs(e);
		return true;
	}
	const appended = store.appendPage(key, items, page);
	if (!appended) {
		await replyText(e, "当前点歌列表已过期，请重新发送 #点歌 歌名");
		return true;
	}
	await sendAndTrackList(e, key, appended.token, items, page, {
		startIndex: appended.startIndex,
		keyword: session.meta.keyword,
		source: session.meta.source,
		ttlSeconds: musicConfig.sessionTtlSeconds
	});
	return true;
};
const handleLyricsCommand = async (e, command) => {
	const item = selectItem(e, command.index);
	if (!item) {
		await replyText(e, "当前没有可查询歌词的歌曲");
		return true;
	}
	const lyrics = await getProvider(item.source).getLyrics?.(item);
	const blocks = (Array.isArray(lyrics) ? lyrics : [lyrics]).filter((value) => Boolean(value?.trim()));
	if (blocks.length === 0) {
		await replyText(e, "当前音乐源暂未返回歌词");
		return true;
	}
	await replyLyrics(e, item, blocks);
	return true;
};
const handleVoiceOrDownloadCommand = async (e, command) => {
	const musicConfig = Config.music;
	if (command.type === "voice" && !musicConfig.voiceEnabled) {
		await replyText(e, "语音点歌当前未开启");
		return true;
	}
	const card = await readQuotedMusicCard(e);
	if (card) {
		await validatePublicUrl(card.musicUrl);
		const playable = playableOfCard(card);
		if (command.type === "download") await downloadPlayableAudio(e, playable);
		else await sendPlayableVoice(e, playable, Boolean(command.highQuality || musicConfig.highQuality));
		return true;
	}
	if (command.type === "download") {
		const item = selectItem(e, command.index);
		if (!item) {
			await replyText(e, "请先点歌或 哔哩播放<链接>，再发 #下载音乐");
			return true;
		}
		await downloadPlayableAudio(e, await getProvider(item.source).getPlayable(item));
		return true;
	}
	const item = selectItem(e, command.index);
	if (!item) {
		await replyText(e, "当前没有可发送语音的歌曲");
		return true;
	}
	await sendPlayableVoice(e, await getProvider(item.source).getPlayable(item), Boolean(command.highQuality || musicConfig.highQuality));
	return true;
};
const handleBilibiliLinkCommand = async (e, command) => {
	const provider = getProvider("bilibili");
	if (!(provider instanceof BilibiliMusicProvider)) throw new Error("哔哩哔哩音乐源未就绪");
	const item = await provider.fromLink(await expandBilibiliLink(command.url));
	store.remember(sessionKey(e), item);
	await replyMusicPlayable(e, await provider.getPlayable(item));
	return true;
};
const handlePersonalizedCommand = async (e, command) => {
	const provider = getProvider("qq");
	if (typeof provider.getPersonalized !== "function") {
		await replyText(e, "当前音乐源不支持个性化推荐，请配置 QQ 音乐 Cookie 后重试");
		return true;
	}
	const musicConfig = Config.music;
	const pageSize = command.type === "dailyRecommend" ? 30 : command.type === "radio" ? 5 : musicConfig.pageSize;
	if (command.type !== "random") await replyPlainText(e, "请稍候…");
	const page = command.type === "favorites" ? command.page ?? 1 : 1;
	const items = await provider.getPersonalized(command.type, {
		page,
		pageSize
	});
	if (items.length === 0) {
		await replyNoSongs(e, true);
		return true;
	}
	if (command.type === "random") {
		await replyMusicPlayable(e, await provider.getPlayable(items[0]));
		return true;
	}
	const key = sessionKey(e);
	await recallListMessages(store.takeListMessages(key));
	if (command.type === "radio") {
		await replyMusicPlayable(e, await provider.getPlayable(items[0]));
		return true;
	}
	const keyword = PERSONALIZED_LABELS[command.type];
	await sendAndTrackList(e, key, store.set(key, items, {
		keyword,
		source: "qq",
		page,
		personalizedKind: command.type
	}), items, page, {
		startIndex: 1,
		keyword,
		source: "qq",
		ttlSeconds: musicConfig.sessionTtlSeconds
	});
	return true;
};
const handleMusicMessage = async (e, next) => {
	if (!isHiraAppEnabled()) return next?.();
	if (!Config.music.enabled) return next?.();
	if (!isGroupModuleEnabled(e, "music")) return next?.();
	const command = parseMusicCommand(e.msg);
	if (command.type === "none") return next?.();
	try {
		switch (command.type) {
			case "search": return await handleSearchCommand(e, command);
			case "select": return await handleSelectCommand(e, command, next);
			case "nextPage": return await handleNextPageCommand(e);
			case "lyrics": return await handleLyricsCommand(e, command);
			case "voice":
			case "download": return await handleVoiceOrDownloadCommand(e, command);
			case "bilibiliLink": return await handleBilibiliLinkCommand(e, command);
			case "random":
			case "radio":
			case "favorites":
			case "dailyRecommend": return await handlePersonalizedCommand(e, command);
		}
	} catch (error) {
		await replyText(e, error instanceof Error ? error.message : String(error));
		return true;
	}
};
//#endregion
//#region src/music/cookieCommand.ts
/**
* 老用法只有一段 Cookie(`#提交音乐ckMUSIC_U=...`), 按 Cookie 里的关键字段自动判平台.
* 两段式(显式写平台)仍然支持, 且优先级更高.
*/
const detectMusicCookieSource = (cookie) => {
	if (/(?:^|[;\s])MUSIC_U\s*=/i.test(cookie)) return "netease";
	if (/(?:wxunionid|wxuin|psrf_qqunionid|psrf_qqopenid|qqmusic_key|qm_keyst)\s*=/i.test(cookie)) return "qq";
};
const musicCookieHelp = [
	"格式：#提交音乐ck + Cookie（自动识别网易云/QQ音乐）",
	"也支持两段式：#提交音乐ck 平台 Cookie",
	"",
	"--- QQ音乐 ck 获取 ---",
	"请前往 https://y.qq.com/ 获取，必须包含：uin/wxuin、qm_keyst（qqmusic_key）、psrf_qqunionid 或 wxunionid 等字段。",
	"--- 网易云音乐 ck 获取 ---",
	"请前往 https://music.163.com/ 获取，必须包含：MUSIC_U=...（HttpOnly，需抓包或浏览器开发者工具获取）。"
].join("\n");
const parseMusicCookieCommand = (message) => {
	const clean = message.trim();
	if (/^#?(?:点歌|音乐)(?:ck|cookie)(?:检查|状态)$/i.test(clean)) return { type: "status" };
	const submit = clean.match(/^#?提交(?:音乐|点歌)(?:ck|cookie)\s*([\s\S]*)$/i);
	if (!submit) return { type: "none" };
	const body = submit[1].replace(/['"]/g, "").trim();
	if (!body) return { type: "help" };
	const explicit = body.match(/^(\S+)\s+([\s\S]+)$/);
	const explicitSource = explicit ? parseMusicSource(explicit[1]) : void 0;
	if (explicit && explicitSource) return {
		type: "submit",
		source: explicitSource,
		cookie: explicit[2].trim()
	};
	const source = detectMusicCookieSource(body);
	if (!source) return { type: "help" };
	return {
		type: "submit",
		source,
		cookie: body
	};
};
const maskValue = (value) => {
	if (value.length <= 6) return "*".repeat(value.length);
	return `${value.slice(0, 3)}...${value.slice(-3)}`;
};
const maskCookie = (cookie) => {
	if (!cookie.trim()) return "未配置";
	return cookie.split(";").map((part) => part.trim()).filter(Boolean).map((part) => {
		const [key, ...rest] = part.split("=");
		const value = rest.join("=");
		if (!value) return key;
		return `${key}=${maskValue(value)}`;
	}).join("; ");
};
//#endregion
//#region src/music/cookieStatus.ts
const defaultNeteaseBaseUrl = "https://music.163.com/api";
const configuredEntry = (source, cookie) => {
	const configured = Boolean(cookie.trim());
	return {
		source,
		label: MUSIC_SOURCE_LABELS[source],
		value: configured ? "已配置" : "未配置",
		detail: "",
		status: configured ? "ok" : "off"
	};
};
const checkedEntry = async (source, cookie, check) => {
	const label = MUSIC_SOURCE_LABELS[source];
	if (!cookie.trim()) return {
		source,
		label,
		value: "未配置",
		detail: "",
		status: "off"
	};
	try {
		const result = await check();
		const vip = result.vip === void 0 ? "" : `，${result.vip ? "VIP" : "非VIP"}`;
		return {
			source,
			label,
			value: result.ok ? "在线" : "失效",
			detail: `${result.message}${vip}`,
			status: result.ok ? "ok" : "warn"
		};
	} catch (error) {
		return {
			source,
			label,
			value: "检查失败",
			detail: error instanceof Error ? error.message : String(error),
			status: "warn"
		};
	}
};
const buildMusicCookieStatusEntries = async (options) => {
	const { cookies } = options;
	const checkNetease = options.checkNetease ?? (() => new NeteaseProvider({
		baseUrl: defaultNeteaseBaseUrl,
		cookie: cookies.netease
	}).checkCookie());
	const checkQQ = options.checkQQ ?? (() => new QQProvider({ cookie: cookies.qq }).checkCookie());
	const [netease, qq] = await Promise.all([checkedEntry("netease", cookies.netease, checkNetease), checkedEntry("qq", cookies.qq, checkQQ)]);
	return [
		netease,
		qq,
		configuredEntry("kuwo", cookies.kuwo),
		configuredEntry("kugou", cookies.kugou),
		configuredEntry("bilibili", cookies.bilibili)
	];
};
const formatCookieStatusLines = (entries) => ["音乐 Cookie 状态", ...entries.map((entry) => `${entry.label}：${entry.value}${entry.detail ? `（${entry.detail}）` : ""}`)];
const getMusicCookieStatusEntries = (music) => buildMusicCookieStatusEntries({ cookies: music.cookies });
/**
* 提交前校验: 网易云/QQ 音乐会真实登录一次以回显账号与 VIP;
* 其它平台没有稳定的校验接口, 直接保存(与云崽一致).
*/
const validateMusicCookie = async (_options, source, cookie) => {
	if (source === "netease") {
		const result = await new NeteaseProvider({
			baseUrl: defaultNeteaseBaseUrl,
			cookie
		}).checkCookie();
		return {
			checkable: true,
			ok: result.ok,
			message: result.message,
			vip: result.vip
		};
	}
	if (source === "qq") {
		const result = await new QQProvider({ cookie }).checkCookie();
		return {
			checkable: true,
			ok: result.ok,
			message: result.message,
			vip: result.vip
		};
	}
	return {
		checkable: false,
		ok: true
	};
};
//#endregion
//#region src/music/cookieController.ts
const isPrivileged = (e) => Boolean(e.isMaster || e.isAdmin);
const replyMusicCookieStatus = async (e) => {
	const entries = await getMusicCookieStatusEntries(Config.music);
	try {
		const images = await renderCardImage({
			name: "music-cookie-status",
			html: buildStatusCardHtml({
				title: "音乐 Cookie 状态",
				subtitle: "各平台登录态和配置状态。",
				eyebrow: "MUSIC.COOKIE",
				items: entries.map(({ label, value, detail, status }) => ({
					label,
					value,
					detail,
					status
				}))
			}),
			width: 920
		});
		await e.reply(images);
	} catch (error) {
		logCardRenderFailure("music-cookie-status", error);
		await replyText(e, formatCookieStatusLines(entries).join("\n"));
	}
};
const handleMusicCookieMessage = async (e, next) => {
	if (!isHiraAppEnabled()) return next?.();
	if (!isGroupModuleEnabled(e, "music")) return next?.();
	const command = parseMusicCookieCommand(e.msg);
	if (command.type === "none") return next?.();
	if (!isPrivileged(e)) return next?.();
	if (command.type === "help") {
		await replyText(e, musicCookieHelp);
		return true;
	}
	if (command.type === "submit") {
		const sourceLabel = MUSIC_SOURCE_LABELS[command.source];
		let result;
		try {
			result = await validateMusicCookie({ cookies: Config.music.cookies }, command.source, command.cookie);
		} catch (error) {
			result = {
				checkable: false,
				ok: true
			};
			logger.warn(`[hira] music cookie validation failed: ${error instanceof Error ? error.message : String(error)}`);
		}
		if (result.checkable && !result.ok) {
			await replyText(e, `${sourceLabel} ck 不正确或已失效，请重新获取！`);
			return true;
		}
		updateMusicCookie(command.source, command.cookie);
		if (result.checkable) {
			await replyText(e, [
				`${sourceLabel}ck 提交成功！`,
				`账号：${result.message ?? "未知"}`,
				`是否VIP：${result.vip ? "是" : "否"}`
			].join("\n"));
			return true;
		}
		await replyText(e, `已更新 ${sourceLabel} Cookie：${maskCookie(command.cookie)}`);
		return true;
	}
	await replyMusicCookieStatus(e);
	return true;
};
//#endregion
//#region src/apps/music.ts
const musicCookie = karin.command(musicCookieReg, handleMusicCookieMessage, { name: "Hira-音乐Cookie" });
const music = karin.command(musicReg, handleMusicMessage, { name: "Hira-点歌" });
//#endregion
export { musicReg as i, musicCookie as n, musicCookieReg as r, music as t };

//# sourceMappingURL=music.js.map