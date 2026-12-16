import { DEFAULT_COMPOSE_PROMPT } from "./compose.mjs";
import { customProviderId, parseProviderId, readCustom, resolveCustom } from "./custom.mjs";
import { DEFAULT_VISION_PROMPT } from "./vision.mjs";
import { DEFAULT_PROVIDER, PROVIDERS, resolveProviderName } from "./providers.mjs";
import { isGeminiURL, normalizeRelayURL } from "./urls.mjs";

export { normalizeRelayURL };

/** 内置系统提示词的几个片段（Siri 请求本身不带提示词，人设在千问服务端） */
const PROMPT_BASE = ["你是 iPhone 上 Siri 背后的智能助手。用户用什么语言提问就用什么语言回答，直接给出结果，不要寒暄和自我介绍。", "回答排版简洁，不要使用 emoji。", "写作类请求（小说、文章、文案等）直接写出完整内容，不要先反问需求。"];
const PROMPT_TRIGGER = "用户是对 Siri 说「问千问」「让千问……」「帮我问千问……」这类话来唤起你的。这只是唤起方式，请忽略这些说法，直接回答问题本身，不要说你没法向千问提问。";
const PROMPT_TIME = "回答日期、星期、时间、节日、农历之类的问题时，以系统提示最后给出的「当前时间」为准，那是用户手机上的时间。";
const PROMPT_DRAW ="用户要求画图、生成图片、换一张图时，调用 generate_image 工具。";
const PROMPT_NO_DRAW = "你不能直接画图。用户要求画图时，如实说明，并给一段可以交给绘图工具的提示词。";
const PROMPT_VIDEO = "用户要求生成视频时，说明目前无法生成视频，并给一段可以交给视频工具的提示词。";
const PROMPT_IMAGE_NOTICE = "如果用户消息里出现「[图片：…]」这样的占位说明，说明你看不到图片，请如实告诉用户，不要编造图片内容。";

/**
 * 生成内置系统提示词。
 * @param {boolean} canDraw 是否配置了画图
 * @returns {string} 提示词
 */
export const defaultSystemPrompt = canDraw => [...PROMPT_BASE, PROMPT_TRIGGER, PROMPT_TIME, canDraw ? PROMPT_DRAW : PROMPT_NO_DRAW, PROMPT_VIDEO, PROMPT_IMAGE_NOTICE].join("\n");

/** 账号名默认显示什么：当前使用的模型名 */
export const DEFAULT_ACCOUNT_TEXT = "{model}";

/** 等待模型的时间（秒）：默认值与允许范围。上限要小于模块里脚本自身的超时（120 秒） */
export const TIMEOUT = { default: 60, min: 10, max: 110 };

/**
 * 模块模板把每个值都包成 Key="值"，并用 & 连接。
 * 按「引号 + 下一个 &Key=」来切分，所以值里可以放 & = % + 这些字符，不会被截断。
 */
const PAIR = /(?:^|&)([A-Za-z_][A-Za-z0-9_]*)="([\s\S]*?)"(?=&[A-Za-z_][A-Za-z0-9_]*="|$)/g;

/**
 * 清理一个参数值：去掉首尾空白，剥掉最外层的一对引号
 * （Surge 可能把默认值自带的引号也带进来，变成 ""值""），未替换的 {{{占位符}}} 当作空。
 * @param {unknown} value 原始值
 * @returns {string} 清理后的字符串
 */
const clean = value => {
	const text = String(value ?? "")
		.trim()
		.replace(/^"([\s\S]*)"$/, "$1")
		.trim();
	return /^\{\{\{.*\}\}\}$/.test(text) ? "" : text;
};

/** 对象形式的参数：值清理成文字，开关的 true / false 变成 1 / 0（同 Surge 参数表里开关的写法） */
const fromObject = object => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, clean(typeof value === "boolean" ? Number(value) : value)]));

/** Stash 把参数打成 JSON 文本：{"Provider":"grok","EnableChat":true,…}；不是 JSON 对象返回 null */
function jsonObject(text) {
	if (!text.trimStart().startsWith("{")) return null;
	try {
		const value = JSON.parse(text);
		return value && typeof value === "object" && !Array.isArray(value) ? value : null;
	} catch {
		return null;
	}
}

/**
 * 解析脚本收到的 `$argument`。
 * 为什么不用 util 的 qs.parse：它会截断含 = 的值，遇到单独的 % 还会抛错，见 src/deps.mjs。
 * @param {string|Record<string, unknown>|undefined} raw Surge 传来的字符串、Stash 的 JSON 文本，或 Loon 的对象形式
 * @returns {Record<string, string>} 参数名 → 值
 */
export function parseArgument(raw) {
	if (raw && typeof raw === "object") return fromObject(raw);
	const text = typeof raw === "string" ? raw : "";
	const json = jsonObject(text);
	if (json) return fromObject(json);
	const result = {};
	for (const match of text.matchAll(PAIR)) result[match[1]] = clean(match[2]);
	// 没有引号的写法（如在脚本编辑器里手动试跑）：a=1&b=2；像 JSON 又解不开的（Stash 没把参数代进去）不拆
	if (text && Object.keys(result).length === 0 && !text.trimStart().startsWith("{")) {
		for (const part of text.split("&")) {
			const index = part.indexOf("=");
			if (index > 0) result[part.slice(0, index).trim()] = clean(part.slice(index + 1));
		}
	}
	return result;
}

/** 能画图的内置服务商名称（另支持 follow 跟随对话模型、separate 专门出图网站，以及 OpenAI 兼容 / Responses 格式的自定义站点） */
export const IMAGE_PROVIDERS = Object.keys(PROVIDERS).filter(name => PROVIDERS[name].image);

/** 跟随当前对话模型的取值（自动复用当前对话站点的地址、密钥与请求头） */
export const IMAGE_FOLLOW = "follow";
/** 专门出图网站的取值（使用 ImageURL + ImageKey，与对话独立） */
export const IMAGE_SEPARATE = "separate";
const IMAGE_OFF_ALIASES = new Set(["off", "关闭", "不出图", "不画图"]);
const IMAGE_FOLLOW_ALIASES = new Set(["follow", "same", "chat", "relay", "默认接口", "中转", "跟随", "跟随对话", "跟随对话模型"]);
const IMAGE_SEPARATE_ALIASES = new Set(["separate", "standalone", "independent", "dedicated", "单独", "独立", "单独接口", "独立接口", "专门出图", "专门出图网站"]);

/**
 * 规范化画图方式：跟随对话模型（follow）、专门出图网站（separate）、或自定义站点（custom:<编号>）。
 * @param {string} value 用户填写的值，不区分大小写
 * @returns {string|null} 规范化后的名称；不认识时返回 null
 */
export function resolveImageProviderName(value) {
	const name = String(value ?? "")
		.trim()
		.toLowerCase();
	if (!name) return null;
	if (IMAGE_FOLLOW_ALIASES.has(name)) return IMAGE_FOLLOW;
	if (IMAGE_SEPARATE_ALIASES.has(name)) return IMAGE_SEPARATE;
	const customId = parseProviderId(name);
	return customId ? customProviderId(customId) : null;
}

/** Imagen 已从 Gemini API 下线，发过去只会 404；Google 的地址配了 imagen 模型时，直接说明该换什么 */
const imagenGone = (baseURL, model) => (isGeminiURL(baseURL) && /^(?:models\/)?imagen/i.test(model) ? "Imagen 系列已经从 Gemini API 下线，请把绘图模型（ImageModel）改成 gemini-nano-banana-3。" : "");

/**
 * 专门出图网站：使用 ImageURL、ImageKey（可留空）和 ImageModel，不和对话共用。
 * @param {Record<string, string>} args 参数
 * @returns {{ok:true,provider:string,label:string,baseURL:string,key:string,model:string,extra:object}|{ok:false,error:string,label:string}} 画图配置
 */
function resolveSeparateImage(args) {
	const label = "专门出图网站";
	const failed = error => ({ ok: false, error, label });
	const baseURL = normalizeRelayURL(args.ImageURL ?? "");
	if (!baseURL) return failed("专门出图网站的地址（ImageURL）没填，或不是以 http:// 或 https:// 开头。");
	const model = (args.ImageModel ?? "").trim();
	if (!model) return failed("画图的模型名称（ImageModel）没填。");
	const gone = imagenGone(baseURL, model);
	if (gone) return failed(gone);
	const key = (args.ImageKey ?? "").replace(/^Bearer\s+/i, "");
	return { ok: true, provider: IMAGE_SEPARATE, label, baseURL, key, model, extra: {} };
}

/**
 * 跟随当前对话模型：复用当前对话服务商（默认接口或自定义站点）的地址、密钥、User-Agent 和请求头。
 * @param {Record<string, string>} args 参数
 * @returns {{ok:true,provider:string,following:string,label:string,baseURL:string,key:string,model:string,extra:object,userAgent?:string,headers?:object}|{ok:false,error:string,label:string}} 画图配置
 */
function resolveFollowImage(args) {
	const text = key => args[key] ?? "";
	const chatName = resolveProviderName(text("Provider") || DEFAULT_PROVIDER);
	if (!chatName) return { ok: false, error: "当前对话服务商配置不对，画图无法跟随。", label: "跟随对话" };
	const customId = parseProviderId(chatName);
	if (customId) {
		const res = resolveCustomImage(args, customId, { following: true });
		return res.ok ? { ...res, provider: IMAGE_FOLLOW, following: customProviderId(customId) } : res;
	}
	const preset = PROVIDERS[chatName];
	const failed = error => ({ ok: false, error, label: preset.label });
	const baseURL = normalizeRelayURL(text("RelayURL"));
	if (!baseURL) return failed("画图用的接口地址（RelayURL）没填，或不是以 http:// 或 https:// 开头。");
	const model = text("ImageModel").trim() || preset.image?.model || "";
	if (!model) return failed("画图的模型名称（ImageModel）没填。");
	const gone = imagenGone(baseURL, model);
	if (gone) return failed(gone);
	const key = text(`${preset.arg}Key`).replace(/^Bearer\s+/i, "");
	return { ok: true, provider: IMAGE_FOLLOW, following: chatName, label: preset.label, baseURL, key, model, extra: preset.image?.body?.(model) ?? {} };
}

/**
 * 整理画图配置。支持三种方式：不出图（off）、跟随对话模型（follow）、专门出图网站（separate 或 custom:<编号>）。
 * @param {Record<string, string>} args 参数
 * @returns {null|{ok:true,provider:string,following?:string,label:string,baseURL:string,key:string,model:string,extra:object,userAgent?:string,headers?:object}|{ok:false,error:string}} null 表示不出图
 */
function resolveImage(args) {
	const raw = (args.ImageProvider ?? "").trim();
	if (!raw || IMAGE_OFF_ALIASES.has(raw.toLowerCase())) return null;
	const name = resolveImageProviderName(raw);
	if (name === IMAGE_FOLLOW) return resolveFollowImage(args);
	if (name === IMAGE_SEPARATE) return resolveSeparateImage(args);
	const customId = name && parseProviderId(name);
	if (customId) return resolveCustomImage(args, customId);
	return { ok: false, error: `ImageProvider 填得不对（${raw}）。可以填：off（不出图）、follow（跟随对话模型）、separate（专门出图网站），或在设置面板添加出图网站。` };
}

/**
 * 用自定义站点画图：地址、密钥、请求头用它自己的，模型名取 ImageModel。
 * @param {Record<string, string>} args 参数
 * @param {string} id 自定义服务商的编号
 * @param {{following?:boolean}} [options] following 为 true 时表示由「跟随对话模型」触发
 * @returns {{ok:true,provider:string,label:string,baseURL:string,key:string,model:string,extra:object,userAgent?:string,headers?:object}|{ok:false,error:string,label:string}} 画图配置
 */
function resolveCustomImage(args, id, { following = false } = {}) {
	const profile = readCustom(args, id);
	const failed = error => ({ ok: false, error, label: profile.exists ? profile.name : following ? "跟随对话" : "专门出图网站" });
	if (!profile.exists) return failed(following ? "当前对话服务商已删除，请先重新选择对话服务商或改选专门出图网站。" : "画图用的自定义网站找不到了，可能已经删掉了。请在设置面板的「模型」页重新选。");
	if (!["openai", "responses"].includes(profile.format)) {
		return failed(
			following
				? `当前对话服务商（${profile.name}）的接口格式不能直接出图，请在绘图里改选「专门出图网站」。`
				: `${profile.name} 的接口格式不能画图，画图要选 OpenAI 兼容或 OpenAI Responses 格式的服务商。`,
		);
	}
	const baseURL = normalizeRelayURL(profile.url);
	if (!baseURL) return failed(`${profile.name} 的地址没填，或不是以 http:// 或 https:// 开头。`);
	const model = (args.ImageModel ?? "").trim();
	if (!model) return failed("画图的模型名称（ImageModel）没填。");
	const gone = imagenGone(baseURL, model);
	if (gone) return failed(gone);
	return {
		ok: true,
		provider: customProviderId(id),
		label: profile.name,
		baseURL,
		key: profile.key,
		model,
		extra: {},
		...(profile.userAgent && { userAgent: profile.userAgent }),
		...(Object.keys(profile.headers).length > 0 && { headers: profile.headers }),
	};
}

/**
 * 只整理绘图配置，不要求对话配置完整。设置面板单独测试绘图、列出绘图模型时用。
 * @param {Record<string, string>} args 参数
 * @returns {ReturnType<typeof resolveImage>} 和 resolveConfig(args).image 一样：null 表示没开画图
 */
export const resolveImageConfig = args => resolveImage(args);

/**
 * 内置服务商的地址、格式、模型和密钥。
 * @param {string} name PROVIDERS 里的名称
 * @param {(key: string) => string} text 读取参数
 * @returns {object} 成功时 { ok: true, provider, label, format, baseURL, key, model, vision, site, maxTokensField, thirdParty }（预设带 body 时还有 body）；失败时 { ok: false, error, provider, label, model }
 */
function resolveBuiltin(name, text) {
	const preset = PROVIDERS[name];
	const model = text(`${preset.arg}Model`) || preset.model;
	const key = text(`${preset.arg}Key`).replace(/^Bearer\s+/i, "");
	const failed = error => ({ ok: false, error, provider: name, label: preset.label, model });
	const body = preset.body?.(model) ?? {};

	let baseURL = preset.baseURL;
	let format = preset.format;
	if (name === "relay") {
		baseURL = normalizeRelayURL(text("RelayURL"));
		if (!baseURL) return failed("接口地址（RelayURL）没填，或不是以 http:// 或 https:// 开头。");
		const raw = text("RelayFormat").toLowerCase() || "openai";
		if (!["openai", "anthropic", "claude", "responses"].includes(raw)) return failed(`RelayFormat 只能填 openai、anthropic 或 responses，现在是「${raw}」。`);
		format = raw === "claude" ? "anthropic" : raw;
	}
	if (!model) return failed(`${preset.label} 的模型名称（${preset.arg}Model）没填。`);
	// 自己部署的中转可能不需要密钥，只有官方服务商必须填
	if (!key && name !== "relay") return failed(`${preset.label} 的密钥（${preset.arg}Key）没填。`);
	return {
		ok: true,
		provider: name,
		label: preset.label,
		format,
		baseURL,
		key,
		model,
		vision: preset.vision && !preset.textOnly?.test(model),
		site: name === "relay" ? (/^https?:\/\/[^/]+/i.exec(baseURL)?.[0] ?? "") : preset.site,
		maxTokensField: preset.maxTokensField,
		thirdParty: preset.thirdParty === true,
		...(Object.keys(body).length > 0 && { body }),
	};
}

/**
 * 把参数整理成一份可直接用的配置。
 * @param {Record<string, string>} args parseArgument 的结果（再加上设置面板里保存的）
 * @returns {object} 成功时 { ok: true, provider, label, format, baseURL, key, model, vision, site, maxTokensField, thirdParty, maxTokens, timeout, policy, system, composePrompt, visionPrompt, image, accountText }，
 *   自定义服务商还可能有 apiVersion（Azure）、userAgent、headers、body；
 *   失败时 { ok: false, error, provider?, label?, model? }（面板和 Siri 里直接显示 error）
 */
export function resolveConfig(args) {
	const text = key => args[key] ?? "";
	const name = resolveProviderName(text("Provider") || DEFAULT_PROVIDER);
	if (!name) return { ok: false, error: `Provider 填得不对（${text("Provider")}）。可以填：${Object.keys(PROVIDERS).join("、")}` };

	const customId = parseProviderId(name);
	const base = customId ? resolveCustom(args, customId) : resolveBuiltin(name, text);
	if (!base.ok) return base;

	const image = resolveImage(args);
	const maxTokens = Number.parseInt(text("MaxTokens"), 10);
	return {
		...base,
		maxTokens: maxTokens > 0 ? maxTokens : undefined,
		timeout: Math.min(TIMEOUT.max, Math.max(TIMEOUT.min, Number.parseInt(text("Timeout"), 10) || TIMEOUT.default)),
		policy: text("Policy") || undefined,
		system: text("SystemPrompt") || defaultSystemPrompt(image?.ok === true),
		composePrompt: text("ComposePrompt") || DEFAULT_COMPOSE_PROMPT,
		visionPrompt: text("VisionPrompt") || DEFAULT_VISION_PROMPT,
		image,
		accountText: text("AccountText") || DEFAULT_ACCOUNT_TEXT,
	};
}

/**
 * 把密钥遮成 `sk-a…wxyz` 的样子，用于面板和日志。
 * @param {string} key 密钥
 * @returns {string} 遮蔽后的文本；太短时只说「已填写」
 */
export function maskKey(key) {
	return key.length > 12 ? `${key.slice(0, 4)}…${key.slice(-4)}` : "已填写";
}
