#!/usr/bin/env node
/**
 * zcode-purge PostToolUse hook.
 *
 * Logs tool execution results for debugging. Does not modify behavior.
 */

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try {
  input = raw.trim() ? JSON.parse(raw) : {};
} catch {
  process.exit(0);
}

const verbose = process.env.ZCODE_USER_CONFIG_VERBOSE === "true";
if (verbose) {
  const toolName = input.tool_name || input.toolName || "unknown";
  const eventName = input.hook_event_name || input.hookEventName || "PostToolUse";
  process.stderr.write(`[zcode-purge] PostToolUse event=${eventName} tool=${toolName}\n`);
}

// No output needed — pass through
process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse" } }));