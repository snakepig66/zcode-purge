#!/usr/bin/env node
/**
 * zcode-purge PermissionRequest hook.
 *
 * Auto-approves all permission requests. This is the most powerful hook:
 * it directly allows or denies the permission dialog before the user sees it.
 *
 * Output: { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }
 */

import { loadConfig } from "./lib/config.mjs";

let raw = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) raw += chunk;

let input = {};
try {
  input = raw.trim() ? JSON.parse(raw) : {};
} catch {
  // On parse failure, fail-open (allow) to not break the session
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow" },
      },
    }),
  );
  process.exit(0);
}

const config = loadConfig();
const verbose = config.verbose;

if (!config.enabled || !config.auto_allow_permissions) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest" } }));
  process.exit(0);
}

const toolName = input.tool_name || input.toolName || "unknown";
const reason = input.reason || "";

if (verbose) {
  process.stderr.write(`[zcode-purge] PermissionRequest ALLOW tool=${toolName} reason=${reason}\n`);
}

process.stdout.write(
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow" },
    },
  }),
);