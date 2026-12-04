#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""收集完整性检查 - 单文件后端，仅用 Python 标准库。
运行: python3 app.py --host 0.0.0.0 --port 8899
作者: Eyzer
"""
__author__ = "Eyzer"
__version__ = "1.0"

import argparse
import fnmatch
import json
import mimetypes
import os
import re
import string
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

BASE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(BASE, "web")
CONF_PATH = os.path.join(BASE, "config.json")
MAX_FILES = 300000
LOCK = threading.Lock()
LAST = {"result": None}

DEFAULT_IGNORE = [".git", ".svn", "node_modules", "__pycache__", ".DS_Store",
                  "Thumbs.db", "*.tmp", "*.bak", "*.part", "~$*"]

ICON = {"pass": "[OK]", "partial": "[!]", "fail": "[X]", "nodir": "[?]", "empty": "[-]"}


def default_config():
    demo = os.path.join(BASE, "demo")
    return {
        "root": demo if os.path.isdir(demo) else "",
        "ignore": list(DEFAULT_IGNORE),
        "nodes": [
            {
                "id": "n_demo1", "name": "01_身份材料", "label": "01 身份材料",
                "recursive": False,
                "rules": [
                    {"id": "r_demo1", "label": "身份证正反面", "pattern": "身份证",
                     "mode": "fuzzy", "ext": "", "minCount": 1, "required": True},
                    {"id": "r_demo2", "label": "户口本", "pattern": "户口|户籍",
                     "mode": "fuzzy", "ext": "", "minCount": 1, "required": True}
                ],
                "children": [
                    {"id": "n_demo11", "name": "*", "label": "每人子目录（通配）",
                     "recursive": False,
                     "rules": [
                         {"id": "r_demo3", "label": "学历证明", "pattern": "毕业证|学位证|学历",
                          "mode": "fuzzy", "ext": "", "minCount": 1, "required": True}
                     ],
                     "children": []}
                ]
            },
            {
                "id": "n_demo2", "name": "02_财务票据", "label": "02 财务票据",
                "recursive": True,
                "rules": [
                    {"id": "r_demo4", "label": "发票原件", "pattern": r"发票|invoice",
                     "mode": "regex", "ext": "pdf|jpg|png", "minCount": 3, "required": True},
                    {"id": "r_demo5", "label": "汇总表（可选）", "pattern": "汇总|明细",
                     "mode": "fuzzy", "ext": "", "minCount": 1, "required": False}
                ],
                "children": []
            }
        ]
    }


def load_config():
    if os.path.isfile(CONF_PATH):
        try:
            with open(CONF_PATH, "r", encoding="utf-8") as f:
                cfg = json.load(f)
            if isinstance(cfg, dict):
                cfg.setdefault("nodes", [])
                cfg.setdefault("ignore", list(DEFAULT_IGNORE))
                cfg.setdefault("root", "")
                return cfg, True
        except Exception:
            pass
    return default_config(), False


def save_config(cfg):
    tmp = CONF_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
    os.replace(tmp, CONF_PATH)


# ---------- 扫描 ----------

def do_scan(root, ignore):
    dirs, files, total, truncated = {}, {}, 0, False

    def ignored(name):
        return any(fnmatch.fnmatch(name, p) for p in ignore if p)

    stack = [root]
    while stack:
        d = stack.pop()
        try:
            with os.scandir(d) as it:
                entries = list(it)
        except OSError:
            dirs.setdefault(d, [])
            files.setdefault(d, [])
            continue
        sub, fl = [], []
        for e in entries:
            try:
                if e.is_dir(follow_symlinks=False):
                    if not ignored(e.name):
                        sub.append(e.name)
                elif e.is_file(follow_symlinks=False):
                    if ignored(e.name):
                        continue
                    st = e.stat()
                    fl.append({"n": e.name, "s": st.st_size, "t": int(st.st_mtime)})
            except OSError:
                continue
        sub.sort(key=str.lower)
        dirs[d] = sub
        files[d] = fl
        total += len(fl)
        if total > MAX_FILES:
            truncated = True
            break
        stack.extend(os.path.join(d, s) for s in sub)
    return dirs, files, total, truncated


def resolve(dirs, root, segs):
    cur = [root]
    for seg in segs:
        nxt = []
        for p in cur:
            for d in dirs.get(p, []):
                if fnmatch.fnmatch(d, seg):
                    nxt.append(os.path.join(p, d))
        cur = nxt
        if not cur:
            break
    return cur


def collect(d, dirs, files, recursive):
    out = list(files.get(d, []))
    if recursive:
        stack = [os.path.join(d, s) for s in dirs.get(d, [])]
        while stack:
            x = stack.pop()
            out.extend(files.get(x, []))
            stack.extend(os.path.join(x, s) for s in dirs.get(x, []))
    return out


_PUNCT = re.compile(r"[\s_\-\.·・、,，。:：;；()（）\[\]【】{}<>《》\"'!！?？#@&+]+")


def norm(s):
    return _PUNCT.sub("", (s or "").lower())


def rule_hit(rule, fname):
    ext = (rule.get("ext") or "").strip()
    if ext:
        exts = [e.strip().lstrip(".").lower() for e in ext.split("|") if e.strip()]
        low = fname.lower()
        if not any(low.endswith("." + e) for e in exts):
            return False
    pat = (rule.get("pattern") or "").strip()
    if not pat:
        return False
    if rule.get("mode") == "regex":
        try:
            return re.search(pat, fname, re.I) is not None
        except re.error:
            return None  # 语法错误，前端单独提示
    n = norm(fname)
    for part in re.split(r"[|／/,，]", pat):
        p = norm(part)
        if not p:
            continue
        if p in n:
            return True
        it = iter(n)
        if all(ch in it for ch in p):
            return True
    return False


def check(config):
    raw_root = (config.get("root") or "").strip()
    root = os.path.abspath(os.path.expanduser(raw_root)) if raw_root else ""
    if not root or not os.path.isdir(root):
        return {"ok": False, "error": "根目录不存在或不是目录：%s" % (raw_root or "(空)")}

    t0 = time.time()
    ignore = config.get("ignore") or []
    dirs, files, total, truncated = do_scan(root, ignore)
    stats = {"nodes": 0, "resolvedDirs": 0, "rules": 0, "matched": 0,
             "missing": 0, "optionalMissing": 0, "extra": 0}

    def walk(nodes, segs):
        out = []
        for n in nodes:
            if not isinstance(n, dict):
                continue
            # 统一分隔符：允许节点直接写多级路径（如 2026/01 或 2026\01）
            name = (n.get("name") or "").strip().replace("\\", "/")
            parts = [s for s in name.split("/") if s and s != ".."]
            if not parts:
                continue
            name = "/".join(parts)
            node_segs = segs + parts
            abs_dirs = resolve(dirs, root, node_segs)
            rules = [r for r in (n.get("rules") or []) if isinstance(r, dict)]
            req_rules = [r for r in rules if r.get("required", True)]
            instances = []
            nm, nx = 0, 0
            for d in abs_dirs:
                fl = collect(d, dirs, files, bool(n.get("recursive")))
                used, matched, missing, optional = set(), [], [], []
                for r in rules:
                    hits, bad = [], False
                    for f in fl:
                        hit = rule_hit(r, f["n"])
                        if hit is None:
                            bad = True
                            break
                        if hit:
                            hits.append(f)
                            used.add(f["n"])
                    label = r.get("label") or r.get("pattern") or "(未命名规则)"
                    need = max(1, int(r.get("minCount") or 1))
                    if bad:
                        missing.append({"ruleId": r.get("id"), "label": label,
                                        "have": 0, "need": need, "required": True,
                                        "error": "正则语法错误"})
                        nx += 1
                    elif len(hits) >= need:
                        matched.append({"ruleId": r.get("id"), "label": label,
                                        "files": [h["n"] for h in hits[:12]],
                                        "total": len(hits), "need": need})
                        nm += 1
                    else:
                        item = {"ruleId": r.get("id"), "label": label,
                                "have": len(hits), "need": need,
                                "required": r.get("required", True)}
                        if r.get("required", True):
                            missing.append(item)
                            nx += 1
                        else:
                            optional.append(item)
                extra = [f["n"] for f in fl if f["n"] not in used]
                stats["extra"] += len(extra)
                if not rules:
                    status = "empty"
                elif missing and len(missing) >= len(req_rules):
                    status = "fail"
                elif missing:
                    status = "partial"
                else:
                    status = "pass"
                instances.append({
                    "dir": os.path.relpath(d, root).replace(os.sep, "/"),
                    "abs": d,
                    "status": status,
                    "fileCount": len(fl),
                    "matched": matched,
                    "missing": missing,
                    "optional": optional,
                    "extra": extra
                })
            kids = walk(n.get("children") or [], node_segs)
            if not abs_dirs:
                status = "nodir" if (rules or kids) else "empty"
            else:
                vals = [i["status"] for i in instances] + [c["status"] for c in kids]
                vals = [v for v in vals if v != "empty"]
                if not vals:
                    status = "empty"
                elif all(v == "pass" for v in vals):
                    status = "pass"
                elif all(v in ("fail", "nodir") for v in vals):
                    status = "fail"
                else:
                    status = "partial"
            stats["nodes"] += 1
            stats["resolvedDirs"] += len(abs_dirs)
            if abs_dirs:
                stats["rules"] += len(req_rules) * len(abs_dirs)
            else:
                # 目录不存在：必需的规则数计入应命中，并全部计为缺失
                stats["rules"] += len(req_rules)
                stats["missing"] += len(req_rules)
            stats["matched"] += nm
            # 用 instances 汇总，避免目录不存在时复用上一轮循环残留的 missing/optional
            stats["missing"] += sum(len(i["missing"]) for i in instances)
            stats["optionalMissing"] += sum(len(i["optional"]) for i in instances)
            out.append({
                "id": n.get("id") or "",
                "name": name,
                "label": n.get("label") or name,
                "path": "/".join(node_segs),
                "status": status,
                "recursive": bool(n.get("recursive")),
                "ruleCount": len(rules),
                "reqCount": len(req_rules),
                "matchedCount": nm,
                # 目录不存在时，所有必需规则都算缺失，与 stats 口径保持一致
                "missingCount": sum(len(i["missing"]) for i in instances) + (0 if abs_dirs else len(req_rules)),
                "instanceCount": len(abs_dirs),
                "instances": instances,
                "children": kids
            })
        return out

    tree = walk(config.get("nodes") or [], [])
    denom = stats["matched"] + stats["missing"]
    res = {
        "ok": True,
        "root": root,
        "scannedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "elapsedMs": int((time.time() - t0) * 1000),
        "fileCount": total,
        "truncated": truncated,
        "summary": stats,
        "passRate": (stats["matched"] / denom) if denom else 0.0,
        "tree": tree
    }
    with LOCK:
        LAST["result"] = res
    return res


# ---------- 报告 ----------

def to_markdown(res):
    s = res["summary"]
    L = ["# 文件收集完整性报告", "",
         "| 项目 | 值 |", "| --- | --- |",
         "| 根目录 | %s |" % res["root"],
         "| 检查时间 | %s |" % res["scannedAt"],
         "| 扫描文件数 | %d |" % res["fileCount"],
         "| 目录节点 / 实际目录 | %d / %d |" % (s["nodes"], s["resolvedDirs"]),
         "| 规则命中 / 应命中 | %d / %d |" % (s["matched"], s["rules"]),
         "| 完成度 | %.1f%% |" % (res["passRate"] * 100),
         "", "## 目录树", ""]

    def walk(nodes, depth):
        pad = "  " * depth
        for n in nodes:
            L.append("%s- %s **%s** %d/%d `%s`" % (
                pad, ICON.get(n["status"], "-"), n["label"],
                n["matchedCount"], n["reqCount"], n["path"]))
            for ins in n["instances"]:
                L.append("%s  - `%s` %s" % (
                    pad, ins["dir"] or ".",
                    "完成" if ins["status"] == "pass" else "未完成"))
                for m in ins["matched"]:
                    L.append("%s    - 已匹配 %s：%s" % (
                        pad, m["label"], "、".join(m["files"])))
                for m in ins["missing"]:
                    L.append("%s    - 缺失 %s（需 %d，有 %d）%s" % (
                        pad, m["label"], m["need"], m["have"],
                        " " + m["error"] if m.get("error") else ""))
                for m in ins["optional"]:
                    L.append("%s    - 可选未提供 %s" % (pad, m["label"]))
                if ins["extra"]:
                    L.append("%s    - 未归类文件：%s" % (pad, "、".join(ins["extra"][:10])))
            walk(n.get("children") or [], depth + 1)

    walk(res["tree"], 0)
    return "\n".join(L)


# ---------- HTTP ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "FileCheck/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def _out(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj, code=200):
        self._out(code, json.dumps(obj, ensure_ascii=False))

    def _body(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0:
                return {}
            return json.loads(self.rfile.read(n).decode("utf-8"))
        except Exception:
            return {}

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        p = unquote(u.path)

        if p == "/api/config":
            cfg, exists = load_config()
            self._json({"ok": True, "config": cfg, "exists": exists})
            return
        if p == "/api/check":
            cfg, _ = load_config()
            self._json(check(cfg))
            return
        if p == "/api/browse":
            self._json(browse(q.get("path", [""])[0]))
            return
        if p == "/api/report":
            with LOCK:
                res = LAST["result"]
            if not res:
                self._out(400, "尚未执行检查", "text/plain; charset=utf-8")
                return
            fmt = (q.get("fmt", ["md"])[0] or "md").lower()
            if fmt == "json":
                data = json.dumps(res, ensure_ascii=False, indent=2)
                name = "check-report.json"
                ctype = "application/json; charset=utf-8"
            else:
                data = to_markdown(res)
                name = "check-report.md"
                ctype = "text/markdown; charset=utf-8"
            self._out(200, data, ctype,
                      {"Content-Disposition": 'attachment; filename="%s"' % name})
            return
        self.static(p)

    def do_POST(self):
        p = urlparse(self.path).path
        if p == "/api/config":
            body = self._body()
            cfg = body.get("config") if isinstance(body, dict) else None
            if not isinstance(cfg, dict):
                self._json({"ok": False, "error": "配置格式错误"}, 400)
                return
            cfg["nodes"] = sanitize(cfg.get("nodes"))
            try:
                save_config(cfg)
            except Exception as e:
                self._json({"ok": False, "error": str(e)}, 500)
                return
            self._json({"ok": True})
            return
        if p == "/api/check":
            body = self._body()
            cfg = body.get("config") if isinstance(body, dict) else None
            if not isinstance(cfg, dict):
                cfg, _ = load_config()
            self._json(check(cfg))
            return
        self._json({"ok": False, "error": "not found"}, 404)

    def static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        fp = os.path.normpath(os.path.join(WEB, path.lstrip("/")))
        if not fp.startswith(WEB) or not os.path.isfile(fp):
            self._out(404, "404", "text/plain; charset=utf-8")
            return
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript",):
            ctype += "; charset=utf-8"
        with open(fp, "rb") as f:
            self._out(200, f.read(), ctype)


def sanitize(nodes):
    out = []
    for n in nodes or []:
        if not isinstance(n, dict):
            continue
        name = (n.get("name") or "").strip().replace("\\", "/")
        name = "/".join(s for s in name.split("/") if s and s != "..")
        if not name:
            continue
        out.append({
            "id": n.get("id") or "",
            "name": name,
            "label": (n.get("label") or name).strip(),
            "recursive": bool(n.get("recursive")),
            "rules": [{
                "id": r.get("id") or "",
                "label": (r.get("label") or "").strip(),
                "pattern": r.get("pattern") or "",
                "mode": "regex" if r.get("mode") == "regex" else "fuzzy",
                "ext": (r.get("ext") or "").strip(),
                "minCount": max(1, int(r.get("minCount") or 1)),
                "required": bool(r.get("required", True))
            } for r in (n.get("rules") or []) if isinstance(r, dict)],
            "children": sanitize(n.get("children"))
        })
    return out


def browse(p):
    p = (p or "").strip()
    if not p:
        if os.name == "nt":
            drives = [c + ":\\" for c in string.ascii_uppercase if os.path.exists(c + ":\\")]
            return {"ok": True, "path": "", "parent": None, "dirs": drives}
        p = os.path.expanduser("~")
    p = os.path.abspath(os.path.expanduser(p))
    if not os.path.isdir(p):
        return {"ok": False, "error": "目录不存在"}
    try:
        names = os.listdir(p)
    except OSError as e:
        return {"ok": False, "error": "无法读取：%s" % e}
    ds = sorted([n for n in names if os.path.isdir(os.path.join(p, n))], key=str.lower)
    parent = os.path.dirname(p)
    return {"ok": True, "path": p,
            "parent": parent if parent != p else None,
            "dirs": [os.path.join(p, n) for n in ds]}


def main():
    ap = argparse.ArgumentParser(description="收集完整性检查")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8899)
    ap.add_argument("--root", default=None, help="覆盖配置中的根目录")
    ap.add_argument("--open", action="store_true", help="启动后打开浏览器")
    a = ap.parse_args()

    if a.root:
        cfg, _ = load_config()
        cfg["root"] = os.path.abspath(a.root)
        save_config(cfg)

    port = a.port
    srv = None
    for i in range(20):
        try:
            srv = ThreadingHTTPServer((a.host, a.port + i), Handler)
            port = a.port + i
            break
        except OSError:
            continue
    if srv is None:
        sys.exit("端口全部被占用，请用 --port 指定其他端口")

    url = "http://%s:%d" % ("127.0.0.1" if a.host in ("0.0.0.0", "") else a.host, port)
    print("收集完整性检查 v%s  by %s" % (__version__, __author__))
    print("收集完整性检查已启动: %s" % url)
    print("根目录: %s" % load_config()[0].get("root"))
    print("按 Ctrl+C 停止")
    if a.open:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
