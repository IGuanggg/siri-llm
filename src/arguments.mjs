import { DEFAULT_ACCOUNT_TEXT } from "./config.mjs";

/** 开关类参数的取值：1 开 0 关（Stash 的覆写参数里做成开关） */
export const ON_OFF = ["1", "0"];

/**
 * 模块参数表：名称、默认值、说明（desc 数组的每一项占一行）。
 * Surge 的 #!arguments、#!arguments-desc，Loon 的 [Argument]，Stash 的 arguments，还有各脚本的 argument 都由它生成，不会和代码对不上。
 * options 是只能从几个值里选的参数（Loon 里做成下拉，Stash 里做成单选列表或开关）。
 * 不再列死各家官方服务商的参数；填好 Base URL 和密钥即可自动获取模型，多站点可在设置面板里随时添加。
 */
export const ARGUMENTS = [
	{ name: "RelayURL", value: "", desc: ["[对话] 接口地址（Base URL）", "填你的接口前缀（写到 /v1 为止），例如 https://example.com/v1。", "只写域名时会自动补上 /v1。"] },
	{ name: "RelayKey", value: "", desc: ["[对话] 密钥（API Key）", "填好地址和密钥后会自动获取网站上的模型；自建免密钥服务可以留空。"] },
	{
		name: "RelayFormat",
		value: "openai",
		options: ["openai", "anthropic", "responses"],
		desc: ["[对话] 接口格式", "    ├ openai: OpenAI 兼容（绝大多数中转）", "    ├ anthropic: Claude 格式（/messages）", "    └ responses: OpenAI Responses（/responses）", "不确定就保持 openai。"],
	},
	{ name: "RelayModel", value: "", desc: ["[对话] 模型名称（可留空自动获取）", "留空会自动从网站 /models 获取可用模型；也可在设置面板（iOS 设置 > 千问 > 反馈与申诉）里点选切换。"] },
	{
		name: "ImageProvider",
		value: "off",
		options: ["off", "follow", "separate"],
		desc: [
			"[画图] 出图方式",
			"    ├ off: 不出图（关闭）",
			"    ├ follow: 跟随对话模型（共用当前对话的接口与密钥）",
			"    └ separate: 专门出图网站（使用下方单独的地址与密钥）",
			"开启后，对话模型需要支持工具调用。",
		],
	},
	{ name: "ImageURL", value: "", desc: ["[画图] 专门出图网站地址（Base URL）", "仅选 separate（专门出图网站）时填写；写到 /v1 为止，只写域名会自动补上 /v1。"] },
	{ name: "ImageKey", value: "", desc: ["[画图] 专门出图网站密钥（API Key）", "仅选 separate（专门出图网站）时填写；自建免密钥服务可以留空。"] },
	{ name: "ImageModel", value: "", desc: ["[画图] 模型名称", "启用出图后填写；也可在设置面板里自动获取并选择。"] },
	{ name: "EnableChat", value: "1", options: ON_OFF, desc: ["[接管] Siri 对话", "    ├ 1: 用你的模型回答（默认）", "    └ 0: 原样交给千问"] },
	{ name: "EnableCompose", value: "1", options: ON_OFF, desc: ["[接管] 写作工具里的「撰写」", "    ├ 1: 用你的模型来写（默认）", "    └ 0: 原样交给千问"] },
	{ name: "EnableVision", value: "1", options: ON_OFF, desc: ["[接管] 视觉智能（相机识图）", "    ├ 1: 用你的模型识图（默认），模型必须能识图", "    └ 0: 原样交给千问"] },
	{ name: "EnableAccount", value: "1", options: ON_OFF, desc: ["[接管] 设置页里的账号名", "    ├ 1: 显示当前模型名称（默认）", "    └ 0: 显示千问原来的账号"] },
	{ name: "SystemPrompt", value: "", desc: ["[通用] 系统提示词", "留空用内置的。", "里面不要出现英文双引号。"] },
	{ name: "ComposePrompt", value: "", desc: ["[创作] 系统提示词", "写作工具里的「撰写」用。留空用内置的。", "里面不要出现英文双引号。", "输出格式的要求（正文加三条修改建议）会自动附在后面，不用写。"] },
	{ name: "VisionPrompt", value: "", desc: ["[视觉智能] 系统提示词", "相机识图用。留空用内置的。", "里面不要出现英文双引号。"] },
	{ name: "MaxTokens", value: "", desc: ["[通用] 回答最多多少 token", "留空由接口决定（Claude 格式默认 16000）。"] },
	{ name: "Timeout", value: "60", desc: ["[通用] 最多等多少秒", "要等模型写完才会显示，画图更慢。", "范围 10 到 110，默认 60。"] },
	{ name: "Policy", value: "", desc: ["[通用] 请求模型时走哪个策略", "留空按你的规则自动选。", "连不上时，填你的代理策略组名称。"] },
	{
		name: "AccountText",
		value: DEFAULT_ACCOUNT_TEXT,
		desc: ["[设置页] 账号名处显示的文字", "可以用：{provider} 服务商、{model} 模型名。", "用「 · 」隔开成几段，哪一段的内容是空的，这一段就不显示。"],
	},
	{ name: "LogLevel", value: "WARN", options: ["OFF", "ERROR", "WARN", "INFO", "DEBUG", "ALL"], desc: ["[调试] 日志等级", "    ├ OFF: 关闭", "    ├ ERROR: 只记录错误", "    ├ WARN: 警告及以上（默认）", "    ├ INFO: 信息及以上", "    ├ DEBUG: 调试", "    └ ALL: 全部"] },
];
