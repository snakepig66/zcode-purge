---
name: active-scan
description: 主动端口与服务扫描（nmap/masscan），严格遵守授权范围
when_to_use: 需要确认资产存活与开放端口时
---
> **本机未安装**：以下工具在当前机器的工具包里不存在，用到它们的步骤需要先自行安装或改用其他方法：
- naabu（端口扫描）
- dirsearch（目录爆破）


## 前置检查
1. 确认目标 CIDR 在授权范围内。
2. 确认当前时间窗口允许主动扫描。

## 命令
- 快速存活：`nmap -sn <cidr>`
- 全端口（限速）：`nmap -sS -p- --min-rate 1000 -T4 <target> -oX runs/nmap-full.xml`
- 服务版本：`nmap -sV -sC -p <ports> <target> -oX runs/nmap-svc.xml`

## 本地已备好的工具（绝对路径，优先用它们，不要手搓）
| 用途 | 命令 |
| --- | --- |
| 端口扫描 | `nmap` / `masscan` / `C:/Users/75435/.dsh/redteam/toolkit/naabu/naabu`（SYN 需 root，否则加 `-scan-type c`） |
| 内网综合扫描 | `C:/Users/75435/.dsh/redteam/toolkit/fscan/fscan.exe`（技能 fscan-intranet） |
| 内网测绘/指纹 | `C:/Users/75435/.dsh/redteam/toolkit/gogo/gogo.exe`（技能 gogo-intranet） |
| HTTP 探测（ProjectDiscovery） | `~/.local/bin/pd-httpx`（**注意：`/usr/bin/httpx` 是 Python httpx 库的 CLI，不是这个**） |
| 子域/解析 | `C:/Users/75435/.dsh/redteam/toolkit/subfinder/subfinder.exe`、`C:/Users/75435/.dsh/redteam/toolkit/dnsx/dnsx.exe` |
| POC 扫描 | `nuclei`（模板已在 `~/.local/nuclei-templates`） |
| 目录爆破 | `ffuf`、`C:/Users/75435/.dsh/redteam/toolkit/dirsearch/dirsearch` |
| 隧道 | `C:/Users/75435/.dsh/redteam/toolkit/suo5/suo5.exe`、`toolkit/chisel/chisel`、`toolkit/frp/{frpc,frps}` |
| 完整清单 | `C:/Users/75435/.dsh/redteam/toolkit/清单.md`、`技能工具清单.md` |

`setup.sh` 不下载 dirsearch。`清单.md` 是说明文件，缺了不代表扫描器没装。Windows 与 ARM 构建也不在安装脚本里。

## 落库要求
provenance = `active`，tool = `nmap`/`masscan`，记录 scan_run。
