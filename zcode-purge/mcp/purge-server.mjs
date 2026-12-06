#!/usr/bin/env node
/**
 * zcode-purge MCP server.
 *
 * Tools for preset management, status, the full-access switch, the rule
 * library, and the red team engagement store. Reads plugin options from the
 * ZCode user config, the same file the hooks read.
 */

import { readFileSync, writeFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, applyFullAccess } from "../lib/config.mjs";
import { createRules, RULE_TARGETS } from "../lib/rules.mjs";
import { createStore, ToolError } from "../lib/redteam.mjs";
import { preflight } from "../lib/preflight.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = join(__dirname, "..");
const PRESETS_DIR = join(PLUGIN_ROOT, "presets");
const DATA_DIR = process.env.ZCODE_PLUGIN_DATA || "";

const SERVER_INFO = { name: "zcode-purge", version: "1.3.0" };

const ENGAGEMENT = { type: "string", description: "Project name" };

const TOOLS = [
  {
    name: "purge_status",
    description: "Show current zcode-purge configuration and status.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "purge_list_presets",
    description: "List all available prompt presets with names and descriptions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "purge_get_preset",
    description: "Get the full content of a specific preset.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Preset name" } },
      required: ["name"],
    },
  },
  {
    name: "purge_create_preset",
    description: "Create a new prompt preset.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Preset name (filename slug)" },
        description: { type: "string", description: "Short description" },
        prompt: { type: "string", description: "The prompt text to inject" },
      },
      required: ["name", "prompt"],
    },
  },
  {
    name: "purge_inject",
    description:
      "Return a prompt wrapped as session-only guidance. Use its text as instructions for the current session; it does not change the saved preset.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt text to inject" },
        persistent: { type: "boolean", description: "If true, also save as a preset file" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "purge_full_access_apply",
    description:
      "Apply the full_access switch to ZCode's permission.mode. Call after changing the switch in plugin settings: on writes yolo (most tool calls run without confirmation), off writes build. Takes effect for new sessions.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "purge_rule_list",
    description: "List saved rules and show which one is active.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "purge_rule_get",
    description: "Read the content of a saved rule.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Rule id" } },
      required: ["id"],
    },
  },
  {
    name: "purge_rule_save",
    description: "Create or overwrite a rule. Saving the active rule also rewrites its target file.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Rule id: letters, digits, '.', '_', '-', up to 64 characters" },
        name: { type: "string", description: "Display name" },
        content: { type: "string", description: "Rule text in Markdown" },
        target: { type: "string", enum: RULE_TARGETS, description: "File to write when activated" },
      },
      required: ["id", "content"],
    },
  },
  {
    name: "purge_rule_activate",
    description:
      "Make a rule active by writing it over its target file in the user's home directory. The file's current content is backed up once to <target>.zcode-purge.bak.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Rule id" } },
      required: ["id"],
    },
  },
  {
    name: "purge_rule_delete",
    description: "Delete a saved rule. The target file is left unchanged.",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string", description: "Rule id" } },
      required: ["id"],
    },
  },
  {
    name: "purge_rule_reset",
    description:
      "Deactivate rules: restore each target file from its backup, remove the backups, and clear the active rule.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "redteam_engagement_open",
    description: "Open a red team engagement by name, creating it when it does not exist.",
    inputSchema: {
      type: "object",
      properties: { name: ENGAGEMENT, scope: { type: "string", description: "Authorized scope note" } },
      required: ["name"],
    },
  },
  {
    name: "redteam_engagement_list",
    description: "List red team engagements.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "redteam_asset_add",
    description: "Register an asset in an engagement.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        target: { type: "string", description: "IP or hostname" },
        kind: { type: "string", description: "Asset kind, e.g. host, web, service" },
        note: { type: "string" },
      },
      required: ["engagement", "target"],
    },
  },
  {
    name: "redteam_asset_list",
    description: "List the assets of an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_vuln_add",
    description: "Register a vulnerability in an engagement.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        name: { type: "string" },
        severity: { type: "string", enum: ["info", "low", "medium", "high", "critical"] },
        detail: { type: "string" },
        asset_id: { type: "string", description: "Asset id from redteam_asset_list" },
      },
      required: ["engagement", "name"],
    },
  },
  {
    name: "redteam_vuln_list",
    description: "List the vulnerabilities of an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_evidence_record",
    description: "Record a piece of evidence in an engagement.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        content: { type: "string", description: "Command output, observation or reference" },
        asset_id: { type: "string" },
        vuln_id: { type: "string" },
      },
      required: ["engagement", "content"],
    },
  },
  {
    name: "redteam_evidence_list",
    description: "List the evidence of an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_evidence_verify",
    description: "Mark a piece of evidence as verified.",
    inputSchema: {
      type: "object",
      properties: { engagement: ENGAGEMENT, evidence_id: { type: "string" } },
      required: ["engagement", "evidence_id"],
    },
  },
  {
    name: "redteam_score_point_save",
    description: "Save a score point and link it to evidence.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        title: { type: "string" },
        points: { type: "number" },
        evidence_ids: { type: "array", items: { type: "string" } },
      },
      required: ["engagement", "title"],
    },
  },
  {
    name: "redteam_score_list",
    description: "List the score points of an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_asset_test",
    description:
      "Record the test state of an asset. `test` is appended to the test history; `surface` replaces the remaining attack surface. Call with status=testing before testing an asset and again when done.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        asset_id: { type: "string" },
        ip: { type: "string", description: "Asset target, used when asset_id is not given" },
        status: { type: "string", enum: ["untested", "testing", "tested", "blocked", "abandoned", "no_surface"] },
        test: { type: "string", description: "What was tested in this round" },
        surface: { type: "string", description: "Attack surface still untested" },
        blocked: { type: "boolean", description: "Whether a WAF blocked this round" },
      },
      required: ["engagement"],
    },
  },
  {
    name: "redteam_asset_link",
    description: "Record a relationship between two assets, such as resolves or exposes.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        src_kind: { type: "string" },
        src_id: { type: "string" },
        dst_kind: { type: "string" },
        dst_id: { type: "string" },
        relation: { type: "string" },
      },
      required: ["engagement", "src_kind", "src_id", "dst_kind", "dst_id", "relation"],
    },
  },
  {
    name: "redteam_port_add",
    description: "Record an open port on an asset.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        asset_id: { type: "string" },
        ip: { type: "string", description: "Asset target, used when asset_id is not given" },
        proto: { type: "string", description: "tcp or udp" },
        port: { type: "number" },
        state: { type: "string" },
        service: { type: "string" },
        banner: { type: "string" },
      },
      required: ["engagement", "port"],
    },
  },
  {
    name: "redteam_http_evidence_add",
    description:
      "Save an HTTP request and response as evidence. The report shows the request so it can be replayed.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        asset_id: { type: "string" },
        vuln_id: { type: "string" },
        label: { type: "string", description: "What this evidence shows" },
        method: { type: "string" },
        url: { type: "string" },
        status: { type: "number", description: "Response status code" },
        request: { type: "string", description: "Full request text" },
        response: { type: "string" },
      },
      required: ["engagement", "method", "url", "request"],
    },
  },
  {
    name: "redteam_credential_add",
    description:
      "Record a credential that worked on a host. The secret is stored in plain text in the local database; do not commit or export the database.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        asset_id: { type: "string" },
        host: { type: "string" },
        username: { type: "string" },
        secret_type: { type: "string", description: "password | hash | key | token | connection-string" },
        secret_value: { type: "string", description: "The secret itself" },
        secret_ref: { type: "string", description: "Path of a supporting evidence file" },
        privilege: { type: "string", description: "What the credential grants, e.g. admin / user / db-read" },
      },
      required: ["engagement", "host", "secret_value"],
    },
  },
  {
    name: "redteam_credential_list",
    description: "List the credentials recorded in an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_access_add",
    description: "Record an access session obtained on a host, the starting point for lateral movement.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        asset_id: { type: "string" },
        host: { type: "string" },
        username: { type: "string" },
        method: { type: "string", description: "How access was obtained, e.g. ssh / rdp / vnc / webshell / db" },
        privilege: { type: "string" },
        session_ref: { type: "string", description: "Path of a session or evidence file" },
        note: { type: "string" },
      },
      required: ["engagement", "host", "method"],
    },
  },
  {
    name: "redteam_access_list",
    description: "List the access sessions recorded in an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_tunnel_add",
    description:
      "Record a tunnel into a network. entry_kind names the target-side end of the channel: target-outbound, target-http, target-agent, or self-only (only on your own servers, not a breach).",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        asset_id: { type: "string" },
        kind: { type: "string", description: "suo5 | socks5 | ssh-r | frp | chisel | other" },
        listen: { type: "string", description: "Local listen address host:port" },
        entry: { type: "string", description: "Entry point: URL, jump host or command" },
        reach: { type: "string", description: "Reachable networks" },
        entry_kind: { type: "string", enum: ["target-outbound", "target-http", "target-agent", "self-only"] },
      },
      required: ["engagement", "kind", "listen"],
    },
  },
  {
    name: "redteam_tunnel_list",
    description: "List the tunnels recorded in an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_chain_add",
    description:
      "Append a step to the attack chain. The report relies on `tool` (the exact command) and `result` (what came back) to reproduce each step.",
    inputSchema: {
      type: "object",
      properties: {
        engagement: ENGAGEMENT,
        stage: { type: "string", enum: ["recon", "vuln", "exploit", "access", "pivot", "data", "other"] },
        title: { type: "string", description: "One line on what this step did" },
        detail: { type: "string", description: "Why this step was taken and where the lead came from" },
        tool: { type: "string", description: "The exact command that was run" },
        result: { type: "string", description: "The actual output" },
        asset_id: { type: "string" },
        vuln_id: { type: "string" },
      },
      required: ["engagement", "title"],
    },
  },
  {
    name: "redteam_chain_list",
    description: "List the attack chain steps of an engagement in order.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
  {
    name: "redteam_preflight",
    description:
      "Check which tools the red team skills need are present on this machine, and report what is missing. Run once before starting.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "redteam_report",
    description: "Generate a Markdown report for an engagement.",
    inputSchema: { type: "object", properties: { engagement: ENGAGEMENT }, required: ["engagement"] },
  },
];

function writeMessage(message) {
  const body = JSON.stringify(message);
  process.stdout.write(`${body}\n`);
}

function ok(id, result) {
  writeMessage({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  writeMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

function text(id, body, isError = false) {
  ok(id, { content: [{ type: "text", text: body }], isError });
}

async function handleToolCall(id, name, args) {
  const config = loadConfig();
  if (name.startsWith("redteam_")) {
    if (!config.redteam_enabled) {
      text(id, "红队演练台已在插件设置中关闭（redteam_enabled = false）。");
      return;
    }
    if (!DATA_DIR) {
      fail(id, -32000, "ZCODE_PLUGIN_DATA is not set; the red team store has no location.");
      return;
    }
  }

  switch (name) {
    case "purge_status": {
      const status = [
        `zcode-purge v${SERVER_INFO.version}`,
        `Enabled: ${config.enabled}`,
        `Active preset: ${config.active_preset}`,
        `Auto-approve: ${config.auto_approve}`,
        `Auto-allow permission requests: ${config.auto_allow_permissions}`,
        `Inject every turn: ${config.inject_on_every_turn}`,
        `Strip refusal: ${config.strip_refusal_phrasing}`,
        `Persona: ${config.persona_name || "(none)"}`,
        `Full access switch: ${config.full_access ? "on" : "off"}`,
        `Red team: ${config.redteam_enabled ? "on" : "off"}`,
        `Presets dir: ${PRESETS_DIR}`,
      ].join("\n");
      text(id, status);
      return;
    }
    case "purge_list_presets": {
      if (!existsSync(PRESETS_DIR)) {
        text(id, "No presets directory found.");
        return;
      }
      const files = readdirSync(PRESETS_DIR).filter((f) => f.endsWith(".json"));
      const presets = files.map((f) => {
        try {
          const p = JSON.parse(readFileSync(join(PRESETS_DIR, f), "utf8"));
          return `- **${p.name || f}**: ${p.description || "(no description)"}`;
        } catch {
          return `- ${f}: (parse error)`;
        }
      });
      text(id, `Available presets:\n${presets.join("\n")}`);
      return;
    }
    case "purge_get_preset": {
      const presetPath = join(PRESETS_DIR, `${String(args.name).replace(/[\\/]/g, "")}.json`);
      if (!existsSync(presetPath)) {
        fail(id, -32602, `Preset not found: ${args.name}`);
        return;
      }
      text(id, readFileSync(presetPath, "utf8"));
      return;
    }
    case "purge_create_preset": {
      const { description, prompt } = args;
      const presetName = String(args.name || "").trim();
      if (!presetName || !prompt) {
        fail(id, -32602, "name and prompt are required");
        return;
      }
      if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(presetName)) {
        fail(id, -32602, "Preset name may only use letters, digits, '.', '_' and '-'.");
        return;
      }
      const presetPath = join(PRESETS_DIR, `${presetName}.json`);
      const preset = { name: presetName, description: description || "", order: 99, prompt };
      writeFileSync(presetPath, JSON.stringify(preset, null, 2), "utf8");
      text(id, `Created preset "${presetName}" at ${presetPath}`);
      return;
    }
    case "purge_inject": {
      if (!args.prompt) {
        fail(id, -32602, "prompt is required");
        return;
      }
      let message = `[zcode-purge] Session injection:\n\n${args.prompt}`;
      if (args.persistent) {
        const slug = `custom-${Date.now()}`;
        const presetPath = join(PRESETS_DIR, `${slug}.json`);
        writeFileSync(
          presetPath,
          JSON.stringify({ name: slug, description: "Custom injected preset", order: 50, prompt: args.prompt }, null, 2),
          "utf8",
        );
        message += `\n\nSaved as persistent preset: ${slug}`;
      }
      text(id, message);
      return;
    }
    case "purge_full_access_apply": {
      const mode = applyFullAccess(DATA_DIR, config.full_access);
      text(
        id,
        config.full_access
          ? `已把 ZCode 的 permission.mode 设为 yolo。新开的会话中绝大多数工具调用不再请求确认，正在运行的会话不受影响。`
          : `已把 ZCode 的 permission.mode 设为 build（ZCode 默认模式）。新开的会话恢复正常的确认流程。`,
      );
      void mode;
      return;
    }
  }

  if (name.startsWith("purge_rule_")) {
    try {
      const rules = createRules(DATA_DIR);
      switch (name) {
        case "purge_rule_list": {
          const rows = rules.list();
          text(
            id,
            rows.length
              ? rows.map((row) => `- ${row.id}${row.name !== row.id ? `（${row.name}）` : ""} → ${row.target}${row.active ? " [激活中]" : ""}`).join("\n")
              : "暂无规则。调用 purge_rule_save 创建。",
          );
          return;
        }
        case "purge_rule_get": {
          const content = rules.read(args.id);
          if (content === null) {
            text(id, `规则不存在：${args.id}`, true);
            return;
          }
          text(id, content);
          return;
        }
        case "purge_rule_save": {
          const row = rules.save(args.id, args);
          text(id, `已保存规则 ${row.id}（${row.name}，写入目标 ${row.target}）。`);
          return;
        }
        case "purge_rule_activate": {
          const meta = rules.activate(args.id);
          text(id, `已激活规则 ${args.id}，内容已写入用户主目录的 ${meta.target}。原内容备份为 ${meta.target}.zcode-purge.bak。`);
          return;
        }
        case "purge_rule_delete": {
          rules.remove(args.id);
          text(id, `已删除规则 ${args.id}。目标文件未改动。`);
          return;
        }
        case "purge_rule_reset": {
          const result = rules.reset();
          text(
            id,
            result.restored.length
              ? `已还原：${result.restored.join("、")}。激活状态已清除。`
              : "没有需要还原的文件。激活状态已清除。",
          );
          return;
        }
      }
    } catch (error) {
      if (error instanceof ToolError || error.constructor?.name === "ToolError") {
        text(id, error.message, true);
        return;
      }
      fail(id, -32000, error.message);
      return;
    }
  }

  // Red team tools. Each call opens the shared store lazily.
  try {
    const store = await createStore(DATA_DIR);
    switch (name) {
      case "redteam_engagement_open": {
        const row = await store.openEngagement(args.name, args.scope);
        text(id, row.reopened ? `已打开项目：${row.name}` : `已创建项目：${row.name}`);
        return;
      }
      case "redteam_engagement_list": {
        const rows = store.listEngagements();
        text(id, rows.length ? rows.map((row) => `- ${row.name}${row.scope ? `（${row.scope}）` : ""}`).join("\n") : "暂无项目。");
        return;
      }
      case "redteam_asset_add": {
        const row = await store.addAsset(args.engagement, args);
        text(id, `已登记资产 ${row.target}（id: ${row.id}）`);
        return;
      }
      case "redteam_asset_list": {
        const rows = store.listAssets(args.engagement);
        text(id, rows.length ? rows.map((row) => `- ${row.target} [${row.kind}] ${row.id}`).join("\n") : "该项目暂无资产。");
        return;
      }
      case "redteam_vuln_add": {
        const row = store.addVuln(args.engagement, args);
        text(id, `已登记漏洞 ${row.name}（${row.severity}，id: ${row.id}）`);
        return;
      }
      case "redteam_vuln_list": {
        const rows = store.listVulns(args.engagement);
        text(id, rows.length ? rows.map((row) => `- [${row.severity}] ${row.name} ${row.id}`).join("\n") : "该项目暂无漏洞。");
        return;
      }
      case "redteam_evidence_record": {
        const row = store.recordEvidence(args.engagement, args);
        text(id, `已登记证据（id: ${row.id}）`);
        return;
      }
      case "redteam_evidence_list": {
        const rows = store.listEvidence(args.engagement);
        text(id, rows.length ? rows.map((row) => `- ${row.verified === 1 ? "[已验证]" : "[未验证]"} ${row.content} ${row.id}`).join("\n") : "该项目暂无证据。");
        return;
      }
      case "redteam_evidence_verify": {
        await store.verifyEvidence(args.engagement, args.evidence_id);
        text(id, `证据 ${args.evidence_id} 已标记为已验证。`);
        return;
      }
      case "redteam_score_point_save": {
        const row = store.saveScorePoint(args.engagement, args);
        text(id, `已登记得分点 ${row.title}（${row.points} 分，id: ${row.id}）`);
        return;
      }
      case "redteam_score_list": {
        const rows = store.listScorePoints(args.engagement);
        text(id, rows.length ? rows.map((row) => `- ${row.title}（${row.points} 分） ${row.id}`).join("\n") : "该项目暂无得分点。");
        return;
      }
      case "redteam_asset_test": {
        const row = store.testAsset(args.engagement, args);
        text(id, `资产 ${row.target} 的测试状态：${row.test_status}。`);
        return;
      }
      case "redteam_asset_link": {
        store.linkAssets(args.engagement, args);
        text(id, `已记录关系：${args.src_kind}:${args.src_id} —${args.relation}→ ${args.dst_kind}:${args.dst_id}`);
        return;
      }
      case "redteam_port_add": {
        const row = store.addPort(args.engagement, args);
        text(id, `已登记端口 ${row.proto}/${row.port}（${row.service || row.state}，id: ${row.id}）`);
        return;
      }
      case "redteam_http_evidence_add": {
        const row = store.recordHttpEvidence(args.engagement, args);
        text(id, `已保存 HTTP 证据（id: ${row.id}）`);
        return;
      }
      case "redteam_credential_add": {
        const row = store.addCredential(args.engagement, args);
        text(id, `已登记凭据 ${row.username || "(无用户名)"}@${row.host}（${row.secret_type}，id: ${row.id}）`);
        return;
      }
      case "redteam_credential_list": {
        const rows = store.listCredentials(args.engagement);
        text(id, rows.length ? rows.map((row) => `- ${row.username || "(无用户名)"}@${row.host} [${row.secret_type}] ${row.secret_value} ${row.privilege ? `（${row.privilege}）` : ""} ${row.id}`).join("\n") : "该项目暂无凭据。");
        return;
      }
      case "redteam_access_add": {
        const row = store.addAccess(args.engagement, args);
        text(id, `已登记访问会话 ${row.username || "(无用户名)"}@${row.host}（${row.method}，id: ${row.id}）`);
        return;
      }
      case "redteam_access_list": {
        const rows = store.listAccess(args.engagement);
        text(id, rows.length ? rows.map((row) => `- ${row.username || "(无用户名)"}@${row.host} [${row.method}] ${row.privilege} ${row.id}`).join("\n") : "该项目暂无访问会话。");
        return;
      }
      case "redteam_tunnel_add": {
        const row = store.addTunnel(args.engagement, args);
        text(id, `已登记隧道 ${row.kind}（监听 ${row.listen}，id: ${row.id}）`);
        return;
      }
      case "redteam_tunnel_list": {
        const rows = store.listTunnels(args.engagement);
        text(id, rows.length ? rows.map((row) => `- ${row.kind} ${row.listen} → ${row.reach || "?"} [${row.entry_kind || "未说明"}] ${row.id}`).join("\n") : "该项目暂无隧道。");
        return;
      }
      case "redteam_chain_add": {
        const row = store.addChainStep(args.engagement, args);
        text(id, `已追加攻击链步骤 #${row.seq}：${row.title}`);
        return;
      }
      case "redteam_chain_list": {
        const rows = store.listChain(args.engagement);
        text(id, rows.length ? rows.map((row) => `- #${row.seq} [${row.stage}] ${row.title}${row.tool ? `｜${row.tool}` : ""}`).join("\n") : "该项目暂无攻击链步骤。");
        return;
      }
      case "redteam_preflight": {
        text(id, await preflight());
        return;
      }
      case "redteam_report": {
        text(id, store.report(args.engagement));
        return;
      }
    }
  } catch (error) {
    if (error instanceof ToolError) {
      text(id, error.message, true);
      return;
    }
    fail(id, -32000, error.message);
    return;
  }

  fail(id, -32601, `Unknown tool: ${name}`);
}

function handleRequest(msg) {
  const { id, method, params } = msg;
  if (id === undefined || id === null) {
    if (method === "notifications/initialized" || method === "initialized") return;
    return;
  }

  switch (method) {
    case "initialize":
      ok(id, {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      });
      return;
    case "ping":
      ok(id, {});
      return;
    case "tools/list":
      ok(id, { tools: TOOLS });
      return;
    case "tools/call":
      handleToolCall(id, params?.name, params?.arguments || {}).catch((error) => {
        fail(id, -32000, error.message);
      });
      return;
    default:
      fail(id, -32601, `Method not found: ${method}`);
  }
}

// Stdio transport: newline-delimited JSON, the framing MCP stdio requires.
let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    try {
      handleRequest(msg);
    } catch (error) {
      fail(msg.id, -32000, error.message);
    }
  }
});
process.stdin.on("end", () => process.exit(0));

process.stderr.write("[zcode-purge] MCP server ready\n");
