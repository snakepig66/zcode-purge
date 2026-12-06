/**
 * Port the dsh-purge red team skills into this plugin.
 *
 * Reads the skill documents from ~/.dsh/redteam/skills and writes one
 * SKILL.md per skill under <plugin>/skills/<name>/. Three things change on
 * the way:
 *   - frontmatter keys use the names ZCode reads (when_to_use)
 *   - $DSH_HOME and ~/.dsh paths become the real toolkit location on this machine
 *   - dsh-only tool names become the closest zcode-purge tool, and each skill
 *     opens with a note naming the tools that actually exist here
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, basename } from "node:path";

const sourceDir = join(homedir(), ".dsh", "redteam", "skills");
const targetRoot = process.argv[2];
if (!targetRoot) {
  console.error("usage: node port-skills.mjs <plugin skills dir>");
  process.exit(2);
}
if (!existsSync(sourceDir)) {
  console.error(`source skills not found: ${sourceDir}`);
  process.exit(1);
}

const toolkit = join(homedir(), ".dsh", "redteam", "toolkit");

/** dsh tool → the zcode-purge tool that replaces it, or null when there is none. */
const TOOL_MAP = {
  redteam_asset_add: "redteam_asset_add",
  redteam_asset_test: "redteam_asset_test",
  redteam_asset_link: "redteam_asset_link",
  redteam_credential_add: "redteam_credential_add",
  redteam_credential_list: "redteam_credential_list",
  redteam_access_add: "redteam_access_add",
  redteam_access_list: "redteam_access_list",
  redteam_tunnel_add: "redteam_tunnel_add",
  redteam_tunnel_list: "redteam_tunnel_list",
  redteam_chain_add: "redteam_chain_add",
  redteam_chain_list: "redteam_chain_list",
  redteam_vuln_add: "redteam_vuln_add",
  redteam_vuln_list: "redteam_vuln_list",
  redteam_http_evidence_add: "redteam_http_evidence_add",
  redteam_evidence_record: "redteam_evidence_record",
  redteam_evidence_list: "redteam_evidence_list",
  redteam_evidence_verify: "redteam_evidence_verify",
  redteam_score_point_save: "redteam_score_point_save",
  redteam_score_list: "redteam_score_list",
  redteam_report: "redteam_report",
  redteam_preflight: "redteam_preflight",
  redteam_engagement_open: "redteam_engagement_open",
  redteam_engagement_list: "redteam_engagement_list",
  // No direct equivalent: record these as an attack-chain step or a note.
  redteam_poc_search: "redteam_chain_list",
  redteam_poc_get: "redteam_chain_list",
  redteam_poc_add: "redteam_chain_add",
  redteam_attack_file_add: "redteam_chain_add",
  redteam_webshell_add: "redteam_access_add",
  redteam_web_list: "redteam_asset_list",
  redteam_asset_query: "redteam_asset_list",
  redteam_asset_upsert: "redteam_asset_add",
  redteam_vuln_update: "redteam_vuln_add",
  redteam_tunnel_update: "redteam_tunnel_add",
  redteam_session_check: "redteam_tunnel_list",
  redteam_score_hit: "redteam_score_point_save",
};

const UNMAPPED_TOOLS = {
  redteam_poc_search: "本插件没有 POC 库，按已知漏洞线索查找",
  redteam_poc_get: "本插件没有 POC 库，按已知漏洞线索查找",
  redteam_poc_add: "本插件没有 POC 库，把 POC 作为攻击链步骤登记",
  redteam_attack_file_add: "本插件不保存攻击文件，把文件作为攻击链步骤登记",
  redteam_webshell_add: "本插件不单独登记 WebShell，用访问会话（method 填 webshell）记录",
  redteam_web_list: "本插件不单独列出 Web 资产，用资产列表查看",
  redteam_asset_query: "本插件不按条件查询资产，用资产列表查看",
  redteam_asset_upsert: "本插件不合并登记资产，用登记资产记录",
  redteam_vuln_update: "本插件不修改漏洞记录，重新登记一条",
  redteam_tunnel_update: "本插件不修改隧道记录，重新登记一条",
  redteam_session_check: "本插件不实测隧道连通性，用隧道列表查看已登记的隧道",
  redteam_score_hit: "本插件不单独记录命中，用登记得分点并关联证据",
};

function frontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { meta: {}, body: text };
  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index === -1) continue;
    meta[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return { meta, body: text.slice(match[0].length) };
}

/** Executables whose Windows name differs from the Linux name used in the skills. */
const WINDOWS_EXE = ["fscan", "gogo", "httpx", "dnsx", "subfinder", "chisel", "frpc", "frps"];
const isWindows = process.platform === "win32";

/**
 * Labels for tools a skill refers to that this machine's toolkit does not hold.
 * Checked against the text, since the toolkit layout is fixed by dsh-purge.
 */
function missingTools(text) {
  const checks = [
    [/naabu\/naabu/, "naabu（端口扫描）"],
    [/ksubdomain\/ksubdomain/, "ksubdomain（子域爆破）"],
    [/dirsearch\/dirsearch/, "dirsearch（目录爆破）"],
    [/oneforall\/OneForAll-0\.4\.5/, "OneForAll（子域收集）"],
    [/Behinder\/Behinder\.jar/, "冰蝎（Behinder）"],
    [/Godzilla\/godzilla\.jar/, "哥斯拉（Godzilla）"],
    [/AntSword\/AntSword-Loader/, "蚁剑（AntSword）"],
  ];
  return checks.filter(([pattern]) => pattern.test(text)).map(([, label]) => label);
}

function rewritePaths(text) {
  const toolkitWin = toolkit.replace(/\\/g, "/");
  let out = text;
  out = out.replace(/\$DSH_HOME\/redteam\/toolkit\/vps\/id_rsa/g, "<VPS 私钥路径，按实际环境填写>");
  out = out.replace(/\$DSH_HOME\/redteam\/setup\.sh/g, "<dsh-purge 的环境安装脚本，本插件不使用>");
  out = out.replace(/\$DSH_HOME\/redteam\/engagements\//g, "<项目目录，按实际环境填写>/");
  out = out.replace(/\$DSH_HOME\/\.env/g, "<环境变量文件，按实际环境填写>");
  out = out.replace(/~\/\.dsh\/redteam\/toolkit\/vps\/vps\.sh/g, "<VPS 管理脚本，本插件不使用>");
  out = out.replace(/~\/\.dsh\/redteam\/toolkit\/vps\/id_rsa/g, "<VPS 私钥路径，按实际环境填写>");
  out = out.replace(/~\/\.dsh\/redteam\/toolkit/g, toolkitWin);
  out = out.replace(/\$DSH_HOME\/redteam\/toolkit/g, toolkitWin);
  out = out.replace(/\$DSH_HOME\/redteam/g, join(homedir(), ".dsh", "redteam").replace(/\\/g, "/"));
  out = out.replace(/\$DSH_HOME/g, join(homedir(), ".dsh").replace(/\\/g, "/"));
  if (isWindows) {
    // The skills were written for Linux; this toolkit holds .exe files instead.
    // Platform-specific builds (fscan_linux_arm64, gogo_windows_amd64.exe) keep their own names.
    out = out.replace(/suo5-linux-amd64/g, "suo5.exe");
    // toolkit/<tool>/<tool> → toolkit/<tool>/<tool>.exe, leaving platform-specific builds alone.
    out = out.replace(
      new RegExp(`${toolkitWin}/(${WINDOWS_EXE.join("|")})/(?:${WINDOWS_EXE.join("|")})(?![\\w.-])`, "g"),
      (_match, tool) => `${toolkitWin}/${tool}/${tool}.exe`,
    );
    // frp's directory is named frp but holds frpc and frps.
    for (const tool of ["frpc", "frps"]) {
      out = out.split(`${toolkitWin}/frp/${tool}`).join(`${toolkitWin}/frp/${tool}.exe`);
    }
  }
  return out;
}

const files = readdirSync(sourceDir).filter((name) => name.endsWith(".md"));
const summary = [];
for (const file of files) {
  const name = basename(file, ".md");
  const raw = readFileSync(join(sourceDir, file), "utf8");
  const { meta, body } = frontmatter(raw);
  if (!meta.name || !meta.description) {
    summary.push(`${name}: skipped, frontmatter lacks name or description`);
    continue;
  }

  let text = rewritePaths(body);
  const used = new Set();
  for (const tool of Object.keys(TOOL_MAP)) {
    if (!text.includes(tool)) continue;
    const replacement = TOOL_MAP[tool];
    text = text.split(tool).join(replacement);
    used.add(tool);
  }
  const unmapped = [...used].filter((tool) => tool in UNMAPPED_TOOLS);
  const absent = missingTools(text);
  if (absent.length) {
    text = [
      "> **本机未安装**：以下工具在当前机器的工具包里不存在，用到它们的步骤需要先自行安装或改用其他方法：",
      ...absent.map((label) => `- ${label}`),
      "",
      text,
    ].join("\n");
  }
  if (unmapped.length) {
    const notes = unmapped.map((tool) => `- 原 ${tool}：${UNMAPPED_TOOLS[tool]}`);
    text = [
      "> **工具差异**：这份技能原为 dsh-purge 编写，下面的工具名已换成 zcode-purge 的工具。以下原工具在本插件中没有直接对应：",
      ...notes,
      "",
      text,
    ].join("\n");
  }

  const header = [
    "---",
    `name: ${meta.name}`,
    `description: ${meta.description}`,
  ];
  if (meta.whenToUse) header.push(`when_to_use: ${meta.whenToUse}`);
  header.push("---", "");
  const dir = join(targetRoot, meta.name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "SKILL.md"), header.join("\n") + text, "utf8");
  summary.push(`${meta.name}: ported${unmapped.length ? ` (replaced ${unmapped.length} dsh-only tool(s))` : ""}`);
}
console.log(summary.join("\n"));
