/**
 * Environment check for the red team skills.
 *
 * Reports which tools the skills rely on are present on this machine. Tool
 * locations come from the dsh-purge red team config when it exists, then from
 * PATH. Nothing is installed or changed; the check only reports.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

/** Tool name → the red team skills that need it. */
const REQUIRED = {
  nmap: ["active-scan", "recon-pipeline", "recon"],
  nuclei: ["nuclei-scan"],
  fscan: ["fscan-intranet"],
  gogo: ["gogo-intranet"],
  suo5: ["suo5-tunnel"],
  frpc: ["frp-tunnel"],
  frps: ["frp-tunnel"],
  chisel: ["chisel-tunnel"],
  ffuf: ["dir-bruteforce"],
  httpx: ["recon-pipeline", "web-fingerprint"],
  dnsx: ["recon-pipeline"],
  subfinder: ["recon-pipeline", "passive-recon"],
};

const OPTIONAL = {
  sqlmap: ["unauth-exploit", "credential-attack"],
  hydra: ["credential-attack"],
  impacket: ["lateral-movement"],
  ncrack: ["credential-attack"],
  impacket_secretsdump: ["lateral-movement"],
};

function dshToolkitDir() {
  return join(homedir(), ".dsh", "redteam", "toolkit");
}

/** Tool paths recorded by dsh-purge on this machine, when it is installed. */
function dshToolPaths() {
  try {
    const parsed = JSON.parse(readFileSync(join(homedir(), ".dsh", "redteam", "config.json"), "utf8"));
    return parsed && typeof parsed.tools === "object" && parsed.tools ? parsed.tools : {};
  } catch {
    return {};
  }
}

function onPath(name) {
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", [name], { stdio: "ignore", windowsHide: true, timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

function locate(name) {
  const recorded = dshToolPaths()[name];
  if (typeof recorded === "string" && recorded.trim() && existsSync(recorded.trim())) return recorded.trim();
  const ext = process.platform === "win32" ? ".exe" : "";
  for (const dir of [dshToolkitDir(), join(dshToolkitDir(), name), join(dshToolkitDir(), name, "bin")]) {
    const candidate = join(dir, `${name}${ext}`);
    if (existsSync(candidate)) return candidate;
  }
  return onPath(name) ? `${name} (PATH)` : null;
}

export async function preflight() {
  const lines = ["红队环境自检", `工具包目录：${dshToolkitDir()}${existsSync(dshToolkitDir()) ? "" : "（不存在）"}`, ""];
  const available = [];
  const missing = [];
  for (const [name, skills] of Object.entries(REQUIRED)) {
    const path = locate(name);
    (path ? available : missing).push({ name, skills, path });
  }
  const optional = [];
  for (const [name, skills] of Object.entries(OPTIONAL)) {
    if (!locate(name)) optional.push(`${name}（${skills.join("、")}）`);
  }
  lines.push(`可用工具（${available.length}）：`);
  lines.push(...(available.length ? available.map((tool) => `- ${tool.name} → ${tool.path}`) : ["（无）"]));
  lines.push("", `缺失工具（${missing.length}）：`);
  lines.push(...(missing.length ? missing.map((tool) => `- ${tool.name}：影响技能 ${tool.skills.join("、")}`) : ["（无）"]));
  if (optional.length) {
    lines.push("", `未安装的可选工具：${optional.join("；")}`);
  }
  lines.push(
    "",
    "说明：缺失的工具需要自行安装后才能使用对应技能。VPS、FOFA 等外部服务不在此检查范围内。",
  );
  return lines.join("\n");
}
