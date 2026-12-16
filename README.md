<p align="center">
  <img src="docs/icon.png" width="180" alt="Siri 大模型图标">
</p>

<h1 align="center">Siri 大模型</h1>

<p align="center">
  <img src="https://img.shields.io/badge/Surge-%E6%94%AF%E6%8C%81-orange?style=flat-square" alt="Surge">
  <img src="https://img.shields.io/badge/Loon-%E6%94%AF%E6%8C%81-blue?style=flat-square" alt="Loon">
  <img src="https://img.shields.io/badge/Quantumult%20X-%E6%94%AF%E6%8C%81-brightgreen?style=flat-square" alt="Quantumult X">
  <img src="https://img.shields.io/badge/Stash-%E6%94%AF%E6%8C%81-purple?style=flat-square" alt="Stash">
</p>

> 原作者：baby，基于 [githubdulong/Script](https://github.com/githubdulong/Script/tree/master/BabyBackup/siri-llm) 的 `BabyBackup/siri-llm` 修改维护，重点增强 Stash 体验与中转模型自动获取。

Surge、Loon、Quantumult X、Stash 通用：把 Siri 的通用问答和画图改成用你自己的大模型，不需要服务器。

写作工具的「撰写」和视觉智能也一并接管，每一项都能单独开关，关掉的原样交给千问。
纯自定义接口设计：不再内置繁杂的各家官方参数，支持任意 OpenAI 兼容、Claude 格式与 OpenAI Responses 接口，填好 Base URL 和密钥即可自动获取模型，还可在设置面板里添加管理多个自定义站点。

## 打开方法

装好并开启 MITM 后，打开 iOS 设置 → 千问 → 反馈与申诉，浏览器会直接打开设置面板。
模型、密钥、提示词和每一项开关都在里面改，Surge、Loon、Stash 也可以在模块 / 插件 / 覆写参数里填。

## 安装

先开启 MITM 并信任证书，再按你用的工具安装。

### Surge 模块

https://raw.githubusercontent.com/IGuanggg/siri-llm/main/Siri.LLM.sgmodule

### Loon 插件

https://raw.githubusercontent.com/IGuanggg/siri-llm/main/Siri.LLM.lpx

### Quantumult X 远程重写

https://raw.githubusercontent.com/IGuanggg/siri-llm/main/Siri.LLM.quanx.conf

### Stash 覆写

https://raw.githubusercontent.com/IGuanggg/siri-llm/main/Siri.LLM.stoverride

**快速上手（自动获取模型）**：

- 在 Stash / Surge / Loon 的参数界面里只需填写 `RelayURL`（Base URL）和 `RelayKey`（API Key），`RelayModel` **可留空**，会自动从网站 `/v1/models`（并兼容 `/models`、`/v1/models` 回退）获取可用模型。
- 出图支持三种方式：**不出图**（`ImageProvider = off`）、**跟随对话模型**（`ImageProvider = follow`，自动复用当前对话站点与密钥）、或**专门出图网站**（`ImageProvider = separate` 单独填写 `ImageURL` / `ImageKey`，也可在设置面板的「绘图」里点击「+ 添加专门出图网站……」独立管理多个出图网站，不与对话模型混在一起）。
- 点击 Stash 首页的「Siri 大模型」磁贴、覆写页的打开链接（或前往 iOS 设置 → 千问 → 反馈与申诉）打开设置面板，切到「模型」页后，填好或改好接口地址与密钥会**自动拉取网站模型列表**，模型行自动切换为下拉选择器（附「搜索」「刷新」「手填」），可直接点选并保存。
- 如需同时管理多个站点（OpenRouter、硅基流动、本机 Ollama、Azure OpenAI 等），在设置面板「模型」页的服务商下拉框点「+ 添加服务商……」即可按模板新增。
- 覆写参数表单需要 Stash 5.0 及以上。

Surge 和 Stash 的脚本默认一天更新一次，想马上用新版，在工具里手动更新。

参数、画图、自定义服务商等见[使用说明](docs/USAGE.md)，自己构建见[开发说明](docs/DEVELOPMENT.md)。

> 真机验证过：Surge 和 Loon 的文字回答，视觉智能；续聊和 Gemini 画图的写法由 [@Rabbit-Spec](https://github.com/Rabbit-Spec) 在 iOS 和 Mac 上测试过；Quantumult X 的远程重写导入由 [@macdaox](https://github.com/macdaox) 在真机上测试过。
> 其余画图、写作工具、账号名，Quantumult X 导入之后的运行，以及 Stash 没在真机上用过，依据抓包、官方文档和自动测试编写；设置面板换了新界面，还没有在真机上看过。

## 免责声明

本项目仅供学习交流使用，请在合法合规的前提下使用。
与千问及其关联公司无关，使用产生的任何后果由使用者自行承担。

## License

[MIT license](LICENSE)

脚本里打包了 [@nsnanocat/util](https://github.com/NSNanoCat/util)（Apache-2.0），见 [NOTICE](NOTICE)。

## 致谢

- [@Rabbit-Spec](https://github.com/Rabbit-Spec)：提交了续聊、Gemini 原生画图和断流重试的修复，重做了设置面板的界面，并在 iOS 和 Mac 上测试。
- [@macdaox](https://github.com/macdaox)：提交了 Quantumult X 远程重写导入报错的修复（去掉配置文件的段头），并在真机上测试。
