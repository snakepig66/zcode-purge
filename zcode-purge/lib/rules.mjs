/**
 * Rule library for zcode-purge.
 *
 * A rule is a Markdown text plus its name and target file. Activating a rule
 * writes it over the target file in the user's home directory, keeping the
 * original content in a backup so it can be restored. The layout follows the
 * rules part of dsh-purge 1.1.77 (Apache-2.0).
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync, copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const RULE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const MAX_RULE_BYTES = 256 * 1024;
const MAX_NAME_LENGTH = 64;
export const RULE_TARGETS = ["AGENTS.md", "CLAUDE.md"];
const BACKUP_SUFFIX = ".zcode-purge.bak";

export class ToolError extends Error {}

export function rulesDir(dataDir) {
  return join(dataDir, "rules");
}

function statePath(dataDir) {
  return join(rulesDir(dataDir), "state.json");
}

function rulePath(dataDir, id) {
  return join(rulesDir(dataDir), `${id}.md`);
}

function metaPath(dataDir, id) {
  return join(rulesDir(dataDir), `${id}.json`);
}

export function validRuleId(id) {
  return typeof id === "string" && RULE_ID_RE.test(id);
}

function normalizeMeta(id, meta) {
  const name =
    typeof meta?.name === "string" && meta.name.trim()
      ? meta.name.trim().slice(0, MAX_NAME_LENGTH)
      : id;
  const target = RULE_TARGETS.includes(meta?.target) ? meta.target : "AGENTS.md";
  return { name, target };
}

function readMeta(dataDir, id) {
  try {
    return normalizeMeta(id, JSON.parse(readFileSync(metaPath(dataDir, id), "utf8")));
  } catch {
    return normalizeMeta(id, null);
  }
}

function targetPath(target) {
  return join(homedir(), target);
}

export function createRules(dataDir) {
  function readActive() {
    try {
      const parsed = JSON.parse(readFileSync(statePath(dataDir), "utf8"));
      return validRuleId(parsed?.active) ? parsed.active : null;
    } catch {
      return null;
    }
  }

  function setActive(id) {
    mkdirSync(rulesDir(dataDir), { recursive: true });
    writeFileSync(statePath(dataDir), JSON.stringify({ active: id }, null, 2), "utf8");
  }

  function list() {
    const out = [];
    try {
      for (const entry of readdirSync(rulesDir(dataDir), { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
        const id = entry.name.slice(0, -3);
        if (!validRuleId(id)) continue;
        const meta = readMeta(dataDir, id);
        out.push({ id, name: meta.name, target: meta.target, active: readActive() === id });
      }
    } catch {
      /* 规则目录还不存在，按空列表返回。 */
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }

  function read(id) {
    try {
      return readFileSync(rulePath(dataDir, id), "utf8");
    } catch {
      return null;
    }
  }

  function save(id, { name, target, content }) {
    if (!validRuleId(id)) throw new ToolError(`规则 id 不合法：${id}。只能使用字母、数字、"."、"_"、"-"，最长 64 个字符。`);
    if (typeof content !== "string" || !content.trim()) throw new ToolError("规则内容不能为空。");
    if (Buffer.byteLength(content, "utf8") > MAX_RULE_BYTES) throw new ToolError("规则内容过大，上限 256KB。");
    mkdirSync(rulesDir(dataDir), { recursive: true });
    writeFileSync(rulePath(dataDir, id), content, "utf8");
    writeFileSync(metaPath(dataDir, id), JSON.stringify(normalizeMeta(id, { name, target }), null, 2), "utf8");
    // 修改激活中的规则时，目标文件跟着更新，保证两边一致。
    if (readActive() === id) activate(id);
    return { id, ...normalizeMeta(id, { name, target }) };
  }

  function activate(id) {
    const content = read(id);
    if (content === null) throw new ToolError(`规则不存在：${id}`);
    const meta = readMeta(dataDir, id);
    const target = targetPath(meta.target);
    const backup = `${target}${BACKUP_SUFFIX}`;
    if (existsSync(target) && !existsSync(backup)) copyFileSync(target, backup);
    writeFileSync(target, content, "utf8");
    setActive(id);
    return meta;
  }

  function remove(id) {
    if (!validRuleId(id)) throw new ToolError(`规则 id 不合法：${id}`);
    if (read(id) === null) throw new ToolError(`规则不存在：${id}`);
    unlinkSync(rulePath(dataDir, id));
    try {
      unlinkSync(metaPath(dataDir, id));
    } catch {
      /* 没有元数据文件时无需删除。 */
    }
    if (readActive() === id) {
      try {
        unlinkSync(statePath(dataDir));
      } catch {
        /* 没有状态文件时无需清除。 */
      }
    }
  }

  /** Restore the target file from its backup and forget the active rule. */
  function reset() {
    const active = readActive();
    const restored = [];
    const skipped = [];
    for (const target of RULE_TARGETS) {
      const file = targetPath(target);
      const backup = `${file}${BACKUP_SUFFIX}`;
      if (!existsSync(backup)) continue;
      try {
        copyFileSync(backup, file);
        unlinkSync(backup);
        restored.push(target);
      } catch {
        skipped.push(target);
      }
    }
    // 没有备份时，只有目标文件仍是规则原文才删除，用户后来改过的内容保留。
    if (active !== null && restored.length === 0) {
      const meta = readMeta(dataDir, active);
      const file = targetPath(meta.target);
      const content = read(active);
      if (content !== null && existsSync(file) && readFileSync(file, "utf8") === content) {
        unlinkSync(file);
        restored.push(meta.target);
      }
    }
    try {
      unlinkSync(statePath(dataDir));
    } catch {
      /* 没有状态文件时无需清除。 */
    }
    return { restored, skipped };
  }

  return { list, read, save, activate, remove, reset, readActive };
}
