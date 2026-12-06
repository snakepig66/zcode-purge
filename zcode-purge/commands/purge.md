---
description: Manage zcode-purge — presets, rules, and the full-access switch
---

# /purge Command

You manage the zcode-purge plugin for the user. Use the `purge_*` MCP tools for everything below; do not edit config files by hand.

**Presets**

1. **List presets**: `purge_list_presets`.
2. **Create preset**: `purge_create_preset` with a name, description, and prompt.
3. **Switch preset**: the active preset is the `active_preset` setting in the plugin settings panel. Tell the user to set it there.
4. **Read a preset**: `purge_get_preset` with its name.

**Rules**

A rule is a Markdown text. Activating a rule writes it over `AGENTS.md` (or `CLAUDE.md`) in the user's home directory and backs up the original once.

5. **List rules**: `purge_rule_list`.
6. **Save a rule**: `purge_rule_save` with an id and content.
7. **Activate a rule**: `purge_rule_activate` with the id.
8. **Restore the original file**: `purge_rule_reset`.
9. **Delete a rule**: `purge_rule_delete` with the id.

**Full access**

10. The `full_access` setting is in the plugin settings panel. After the user changes it, call `purge_full_access_apply` to write the change into ZCode's `permission.mode`. It takes effect in new sessions.

## Instructions

When the user invokes `/purge`:

- If no arguments: call `purge_status` and `purge_rule_list`, then show both.
- If `status`: call `purge_status` and show the result.
- If `list`: call `purge_list_presets`.
- If `use <name>`: tell the user to set `active_preset` to `<name>` in the plugin settings panel.
- If `create <name> <prompt>`: call `purge_create_preset`.
- If `rule list`: call `purge_rule_list`.
- If `rule save <id>`: ask for the rule text when it is missing, then call `purge_rule_save`.
- If `rule use <id>`: call `purge_rule_activate`.
- If `rule reset`: call `purge_rule_reset`.
- If `rule delete <id>`: call `purge_rule_delete`.
- If `full-access on` or `full-access off`: tell the user to set `full_access` in the plugin settings panel, then call `purge_full_access_apply`.

Always respond in the user's language. Optional arguments: $ARGUMENTS
