import { resolveConfig } from "./config.mjs";
import { customName, parseProviderId, readCustom } from "./custom.mjs";
import { fetch } from "./deps.mjs";
import { headerOf } from "./headers.mjs";
import { UpstreamError, apiRoot, errorMessage, failureText, notJsonError, requestHeaders } from "./llm.mjs";
import { log } from "./log.mjs";
import { DEFAULT_PROVIDER, resolveProviderName } from "./providers.mjs";
import { readState, saveAutoModel } from "./state.mjs";
import { normalizeRelayURL } from "./urls.mjs";

/** 最多返回多少个模型名（大型中转站可能列出上千个，放宽上限避免按字母截断常用模型） */
const MAX_MODELS = 2000;
/** 自动获取的默认模型缓存多久（毫秒） */
const AUTO_MODEL_TTL = 10 * 60 * 1000;

/** 不是用来对话的模型：嵌入、重排、语音、审核、画图 / 视频生成。选对话模型时默认藏起来 */
const NOT_CHAT = /embed|rerank|tts|transcribe|whisper|moderation|dall-e|gpt-image|imagen|nano-banana|gemini-[a-z0-9.-]*-image|stable-diffusion|sdxl|flux|seedream|seedance|kling|cogview|recraft|grok-imagine/i;

/**
 * 这个模型名看起来是不是用来对话的（按名字判断，只用来整理列表，不影响能不能填）。
 * @param {string} id 模型名
 * @returns {boolean} 不像嵌入、语音、画图这类模型就返回 true
 */
export const isChatModel = id => !NOT_CHAT.test(id);

/**
 * 密钥的指纹，用来判断自动获取的模型缓存是不是对应当前地址和密钥。只存指纹，不存密钥本身。
 * @param {string} text 原文
 * @returns {string} 十六进制指纹
 */
function fingerprint(text) {
	let hash = 5381;
	for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
	return (hash >>> 0).toString(16);
}

/**
 * 构造「列出模型」的请求：OpenAI 兼容（含 Responses）的是 GET {前缀}/models，Claude 是 GET {前缀}/models?limit=1000。
 * 自定义服务商里设的 User-Agent 和额外请求头也会带上（有的中转没有它们连模型列表都不给看）。
 * @param {{format:string,provider:string,baseURL:string,key:string,userAgent?:string,headers?:object}} source 对话配置（resolveConfig 的成功结果），或画图的配置加上 format: "openai"
 * @returns {{url:string,headers:Record<string,string>}} 请求
 */
export function buildModelsRequest(source) {
	const root = apiRoot(source.baseURL);
	return {
		url: source.format === "anthropic" ? `${root}/models?limit=1000` : `${root}/models`,
		headers: requestHeaders(source),
	};
}

/**
 * 针对中转和自定义服务商，列出可能的模型列表地址（第一个永远是标准地址，仅在 404/405/非 JSON 等路径不匹配时才尝试候选）。
 * @param {{format:string,provider:string,baseURL:string,thirdParty?:boolean}} source 配置
 * @returns {string[]} 去重后的候选地址
 */
export function modelCandidateUrls(source) {
	const root = apiRoot(source.baseURL);
	const primary = source.format === "anthropic" ? `${root}/models?limit=1000` : `${root}/models`;
	const urls = [primary];
	if (!source.thirdParty && source.provider !== "relay") return urls;
	if (source.format === "anthropic") urls.push(`${root}/models`);
	if (!/\/v\d+(?:[a-z0-9-]*)?(?:\/openai)?$/i.test(root)) urls.push(`${root}/v1/models`);
	const stripped = root.replace(/\/v1$/i, "");
	if (stripped !== root && /^https?:\/\/[^/]+$/i.test(stripped)) urls.push(`${stripped}/models`);
	return [...new Set(urls)];
}

/** 哪些错误属于「接口路径或查询参数不对」，值得试一下候选地址；401/403（密钥问题）和网络失败绝不重试 */
const shouldTryFallback = (error, url) => {
	if (!(error instanceof UpstreamError)) return false;
	if (error.status === 404 || error.status === 405) return true;
	if (error.status === 400 && url.includes("?")) return true;
	return error.status === undefined && /JSON|\u5185\u5bb9\u662f\u7a7a\u7684/.test(error.message);
};

/**
 * 从「列出模型」的返回里取出模型名：去重、按字母排序。
 * 兼容 { data: [{ id }] }（OpenAI、Claude、One-API / New-API）、{ models: [...] }（Gemini / Ollama）、
 * { data: { data / models / list: [...] } }、{ result: [...] }、直接数组，以及 Gemini 带的 models/ 前缀。
 * @param {number} status HTTP 状态码
 * @param {string} body 响应体文本
 * @param {string} [contentType] 响应的 Content-Type（只用在「内容是空的」的报错里）
 * @returns {string[]} 模型名
 * @throws {UpstreamError} 状态码不是 2xx、内容不是 JSON、或上游返回了错误信息时
 */
export function parseModels(status, body, contentType) {
	if (status < 200 || status >= 300) throw new UpstreamError(`上游返回 ${status}：${errorMessage(body)}`, status);
	let json;
	try {
		json = JSON.parse(body);
	} catch {
		throw notJsonError(status, body, contentType);
	}
	if (json?.error) throw new UpstreamError(`上游报错：${errorMessage(JSON.stringify(json))}`);
	const list = Array.isArray(json)
		? json
		: Array.isArray(json?.data)
			? json.data
			: Array.isArray(json?.models)
				? json.models
				: Array.isArray(json?.result)
					? json.result
					: (json?.data?.data ?? json?.data?.models ?? json?.data?.list);
	if (!Array.isArray(list) && json?.success === false && json?.message) throw new UpstreamError(`上游报错：${errorMessage(JSON.stringify(json))}`);
	const ids = (Array.isArray(list) ? list : [])
		.map(item => (typeof item === "string" ? item : (item?.id ?? item?.model ?? item?.name)))
		.filter(id => typeof id === "string" && id.trim() !== "")
		.map(id => id.trim().replace(/^models\//, ""));
	return [...new Set(ids)].sort().slice(0, MAX_MODELS);
}

/**
 * 向服务商要一份可用的模型列表。对第三方中转在路径不匹配时自动回退常见地址（/models、/v1/models 等）。
 * @param {{format:string,provider:string,baseURL:string,key:string,policy?:string,userAgent?:string,headers?:object,thirdParty?:boolean}} source 对话配置，或画图的配置加上 format: "openai" 和 policy
 * @param {{timeout?:number}} [options] 超时（秒）
 * @returns {Promise<string[]>} 模型名
 * @throws {UpstreamError} 网络失败、非 2xx、返回里没有模型信息时，message 是可直接给用户看的中文
 */
export async function listModels(source, { timeout = 15 } = {}) {
	if (source.format === "azure") throw new UpstreamError("Azure OpenAI 没法列出部署，请直接填部署名称。");
	const { headers } = buildModelsRequest(source);
	const candidates = modelCandidateUrls(source);
	let firstError;
	for (let index = 0; index < candidates.length; index++) {
		const url = candidates[index];
		let response;
		try {
			response = await fetch({ url, method: "GET", headers, timeout, ...(source.policy && { policy: source.policy }) });
		} catch (error) {
			throw new UpstreamError(`连不上模型服务：${failureText(error)}`);
		}
		try {
			const models = parseModels(response.status, typeof response.body === "string" ? response.body : "", headerOf(response.headers, "content-type"));
			if (models.length > 0 || index === candidates.length - 1) return models;
			if (!firstError) firstError = null;
		} catch (error) {
			if (!firstError) firstError = error;
			if (index < candidates.length - 1 && shouldTryFallback(error, url)) continue;
			throw firstError;
		}
	}
	if (firstError) throw firstError;
	return [];
}

/**
 * 从服务商返回的模型列表里挑一个默认对话模型（优先看起来像对话的模型，否则取第一个）。
 * @param {string[]} models 模型名列表
 * @returns {string} 选出的模型名；列表为空时返回空字符串
 */
export function pickDefaultModel(models) {
	if (!Array.isArray(models) || models.length === 0) return "";
	return models.find(isChatModel) ?? models[0];
}

/**
 * 判断当前参数是不是「已经填好了中转 / 自定义服务商的地址，只差模型名没填」。
 * 这种情况可以自动去网站拉取 /models，挑一个可用模型，不用用户手填。
 * @param {Record<string, string>} args 当前生效的参数
 * @returns {{field:string,source:{provider:string,format:string,baseURL:string,key:string,policy?:string,userAgent?:string,headers?:object,thirdParty:true}}|null} 可自动获取时返回对应字段和请求配置，否则 null
 */
export function discoverableSource(args) {
	const text = key => String(args?.[key] ?? "").trim();
	const name = resolveProviderName(text("Provider") || DEFAULT_PROVIDER);
	if (!name) return null;
	const policy = text("Policy") || undefined;
	if (name === "relay") {
		if (text("RelayModel")) return null;
		const baseURL = normalizeRelayURL(text("RelayURL"));
		if (!baseURL) return null;
		const raw = text("RelayFormat").toLowerCase() || "openai";
		if (!["openai", "anthropic", "claude", "responses"].includes(raw)) return null;
		return {
			field: "RelayModel",
			source: {
				provider: "relay",
				format: raw === "claude" ? "anthropic" : raw,
				baseURL,
				key: text("RelayKey").replace(/^Bearer\s+/i, ""),
				...(policy && { policy }),
				thirdParty: true,
			},
		};
	}
	const customId = parseProviderId(name);
	if (!customId) return null;
	const profile = readCustom(args, customId);
	if (!profile.exists || profile.format === "azure" || profile.model) return null;
	const baseURL = normalizeRelayURL(profile.url);
	if (!baseURL) return null;
	return {
		field: customName(customId, "Model"),
		source: {
			provider: name,
			format: profile.format,
			baseURL,
			key: profile.key,
			...(policy && { policy }),
			...(profile.userAgent && { userAgent: profile.userAgent }),
			...(Object.keys(profile.headers).length > 0 && { headers: profile.headers }),
			thirdParty: true,
		},
	};
}

/** 缓存标识：服务商 + 格式 + 地址 + 密钥指纹（不存密钥原文） */
const autoModelId = source => `${source.provider}:${source.format}:${source.baseURL}:${fingerprint(source.key ?? "")}`;

/**
 * 只读缓存里的自动获取模型（不发网络请求）。
 * @param {Record<string, string>} args 当前生效的参数
 * @returns {{field:string,model:string,chatCount:number,total:number,t:number}|undefined} 命中的缓存；没有或地址/密钥变了返回 undefined
 */
export function cachedAutoModel(args) {
	const target = discoverableSource(args);
	if (!target) return undefined;
	const saved = readState().autoModel;
	if (!saved || saved.id !== autoModelId(target.source) || !saved.model) return undefined;
	return { field: target.field, model: saved.model, chatCount: saved.chatCount ?? 0, total: saved.total ?? 0, t: saved.t ?? 0 };
}

/**
 * 解析配置；如果用户用的是中转或自定义服务商、已经填好地址和密钥但把模型名留空，
 * 自动请求网站模型列表并选用第一个可用的对话模型（结果按地址和密钥指纹缓存 10 分钟）。
 * @param {Record<string, string>} args 当前生效的参数
 * @param {{timeout?:number,force?:boolean}} [options] timeout 是拉取模型列表的超时（秒）；force 为 true 时忽略缓存重新拉取
 * @returns {Promise<{cfg:object,auto:boolean,discovered?:{model:string,chatCount:number,total:number}}>} 解析结果
 */
export async function resolveConfigWithAutoModel(args, { timeout = 15, force = false } = {}) {
	const cfg = resolveConfig(args);
	if (cfg.ok) return { cfg, auto: false };
	const target = discoverableSource(args);
	if (!target) return { cfg, auto: false };
	const id = autoModelId(target.source);
	const saved = readState().autoModel;
	const cached = saved?.id === id && saved.model ? saved : undefined;
	if (cached && !force && Date.now() - (cached.t ?? 0) < AUTO_MODEL_TTL) {
		return {
			cfg: resolveConfig({ ...args, [target.field]: cached.model }),
			auto: true,
			discovered: { model: cached.model, chatCount: cached.chatCount ?? 0, total: cached.total ?? 0 },
		};
	}
	try {
		const all = await listModels(target.source, { timeout });
		const picked = pickDefaultModel(all);
		if (!picked) {
			return { cfg: { ...cfg, error: "网站没有返回任何可用模型，请检查接口地址或在设置面板手动填写模型名称。" }, auto: false };
		}
		const chatCount = all.filter(isChatModel).length;
		const discovered = { model: picked, chatCount, total: all.length };
		saveAutoModel({ id, ...discovered });
		log.info(`自动获取模型成功：共 ${all.length} 个，当前使用 ${picked}`);
		return { cfg: resolveConfig({ ...args, [target.field]: picked }), auto: true, discovered };
	} catch (error) {
		if (cached && !force) {
			log.warn(`刷新模型列表失败，沿用上次自动获取的模型 ${cached.model}：${failureText(error)}`);
			return {
				cfg: resolveConfig({ ...args, [target.field]: cached.model }),
				auto: true,
				discovered: { model: cached.model, chatCount: cached.chatCount ?? 0, total: cached.total ?? 0 },
			};
		}
		return { cfg: { ...cfg, error: `自动获取模型失败：${failureText(error)}` }, auto: false };
	}
}
