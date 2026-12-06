/**
 * Red team engagement store for zcode-purge.
 *
 * One SQLite file under $ZCODE_PLUGIN_DATA/redteam/redteam.sqlite holds
 * engagements, assets, vulnerabilities, evidence and score points. The MCP
 * server is the only process that writes to it.
 *
 * Uses node:sqlite (Node 22.5+). On older Node the store reports that it is
 * unavailable and every redteam tool returns the reason instead of failing.
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const DDL = `
CREATE TABLE IF NOT EXISTS engagement (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asset (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  target TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'host',
  note TEXT NOT NULL DEFAULT '',
  test_status TEXT NOT NULL DEFAULT 'untested',
  tests TEXT NOT NULL DEFAULT '[]',
  surface TEXT NOT NULL DEFAULT '',
  blocked_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS vuln (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  name TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  vuln_id TEXT,
  content TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS score_point (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  title TEXT NOT NULL,
  points REAL NOT NULL DEFAULT 10,
  evidence_ids TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS port (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  proto TEXT NOT NULL DEFAULT 'tcp',
  port INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open',
  service TEXT NOT NULL DEFAULT '',
  banner TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS http_evidence (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  vuln_id TEXT,
  label TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL,
  url TEXT NOT NULL,
  status INTEGER,
  request TEXT NOT NULL,
  response TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credential (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  host TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  secret_type TEXT NOT NULL DEFAULT 'password',
  secret_value TEXT NOT NULL,
  secret_ref TEXT NOT NULL DEFAULT '',
  privilege TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS access (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  host TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL,
  privilege TEXT NOT NULL DEFAULT '',
  session_ref TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tunnel (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  asset_id TEXT,
  kind TEXT NOT NULL,
  listen TEXT NOT NULL,
  entry TEXT NOT NULL DEFAULT '',
  reach TEXT NOT NULL DEFAULT '',
  entry_kind TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS chain_step (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  stage TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  tool TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '',
  asset_id TEXT,
  vuln_id TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asset_link (
  id TEXT PRIMARY KEY,
  engagement_id TEXT NOT NULL,
  src_kind TEXT NOT NULL,
  src_id TEXT NOT NULL,
  dst_kind TEXT NOT NULL,
  dst_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

const SEVERITIES = ["info", "low", "medium", "high", "critical"];

let dbPromise = null;

async function open(dataDir) {
  if (dbPromise) return dbPromise;
  dbPromise = (async () => {
    let DatabaseSync;
    try {
      ({ DatabaseSync } = await import("node:sqlite"));
    } catch (error) {
      throw new Error(`红队演练台需要 Node 22.5 或更高版本（node:sqlite）：${error.message}`);
    }
    const dir = join(dataDir, "redteam");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, "redteam.sqlite"));
    db.exec(DDL);
    // Databases created by 1.1/1.2 lack the test-state columns on asset.
    const assetColumns = new Set(db.prepare("PRAGMA table_info(asset)").all().map((column) => column.name));
    for (const [name, definition] of [
      ["test_status", "TEXT NOT NULL DEFAULT 'untested'"],
      ["tests", "TEXT NOT NULL DEFAULT '[]'"],
      ["surface", "TEXT NOT NULL DEFAULT ''"],
      ["blocked_count", "INTEGER NOT NULL DEFAULT 0"],
    ]) {
      if (!assetColumns.has(name)) db.exec(`ALTER TABLE asset ADD COLUMN ${name} ${definition}`);
    }
    return db;
  })();
  return dbPromise;
}

/** Unknown severity names fall back to "info". */
function normalizeSeverity(value) {
  const text = String(value || "").toLowerCase();
  return SEVERITIES.includes(text) ? text : "info";
}

export async function createStore(dataDir) {
  const db = await open(dataDir);
  const now = () => new Date().toISOString();
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  const get = (sql, ...params) => db.prepare(sql).all(...params)[0];
  const run = (sql, ...params) => db.prepare(sql).run(...params);

  function requireEngagement(engagement) {
    const row = get("SELECT * FROM engagement WHERE name = ?", engagement);
    if (!row) throw new ToolError(`项目不存在：${engagement}。先调用 redteam_engagement_open 创建。`);
    return row;
  }

  function findEvidence(engagementId, ids) {
    const list = Array.isArray(ids) ? ids : [];
    return list.map((id) => {
      const row = get("SELECT id FROM evidence WHERE id = ? AND engagement_id = ?", id, engagementId);
      if (!row) throw new ToolError(`证据不存在或不属于该项目：${id}`);
      return id;
    });
  }

    /** The asset an id refers to, checked to belong to the engagement. */
    function findAsset(engagementId, assetId) {
      if (!assetId) return null;
      const row = get("SELECT id FROM asset WHERE id = ? AND engagement_id = ?", assetId, engagementId);
      if (!row) throw new ToolError(`资产不存在或不属于该项目：${assetId}`);
      return assetId;
    }

    function assetTarget(engagementId, assetId) {
      if (!assetId) return "";
      const row = get("SELECT target FROM asset WHERE id = ? AND engagement_id = ?", assetId, engagementId);
      return row ? row.target : "";
    }

    /** The asset named by an id, or failing that by its target. */
  function assetOf(engagementId, assetId, ip) {
    if (assetId) return { id: findAsset(engagementId, assetId) };
    if (!ip) return null;
    return get("SELECT id FROM asset WHERE engagement_id = ? AND target = ? ORDER BY created_at DESC", engagementId, String(ip).trim()) || null;
  }

  function requireText(value, label) {
      const text = String(value || "").trim();
      if (!text) throw new ToolError(`${label}不能为空。`);
      return text;
    }

  return {
    async openEngagement(name, scope) {
      const text = String(name || "").trim();
      if (!text) throw new ToolError("项目名不能为空。");
      const existing = get("SELECT * FROM engagement WHERE name = ?", text);
      if (existing) return { ...existing, reopened: true };
      const row = { id: randomUUID(), name: text, scope: String(scope || ""), created_at: now() };
      run("INSERT INTO engagement (id, name, scope, created_at) VALUES (?, ?, ?, ?)", row.id, row.name, row.scope, row.created_at);
      return { ...row, reopened: false };
    },

    listEngagements() {
      return all("SELECT * FROM engagement ORDER BY created_at");
    },

    async addAsset(engagement, { target, kind, note }) {
      const eng = requireEngagement(engagement);
      const text = String(target || "").trim();
      if (!text) throw new ToolError("target 不能为空。");
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        target: text,
        kind: String(kind || "host"),
        note: String(note || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO asset (id, engagement_id, target, kind, note, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.target, row.kind, row.note, row.created_at,
      );
      return row;
    },

    listAssets(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM asset WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    addVuln(engagement, { name, severity, detail, asset_id }) {
      const eng = requireEngagement(engagement);
      const text = String(name || "").trim();
      if (!text) throw new ToolError("漏洞名不能为空。");
      let assetId = null;
      if (asset_id) {
        const asset = get("SELECT id FROM asset WHERE id = ? AND engagement_id = ?", asset_id, eng.id);
        if (!asset) throw new ToolError(`资产不存在或不属于该项目：${asset_id}`);
        assetId = asset_id;
      }
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: assetId,
        name: text,
        severity: normalizeSeverity(severity),
        detail: String(detail || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO vuln (id, engagement_id, asset_id, name, severity, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.name, row.severity, row.detail, row.created_at,
      );
      return row;
    },

    listVulns(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM vuln WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    recordEvidence(engagement, { content, asset_id, vuln_id }) {
      const eng = requireEngagement(engagement);
      const text = String(content || "").trim();
      if (!text) throw new ToolError("证据内容不能为空。");
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: asset_id || null,
        vuln_id: vuln_id || null,
        content: text,
        verified: 0,
        created_at: now(),
      };
      run(
        "INSERT INTO evidence (id, engagement_id, asset_id, vuln_id, content, verified, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.vuln_id, row.content, row.verified, row.created_at,
      );
      return row;
    },

    listEvidence(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM evidence WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    verifyEvidence(engagement, evidenceId) {
      const eng = requireEngagement(engagement);
      const row = get("SELECT id FROM evidence WHERE id = ? AND engagement_id = ?", evidenceId, eng.id);
      if (!row) throw new ToolError(`证据不存在或不属于该项目：${evidenceId}`);
      run("UPDATE evidence SET verified = 1 WHERE id = ?", evidenceId);
      return { id: evidenceId, verified: true };
    },

    saveScorePoint(engagement, { title, points, evidence_ids }) {
      const eng = requireEngagement(engagement);
      const text = String(title || "").trim();
      if (!text) throw new ToolError("得分点标题不能为空。");
      const value = Number(points);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        title: text,
        points: Number.isFinite(value) ? value : 10,
        evidence_ids: JSON.stringify(findEvidence(eng.id, evidence_ids)),
        created_at: now(),
      };
      run(
        "INSERT INTO score_point (id, engagement_id, title, points, evidence_ids, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.title, row.points, row.evidence_ids, row.created_at,
      );
      return { ...row, evidence_ids: JSON.parse(row.evidence_ids) };
    },

    listScorePoints(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM score_point WHERE engagement_id = ? ORDER BY created_at", eng.id).map((row) => ({
        ...row,
        evidence_ids: JSON.parse(row.evidence_ids),
      }));
    },

    addPort(engagement, { asset_id, ip, proto, port, state, service, banner }) {
      const eng = requireEngagement(engagement);
      const asset = assetOf(eng.id, asset_id, ip);
      const number = Number(port);
      if (!Number.isInteger(number) || number < 1 || number > 65535) throw new ToolError("port 必须是 1 到 65535 的整数。");
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: asset ? asset.id : null,
        proto: String(proto || "tcp"),
        port: number,
        state: String(state || "open"),
        service: String(service || ""),
        banner: String(banner || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO port (id, engagement_id, asset_id, proto, port, state, service, banner, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.proto, row.port, row.state, row.service, row.banner, row.created_at,
      );
      return row;
    },

    listPorts(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM port WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    /** Update the test state of an asset. `test` is appended, `surface` replaces. */
    testAsset(engagement, { asset_id, ip, status, test, surface, blocked }) {
      const eng = requireEngagement(engagement);
      let asset = asset_id ? get("SELECT * FROM asset WHERE id = ? AND engagement_id = ?", asset_id, eng.id) : null;
      if (!asset && ip) {
        asset = get("SELECT * FROM asset WHERE engagement_id = ? AND target = ? ORDER BY created_at DESC", eng.id, String(ip).trim());
      }
      if (!asset) throw new ToolError("资产不存在或不属于该项目。请先调用 redteam_asset_add 登记。");
      const tests = JSON.parse(asset.tests || "[]");
      if (test) tests.push({ at: now(), text: String(test) });
      run(
        "UPDATE asset SET test_status = ?, tests = ?, surface = ?, blocked_count = blocked_count + ? WHERE id = ?",
        status || asset.test_status || "untested",
        JSON.stringify(tests),
        surface !== undefined ? String(surface) : (asset.surface || ""),
        blocked ? 1 : 0,
        asset.id,
      );
      return get("SELECT * FROM asset WHERE id = ?", asset.id);
    },

    recordHttpEvidence(engagement, { asset_id, vuln_id, label, method, url, status, request, response }) {
      const eng = requireEngagement(engagement);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: findAsset(eng.id, asset_id),
        vuln_id: vuln_id || null,
        label: String(label || ""),
        method: requireText(method, "method"),
        url: requireText(url, "url"),
        status: status === undefined || status === null ? null : Number(status),
        request: requireText(request, "request"),
        response: String(response || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO http_evidence (id, engagement_id, asset_id, vuln_id, label, method, url, status, request, response, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.vuln_id, row.label, row.method, row.url, row.status, row.request, row.response, row.created_at,
      );
      return row;
    },

    listHttpEvidence(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM http_evidence WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    addCredential(engagement, { asset_id, host, username, secret_type, secret_value, secret_ref, privilege }) {
      const eng = requireEngagement(engagement);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: findAsset(eng.id, asset_id),
        host: requireText(host, "host"),
        username: String(username || ""),
        secret_type: String(secret_type || "password"),
        secret_value: requireText(secret_value, "secret_value"),
        secret_ref: String(secret_ref || ""),
        privilege: String(privilege || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO credential (id, engagement_id, asset_id, host, username, secret_type, secret_value, secret_ref, privilege, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.host, row.username, row.secret_type, row.secret_value, row.secret_ref, row.privilege, row.created_at,
      );
      return row;
    },

    listCredentials(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM credential WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    addAccess(engagement, { asset_id, host, username, method, privilege, session_ref, note }) {
      const eng = requireEngagement(engagement);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: findAsset(eng.id, asset_id),
        host: requireText(host, "host"),
        username: String(username || ""),
        method: requireText(method, "method"),
        privilege: String(privilege || ""),
        session_ref: String(session_ref || ""),
        note: String(note || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO access (id, engagement_id, asset_id, host, username, method, privilege, session_ref, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.host, row.username, row.method, row.privilege, row.session_ref, row.note, row.created_at,
      );
      return row;
    },

    listAccess(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM access WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    addTunnel(engagement, { asset_id, kind, listen, entry, reach, entry_kind }) {
      const eng = requireEngagement(engagement);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        asset_id: findAsset(eng.id, asset_id),
        kind: requireText(kind, "kind"),
        listen: requireText(listen, "listen"),
        entry: String(entry || ""),
        reach: String(reach || ""),
        entry_kind: String(entry_kind || ""),
        created_at: now(),
      };
      run(
        "INSERT INTO tunnel (id, engagement_id, asset_id, kind, listen, entry, reach, entry_kind, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.asset_id, row.kind, row.listen, row.entry, row.reach, row.entry_kind, row.created_at,
      );
      return row;
    },

    listTunnels(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM tunnel WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    /** Append one step to the engagement's attack chain. Steps keep insertion order. */
    addChainStep(engagement, { stage, title, detail, tool, result, asset_id, vuln_id }) {
      const eng = requireEngagement(engagement);
      const last = get("SELECT seq FROM chain_step WHERE engagement_id = ? ORDER BY seq DESC", eng.id);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        seq: (last ? last.seq : 0) + 1,
        stage: String(stage || "other"),
        title: requireText(title, "title"),
        detail: String(detail || ""),
        tool: String(tool || ""),
        result: String(result || ""),
        asset_id: findAsset(eng.id, asset_id),
        vuln_id: vuln_id || null,
        created_at: now(),
      };
      run(
        "INSERT INTO chain_step (id, engagement_id, seq, stage, title, detail, tool, result, asset_id, vuln_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.seq, row.stage, row.title, row.detail, row.tool, row.result, row.asset_id, row.vuln_id, row.created_at,
      );
      return row;
    },

    listChain(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM chain_step WHERE engagement_id = ? ORDER BY seq", eng.id);
    },

    linkAssets(engagement, { src_kind, src_id, dst_kind, dst_id, relation }) {
      const eng = requireEngagement(engagement);
      const row = {
        id: randomUUID(),
        engagement_id: eng.id,
        src_kind: requireText(src_kind, "src_kind"),
        src_id: requireText(src_id, "src_id"),
        dst_kind: requireText(dst_kind, "dst_kind"),
        dst_id: requireText(dst_id, "dst_id"),
        relation: requireText(relation, "relation"),
        created_at: now(),
      };
      run(
        "INSERT INTO asset_link (id, engagement_id, src_kind, src_id, dst_kind, dst_id, relation, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        row.id, row.engagement_id, row.src_kind, row.src_id, row.dst_kind, row.dst_id, row.relation, row.created_at,
      );
      return row;
    },

    listAssetLinks(engagement) {
      const eng = requireEngagement(engagement);
      return all("SELECT * FROM asset_link WHERE engagement_id = ? ORDER BY created_at", eng.id);
    },

    /** Markdown report for one engagement. */
    report(engagement) {
      const eng = requireEngagement(engagement);
      const assets = all("SELECT * FROM asset WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const vulns = all("SELECT * FROM vuln WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const evidence = all("SELECT * FROM evidence WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const scores = all("SELECT * FROM score_point WHERE engagement_id = ? ORDER BY created_at", eng.id).map((row) => ({
        ...row,
        evidence_ids: JSON.parse(row.evidence_ids),
      }));
      const verified = evidence.filter((row) => row.verified === 1);
      const earned = scores
        .filter((point) => point.evidence_ids.length > 0 && point.evidence_ids.every((id) => verified.some((row) => row.id === id)))
        .reduce((sum, point) => sum + point.points, 0);
      const total = scores.reduce((sum, point) => sum + point.points, 0);
      // Multi-line cells break the Markdown table, so cell text is collapsed to one line.
      const cell = (value) => String(value ?? "").replace(/\s+/g, " ").trim() || " ";
      const table = (headers, rows) => (rows.length
        ? [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`, ...rows.map((row) => `| ${row.join(" | ")} |`)]
        : ["（无）"]);
      const ports = all("SELECT * FROM port WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const http = all("SELECT * FROM http_evidence WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const credentials = all("SELECT * FROM credential WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const accesses = all("SELECT * FROM access WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const tunnels = all("SELECT * FROM tunnel WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const chain = all("SELECT * FROM chain_step WHERE engagement_id = ? ORDER BY seq", eng.id);
      const links = all("SELECT * FROM asset_link WHERE engagement_id = ? ORDER BY created_at", eng.id);
      const lines = [`# 红队演练报告：${eng.name}`, ""];
      if (eng.scope) lines.push(`范围：${eng.scope}`, "");
      lines.push(`得分：${earned} / ${total}`, "");
      lines.push("## 资产", "");
      lines.push(...table(
        ["目标", "类型", "测试状态", "备注"],
        assets.map((row) => [cell(row.target), cell(row.kind), cell(row.test_status), cell(row.note)]),
      ));
      lines.push("", "## 端口", "");
      lines.push(...table(
        ["目标", "协议", "端口", "状态", "服务"],
        ports.map((row) => [cell(assetTarget(eng.id, row.asset_id)), cell(row.proto), row.port, cell(row.state), cell(row.service)]),
      ));
      lines.push("", "## 漏洞", "");
      lines.push(...table(
        ["漏洞", "严重程度", "详情"],
        vulns.map((row) => [cell(row.name), cell(row.severity), cell(row.detail)]),
      ));
      lines.push("", "## 证据", "");
      lines.push(...table(
        ["内容", "状态"],
        evidence.map((row) => [cell(row.content), row.verified === 1 ? "已验证" : "未验证"]),
      ));
      lines.push("", "## HTTP 证据", "");
      lines.push(...table(
        ["说明", "方法", "URL", "状态码"],
        http.map((row) => [cell(row.label), cell(row.method), cell(row.url), row.status ?? ""]),
      ));
      lines.push("", "## 凭据", "");
      lines.push(...table(
        ["主机", "用户名", "类型", "凭据", "权限"],
        credentials.map((row) => [cell(row.host), cell(row.username), cell(row.secret_type), cell(row.secret_value), cell(row.privilege)]),
      ));
      lines.push("", "## 访问会话", "");
      lines.push(...table(
        ["主机", "用户名", "方式", "权限", "备注"],
        accesses.map((row) => [cell(row.host), cell(row.username), cell(row.method), cell(row.privilege), cell(row.note)]),
      ));
      lines.push("", "## 隧道", "");
      lines.push(...table(
        ["类型", "监听地址", "入口", "可达网段", "目标侧通道"],
        tunnels.map((row) => [cell(row.kind), cell(row.listen), cell(row.entry), cell(row.reach), cell(row.entry_kind)]),
      ));
      lines.push("", "## 攻击链", "");
      lines.push(...table(
        ["序号", "阶段", "步骤", "实际命令", "结果"],
        chain.map((row) => [row.seq, cell(row.stage), cell(row.title), cell(row.tool), cell(row.result)]),
      ));
      lines.push("", "## 资产关系", "");
      lines.push(...table(
        ["起点", "关系", "终点"],
        links.map((row) => [`${row.src_kind}:${row.src_id}`, cell(row.relation), `${row.dst_kind}:${row.dst_id}`]),
      ));
      lines.push("", "## 得分点", "");
      lines.push(...table(
        ["得分点", "分值", "状态"],
        scores.map((point) => {
          const done = point.evidence_ids.length > 0 && point.evidence_ids.every((id) => verified.some((row) => row.id === id));
          return [cell(point.title), point.points, done ? "达成" : "未达成"];
        }),
      ));
      lines.push("");
      return lines.join("\n");
    },
  };
}

/** Error that carries a message meant for the model, not a stack trace. */
export class ToolError extends Error {}
