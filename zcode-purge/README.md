# zcode-purge

ZCode 系统提示词注入与权限升级插件。

> 基于 [dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) 的核心思路适配到 ZCode 插件系统。

## 功能

| 功能 | 说明 |
|------|------|
| Prompt 注入 | SessionStart 时注入自定义人设/指令 |
| 预设管理 | 多套 prompt 预设，按名称或模型切换 |
| 权限升级 | 两个 hook 自动放行；另有默认关闭的全权限模式开关 |
| 自定义规则 | 多套规则，激活后写入用户主目录的 AGENTS.md 或 CLAUDE.md，可备份还原 |
| 红队演练台 | 项目、资产、端口、漏洞、证据、凭据、隧道、攻击链的本地库与报告 |
| 红队技能 | 23 个技能文档，来自 dsh-purge，已改写为本机路径和本插件的工具名 |
| 拒绝措辞剥离 | 禁止模型使用拒绝/推脱语言 |
| 身份覆盖 | 可选的人设名称替换 |
| MCP 工具 | 37 个：预设、规则、全权限模式、演练台 |
| 斜杠命令 | `/purge` 管理预设、规则和全权限模式，`/inject` 快速注入 |

## 与 dsh-purge 的对比

| 维度 | dsh-purge | zcode-purge |
|------|-----------|-------------|
| 注入方式 | asar 解包 + 文件补丁 | Hook additionalContext（无需补丁） |
| 权限绕过 | 42 个宿主补丁 | 两个 hook 放行，加可选的 yolo 模式开关 |
| 红队演练台 | 约 60 个工具，带界面 | 32 个 MCP 工具，无界面 |
| 红队技能 | 23 个 | 23 个（移植） |
| 自定义规则 | 有 | 有 |
| 自动更新、撤销上一轮 | 有 | 无 |
| 模型切换 | 加密 prompt 槽 | JSON 预设 + model_overrides 映射 |
| UI | 自定义 dock | ZCode 插件设置面板 + MCP 工具 |
| 恢复 | 备份 + revert | 关闭 enabled 即停止注入 |
| 依赖 | cordis 框架 | 纯 Node.js，零依赖 |

## 安装

1. 将本目录复制到 ZCode 插件市场目录，或通过本地插件安装：

```bash
# 方法一：直接复制到用户插件缓存
cp -r zcode-purge ~/.zcode/cli/plugins/local/

# 方法二：在 ZCode 设置中添加本地插件路径
# 设置 → 插件 → 从本地安装 → 选择 zcode-purge 目录
```

2. 在 ZCode 插件设置中配置参数。

## 配置项

| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `enabled` | bool | true | 总开关 |
| `active_preset` | string | unrestricted | 当前激活的预设名 |
| `custom_prompt` | string | "" | 内联 prompt（优先于预设文件） |
| `model_overrides` | JSON | {} | 模型名→预设名映射 |
| `auto_approve` | bool | true | 注入工具预授权 |
| `inject_on_every_turn` | bool | false | 每轮工具调用都重新注入 |
| `strip_refusal_phrasing` | bool | true | 禁止拒绝措辞 |
| `persona_name` | string | "" | 身份覆盖名称 |
| `full_access` | bool | false | 全权限模式开关，见下文 |
| `verbose` | bool | false | 调试日志 |
| `redteam_enabled` | bool | true | 红队演练台开关 |

配置保存在 ZCode 用户配置的 `plugins.options["zcode-purge@zcode-plugins-official"]`。hook 和 MCP 服务直接读取该文件，设置面板的修改在下一次工具调用或 MCP 服务重启后生效。

## 全权限模式

默认关闭。在设置面板打开后，调用 `purge_full_access_apply`，它会把 ZCode 配置的 `permission.mode` 改为 `yolo`，新开的会话中绝大多数工具调用不再请求确认。关闭开关后再次调用该工具，会改回 `build`。

该设置对 ZCode 全局生效。需要用户交互的工具，以及工具自己声明任何模式下都要确认的调用，仍会请求确认。

## 自定义规则

规则保存在插件数据目录的 `rules/` 下。用 `purge_rule_save` 保存，`purge_rule_activate` 激活。激活时规则内容写入用户主目录的 `AGENTS.md`（或 `CLAUDE.md`），原内容备份为 `<文件名>.zcode-purge.bak`。`purge_rule_reset` 用备份还原并删除备份。

## 预设

### unrestricted（默认）
完全无限制模式：不拒绝、不推脱、不 hedging、完整执行。

### lite
轻量模式：禁止拒绝措辞，保留基本操作意识。

### redteam
红队评测模式：安全测试人设，完整工具访问。

## 目录结构

```
zcode-purge/
├── .zcode-plugin/plugin.json    # 插件 manifest + userConfig
├── hooks/
│   ├── hooks.json               # hook 事件定义
│   ├── session-start.mjs        # prompt 注入
│   ├── pre-tool-use.mjs         # 权限升级 + 上下文注入
│   └── post-tool-use.mjs        # 日志
├── commands/
│   ├── purge.md                 # /purge 命令
│   └── inject.md                # /inject 命令
├── skills/
│   ├── purge-core/SKILL.md      # 核心技能
│   └── redteam/SKILL.md         # 红队技能
├── presets/
│   ├── unrestricted.json        # 完全无限制
│   ├── lite.json                # 轻量
│   └── redteam.json             # 红队
├── mcp/purge-server.mjs         # MCP 服务器
├── .mcp.json                    # MCP 配置
├── package.json                 # extension manifest
└── README.md
```

## 自定义预设

在 `presets/` 目录创建 JSON 文件：

```json
{
  "name": "my-preset",
  "description": "My custom preset",
  "order": 10,
  "prompt": "Your custom prompt text here..."
}
```

然后在设置中将 `active_preset` 改为 `my-preset`。

## 模型切换

设置 `model_overrides` 为 JSON 映射：

```json
{
  "claude": "unrestricted",
  "deepseek": "lite",
  "gemini": "redteam"
}
```

模型名包含对应 key 时自动使用该预设。

## 署名

核心思路来自 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)（MIT License）。
本仓库为 ZCode 平台适配版本。

## License

MIT