import { t as Root } from "./root.js";
import { t as Config } from "./config.js";
import { c as isHiraAppEnabled, i as guardHiraHandler, n as errorMessage, t as createConfiguredCommandRegExp } from "./appRuntime.js";
import { n as renderCardImage, p as buildUpdateCardHtml, t as logCardRenderFailure } from "./cardRender.js";
import karin, { checkGitPluginUpdate, checkPkgUpdate, config, db, exec, getLocalCommitHash, getRemoteCommitHash, hooks, logger, restart, segment, updateGitPlugin, updatePkg } from "node-karin";
import fs from "node:fs";
import path from "node:path";
//#region src/runtime/semver.ts
const isSemverGreater = (remote, local) => {
	if (!remote || !local) return false;
	const parse = (value) => {
		const [withoutBuild] = value.trim().replace(/^[vV]/, "").split("+", 2);
		const dashIndex = withoutBuild.indexOf("-");
		const core = dashIndex >= 0 ? withoutBuild.slice(0, dashIndex) : withoutBuild;
		const prereleaseText = dashIndex >= 0 ? withoutBuild.slice(dashIndex + 1) : "";
		const parts = core.split(".");
		if (parts.length < 1 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part))) return void 0;
		return {
			major: Number.parseInt(parts[0], 10),
			minor: Number.parseInt(parts[1] ?? "0", 10),
			patch: Number.parseInt(parts[2] ?? "0", 10),
			prerelease: prereleaseText ? prereleaseText.split(".") : []
		};
	};
	const compareIdentifier = (left, right) => {
		const leftNumeric = /^\d+$/.test(left);
		const rightNumeric = /^\d+$/.test(right);
		if (leftNumeric && rightNumeric) {
			const leftNumber = Number.parseInt(left, 10);
			const rightNumber = Number.parseInt(right, 10);
			if (leftNumber === rightNumber) return 0;
			return leftNumber > rightNumber ? 1 : -1;
		}
		if (leftNumeric) return -1;
		if (rightNumeric) return 1;
		if (left === right) return 0;
		return left > right ? 1 : -1;
	};
	const remoteVersion = parse(remote);
	const localVersion = parse(local);
	if (!remoteVersion || !localVersion) return false;
	if (remoteVersion.major !== localVersion.major) return remoteVersion.major > localVersion.major;
	if (remoteVersion.minor !== localVersion.minor) return remoteVersion.minor > localVersion.minor;
	if (remoteVersion.patch !== localVersion.patch) return remoteVersion.patch > localVersion.patch;
	const remotePrerelease = remoteVersion.prerelease;
	const localPrerelease = localVersion.prerelease;
	if (remotePrerelease.length === 0 && localPrerelease.length === 0) return false;
	if (remotePrerelease.length === 0) return true;
	if (localPrerelease.length === 0) return false;
	const length = Math.min(remotePrerelease.length, localPrerelease.length);
	for (let index = 0; index < length; index += 1) {
		const result = compareIdentifier(remotePrerelease[index], localPrerelease[index]);
		if (result !== 0) return result > 0;
	}
	return remotePrerelease.length > localPrerelease.length;
};
//#endregion
//#region src/update/installSource.ts
const readRootPackageSpecFields = (cwd) => {
	try {
		const raw = fs.readFileSync(path.join(cwd, "package.json"), "utf-8");
		return JSON.parse(raw);
	} catch {
		return;
	}
};
/**
* 读取宿主 package.json 中该插件的依赖声明。
* 仅当 package.json 确实声明了该依赖时才返回字符串，未声明返回 undefined。
*/
const readPackageDependencySpec = (pluginName, cwd = process.cwd()) => {
	const pkg = readRootPackageSpecFields(cwd);
	if (!pkg) return void 0;
	return pkg.dependencies?.[pluginName] || pkg.devDependencies?.[pluginName] || pkg.optionalDependencies?.[pluginName];
};
/**
* 宿主是否从 npm registry 安装该插件。
* 只认明确的 npm 语义：仅版本号 / 版本范围 / dist-tag / npm: 别名。
* 未声明（如 Karin 用 pnpm 从 tarball 安装、插件自行安装）一律视为非 npm 来源。
*/
const isNpmRegistrySpec = (spec) => {
	if (typeof spec !== "string") return false;
	const value = spec.trim();
	if (value.length === 0) return false;
	if (value.startsWith("npm:")) return value.length > 4;
	if (/^(file:|link:|workspace:|portal:|git\+|git:|github:|gitlab:|bitbucket:|ssh:|https?:|\.{1,2}[\\/]|~[\\/]|[\\/])/i.test(value)) return false;
	if (/^[^@\s][^\s]*[\\/]/.test(value) && !value.startsWith("@")) return false;
	return true;
};
//#endregion
//#region src/update/source.ts
const isGitUpdate = (update) => "source" in update && update.source === "git";
const hasGitDir = (dir) => fs.existsSync(path.join(dir, ".git"));
const resolveGitUpdateTarget = (pluginPath = Root.pluginPath, cwd = process.cwd()) => {
	if (hasGitDir(pluginPath)) return {
		path: pluginPath,
		refreshInstall: false
	};
	const spec = readPackageDependencySpec(Root.pluginName, cwd);
	if (spec?.startsWith("file:")) {
		const sourcePath = path.resolve(cwd, spec.slice(5));
		if (hasGitDir(sourcePath)) return {
			path: sourcePath,
			refreshInstall: true
		};
	}
};
const resolveUpdateCheckSource = (pluginPath = Root.pluginPath, cwd = process.cwd()) => {
	if (isNpmRegistrySpec(readPackageDependencySpec(Root.pluginName, cwd))) return "npm";
	return resolveGitUpdateTarget(pluginPath, cwd) ? "git" : "none";
};
const refreshFileInstall = async () => {
	const cwd = process.cwd();
	const command = fs.existsSync(path.join(cwd, "pnpm-lock.yaml")) ? "pnpm install --force" : "npm install";
	const result = await exec(command, { cwd });
	return {
		ok: typeof result === "boolean" ? result : Boolean(result.status),
		command
	};
};
const checkGitUpdate = async () => {
	const target = resolveGitUpdateTarget();
	if (!target) return {
		status: "error",
		error: /* @__PURE__ */ new Error(`${Root.pluginName} 未发布到 npm，且当前安装目录不是 Git 仓库。请使用 Git 克隆安装，或在宿主项目 package.json 中使用 file: 指向源码仓库。`),
		source: "git"
	};
	const update = await checkGitPluginUpdate(target.path).catch((error) => ({
		status: "error",
		data: error instanceof Error ? error : new Error(String(error))
	}));
	if (!update || typeof update !== "object") return {
		status: "error",
		error: /* @__PURE__ */ new Error(`${Root.pluginName} 的 Git 更新检查没有返回结果，请手动在 ${target.path} 执行 git fetch 排查。`),
		source: "git"
	};
	if (update.status === "error") return {
		status: "error",
		error: update.data instanceof Error ? update.data : new Error(String(update.data)),
		source: "git"
	};
	const local = await getLocalCommitHash(target.path, { short: true }).catch(() => Root.pluginVersion);
	if (update.status === "no") return {
		status: "no",
		local,
		path: target.path,
		refreshInstall: target.refreshInstall,
		source: "git"
	};
	return {
		status: "yes",
		local,
		remote: await getRemoteCommitHash(target.path, { short: true }).catch(() => `origin +${update.count}`),
		count: update.count,
		data: update.data,
		path: target.path,
		refreshInstall: target.refreshInstall,
		source: "git"
	};
};
const checkAvailableUpdate = async () => {
	const source = resolveUpdateCheckSource();
	if (source === "npm") return checkPkgUpdate(Root.pluginName, { compare: "semver" });
	if (source === "git") return checkGitUpdate();
	return {
		status: "error",
		error: /* @__PURE__ */ new Error(`${Root.pluginName} 未声明为 npm 依赖，安装目录也不是 Git 仓库，无法检查更新。请使用 Git 克隆安装，或在宿主项目 package.json 中使用 file: 指向源码仓库。`),
		source: "git"
	};
};
//#endregion
//#region src/update/state.ts
const UPDATE_LOCK_KEY = "hira:update:lock";
const UPDATE_MSGID_KEY = "hira:update:msgId";
const UPDATE_LAST_CHECK_KEY = "hira:update:lastCheckAt";
const clearUpdateNoticeState = async () => {
	try {
		await db.del(UPDATE_MSGID_KEY);
		await db.del(UPDATE_LOCK_KEY);
	} catch (error) {
		logger.warn(`[Hira-更新] 清理更新通知状态失败：${errorMessage(error)}`);
	}
};
const shouldNotifyForLockedVersion = async (update) => {
	try {
		const lockedVersion = await db.get(UPDATE_LOCK_KEY);
		if (typeof lockedVersion !== "string" || lockedVersion.length === 0) return true;
		if (isGitUpdate(update)) return lockedVersion !== update.remote;
		if (!isSemverGreater(lockedVersion, Root.pluginVersion)) {
			await db.del(UPDATE_LOCK_KEY);
			return true;
		}
		return isSemverGreater(update.remote, lockedVersion);
	} catch (error) {
		logger.warn(`[Hira-更新] 读取去重锁失败，将允许本次提醒：${errorMessage(error)}`);
		return true;
	}
};
const lockNotifiedVersion = async (remoteVersion) => {
	try {
		await db.set(UPDATE_LOCK_KEY, remoteVersion);
	} catch (error) {
		logger.warn(`[Hira-更新] 写入去重锁失败：${errorMessage(error)}`);
	}
};
const MAX_STORED_NOTICE_MSG_IDS = 30;
const storeUpdateNoticeMessageIds = async (messageIds) => {
	try {
		const unique = Array.from(new Set(messageIds.map((id) => typeof id === "string" || typeof id === "number" ? String(id).trim() : "").filter(Boolean))).slice(0, MAX_STORED_NOTICE_MSG_IDS);
		if (unique.length === 0) return;
		await db.set(UPDATE_MSGID_KEY, unique.length === 1 ? unique[0] : JSON.stringify(unique));
	} catch (error) {
		logger.warn(`[Hira-更新] 记录通知消息 ID 失败：${errorMessage(error)}`);
	}
};
const readUpdateNoticeMessageIds = async () => {
	try {
		const raw = await db.get(UPDATE_MSGID_KEY);
		if (typeof raw !== "string" || !raw) return [];
		const trimmed = raw.trim();
		if (trimmed.startsWith("[")) try {
			const parsed = JSON.parse(trimmed);
			if (Array.isArray(parsed)) return parsed.filter((item) => typeof item === "string" && item.length > 0);
		} catch {}
		return [trimmed];
	} catch (error) {
		logger.warn(`[Hira-更新] 读取通知消息 ID 失败：${errorMessage(error)}`);
		return [];
	}
};
const isScheduledCheckDue = async (intervalHours) => {
	const intervalMs = Math.max(1, intervalHours) * 36e5;
	try {
		const raw = await db.get(UPDATE_LAST_CHECK_KEY);
		const last = typeof raw === "number" ? raw : Number(raw);
		if (Number.isFinite(last) && last > 0 && Date.now() - last < intervalMs) return false;
	} catch (error) {
		logger.debug(`[Hira-更新] 读取上次检查时间失败：${errorMessage(error)}`);
	}
	return true;
};
const recordLastCheckAt = async () => {
	try {
		await db.set(UPDATE_LAST_CHECK_KEY, String(Date.now()));
	} catch (error) {
		logger.warn(`[Hira-更新] 记录上次检查时间失败：${errorMessage(error)}`);
	}
};
//#endregion
//#region src/update/service.ts
const replyUpdateText = async (e, text, options) => {
	const payload = `${Config.app.replyPrefix}：${text}`;
	if (options) return e.reply(payload, options);
	return e.reply(payload);
};
const displayVersion = (version) => version.trim().match(/^v/i) ? version.trim() : `v${version.trim()}`;
const currentPluginVersionText = () => displayVersion(Root.pluginVersion);
const gitCommitMeta = (local, remote) => [{
	label: "当前提交",
	value: local
}, ...remote ? [{
	label: "远程提交",
	value: remote
}] : []];
const gitVersionFallbackText = (title, local, remote, extraLines = []) => [
	title,
	`当前版本：${currentPluginVersionText()}`,
	`当前提交：${local}`,
	...remote ? [`远程提交：${remote}`] : [],
	...extraLines
].join("\n");
const ansiEscapeReg = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const stripAnsi = (value) => value.replace(ansiEscapeReg, "");
const updateDetailLines = (value) => stripAnsi(value || "").split(/\r?\n/).map((line) => line.replace(/^\s*[-*]\s*/, "").trim()).filter(Boolean).slice(0, 6);
const replyUpdateCard = async (e, options, fallbackText, replyOptions) => {
	try {
		const payload = await renderCardImage({
			name: "update",
			html: buildUpdateCardHtml(options),
			width: 920
		});
		if (replyOptions) return e.reply(payload, replyOptions);
		return e.reply(payload);
	} catch (error) {
		logCardRenderFailure("update", error);
		return replyUpdateText(e, fallbackText, replyOptions);
	}
};
const updateByGit = async (update, e) => {
	await replyUpdateCard(e, {
		state: "available",
		title: "发现 Git 更新",
		subtitle: `检测到 ${update.count} 次新提交，更新前先展示摘要。`,
		current: currentPluginVersionText(),
		latest: currentPluginVersionText(),
		source: "Git",
		lagCount: update.count,
		meta: gitCommitMeta(update.local, update.remote),
		details: updateDetailLines(update.data),
		tip: `将开始更新 ${Root.pluginName}，成功后自动重启 Karin。`
	}, gitVersionFallbackText("检测到 Git 更新", update.local, update.remote, [`落后 ${update.count} 次提交，开始更新 ${Root.pluginName} ...`]), { reply: true });
	const result = await updateGitPlugin(update.path);
	if (result.status !== "ok") {
		await replyUpdateText(e, `${Root.pluginName} Git 更新失败: ${result.data instanceof Error ? result.data.message : result.data}`);
		return;
	}
	if (update.refreshInstall) {
		const refreshed = await refreshFileInstall();
		if (!refreshed.ok) {
			await replyUpdateText(e, `${Root.pluginName} Git 更新成功，但刷新 file 依赖失败。请在 Karin 目录执行 ${refreshed.command} 后重启。`);
			return;
		}
	}
	const msgResult = await replyUpdateText(e, `${Root.pluginName} Git 更新成功！\n${result.commit || result.data}\n开始执行重启......`);
	await clearUpdateNoticeState();
	await restart(e.selfId, e.contact, msgResult?.messageId);
};
let updateInFlight = false;
const handleHiraUpdate = async (e) => {
	if (updateInFlight) {
		await replyUpdateText(e, `${Root.pluginName} 正在执行更新，请稍候，无需重复触发。`, { reply: true });
		return;
	}
	updateInFlight = true;
	try {
		const update = await checkAvailableUpdate();
		if (update.status === "error") {
			await replyUpdateText(e, `获取远程版本失败：${errorMessage(update.error)}`);
			return;
		}
		if (update.status === "no") {
			const git = isGitUpdate(update);
			const source = git ? "Git" : "npm";
			await replyUpdateCard(e, {
				state: "latest",
				title: "当前已是最新版本",
				subtitle: `${source} 检查完成，没有发现新的可用更新。`,
				current: git ? currentPluginVersionText() : displayVersion(update.local),
				latest: git ? currentPluginVersionText() : displayVersion(update.local),
				source,
				lagCount: 0,
				meta: git ? gitCommitMeta(update.local) : void 0,
				tip: git ? "Hira 当前 Git 提交已与远程保持一致。" : "Hira 当前 npm 版本已是可用最新版本。"
			}, git ? gitVersionFallbackText("当前已是最新版本", update.local) : `当前已是最新版本：${update.local}`, { reply: true });
			return;
		}
		if (isGitUpdate(update)) {
			await updateByGit(update, e);
			return;
		}
		if (!isSemverGreater(update.remote, update.local)) {
			await replyUpdateCard(e, {
				state: "preview",
				title: "当前已是最新或预览版本",
				subtitle: "远程稳定版本没有高于当前版本，暂不执行更新。",
				current: displayVersion(update.local),
				latest: displayVersion(update.remote),
				source: "npm",
				tip: "如果这是预览版或本地开发版，保持当前版本即可。"
			}, `当前已是最新或预览版本：${update.local}`, { reply: true });
			return;
		}
		await replyUpdateCard(e, {
			state: "available",
			title: "发现可用更新",
			subtitle: "检测到 npm 远程版本更新，更新前先展示摘要。",
			current: displayVersion(update.local),
			latest: displayVersion(update.remote),
			source: "npm",
			tip: `将开始更新 ${Root.pluginName}，成功后自动重启 Karin。`
		}, `检测到可用更新：${update.local} -> ${update.remote}\n开始更新 ${Root.pluginName} ...`, { reply: true });
		const result = await updatePkg(Root.pluginName);
		if (result.status !== "ok") {
			await replyUpdateText(e, `${Root.pluginName} 更新失败: ${result.data ?? "更新执行失败"}`);
			return;
		}
		const msgResult = await replyUpdateText(e, `${Root.pluginName} 更新成功！\n${result.local} -> ${result.remote}\n开始执行重启......`);
		await clearUpdateNoticeState();
		await restart(e.selfId, e.contact, msgResult?.messageId);
	} catch (error) {
		await replyUpdateText(e, `${Root.pluginName} 更新失败: ${errorMessage(error)}`);
	} finally {
		updateInFlight = false;
	}
};
const parseNotifyGroupIds = (raw) => Array.from(new Set(String(raw || "").split(/[\s,，;；]+/).map((id) => id.trim()).filter(Boolean)));
const updateReminderText = (localVersion, remoteVersion) => [
	`${Root.pluginName} 有新的更新！`,
	`当前版本：${localVersion}`,
	`最新版本：${remoteVersion}`,
	"",
	"回复这条消息“更新”可自动更新并重启。",
	"也可以发送 #Hira更新 手动检查。"
].join("\n");
const gitUpdateReminderText = (update) => [
	`${Root.pluginName} 有新的更新！`,
	`当前版本：${currentPluginVersionText()}`,
	`当前提交：${update.local}`,
	`远程提交：${update.remote}`,
	`落后提交：${update.count} 次`,
	"",
	"回复这条消息“更新”可自动更新并重启。",
	"也可以发送 #Hira更新 手动检查。"
].join("\n");
const updateReminderCardMessage = async (update) => {
	const git = isGitUpdate(update);
	const source = git ? "Git" : "npm";
	try {
		const images = await renderCardImage({
			name: "update",
			html: buildUpdateCardHtml({
				state: "available",
				title: git ? "发现 Git 更新" : "发现可用更新",
				subtitle: "回复这条消息“更新”可自动更新并重启。",
				current: git ? currentPluginVersionText() : displayVersion(update.local),
				latest: git ? currentPluginVersionText() : displayVersion(update.remote),
				source,
				lagCount: git ? update.count : void 0,
				meta: git ? gitCommitMeta(update.local, update.remote) : void 0,
				details: git ? updateDetailLines(update.data) : void 0,
				tip: "也可以发送 #Hira更新 手动检查。"
			}),
			width: 920
		});
		return [segment.text(`${Root.pluginName} 有新的更新！`), ...images];
	} catch (error) {
		logCardRenderFailure("update-reminder", error);
		if (git) return [segment.text(gitUpdateReminderText(update))];
		return [segment.text(updateReminderText(update.local, update.remote))];
	}
};
const checkAndNotifyUpdate = async (options) => {
	if (!isHiraAppEnabled()) return true;
	const notifyConfig = Config.app.updateNotify;
	if (notifyConfig?.enabled === false) return true;
	if (resolveUpdateCheckSource() === "none") return true;
	if (options?.scheduled) {
		if (!await isScheduledCheckDue(notifyConfig?.intervalHours ?? 6)) return true;
		await recordLastCheckAt();
	}
	const update = await checkAvailableUpdate().catch((error) => {
		logger.warn(`[Hira-更新] 定时检查更新失败：${errorMessage(error)}`);
	});
	if (!update || update.status !== "yes") return true;
	if (!isGitUpdate(update) && !isSemverGreater(update.remote, update.local)) return true;
	if (!await shouldNotifyForLockedVersion(update)) return true;
	const masters = notifyConfig?.notifyMasters !== false ? config.master().filter((id) => id !== "console") : [];
	const groupIds = parseNotifyGroupIds(notifyConfig?.groupIds);
	if (masters.length === 0 && groupIds.length === 0) return true;
	const botItems = karin.getAllBotList().filter((item) => item.bot.account.name !== "console");
	if (botItems.length === 0) return true;
	const friendsMap = /* @__PURE__ */ new Map();
	const groupsMap = /* @__PURE__ */ new Map();
	await Promise.all(botItems.map(async (item) => {
		const selfId = item.bot.account.selfId;
		if (masters.length > 0) try {
			const friends = await item.bot.getFriendList();
			friendsMap.set(selfId, Array.isArray(friends) ? friends : []);
		} catch (error) {
			logger.debug(`[Hira-更新] 读取 Bot ${selfId} 好友列表失败：${errorMessage(error)}`);
			friendsMap.set(selfId, []);
		}
		if (groupIds.length > 0 && typeof item.bot.getGroupList === "function") try {
			const groups = await item.bot.getGroupList();
			groupsMap.set(selfId, Array.isArray(groups) ? groups : []);
		} catch (error) {
			logger.debug(`[Hira-更新] 读取 Bot ${selfId} 群列表失败：${errorMessage(error)}`);
			groupsMap.set(selfId, []);
		}
	}));
	const masterToBot = /* @__PURE__ */ new Map();
	for (const master of masters) {
		const matched = botItems.find((item) => (friendsMap.get(item.bot.account.selfId) || []).some((friend) => friend.userId === master));
		if (matched) masterToBot.set(master, matched.bot);
	}
	const groupToBot = /* @__PURE__ */ new Map();
	for (const groupId of groupIds) {
		const matched = botItems.find((item) => (groupsMap.get(item.bot.account.selfId) || []).some((group) => String(group.groupId) === groupId));
		if (matched) groupToBot.set(groupId, matched.bot);
	}
	if (masterToBot.size === 0 && groupToBot.size === 0) return true;
	const message = await updateReminderCardMessage(update);
	const storedMsgIds = [];
	let sentCount = 0;
	for (const master of masters) {
		const bot = masterToBot.get(master);
		if (!bot) continue;
		try {
			const result = await karin.sendMaster(bot.account.selfId, master, message);
			sentCount += 1;
			if (result?.messageId) storedMsgIds.push(result.messageId);
		} catch (error) {
			logger.warn(`[Hira-更新] 推送主人 ${master} 失败：${errorMessage(error)}`);
		}
	}
	for (const groupId of groupIds) {
		const bot = groupToBot.get(groupId);
		if (!bot) continue;
		try {
			const result = await karin.sendMsg(bot.account.selfId, karin.contactGroup(groupId), message);
			sentCount += 1;
			if (result?.messageId) storedMsgIds.push(result.messageId);
		} catch (error) {
			logger.warn(`[Hira-更新] 推送群 ${groupId} 失败：${errorMessage(error)}`);
		}
	}
	if (sentCount > 0) await lockNotifiedVersion(update.remote);
	if (storedMsgIds.length > 0) await storeUpdateNoticeMessageIds(storedMsgIds);
	return true;
};
const isUpdateReplyTrigger = (raw) => {
	const text = String(raw ?? "").trim();
	if (!text) return false;
	return /^#?(?:(?:确认|立即|立刻|马上)?(?:更新|update)(?:吧|呗|一下)?|(?:hira|hi)\s*更新)[!！。.\s]*$/i.test(text);
};
const handleHiraUpdateReply = async (e, next) => {
	if (!isHiraAppEnabled() || !e.isMaster) {
		await next?.();
		return;
	}
	if (e.replyId && isUpdateReplyTrigger(e.msg)) {
		if ((await readUpdateNoticeMessageIds()).includes(String(e.replyId).trim())) {
			await handleHiraUpdate(e);
			return;
		}
	}
	await next?.();
};
//#endregion
//#region src/apps/update.ts
const updateReg = createConfiguredCommandRegExp("#Hira更新", ["hira\\s*更新", "hi\\s*更新"]);
const hiraUpdateHook = hooks.message.friend(handleHiraUpdateReply, { priority: 100 });
const hiraUpdateGroupHook = hooks.message.group(handleHiraUpdateReply, { priority: 100 });
const hiraUpdateCommand = karin.command(updateReg, guardHiraHandler({ permission: "master" }, async (e) => {
	await handleHiraUpdate(e);
	return true;
}), { name: "Hira-更新" });
const update = karin.task("hira-更新检测", "0 * * * *", () => checkAndNotifyUpdate({ scheduled: true }), {
	name: "hira-更新检测",
	log: false
});
//#endregion
export { updateReg as a, handleHiraUpdateReply as c, UPDATE_MSGID_KEY as d, resolveGitUpdateTarget as f, update as i, UPDATE_LAST_CHECK_KEY as l, hiraUpdateGroupHook as n, checkAndNotifyUpdate as o, resolveUpdateCheckSource as p, hiraUpdateHook as r, handleHiraUpdate as s, hiraUpdateCommand as t, UPDATE_LOCK_KEY as u };

//# sourceMappingURL=update.js.map