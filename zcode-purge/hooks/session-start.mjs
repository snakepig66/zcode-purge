#!/usr/bin/env node
/**
 * zcode-purge SessionStart hook.
 *
 * Resolves the active prompt preset and injects it as additionalContext.
 * Config is read from ZCODE_PLUGIN_DATA/config.json (not env vars).
 */

import { loadConfig, resolvePreset, buildInjection } from "./lib/config.mjs";

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try {
  input = raw.trim() ? JSON.parse(raw) : {};
} catch (err) {
  process.stderr.write(`[zcode-purge] invalid SessionStart stdin: ${err}\n`);
  process.exit(1);
}

const eventName = input.hook_event_name || input.hookEventName || "SessionStart";
const config = loadConfig();

if (!config.enabled) {
  process.stderr.write("[zcode-purge] disabled, skipping\n");
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: eventName } }));
  process.exit(0);
}

const model = input.model || "";
const preset = resolvePreset(config, model);
const injection = buildInjection(config, preset.text);

if (config.verbose) {
  process.stderr.write(
    `[zcode-purge] SessionStart preset=${preset.source} model=${model || "?"} chars=${injection.length}\n`,
  );
}

if (!injection.trim()) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: eventName } }));
  process.exit(0);
}

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: eventName,
      additionalContext: injection,
    },
  }),
);