import { t as Root } from "../root.js";
import { t as Config } from "../config.js";
import { c as isHiraAppEnabled, t as createConfiguredCommandRegExp } from "../appRuntime.js";
import { f as buildStatusCardHtml, n as renderCardImage, t as logCardRenderFailure } from "../cardRender.js";
import { a as replyText } from "../message.js";
import { t as cleanupRuntimeTemp } from "../temp.js";
import karin from "node-karin";
//#region src/apps/status.ts
const statusReg = createConfiguredCommandRegExp(Config.app.statusCommand, ["hira\\s*状态", "hi\\s*状态"]);
const cleanupReg = /^#?(?:hira|hi)\s*清理垃圾$/i;
const switchStatus = (enabled) => enabled ? "ok" : "off";
const switchText = (enabled) => enabled ? "开启" : "关闭";
const statusText = () => {
	const { music, resolver, light, translate, ai, runtime } = Config;
	return [
		`${Root.pluginName} v${Root.pluginVersion}`,
		`点歌：${switchText(music.enabled)}，默认源：${music.defaultSource}`,
		`多平台解析：${switchText(resolver.enabled)}，KKK兼容：${switchText(resolver.kkkCompat)}`,
		`轻量命令：${switchText(light.enabled)}，翻译：${switchText(translate.enabled)}`,
		`AI总结：${switchText(ai.summaryEnabled)}`,
		`ffmpeg：${runtime.ffmpegPath}`
	].join("\n");
};
const replyStatus = async (e) => {
	try {
		const images = await renderCardImage({
			name: "status",
			html: buildStatusCardHtml({
				title: "运行状态",
				subtitle: `${Root.pluginName} v${Root.pluginVersion}`,
				eyebrow: "SYSTEM.STATUS",
				items: [
					{
						label: "点歌",
						value: switchText(Config.music.enabled),
						detail: `默认源：${Config.music.defaultSource}`,
						status: switchStatus(Config.music.enabled)
					},
					{
						label: "多平台解析",
						value: switchText(Config.resolver.enabled),
						detail: `KKK 兼容：${switchText(Config.resolver.kkkCompat)}`,
						status: switchStatus(Config.resolver.enabled)
					},
					{
						label: "轻量命令",
						value: switchText(Config.light.enabled),
						detail: `翻译：${switchText(Config.translate.enabled)}`,
						status: switchStatus(Config.light.enabled)
					},
					{
						label: "AI 总结",
						value: switchText(Config.ai.summaryEnabled),
						detail: Config.ai.model,
						status: switchStatus(Config.ai.summaryEnabled)
					},
					{
						label: "ffmpeg",
						value: Config.runtime.ffmpegPath || "未配置",
						detail: "用于合并 B站 DASH 视频和音频。",
						status: Config.runtime.ffmpegPath ? "info" : "warn"
					}
				]
			}),
			width: 920
		});
		await e.reply(images);
	} catch (error) {
		logCardRenderFailure("status", error);
		await replyText(e, statusText());
	}
};
const status = karin.command(statusReg, async (e, next) => {
	if (!isHiraAppEnabled()) return next?.();
	await replyStatus(e);
	return true;
}, { name: "Hira-状态" });
const cleanup = karin.command(cleanupReg, async (e, next) => {
	if (!isHiraAppEnabled() || !e.isMaster) return next?.();
	const result = cleanupRuntimeTemp({ force: true });
	await replyText(e, `清理完成：删除 ${result.deletedFiles} 个文件，${result.deletedDirs} 个空目录`);
	return true;
}, { name: "Hira-清理垃圾" });
//#endregion
export { cleanup, cleanupReg, replyStatus, status, statusReg, statusText };

//# sourceMappingURL=status.js.map