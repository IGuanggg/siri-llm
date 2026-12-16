import { customProviderId, parseProviderId } from "./custom.mjs";

/**
 * 默认接口表。所有服务统一走自定义 Base URL，不再内置硬编码的官方服务商列表；
 * 如需同时管理多个站点（OpenRouter、硅基流动、本机 Ollama、Azure 等），可在设置面板里「+ 添加服务商……」（见 custom.mjs），Provider 存为 custom:<编号>。
 *
 * - format：接口格式（默认 openai，可通过 RelayFormat 切为 anthropic 或 responses）
 * - arg：模块参数的前缀（Relay → RelayKey / RelayModel）
 * - vision：默认支持识图
 * - image：开启画图时走 /images/generations（Google 地址自动走 Gemini 原生接口，见 image.mjs）
 * - thirdParty：第三方中转或自建接口；Claude 格式时认证头两种都带，见 llm.mjs 的 authHeaders
 */
export const PROVIDERS = {
	// 地址、格式、模型名均由用户自定义；模型名留空时自动从网站 /models 获取
	relay: { label: "默认接口", arg: "Relay", format: "openai", baseURL: "", model: "", vision: true, site: "", image: { model: "" }, thirdParty: true },
};

/** 没填 Provider 时固定走默认接口（填好 Base URL 和密钥即可自动获取模型） */
export const DEFAULT_PROVIDER = "relay";

/** 常见的别名 */
const ALIASES = { custom: "relay", default: "relay", 中转: "relay", 默认接口: "relay" };

/**
 * 把用户填的服务商名字规范成内置名称，或者 custom:<编号>（自定义服务商，在不在由 resolveConfig 再查）。
 * @param {string} value 用户填写的值，不区分大小写
 * @returns {string|null} 内置名称或 custom:<编号>；不认识时返回 null
 */
export function resolveProviderName(value) {
	const name = String(value ?? "")
		.trim()
		.toLowerCase();
	const custom = parseProviderId(name);
	if (custom) return customProviderId(custom);
	const resolved = Object.hasOwn(ALIASES, name) ? ALIASES[name] : name;
	return Object.hasOwn(PROVIDERS, resolved) ? resolved : null;
}
