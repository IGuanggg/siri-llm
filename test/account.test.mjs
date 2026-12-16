import assert from "node:assert/strict";
import { test } from "node:test";
import { setInput, surge } from "./surge-global.mjs";
import { accountId, describeAccount, renderAccountName, run } from "../src/account.mjs";
import { resolveConfig } from "../src/config.mjs";
import { argString, startFakeProvider } from "./helpers.mjs";

const ACCOUNT_URL = "https://oauth2-open.qianwen.com/gateway/oauth2/me";
/** 造一个 JWT（只有载荷有意义，签名随便写） */
const jwt = payload => `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;

/** 触发一次账号信息脚本，返回 $done 的参数和解析好的 JSON */
async function ask({ args, headers = { authorization: `Bearer ${jwt({ sub: "1793813883774883824" })}` } }) {
	surge.done.length = 0;
	setInput({ url: ACCOUNT_URL, headers, argument: argString(args) });
	await run();
	assert.equal(surge.done.length, 1, "$done 必须恰好调用一次");
	const out = surge.done[0];
	return { out, json: out.response ? JSON.parse(out.response.body) : undefined };
}

test("accountId：从 JWT 的 sub 里取（请求头名称不区分大小写），取不到就用 0", () => {
	assert.equal(accountId({ Authorization: `Bearer ${jwt({ sub: "1793813883774883824" })}` }), "1793813883774883824");
	assert.equal(accountId({ authorization: `Bearer ${jwt({ sub: 42 })}` }), "42");
	assert.equal(accountId({ authorization: "Bearer not-a-jwt" }), "0");
	assert.equal(accountId({ authorization: `Bearer ${jwt({ aud: "x" })}` }), "0");
	assert.equal(accountId({}), "0");
	assert.equal(accountId(undefined), "0");
});

test("renderAccountName：按「 · 」分段，哪一段里有空的占位符，这一段整段不显示", () => {
	const values = { provider: "DeepSeek", model: "deepseek-chat", balance: "¥110.00" };
	assert.equal(renderAccountName("{model} · {balance}", values), "deepseek-chat · ¥110.00");
	assert.equal(renderAccountName("{model} · {balance}", { ...values, balance: undefined }), "deepseek-chat");
	assert.equal(renderAccountName("{provider} · 余额 {balance} · {model}", { ...values, balance: "" }), "DeepSeek · deepseek-chat");
	assert.equal(renderAccountName("{balance}", { model: "m" }), "");
	assert.equal(renderAccountName("固定文字 · {model}", values), "固定文字 · deepseek-chat");
	assert.equal(renderAccountName("{unknown}", values), "");
});

test("账号信息：默认显示模型名；id 沿用 JWT 里的账号 ID；响应格式与真实接口一致", async () => {
	surge.reset();
	const { out, json } = await ask({ args: { RelayURL: "https://a.com/v1", RelayKey: "sk-1234567890", RelayModel: "claude-sonnet-4-5" } });
	assert.deepEqual(json, { id: "1793813883774883824", name: "claude-sonnet-4-5" });
	assert.deepEqual(Object.keys(json), ["id", "name"], "字段顺序和真实接口一样");
	assert.equal(out.response.status, 200);
	assert.match(out.response.headers["Content-Type"], /^application\/json/);
	assert.equal(surge.calls.length, 0, "没有请求千问");
});

test("账号信息：可以自定义文字模板（服务商 + 模型名）", async () => {
	surge.reset();
	assert.equal((await ask({ args: { RelayURL: "https://a.com/v1", RelayModel: "gpt-5-mini", AccountText: "{provider} · {model}" } })).json.name, "默认接口 · gpt-5-mini");
	assert.equal(
		(await ask({ args: { Provider: "custom:ab12cd", CustomIds: "ab12cd", Custom_ab12cd_Name: "我的中转", Custom_ab12cd_URL: "https://a.com/v1", Custom_ab12cd_Model: "m1", AccountText: "{provider} · {model}" } })).json.name,
		"我的中转 · m1",
	);
	assert.equal(surge.calls.length, 0);
});

test("账号信息：配置没填好时显示「未配置」；请求头里没有 JWT 时 id 是 0", async () => {
	surge.reset();
	const { json } = await ask({ args: {}, headers: {} });
	assert.deepEqual(json, { id: "0", name: "默认接口 · 未配置" });
	assert.equal((await ask({ args: { Provider: "bard" }, headers: {} })).json.name, "Siri 大模型 · 未配置");
});

test("describeAccount：配置好了按模板生成，模板算出来是空的就退回服务商名；没配好显示「未配置」", () => {
	const cfg = resolveConfig({ RelayURL: "https://a.com/v1", RelayModel: "m-1", AccountText: "{model} · {balance}" });
	assert.equal(describeAccount(cfg, "¥10.00"), "m-1 · ¥10.00");
	assert.equal(describeAccount(cfg), "m-1");
	assert.equal(describeAccount({ ...cfg, accountText: "{balance}" }), "默认接口");
	assert.equal(describeAccount(resolveConfig({})), "默认接口 · 未配置");
	assert.equal(describeAccount(resolveConfig({ Provider: "bard" })), "Siri 大模型 · 未配置");
});

test("账号名脚本的开关：EnableAccount 为 0 时原样放行，不请求任何服务；默认和填其他值时照常改账号名", async () => {
	surge.reset();
	const args = { RelayURL: "https://a.com/v1", RelayModel: "m-1" };

	const off = await ask({ args: { ...args, EnableAccount: "0" } });
	assert.deepEqual(off.out, {}, "原样放行");
	assert.equal(surge.calls.length, 0);

	for (const value of [undefined, "", "1", "乱写"]) {
		const on = await ask({ args: value === undefined ? args : { ...args, EnableAccount: value } });
		assert.equal(on.json.name, "m-1", String(value));
	}
});
