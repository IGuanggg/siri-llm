import assert from "node:assert/strict";
import { test } from "node:test";
import { surge } from "./surge-global.mjs";
import { UpstreamError, apiRoot, authHeaders } from "../src/llm.mjs";
import { buildModelsRequest, cachedAutoModel, isChatModel, listModels, modelCandidateUrls, parseModels, pickDefaultModel, resolveConfigWithAutoModel } from "../src/models.mjs";
import { reply, startUpstream } from "./helpers.mjs";

test("apiRoot：去掉末尾的 /chat/completions 或 /messages 和多余的斜杠，其余原样", () => {
	assert.equal(apiRoot("https://api.x.ai/v1"), "https://api.x.ai/v1");
	assert.equal(apiRoot(" https://api.x.ai/v1/ "), "https://api.x.ai/v1");
	assert.equal(apiRoot("https://a.com/v1/chat/completions"), "https://a.com/v1");
	assert.equal(apiRoot("https://a.com/v1/chat/completions/"), "https://a.com/v1");
	assert.equal(apiRoot("https://api.anthropic.com/v1/messages"), "https://api.anthropic.com/v1");
	assert.equal(apiRoot("https://a.com/messages-api/v1"), "https://a.com/messages-api/v1");
});

test("authHeaders：OpenAI 格式用 Bearer；Claude 官方只用 x-api-key；Claude 格式的中转两种都带；没有密钥就不带", () => {
	assert.deepEqual(authHeaders({ format: "openai", provider: "grok", key: "k" }), { Authorization: "Bearer k" });
	assert.deepEqual(authHeaders({ format: "openai", provider: "relay", key: "" }), {});
	assert.deepEqual(authHeaders({ format: "anthropic", provider: "claude", key: "k" }), { "anthropic-version": "2023-06-01", "x-api-key": "k" });
	assert.deepEqual(authHeaders({ format: "anthropic", provider: "relay", key: "k" }), { "anthropic-version": "2023-06-01", "x-api-key": "k", Authorization: "Bearer k" });
	assert.deepEqual(authHeaders({ format: "anthropic", provider: "relay", key: "" }), { "anthropic-version": "2023-06-01" });
});

test("buildModelsRequest：OpenAI 格式是 GET {前缀}/models；Claude 格式带 limit；填了完整接口地址也能找对前缀", () => {
	const openai = buildModelsRequest({ format: "openai", provider: "grok", baseURL: "https://api.x.ai/v1", key: "xai-k" });
	assert.equal(openai.url, "https://api.x.ai/v1/models");
	assert.equal(openai.headers.Authorization, "Bearer xai-k");
	assert.equal(openai.headers.Accept, "application/json");
	assert.ok(openai.headers["User-Agent"]);
	assert.ok(!("Content-Type" in openai.headers), "GET 不带请求体，不需要 Content-Type");

	const claude = buildModelsRequest({ format: "anthropic", provider: "claude", baseURL: "https://api.anthropic.com/v1", key: "sk-ant" });
	assert.equal(claude.url, "https://api.anthropic.com/v1/models?limit=1000");
	assert.equal(claude.headers["x-api-key"], "sk-ant");
	assert.equal(claude.headers["anthropic-version"], "2023-06-01");

	assert.equal(buildModelsRequest({ format: "openai", provider: "relay", baseURL: "https://a.com/v1/chat/completions", key: "" }).url, "https://a.com/v1/models");
	assert.equal(buildModelsRequest({ format: "anthropic", provider: "relay", baseURL: "https://a.com/v1/messages", key: "k" }).url, "https://a.com/v1/models?limit=1000");
});

test("parseModels：OpenAI / Claude 的 { data: [{ id }] }、{ models: [...] }、直接数组、纯文字数组都认", () => {
	assert.deepEqual(parseModels(200, JSON.stringify({ object: "list", data: [{ id: "gpt-5" }, { id: "gpt-4o" }] })), ["gpt-4o", "gpt-5"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ data: [{ id: "claude-b", display_name: "B" }, { id: "claude-a" }], has_more: false })), ["claude-a", "claude-b"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ models: [{ name: "m2" }, { name: "m1" }] })), ["m1", "m2"]);
	assert.deepEqual(parseModels(200, JSON.stringify([{ id: "b" }, "a"])), ["a", "b"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ data: ["z", "y"] })), ["y", "z"]);
});

test("parseModels：去重、排序、去掉 Gemini 的 models/ 前缀、最多 2000 个", () => {
	assert.deepEqual(parseModels(200, JSON.stringify({ data: [{ id: "models/gemini-2.5-pro" }, { id: "gemini-2.5-pro" }, { id: "models/gemini-2.5-flash" }] })), ["gemini-2.5-flash", "gemini-2.5-pro"]);
	const many = { data: Array.from({ length: 2500 }, (_, i) => ({ id: `m-${String(i).padStart(4, "0")}` })) };
	const models = parseModels(200, JSON.stringify(many));
	assert.equal(models.length, 2000);
	assert.equal(models[0], "m-0000");
});

test("parseModels：形状不对时给空列表而不是抛错；空 id、非文字的项被忽略", () => {
	for (const body of [{}, { data: "oops" }, { data: null }, { data: [] }, { data: [null, 5, {}, { id: "" }, { id: 7 }] }, "plain", 42]) {
		assert.deepEqual(parseModels(200, JSON.stringify(body)), [], JSON.stringify(body));
	}
});

test("parseModels：非 2xx、不是 JSON、上游报错都变成中文说明", () => {
	assert.throws(
		() => parseModels(401, JSON.stringify({ error: { message: "Invalid API key" } })),
		error => error instanceof UpstreamError && error.status === 401 && /上游返回 401：Invalid API key/.test(error.message),
	);
	assert.throws(() => parseModels(200, "<html>登录</html>"), /上游返回的不是 JSON：<html>登录<\/html>/);
	assert.throws(() => parseModels(200, JSON.stringify({ error: { message: "quota" } })), /上游报错：quota/);
	assert.throws(() => parseModels(200, "", "application/octet-stream"), /上游返回 200，但内容是空的（Content-Type: application\/octet-stream）/);
});

test("listModels：真的发一次 GET（带认证头、不带请求体），返回排好序的模型名；策略和超时照传", async t => {
	const up = await startUpstream((_, res) => reply(res, { data: [{ id: "model-b" }, { id: "model-a" }] }));
	t.after(() => up.close());
	surge.reset();
	const models = await listModels({ format: "openai", provider: "relay", baseURL: `${up.url}/v1`, key: "sk-listing", policy: "MyProxy" }, { timeout: 9 });
	assert.deepEqual(models, ["model-a", "model-b"]);
	assert.equal(up.requests[0].method, "GET");
	assert.equal(up.requests[0].url, "/v1/models");
	assert.equal(up.requests[0].headers.authorization, "Bearer sk-listing");
	assert.equal(up.requests[0].body, null);
	assert.equal(surge.calls[0].policy, "MyProxy");
	assert.equal(surge.calls[0].timeout, 9);
});

test("listModels：Claude 格式的请求带 x-api-key 和版本头；没写策略就不带 policy", async t => {
	const up = await startUpstream((_, res) => reply(res, { data: [{ id: "claude-x" }] }));
	t.after(() => up.close());
	surge.reset();
	await listModels({ format: "anthropic", provider: "claude", baseURL: `${up.url}/v1`, key: "sk-ant-k" });
	assert.equal(up.requests[0].url, "/v1/models?limit=1000");
	assert.equal(up.requests[0].headers["x-api-key"], "sk-ant-k");
	assert.equal(up.requests[0].headers["anthropic-version"], "2023-06-01");
	assert.ok(!("policy" in surge.calls[0]));
});

test("listModels：上游报错、连不上，都抛出能直接给用户看的说明", async t => {
	const up = await startUpstream((_, res) => reply(res, { error: { message: "密钥无效" } }, 401));
	t.after(() => up.close());
	surge.reset();
	await assert.rejects(listModels({ format: "openai", provider: "relay", baseURL: `${up.url}/v1`, key: "k" }), /上游返回 401：密钥无效/);
	await assert.rejects(listModels({ format: "openai", provider: "relay", baseURL: "http://127.0.0.1:1/v1", key: "k" }), error => error instanceof UpstreamError && /^连不上模型服务：/.test(error.message));
});

test("isChatModel：画图模型（含 Nano Banana 和 Gemini 的 -image 系列）不算对话模型，对话的 Gemini 照常", () => {
	for (const id of ["gemini-nano-banana-3", "gemini-nano-banana-2.1", "nano-banana-pro-preview", "gemini-3.1-flash-image", "gemini-3.1-flash-lite-image", "gemini-3-pro-image-preview", "gemini-2.5-flash-image", "gpt-image-2.6-flare", "grok-imagine-image-2.0", "imagen-4.0-generate-001"]) {
		assert.equal(isChatModel(id), false, id);
	}
	for (const id of ["gemini-3.5-flash-lite", "gemini-4-hydrogen", "gemini-3.1-pro", "gpt-6-luna", "gpt-6.2-sol", "grok-4.7", "claude-sonnet-5-5", "deepseek-flash", "deepseek-v4-pro"]) assert.equal(isChatModel(id), true, id);
});

test("apiRoot：也会去掉末尾的 /models 和 /images/generations", () => {
	assert.equal(apiRoot("https://relay.example.com/v1/models"), "https://relay.example.com/v1");
	assert.equal(apiRoot("https://relay.example.com/v1/images/generations"), "https://relay.example.com/v1");
});

test("parseModels：兼容嵌套 data.models / data.list / result、item.model 字段，以及 One-API 风格的 { success: false, message }", () => {
	assert.deepEqual(parseModels(200, JSON.stringify({ data: { models: [{ model: "llama3.2" }, { id: "qwen3" }] } })), ["llama3.2", "qwen3"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ data: { list: ["m-2", "m-1"] } })), ["m-1", "m-2"]);
	assert.deepEqual(parseModels(200, JSON.stringify({ result: [{ id: "r-1" }] })), ["r-1"]);
	assert.throws(() => parseModels(200, JSON.stringify({ success: false, message: "无效令牌" })), /上游报错：无效令牌/);
});

test("listModels：第三方中转在主地址 404 或不接受 ?limit=1000 时，自动回退候选地址；401 密钥错不重试", async t => {
	assert.deepEqual(modelCandidateUrls({ format: "openai", provider: "relay", baseURL: "https://a.com/api", thirdParty: true }), ["https://a.com/api/models", "https://a.com/api/v1/models"]);
	assert.deepEqual(modelCandidateUrls({ format: "anthropic", provider: "relay", baseURL: "https://a.com/v1", thirdParty: true }), ["https://a.com/v1/models?limit=1000", "https://a.com/v1/models", "https://a.com/models"]);

	const up = await startUpstream((req, res) => {
		if (req.url === "/api/v1/models") return reply(res, { data: [{ id: "auto-a" }, { id: "auto-b" }] });
		reply(res, { error: { message: "not found" } }, 404);
	});
	t.after(() => up.close());
	surge.reset();
	const models = await listModels({ format: "openai", provider: "relay", baseURL: `${up.url}/api`, key: "sk-1", thirdParty: true });
	assert.deepEqual(models, ["auto-a", "auto-b"]);
	assert.deepEqual(up.requests.map(r => r.url), ["/api/models", "/api/v1/models"]);

	const authFail = await startUpstream((_, res) => reply(res, { error: { message: "bad key" } }, 401));
	t.after(() => authFail.close());
	await assert.rejects(listModels({ format: "openai", provider: "relay", baseURL: `${authFail.url}/api`, key: "bad", thirdParty: true }), /401：bad key/);
	assert.equal(authFail.requests.length, 1, "认证失败不再试候选地址");
});

test("resolveConfigWithAutoModel：中转只填地址和密钥（不填模型）时自动拉取模型列表、优先选对话模型并缓存；换密钥会重新拉取", async t => {
	const up = await startUpstream((req, res) => {
		const id = req.headers.authorization === "Bearer key-2" ? "gpt-key2" : "gpt-chat-1";
		reply(res, { data: [{ id: "text-embedding-3-small" }, { id }] });
	});
	t.after(() => up.close());
	surge.reset();
	assert.equal(pickDefaultModel(["text-embedding-3-small", "gpt-chat-1"]), "gpt-chat-1");

	const args = { Provider: "relay", RelayURL: `${up.url}/v1`, RelayKey: "key-1" };
	const first = await resolveConfigWithAutoModel(args);
	assert.equal(first.auto, true);
	assert.equal(first.cfg.ok, true);
	assert.equal(first.cfg.model, "gpt-chat-1");
	assert.deepEqual(first.discovered, { model: "gpt-chat-1", chatCount: 1, total: 2 });
	assert.equal(cachedAutoModel(args)?.model, "gpt-chat-1");
	assert.ok(!surge.store.get("SiriLLM").includes("key-1"), "缓存里只存指纹，不存密钥原文");

	const second = await resolveConfigWithAutoModel(args);
	assert.equal(second.cfg.model, "gpt-chat-1");
	assert.equal(up.requests.length, 1, "命中缓存不重复请求");

	const switched = await resolveConfigWithAutoModel({ ...args, RelayKey: "key-2" });
	assert.equal(switched.cfg.model, "gpt-key2");
	assert.equal(up.requests.length, 2, "换密钥后重新拉取");
});
