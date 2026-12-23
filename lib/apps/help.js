import { t as Config } from "../config.js";
import { c as isHiraAppEnabled, t as createConfiguredCommandRegExp } from "../appRuntime.js";
import { d as buildHelpCardHtml, n as renderCardImage, t as logCardRenderFailure } from "../cardRender.js";
import { r as replyPlainText } from "../message.js";
import karin from "node-karin";
//#region src/apps/help.ts
/** R apps/help.js 的别名表：菜单/help/说明/功能/指令/使用说明 都算帮助命令。 */
const helpAliases = [
	"hira\\s*帮助",
	"hi\\s*帮助",
	"菜单",
	"help",
	"说明",
	"功能",
	"指令",
	"使用说明"
];
const helpReg = createConfiguredCommandRegExp(Config.app.helpCommand, helpAliases);
const helpMenu = [
	{
		title: "常用功能",
		items: [{
			title: "自动识别分享链接",
			description: "按配置解析支持的平台链接。",
			icon: "↗"
		}, {
			title: "#hi状态 / #Hira状态",
			description: "查看功能开关、兼容模式和运行信息。",
			icon: "S"
		}]
	},
	{
		title: "点歌",
		items: [
			{
				title: "#点歌 <关键词>",
				description: "使用默认音乐源点歌。",
				icon: "♪"
			},
			{
				title: "#网易点歌 / #QQ点歌 / #酷我点歌 / #酷狗点歌 / #哔哩点歌 <关键词>",
				description: "指定音乐源搜索（哔哩播放支持直接贴 B站链接或 BV 号）。",
				icon: "源"
			},
			{
				title: "#多选点歌 <关键词>",
				description: "返回列表后发送序号选择，#下一页 翻页。",
				icon: "列"
			},
			{
				title: "#每日推荐 / #个性电台 / #我的收藏 / #来首歌",
				description: "QQ 音乐个性化推荐与随机放歌（需配置 QQ Cookie）。",
				icon: "推"
			},
			{
				title: "#歌词 / #语音 / #高清语音 / #下载音乐 / 音乐 <B站链接>",
				description: "歌词、语音、下载音乐（均支持可选序号或引用卡片）与 B站音频提取。",
				icon: "声"
			},
			{
				title: "#提交音乐ck <源> <cookie>",
				description: "提交音乐 Cookie；#点歌ck检查 查看状态。",
				icon: "CK"
			}
		]
	},
	{
		title: "多平台解析",
		items: [{
			title: "微博 / 贴吧 / 小黑盒 / 通用小平台",
			description: "默认补足 KKK 之外的平台解析。",
			icon: "解"
		}, {
			title: "多图 / 长文 / 视频",
			description: "多图长文以合并聊天记录展示，视频按配置下载发送。",
			icon: "媒"
		}],
		subGroups: [{
			title: "关闭 KKK 兼容模式后接管",
			items: [{
				title: "B站 / 抖音 / 快手 / 小红书",
				description: "由 Hira 尝试完整解析并按配置下载视频。",
				icon: "接"
			}]
		}]
	},
	{
		title: "轻量与 AI",
		items: [
			{
				title: "#cat / #买家秀 / #累了",
				description: "轻量娱乐命令（#cat 为真实猫图），多图以合并聊天记录展示。",
				icon: "玩"
			},
			{
				title: "#随机猫猫 / #随机呆猫 / #随机耄耋 等 [张数]",
				description: "随机表情包（含猫猫/呆猫/耄耋/海豹/狗狗/鸟鸟/动物/卡通/二次元/抽象/Doro/奶龙/咖波/Chiikawa/龙图），默认 10 张。",
				icon: "图"
			},
			{
				title: "#搜表情 <关键词> [张数] / #表情包图源",
				description: "按中文关键词检索表情包，或查看在线图包源网站直达链接。",
				icon: "搜"
			},
			{
				title: "#医药查询 [关键词]",
				description: "医药百科查询；不带关键词返回用法说明。",
				icon: "?"
			},
			{
				title: "#推荐软件 [关键词]",
				description: "不带关键词返回全部推荐和下载地址。",
				icon: "软"
			},
			{
				title: "翻中/翻英/翻日 <文本>",
				description: "文本翻译，目标语言后可以不加空格（翻中hello）。",
				icon: "译"
			},
			{
				title: "#总结一下 <链接>",
				description: "网页总结，需要先启用并配置 API Key；配置域名的链接会自动总结。",
				icon: "AI"
			}
		]
	},
	{
		title: "管理",
		items: [
			{
				title: "#Hira更新 / #hi更新",
				description: "检查插件更新，更新成功后自动重启 Karin。",
				icon: "更"
			},
			{
				title: "#开关",
				description: "查看本群各功能开关状态（群管以上可用）。",
				icon: "开"
			},
			{
				title: "#点歌关闭 / #解析关闭 / #B站关闭",
				description: "按模块关闭本群功能；私聊加群号可远程：#群123456 点歌关闭。",
				icon: "关"
			},
			{
				title: "#猫图关闭 / #表情包关闭 / #买家秀关闭 / #累了关闭",
				description: "轻量娱乐命令逐条开关；#娱乐关闭 一次关掉这些娱乐命令，#查询关闭 管医药与推荐软件。",
				icon: "轻"
			},
			{
				title: "#全部关闭 / #全部开启",
				description: "一次改本群全部功能开关。",
				icon: "全"
			},
			{
				title: "刷屏提醒",
				description: "一条消息 4 张图（小图不计入）或 1000 字长文时，引用并 @ 提醒合并转发；#防刷屏关闭 可关。",
				icon: "屏"
			},
			{
				title: "#点歌卡片状态",
				description: "查看卡片通道顺序、熔断状态和最近发送记录。",
				icon: "卡"
			},
			{
				title: "#hi清理垃圾 / #Hira清理垃圾",
				description: "清理下载和渲染临时文件。",
				icon: "清"
			}
		]
	}
];
const helpFallbackText = () => [
	"插件帮助",
	"",
	...helpMenu.flatMap((group) => [
		group.title,
		...group.items.map((item) => `${item.title} | ${item.description}`),
		...(group.subGroups ?? []).flatMap((subGroup) => [`  ${subGroup.title}`, ...subGroup.items.map((item) => `  ${item.title} | ${item.description}`)]),
		""
	]),
	"默认不包含未列出的第三方平台功能。"
].join("\n").trim();
const replyHelp = async (e) => {
	try {
		const images = await renderCardImage({
			name: "help",
			html: buildHelpCardHtml(helpMenu),
			width: 920
		});
		await e.reply(images);
	} catch (error) {
		logCardRenderFailure("help", error);
		await replyPlainText(e, helpFallbackText());
	}
};
const help = karin.command(helpReg, async (e, next) => {
	if (!isHiraAppEnabled()) return next?.();
	if (!createConfiguredCommandRegExp(Config.app.helpCommand, helpAliases).test(e.msg.trim())) return next?.();
	await replyHelp(e);
	return true;
}, { name: "Hira-帮助" });
//#endregion
export { help, helpAliases, helpFallbackText, helpMenu, helpReg, replyHelp };

//# sourceMappingURL=help.js.map