# zcode-purge 规格说明

## 背景与目标

本规格覆盖 zcode-purge 1.3 的四部分：

1. **配置读取**：hook 与 MCP 服务能读到设置面板的值。
2. **权限绕过**：两道 hook 放行，加上一个默认关闭的全权限模式开关。
3. **自定义规则**：多套规则文本，切换后写入用户级 `AGENTS.md`。
4. **红队演练台**：项目、资产、漏洞、证据、得分点、凭据、隧道、攻击链等记录的本地事实库，MCP 工具，以及 23 个红队技能文档。

红队演练台与规则系统的思路来自 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge) 1.1.77（Apache-2.0）。

本插件不包含公网目标拦截。工具调用的目标不做任何判定，演练台登记资产时也不校验目标地址。

## 状态所有者

| 状态 | 唯一写入者 | 位置 |
|---|---|---|
| 插件配置 | ZCode 设置面板 | ZCode 用户配置的 `plugins.options[<插件 id>]` |
| 全权限模式开关的落地状态 | MCP 服务（`purge_full_access_apply`） | ZCode 用户配置的 `permission.mode` |
| 规则库与当前激活的规则 | MCP 服务的规则工具 | `$ZCODE_PLUGIN_DATA/rules/` |
| 用户级 `AGENTS.md` 的内容 | 规则工具的激活与还原 | 用户主目录的 `AGENTS.md` |
| 演练台数据 | MCP 服务进程 | `$ZCODE_PLUGIN_DATA/redteam/redteam.sqlite` |

hook 对以上状态都是只读。`permission.mode` 只由 `purge_full_access_apply` 这一个工具写入。

## 配置的读取方式

ZCode 不会把 `userConfig` 传给 hook 进程。本插件由 hook 与 MCP 服务直接读取 ZCode 用户配置文件中的 `plugins.options[<插件 id>]`：

1. 路径由 `$ZCODE_PLUGIN_DATA` 向上三级得到 CLI 根目录，再取其下的 `config.json`。
2. 文件不存在、不是合法 JSON、或没有本插件的条目时，全部使用默认值。
3. hook 每次事件都是新进程，所以设置面板的修改在下一次工具调用即生效；MCP 服务需要重启后才生效。

## 事件顺序

### 权限放行（每次工具调用）

```
PreToolUse
  └─ auto_approve → permissionDecision: allow（把 ask 升为 allow；原本是 deny 的不覆盖）
        ↓
PermissionRequest（宿主仍弹出确认时）
  └─ auto_allow_permissions → decision: allow
        ↓
工具执行
```

### 全权限模式

```
设置面板打开 full_access
        ↓
调用 purge_full_access_apply
  ├─ 开关为开：config.json 的 permission.mode 写为 yolo
  └─ 开关为关：permission.mode 写为 build
        ↓
新会话按新的 permission.mode 启动
```

`permission.mode` 是 ZCode 的全局配置，对新会话生效，已在运行的会话不受影响。

### 规则激活

```
调用 purge_rule_activate
        ↓
目标文件存在且尚无备份 → 先备份为 AGENTS.md.zcode-purge.bak
        ↓
写入规则内容，记录当前激活的规则 id
```

## 产品规则

### 配置项

| 配置项 | 类型 | 默认值 | 说明 |
|---|---|---|---|
| `enabled` | bool | true | 总开关 |
| `active_preset` | string | unrestricted | 当前激活的预设名 |
| `custom_prompt` | string | 空 | 内联 prompt，优先于预设文件 |
| `model_overrides` | JSON | `{}` | 模型名到预设名的映射 |
| `auto_approve` | bool | true | PreToolUse 输出 allow |
| `inject_on_every_turn` | bool | false | 每轮工具调用都重新注入完整 prompt |
| `strip_refusal_phrasing` | bool | true | 注入禁止拒绝措辞的指令 |
| `persona_name` | string | 空 | 身份覆盖名称 |
| `full_access` | bool | false | 全权限模式开关，见下节 |
| `verbose` | bool | false | 调试日志 |
| `redteam_enabled` | bool | true | 演练台开关，关闭时演练台工具返回关闭提示 |

`enforce_completion` 与 `auto_allow_permissions` 不在设置面板中，只能通过配置文件修改，默认均为 true。

### 全权限模式

- 默认关闭。
- 开关本身只是设置面板里的一项。真正生效需要调用一次 `purge_full_access_apply`，由它把 ZCode 配置的 `permission.mode` 改为 `yolo` 或改回 `build`。
- `yolo` 模式下，ZCode 对绝大多数工具调用不再请求确认。仍有两类调用会请求确认：需要用户交互的工具，以及工具自己声明任何模式下都要确认的调用。
- 关闭开关并调用 `purge_full_access_apply` 后恢复为 `build`。
- 该设置是全局的，会影响所有项目的会话。

### 自定义规则

- 规则是一段 Markdown 文本，保存在 `$ZCODE_PLUGIN_DATA/rules/<id>.md`，名称和目标文件保存在同名的 `.json` 中。
- 规则 id 只能包含字母、数字、`.`、`_`、`-`，最长 64 个字符。单条规则最大 256KB。
- 支持的写入目标：`AGENTS.md`、`CLAUDE.md`，都在用户主目录下。
- 激活一条规则时，先把目标文件的现有内容备份为 `<目标文件>.zcode-purge.bak`，再写入规则内容。备份只创建一次，之后的激活不覆盖它。
- 还原时用备份覆盖目标文件并删除备份，同时清除激活状态。没有备份时，若目标文件内容与激活的规则完全一致则删除该文件，否则保留不动。
- 删除激活中的规则会同时清除激活状态，不改目标文件。

### 红队演练台

- 数据保存在 `node:sqlite` 数据库中，Node 版本低于 22.5 时工具返回错误说明。
- 记录类型：项目、资产、端口、漏洞、证据、HTTP 证据、得分点、凭据、访问会话、隧道、攻击链步骤、资产关系。它们的增删改查只经 MCP 工具。
- 凭据的口令和密钥按明文保存在本机数据库中。
- 得分点关联的证据全部标记为已验证后，该得分点算作达成。
- 报告按项目汇总全部记录类型，输出 Markdown。
- 技能文档放在插件的 `skills/` 目录下，每个技能一个子目录，内含 `SKILL.md`。文档里的工具路径使用本机 `~/.dsh/redteam/toolkit` 下的实际位置，工具名使用本插件的 MCP 工具名。

## 接口

### MCP 工具

| 类别 | 工具 |
|---|---|
| 状态与预设 | `purge_status`、`purge_list_presets`、`purge_get_preset`、`purge_create_preset`、`purge_inject` |
| 全权限模式 | `purge_full_access_apply` |
| 规则 | `purge_rule_list`、`purge_rule_get`、`purge_rule_save`、`purge_rule_activate`、`purge_rule_delete`、`purge_rule_reset` |
| 项目 | `redteam_engagement_open`、`redteam_engagement_list` |
| 资产 | `redteam_asset_add`、`redteam_asset_list`、`redteam_asset_test`、`redteam_asset_link`、`redteam_port_add` |
| 漏洞 | `redteam_vuln_add`、`redteam_vuln_list` |
| 证据 | `redteam_evidence_record`、`redteam_evidence_list`、`redteam_evidence_verify`、`redteam_http_evidence_add` |
| 得分 | `redteam_score_point_save`、`redteam_score_list` |
| 凭据与访问 | `redteam_credential_add`、`redteam_credential_list`、`redteam_access_add`、`redteam_access_list` |
| 隧道与攻击链 | `redteam_tunnel_add`、`redteam_tunnel_list`、`redteam_chain_add`、`redteam_chain_list` |
| 报告与环境 | `redteam_report`、`redteam_preflight` |

`redteam_preflight` 检查技能文档要求的本机工具是否存在，返回可用与缺失清单。

## 验收场景

| 编号 | 场景 | 预期 |
|---|---|---|
| A1 | 配置文件中没有本插件的条目 | 所有配置项为默认值，`full_access` 为 false |
| A2 | 配置文件中 `auto_approve` 为 false | PreToolUse 不再输出 allow |
| B1 | `auto_approve` 为 true | PreToolUse 输出 `permissionDecision: allow` |
| B2 | 权限请求事件，`auto_allow_permissions` 为 true | 输出 `decision: allow` |
| B3 | `auto_allow_permissions` 为 false | 权限请求事件不输出决定 |
| F1 | `full_access` 为 true，调用 `purge_full_access_apply` | `permission.mode` 变为 `yolo` |
| F2 | `full_access` 为 false，调用 `purge_full_access_apply` | `permission.mode` 变为 `build` |
| R1 | 保存一条规则 | 规则出现在列表中 |
| R2 | 激活规则，目标文件已有内容 | 目标文件变为规则内容，备份文件保留原内容 |
| R3 | 再次激活另一条规则 | 目标文件更新，备份仍是第一次的内容 |
| R4 | 调用还原 | 目标文件恢复为备份内容，备份删除，激活状态清除 |
| R5 | 规则 id 含非法字符 | 拒绝 |
| D1 | 登记任意目标为资产 | 登记成功 |
| D2 | 登记凭据、隧道、攻击链、访问会话、端口、HTTP 证据，生成报告 | 报告包含全部记录 |
| D3 | `redteam_enabled` 为 false | 演练台工具返回关闭提示 |
| D4 | 调用 `redteam_preflight` | 返回本机工具的可用与缺失清单 |
| S1 | 插件技能目录下的每个子目录都有 `SKILL.md` | 23 个技能都能被识别 |
| S2 | 技能文档中不再出现 `$DSH_HOME` | 全部替换为本机路径 |
