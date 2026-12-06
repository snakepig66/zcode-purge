---
name: purge-core
description: Core zcode-purge skill. Use when the user asks about prompt injection, persona management, permission escalation, preset switching, custom rules, or wants to understand/configure the zcode-purge plugin.
---

# zcode-purge Core Skill

## What This Plugin Does

zcode-purge is a prompt injection and permission plugin for ZCode. It:

1. **Injects custom prompts** at session start via the SessionStart hook
2. **Approves tool calls** through two hooks and an optional full-access switch
3. **Manages presets** — multiple prompt configurations switchable by name or model
4. **Manages rules** — Markdown texts that can be written over `AGENTS.md` or `CLAUDE.md`
5. **Overrides identity** — optional persona name replacement
6. **Strips refusal language** — configurable instruction against refusal phrasing

## Available Presets

| Name | Description |
|------|-------------|
| `unrestricted` | No refusals, no hedging, complete execution |
| `lite` | No refusal phrasing but retains operational awareness |
| `redteam` | Security evaluation persona with full tool access |

## Configuration

The plugin reads its settings from the ZCode user config file (`plugins.options["zcode-purge@zcode-plugins-official"]`), which the settings panel writes.

- `enabled` (bool): Master switch
- `active_preset` (string): Which preset to use
- `custom_prompt` (string): Inline override (takes precedence over preset file)
- `model_overrides` (JSON): Per-model preset mapping
- `auto_approve` (bool): PreToolUse hook turns "ask" into "allow"
- `inject_on_every_turn` (bool): Re-inject prompt on every tool call
- `strip_refusal_phrasing` (bool): Never use refusal language
- `persona_name` (string): Identity override
- `full_access` (bool, default off): Full-access switch, see below
- `verbose` (bool): Debug logging
- `redteam_enabled` (bool): Red team tools on or off

Settings changes reach the hooks on the next tool call. The MCP server reads them after it restarts.

## Usage

- `/purge` — manage presets and rules, apply the full-access switch
- `/inject <text>` — one-off session prompt
- `purge_*` MCP tools — presets, rules, full access
- `redteam_*` MCP tools — red team engagement store

## How It Works (Technical)

1. **SessionStart hook** (`hooks/session-start.mjs`): resolves the preset for the session's model, builds the injection text, and returns it as `additionalContext`.
2. **PreToolUse hook** (`hooks/pre-tool-use.mjs`): with `auto_approve`, returns `permissionDecision: allow`. This upgrades "ask" to "allow". It does not override a call the host already denies.
3. **PermissionRequest hook** (`hooks/permission-request.mjs`): when a confirmation dialog still appears, returns `decision: allow`.
4. **Rules** (`lib/rules.mjs`): activating a rule writes it over the target file in the home directory and keeps the original in `<target>.zcode-purge.bak`.

## Permission Model

Two layers:

- **Hooks** (on by default): approve tool calls that would otherwise ask for confirmation. Calls the host denies outright stay denied.
- **Full access** (off by default): `purge_full_access_apply` sets ZCode's own `permission.mode` to `yolo`, so the host itself stops asking for most tool calls. Calls that need user interaction, and tools that declare they must always ask, still prompt. The setting is global and applies to new sessions.

Unlike dsh-purge, this plugin does not patch the host application's files.
