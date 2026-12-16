import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_ACCOUNT_TEXT, IMAGE_PROVIDERS, TIMEOUT, defaultSystemPrompt, maskKey, normalizeRelayURL, parseArgument, resolveConfig, resolveImageConfig } from "../src/config.mjs";
import { DEFAULT_COMPOSE_PROMPT } from "../src/compose.mjs";
import { DEFAULT_VISION_PROMPT } from "../src/vision.mjs";
import { resolveProviderName } from "../src/providers.mjs";
import { argString } from "./helpers.mjs";

test("parseArgument：值里可以放 & = % + 这些字符，不会被截断", () => {
	const system = "回答不要超过100%，1+1=2 & 别的";
	const args = parseArgument(argString({ Provider: "claude", ClaudeKey: "sk-ant-abc==", SystemPrompt: system, LogLevel: "INFO" }));
	assert.equal(args.Provider, "claude");
	assert.equal(args.ClaudeKey, "sk-ant-abc==");
	assert.equal(args.SystemPrompt, system);
	assert.equal(args.LogLevel, "INFO");
});

test("parseArgument：空值、Surge 把默认值引号带进来的 \"\"值\"\" 写法、未替换的占位符", () => {
	const args = parseArgument('A=""""&B=""grok""&C="{{{C}}}"&D="  带空格  "&E=""');
	assert.equal(args.A, "");
	assert.equal(args.E, "");
	assert.equal(args.B, "grok");
	assert.equal(args.C, "");
	assert.equal(args.D, "带空格");
});

test("parseArgument：账号名模板里的单层花括号和中点不会被当成占位符", () => {
	assert.equal(parseArgument(argString({ AccountText: "{model} · {balance}" })).AccountText, "{model} · {balance}");
});

test("parseArgument：没有引号的写法、对象形式、空输入", () => {
	assert.deepEqual(parseArgument("Provider=grok&GrokKey=abc"), { Provider: "grok", GrokKey: "abc" });
	assert.deepEqual(parseArgument({ Provider: "grok", n: 5, x: null }), { Provider: "grok", n: "5", x: "" });
	assert.deepEqual(parseArgument(undefined), {});
	assert.deepEqual(parseArgument(""), {});
	assert.deepEqual(parseArgument({ on: true, off: false }), { on: "1", off: "0" }, "对象里的开关变成 1 / 0");
});

test("parseArgument：Stash 的 JSON 文本——字符串原样，开关 true / false 变成 1 / 0，数字变文字，null 变空", () => {
	const text = '{"Provider":"relay","RelayKey":"a=b&c","EnableChat":true,"EnableVision":false,"MaxTokens":"","Timeout":60,"Policy":null}';
	assert.deepEqual(parseArgument(text), { Provider: "relay", RelayKey: "a=b&c", EnableChat: "1", EnableVision: "0", MaxTokens: "", Timeout: "60", Policy: "" });
	assert.equal(parseArgument('  {"A":"前面有空白"}').A, "前面有空白");
	assert.equal(parseArgument('{"S":"引号 \\" 换行\\n 反斜杠 \\\\ 花括号 {{{X}}} 后面"}').S, '引号 " 换行\n 反斜杠 \\ 花括号 {{{X}}} 后面');
	assert.equal(parseArgument('{"S":"{{{S}}}"}').S, "", "未替换的占位符照旧当作空");
});

test("parseArgument：Stash 没把参数代进去（模板原样留着）、JSON 不完整、不是对象，都当作没有参数", () => {
	assert.deepEqual(parseArgument('{"Provider":${args.Provider|json},"EnableChat":${args.EnableChat|json}}'), {});
	assert.deepEqual(parseArgument('{"Provider":"grok"'), {});
	assert.deepEqual(parseArgument('{"RelayKey":"a=b&c=d"'), {}, "解不开的 JSON 里有 = 和 & 也不当成 a=1&b=2 去拆");
	assert.deepEqual(parseArgument("{}"), {});
	assert.deepEqual(parseArgument("[1,2]"), {});
	assert.deepEqual(parseArgument("null"), {});
});

test("resolveProviderName：别名与不区分大小写，自定义编号和原型链保护", () => {
	assert.equal(resolveProviderName("relay"), "relay");
	assert.equal(resolveProviderName("custom"), "relay");
	assert.equal(resolveProviderName("default"), "relay");
	assert.equal(resolveProviderName("中转"), "relay");
	assert.equal(resolveProviderName("默认接口"), "relay");
	assert.equal(resolveProviderName("custom:AB12cd"), "custom:ab12cd");
	assert.equal(resolveProviderName("grok"), null);
	assert.equal(resolveProviderName("constructor"), null);
	assert.equal(resolveProviderName("unknown"), null);
});

test("resolveConfig：默认接口只需地址和模型，密钥可选；缺少地址或模型时给出原因", () => {
	const missing = resolveConfig({});
	assert.equal(missing.ok, false);
	assert.match(missing.error, /接口地址（RelayURL）没填/);
	assert.equal(missing.label, "默认接口");

	const missingModel = resolveConfig({ RelayURL: "https://api.example.com" });
	assert.equal(missingModel.ok, false);
	assert.match(missingModel.error, /默认接口 的模型名称（RelayModel）没填/);

	const cfg = resolveConfig({ RelayURL: "https://api.example.com", RelayKey: "sk-123", RelayModel: "gpt-5" });
	assert.equal(cfg.ok, true);
	assert.deepEqual([cfg.provider, cfg.label, cfg.format, cfg.baseURL, cfg.key, cfg.model, cfg.vision, cfg.thirdParty], ["relay", "默认接口", "openai", "https://api.example.com/v1", "sk-123", "gpt-5", true, true]);
	assert.equal(cfg.system, defaultSystemPrompt(false));
	assert.equal(cfg.timeout, 60);
	assert.equal(cfg.maxTokens, undefined);
	assert.equal(cfg.policy, undefined);
	assert.equal(cfg.image, null);
	assert.equal(cfg.accountText, DEFAULT_ACCOUNT_TEXT);
	assert.equal(DEFAULT_ACCOUNT_TEXT, "{model}");
});

test("resolveConfig：Provider 填错时给出可选项；密钥前面多写的 Bearer 会被去掉", () => {
	const bad = resolveConfig({ Provider: "bard" });
	assert.equal(bad.ok, false);
	assert.match(bad.error, /bard/);
	assert.match(bad.error, /relay/);
	assert.equal(resolveConfig({ RelayURL: "https://a.com", RelayKey: "Bearer sk-1", RelayModel: "m" }).key, "sk-1");
});

test("resolveConfig：接口地址规范化、支持 openai / anthropic / responses 三种格式、可以不填密钥", () => {
	assert.equal(resolveConfig({ RelayURL: "https://api.example.com", RelayModel: "m" }).baseURL, "https://api.example.com/v1");
	assert.equal(resolveConfig({ RelayURL: "https://api.example.com/", RelayModel: "m" }).baseURL, "https://api.example.com/v1");
	assert.equal(resolveConfig({ RelayURL: "http://1.2.3.4:3100/v1/", RelayModel: "m" }).baseURL, "http://1.2.3.4:3100/v1");
	assert.equal(resolveConfig({ RelayURL: "https://x.com/api/paas/v4", RelayModel: "m" }).baseURL, "https://x.com/api/paas/v4");

	const ok = resolveConfig({ RelayURL: "https://api.example.com/v1", RelayModel: "gpt-4o" });
	assert.deepEqual([ok.ok, ok.key, ok.format, ok.site], [true, "", "openai", "https://api.example.com"]);
	assert.equal(resolveConfig({ RelayURL: "https://a.com", RelayModel: "m", RelayFormat: "Claude" }).format, "anthropic");
	assert.equal(resolveConfig({ RelayURL: "https://a.com", RelayModel: "m", RelayFormat: "responses" }).format, "responses");

	assert.match(resolveConfig({ RelayModel: "m" }).error, /RelayURL/);
	assert.match(resolveConfig({ RelayURL: "example.com/v1", RelayModel: "m" }).error, /http/);
	assert.match(resolveConfig({ RelayURL: "https://a.com" }).error, /RelayModel/);
	assert.match(resolveConfig({ RelayURL: "https://a.com", RelayModel: "m", RelayFormat: "gemini" }).error, /RelayFormat/);
});

test("resolveConfig：超时限定在 10~110 秒，MaxTokens / Policy / SystemPrompt / AccountText", () => {
	const base = { RelayURL: "https://a.com/v1", RelayKey: "k", RelayModel: "m" };
	assert.equal(resolveConfig({ ...base, Timeout: "5" }).timeout, 10);
	assert.equal(resolveConfig({ ...base, Timeout: "999" }).timeout, 110);
	assert.equal(resolveConfig({ ...base, Timeout: "abc" }).timeout, 60);
	assert.equal(resolveConfig({ ...base, Timeout: "90" }).timeout, 90);
	assert.equal(resolveConfig({ ...base, MaxTokens: "2048" }).maxTokens, 2048);
	assert.equal(resolveConfig({ ...base, MaxTokens: "-5" }).maxTokens, undefined);
	assert.equal(resolveConfig({ ...base, Policy: "我的节点" }).policy, "我的节点");
	assert.equal(resolveConfig({ ...base, SystemPrompt: "只说中文" }).system, "只说中文");
	assert.equal(resolveConfig({ ...base, AccountText: "{provider}" }).accountText, "{provider}");
});

test("画图配置：留空或 off 就是不画；用默认接口画图时地址和模型名必填，密钥可以不填", () => {
	const chat = { RelayURL: "https://img.example.com", RelayKey: "k", RelayModel: "m" };
	assert.equal(resolveConfig(chat).image, null);
	assert.equal(resolveConfig({ ...chat, ImageProvider: "off" }).image, null);
	assert.equal(resolveConfig({ ...chat, ImageProvider: "OFF" }).image, null);

	const ok = resolveConfig({ RelayURL: "https://img.example.com", RelayModel: "m", ImageProvider: "follow", ImageModel: "flux" }).image;
	assert.deepEqual([ok.ok, ok.provider, ok.following, ok.label, ok.baseURL, ok.key, ok.model], [true, "follow", "relay", "默认接口", "https://img.example.com/v1", "", "flux"]);
	// 旧写法 relay 仍作为 follow 别名兼容
	const legacy = resolveConfig({ RelayURL: "https://img.example.com", RelayModel: "m", ImageProvider: "relay", ImageModel: "flux" }).image;
	assert.deepEqual([legacy.ok, legacy.provider, legacy.baseURL], [true, "follow", "https://img.example.com/v1"]);
	// 跟随对话模型：对话切到自定义站点时，画图自动跟着用这个自定义站点的地址、密钥和请求头
	const followCustom = resolveConfig({
		Provider: "custom:abc123",
		CustomIds: "abc123",
		Custom_abc123_Name: "对话站",
		Custom_abc123_Format: "openai",
		Custom_abc123_URL: "https://chat-custom.example.com",
		Custom_abc123_Key: "sk-custom-chat",
		Custom_abc123_Model: "gpt-5",
		Custom_abc123_Headers: "X-Site: 1",
		ImageProvider: "follow",
		ImageModel: "flux-pro",
	}).image;
	assert.deepEqual([followCustom.ok, followCustom.provider, followCustom.following, followCustom.label, followCustom.baseURL, followCustom.key, followCustom.model], [true, "follow", "custom:abc123", "对话站", "https://chat-custom.example.com/v1", "sk-custom-chat", "flux-pro"]);
	assert.deepEqual(followCustom.headers, { "X-Site": "1" });
	assert.match(resolveConfig({ ...chat, ImageProvider: "follow" }).image.error, /ImageModel/);
	assert.match(resolveImageConfig({ ImageProvider: "follow", ImageModel: "flux" }).error, /RelayURL/);

	// 专门出图网站：地址和密钥独立于对话，密钥可留空，支持中文别名
	const sep = resolveConfig({ ...chat, ImageProvider: "separate", ImageURL: "https://draw.example.com", ImageKey: "Bearer sk-draw", ImageModel: "gpt-image-1" }).image;
	assert.deepEqual([sep.ok, sep.provider, sep.label, sep.baseURL, sep.key, sep.model], [true, "separate", "专门出图网站", "https://draw.example.com/v1", "sk-draw", "gpt-image-1"]);
	const sepNoKey = resolveConfig({ ...chat, ImageProvider: "专门出图", ImageURL: "http://127.0.0.1:8080/v1", ImageModel: "sdxl" }).image;
	assert.deepEqual([sepNoKey.ok, sepNoKey.provider, sepNoKey.key, sepNoKey.baseURL], [true, "separate", "", "http://127.0.0.1:8080/v1"]);
	assert.match(resolveConfig({ ...chat, ImageProvider: "separate", ImageModel: "flux" }).image.error, /ImageURL/);
	assert.match(resolveConfig({ ...chat, ImageProvider: "separate", ImageURL: "https://draw.example.com" }).image.error, /ImageModel/);
});

test("画图配置：Imagen 已从 Gemini API 下线，指向 Google 地址时直说该换什么；别的地址不拦", () => {
	for (const model of ["imagen-3.0-generate-002", "imagen-4.0-generate-001", "models/imagen-4.0-fast-generate-001", "IMAGEN-3"]) {
		const image = resolveConfig({ RelayURL: "https://generativelanguage.googleapis.com/v1beta/openai", RelayModel: "gemini-2.5-flash", ImageProvider: "relay", ImageModel: model }).image;
		assert.deepEqual([image.ok, image.label], [false, "默认接口"], model);
		assert.match(image.error, /Imagen 系列已经从 Gemini API 下线，请把绘图模型（ImageModel）改成 gemini-nano-banana-3。/, model);
	}
	assert.equal(resolveConfig({ RelayURL: "https://img.example.com", RelayModel: "m", ImageProvider: "relay", ImageModel: "imagen-3.0-generate-002" }).image.ok, true, "别家的中转叫 imagen 照常放行");
});

test("画图配置有问题时不影响对话，只在 image 里说明原因", () => {
	const missingModel = resolveConfig({ RelayURL: "https://a.com/v1", RelayModel: "m", ImageProvider: "relay" });
	assert.equal(missingModel.ok, true);
	assert.deepEqual([missingModel.image.ok, missingModel.image.label], [false, "默认接口"]);
	assert.match(missingModel.image.error, /ImageModel/);
	const unknown = resolveConfig({ RelayURL: "https://a.com/v1", RelayModel: "m", ImageProvider: "nope" }).image;
	assert.equal(unknown.ok, false);
	assert.match(unknown.error, /nope/);
	assert.match(unknown.error, /off（不出图）、follow（跟随对话模型）、separate（专门出图网站）/);
});

test("内置系统提示词：只有画图配好了才会要求模型调用画图工具；视频一律说明做不了", () => {
	const canDraw = defaultSystemPrompt(true);
	const cannot = defaultSystemPrompt(false);
	assert.match(canDraw, /generate_image/);
	assert.doesNotMatch(cannot, /generate_image/);
	assert.match(cannot, /不能直接画图/);
	for (const prompt of [canDraw, cannot]) {
		assert.match(prompt, /视频/);
		assert.match(prompt, /不要使用 emoji/);
	}
	assert.equal(resolveConfig({ RelayURL: "https://a.com/v1", RelayModel: "m", ImageProvider: "relay", ImageModel: "flux" }).system, canDraw);
	assert.equal(resolveConfig({ RelayURL: "https://a.com/v1", RelayModel: "m", ImageProvider: "relay" }).system, cannot, "画图没配好时按不能画图处理");
});

test("maskKey：只露出头尾，太短就不露", () => {
	assert.equal(maskKey("xai-abcdefghijklmnop"), "xai-…mnop");
	assert.equal(maskKey("short"), "已填写");
});

test("内置系统提示词说明了「问千问」「让千问」只是唤起方式，不是要模型去问别人", () => {
	for (const canDraw of [true, false]) assert.match(defaultSystemPrompt(canDraw), /问千问.*这只是唤起方式/);
});

test("内置系统提示词要求日期、星期、时间类的问题以「当前时间」为准", () => {
	for (const canDraw of [true, false]) assert.match(defaultSystemPrompt(canDraw), /以系统提示最后给出的「当前时间」为准/);
});

test("resolveImageConfig：只看绘图配置，对话配置没配好也能得到结果；没选或 off 是 null", () => {
	assert.equal(resolveImageConfig({}), null);
	assert.equal(resolveImageConfig({ ImageProvider: "" }), null);
	assert.equal(resolveImageConfig({ ImageProvider: "off" }), null);
	assert.match(resolveImageConfig({ ImageProvider: "claude" }).error, /ImageProvider 填得不对/);
	// 对话模型没填时，resolveConfig 拿不到 image，这个函数可以
	const args = { ImageProvider: "relay", RelayURL: "https://a.com", ImageModel: "i" };
	assert.equal(resolveConfig(args).image, undefined);
	assert.equal(resolveImageConfig(args).ok, true);
});

test("normalizeRelayURL、TIMEOUT、IMAGE_PROVIDERS：设置面板的校验规则和配置共用同一份", () => {
	assert.equal(normalizeRelayURL("https://a.com/"), "https://a.com/v1");
	assert.equal(normalizeRelayURL("https://a.com/v1/"), "https://a.com/v1");
	assert.equal(normalizeRelayURL("a.com"), "");
	assert.deepEqual(TIMEOUT, { default: 60, min: 10, max: 110 });
	assert.deepEqual(IMAGE_PROVIDERS, ["relay"]);
});

test("创作提示词：不填用内置的，填了用填的；和对话的系统提示词互不影响", () => {
	const base = { RelayURL: "https://a.com/v1", RelayModel: "m" };
	assert.equal(resolveConfig(base).composePrompt, DEFAULT_COMPOSE_PROMPT);
	assert.equal(resolveConfig({ ...base, ComposePrompt: "" }).composePrompt, DEFAULT_COMPOSE_PROMPT);
	assert.equal(resolveConfig({ ...base, ComposePrompt: "你是写文言文的先生。" }).composePrompt, "你是写文言文的先生。");

	const onlySystem = resolveConfig({ ...base, SystemPrompt: "对话提示词" });
	assert.deepEqual([onlySystem.system, onlySystem.composePrompt], ["对话提示词", DEFAULT_COMPOSE_PROMPT]);
	const onlyCompose = resolveConfig({ ...base, ComposePrompt: "创作提示词" });
	assert.deepEqual([onlyCompose.system, onlyCompose.composePrompt], [defaultSystemPrompt(false), "创作提示词"]);
});

test("创作提示词：从模块参数里读出来，引号包着、两端有空白也行", () => {
	const args = parseArgument(argString({ RelayURL: "https://a.com/v1", RelayModel: "m", ComposePrompt: "  你是写手，写短一点 & 别啰嗦  " }));
	assert.equal(resolveConfig(args).composePrompt, "你是写手，写短一点 & 别啰嗦");
});

test("视觉智能提示词：不填用内置的，填了用填的；和对话、创作的提示词互不影响", () => {
	const base = { RelayURL: "https://a.com/v1", RelayModel: "m" };
	assert.equal(resolveConfig(base).visionPrompt, DEFAULT_VISION_PROMPT);
	assert.equal(resolveConfig({ ...base, VisionPrompt: "" }).visionPrompt, DEFAULT_VISION_PROMPT);
	const custom = resolveConfig({ ...base, VisionPrompt: "你是识图专家" });
	assert.deepEqual([custom.visionPrompt, custom.system, custom.composePrompt], ["你是识图专家", defaultSystemPrompt(false), DEFAULT_COMPOSE_PROMPT]);
	const other = resolveConfig({ ...base, SystemPrompt: "S", ComposePrompt: "C" });
	assert.equal(other.visionPrompt, DEFAULT_VISION_PROMPT);
});
