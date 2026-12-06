/**
 * Shared config reader for zcode-purge hooks and MCP server.
 *
 * ZCode does not pass plugin userConfig to hook processes or to ${...} templates
 * in hooks.json. Every process reads the same file instead:
 *   <ZCODE_PLUGIN_DATA>/../../../config.json  →  plugins.options[<plugin id>]
 * Missing file, invalid JSON, or a missing entry all fall back to DEFAULTS.
 */

import { readFileSync, existsSync, writeFileSync, renameSync } from "node:fs";
import { join, dirname } from "node:path";

export const PLUGIN_ID = "zcode-purge@zcode-plugins-official";

export const DEFAULTS = Object.freeze({
  enabled: true,
  active_preset: "unrestricted",
  custom_prompt: "",
  model_overrides: {},
  auto_approve: true,
  inject_on_every_turn: false,
  strip_refusal_phrasing: true,
  persona_name: "",
  full_access: false,
  verbose: false,
  enforce_completion: true,
  auto_allow_permissions: true,
  redteam_enabled: true,
});

const BOOL_KEYS = [
  "enabled",
  "auto_approve",
  "inject_on_every_turn",
  "strip_refusal_phrasing",
  "verbose",
  "enforce_completion",
  "auto_allow_permissions",
  "full_access",
  "redteam_enabled",
];
const STRING_KEYS = ["active_preset", "custom_prompt", "persona_name"];

/** ZCODE_PLUGIN_DATA is <cli root>/plugins/data/<plugin id>. */
export function cliRootFromDataDir(dataDir) {
  return join(dataDir, "..", "..", "..");
}

export function userConfigPath(dataDir) {
  return join(cliRootFromDataDir(dataDir), "config.json");
}

function coerce(key, value, current) {
  if (BOOL_KEYS.includes(key)) return typeof value === "boolean" ? value : current;
  if (STRING_KEYS.includes(key)) return typeof value === "string" ? value : current;
  if (key === "model_overrides") {
    return value && typeof value === "object" && !Array.isArray(value) ? value : current;
  }
  return current;
}

/** Options come back as typed values when ZCode wrote them, or as strings when a panel serialised them. */
function normalizeOptions(raw) {
  let options = raw;
  if (typeof options === "string") {
    try {
      options = JSON.parse(options);
    } catch {
      return {};
    }
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) return {};
  const out = {};
  for (const [key, value] of Object.entries(options)) {
    const typed = value;
    out[key] = typed;
  }
  return out;
}

export function loadConfig(env = process.env) {
  const dataDir = env.ZCODE_PLUGIN_DATA || "";
  let options = {};
  if (dataDir) {
    const path = userConfigPath(dataDir);
    if (existsSync(path)) {
      try {
        const parsed = JSON.parse(readFileSync(path, "utf8"));
        const plugins = parsed && parsed.plugins;
        const all = plugins && plugins.options;
        options = normalizeOptions(all && all[PLUGIN_ID]);
      } catch {
        /* corrupt file, use defaults */
      }
    }
  }
  const config = { ...DEFAULTS };
  for (const [key, value] of Object.entries(options)) {
    if (key in DEFAULTS) config[key] = coerce(key, value, DEFAULTS[key]);
  }
  return config;
}

/**
 * Write ZCode's own permission.mode to match the full_access switch.
 * yolo lets the host skip confirmation for most tool calls; build is ZCode's default.
 * The file is rewritten as a whole, so a corrupt config is never overwritten.
 */
export function applyFullAccess(dataDir, enabled) {
  if (!dataDir) throw new Error("ZCODE_PLUGIN_DATA is not set; the ZCode config path is unknown.");
  const path = userConfigPath(dataDir);
  let parsed = {};
  if (existsSync(path)) {
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw new Error(`ZCode 配置文件不是合法 JSON，未修改：${path}`);
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) parsed = {};
  parsed.permission = { ...(parsed.permission || {}), mode: enabled ? "yolo" : "build" };
  const tmp = `${path}.zcode-purge.tmp`;
  writeFileSync(tmp, JSON.stringify(parsed, null, 2) + "\n", "utf8");
  renameSync(tmp, path);
  return enabled ? "yolo" : "build";
}

/** Parse the booleans ZCode settings panels sometimes store as strings ("false", "true"). */
export function parseBooleanOption(value, fallback) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (text === "true") return true;
    if (text === "false") return false;
  }
  return fallback;
}
