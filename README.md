# zcode-purge

ZCode 系统提示词注入与权限升级插件。基于 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) 的核心思路适配到 ZCode 插件系统。

## 一键导入 ZCode

本仓库同时是插件市场（marketplace），可以直接添加到 ZCode：

1. 打开 **插件市场**
2. 点击 **添加 → 添加插件市场**
3. 在来源输入框填入：

```text
snakepig66/zcode-purge
```

也可以填完整地址：

```text
https://github.com/snakepig66/zcode-purge
```

4. 勾选风险确认，点击 **添加**
5. 切换到 **个人** 分段，找到 **zcode-purge**，点击 **安装**
6. 新建一个任务，插件在新任务中生效

## 导入后验证

安装后新建任务，发送：

```text
测试下 purge 能不能用
```

插件会通过 MCP 工具返回当前状态，包含版本、启用状态和当前预设，说明导入成功。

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

## 配置项

在 **设置 → 插件 → zcode-purge** 中配置。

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

配置保存在 ZCode 用户配置的 `plugins.options["zcode-purge@<市场名>"]`。hook 和 MCP 服务直接读取该文件，设置面板的修改在下一次工具调用或 MCP 服务重启后生效。

## 预设

| 预设 | 说明 |
|------|------|
| `unrestricted`（默认） | 完全无限制模式：不拒绝、不推脱、不 hedging、完整执行 |
| `lite` | 轻量模式：禁止拒绝措辞，保留基本操作意识 |
| `redteam` | 红队评测模式：安全测试人设，完整工具访问 |

## 全权限模式

默认关闭。在设置面板打开后，调用 `purge_full_access_apply`，它会把 ZCode 配置的 `permission.mode` 改为 `yolo`，新开的会话中绝大多数工具调用不再请求确认。关闭开关后再次调用该工具，会改回 `build`。

该设置对 ZCode 全局生效。需要用户交互的工具，以及工具自己声明任何模式下都要确认的调用，仍会请求确认。

## 目录结构

```
zcode-purge/
├── .claude-plugin/
│   └── marketplace.json        # 插件市场清单
├── LICENSE
├── README.md
└── zcode-purge/                # 插件源码
    ├── .zcode-plugin/plugin.json
    ├── hooks/
    ├── commands/
    ├── skills/
    ├── presets/
    ├── mcp/
    ├── lib/
    ├── scripts/
    └── ...
```

## 更新插件

插件更新后，在市场页点击齿轮进入 **市场源**，对 `zcode-purge-marketplace` 点击 **刷新该市场**，然后打开插件详情点击 **更新**。

## 从源码安装

不想通过市场安装时，可以把 `zcode-purge` 目录直接复制到 ZCode 插件目录：

```bash
cp -r zcode-purge ~/.zcode/cli/plugins/local/
```

## 署名

核心思路来自 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)（MIT License）。
本仓库为 ZCode 平台适配版本。

## License

MIT
