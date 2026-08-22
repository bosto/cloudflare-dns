#!/usr/bin/env python3
"""本地模拟 Cloudflare API v4（DNS 记录相关接口），用于安全测试 cf-dns.sh。

用法:  python3 mock_api.py [端口]    # 默认 8787
配合:  CLOUDFLARE_API=http://127.0.0.1:8787 CLOUDFLARE_TOKEN=goodtoken ./cf-dns.sh ...

两个模拟域名:
  example.com  (zone id: aaaa...)
  other.com    (zone id: bbbb...)
"""
import json
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

ZONES = {
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": "example.com",
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb": "other.com",
}
RECORDS = {
    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa": [
        {"id": "r1", "type": "A", "name": "example.com", "content": "1.2.3.4", "ttl": 1, "proxied": True},
        {"id": "r2", "type": "CNAME", "name": "www.example.com", "content": "example.com.", "ttl": 300, "proxied": False},
    ],
    "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb": [
        {"id": "r3", "type": "A", "name": "other.com", "content": "9.9.9.9", "ttl": 1, "proxied": False},
    ],
}
_next = [100]


class Handler(BaseHTTPRequestHandler):
    def _send(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _ok(self, result):
        self._send(200, {"success": True, "errors": [], "messages": [], "result": result})

    def _err(self, msg, code=403):
        self._send(code, {"success": False, "errors": [{"code": 0, "message": msg}],
                          "messages": [], "result": None})

    def _auth(self):
        return self.headers.get("Authorization") == "Bearer goodtoken"

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n) or b"{}")

    def _zone_id_by_name(self, name):
        for zid, zname in ZONES.items():
            if zname == name:
                return zid
        return None

    def _list(self):
        m = re.search(r"name=([^&]+)", self.path)
        zid = self.path.split("/")[2]
        recs = RECORDS.get(zid, [])
        if m:
            recs = [r for r in recs if m.group(1) in r["name"]]
        return recs

    def do_GET(self):
        if not self._auth():
            return self._err("mock: token 无效 (需要 Bearer goodtoken)")
        if self.path == "/zones" or self.path.startswith("/zones?"):
            m = re.search(r"name=([^&]+)", self.path)
            if m:
                zid = self._zone_id_by_name(m.group(1))
                return self._ok([{"id": zid, "name": ZONES[zid]}] if zid else [])
            return self._ok([{"id": z, "name": n} for z, n in ZONES.items()])
        if re.match(r"^/zones/[0-9a-f]{32}/dns_records(?:\?.*)?$", self.path):
            zid = self.path.split("/")[2]
            if zid not in RECORDS:
                return self._err("mock: zone 不存在", 404)
            return self._ok(self._list())
        return self._err("mock: 未知路径", 404)

    def do_POST(self):
        if not self._auth():
            return self._err("mock: token 无效")
        if re.match(r"^/zones/[0-9a-f]{32}/dns_records$", self.path):
            zid = self.path.split("/")[2]
            if zid not in RECORDS:
                return self._err("mock: zone 不存在", 404)
            d = self._body()
            rec = {"id": "r%d" % _next[0], "type": d.get("type"), "name": d.get("name"),
                   "content": d.get("content"), "ttl": d.get("ttl"), "proxied": d.get("proxied")}
            _next[0] += 1
            RECORDS[zid].append(rec)
            return self._ok(rec)
        return self._err("mock: 未知路径", 404)

    def do_PUT(self):
        if not self._auth():
            return self._err("mock: token 无效")
        m = re.match(r"^/zones/([0-9a-f]{32})/dns_records/(\w+)$", self.path)
        if m:
            zid, rid = m.groups()
            for r in RECORDS.get(zid, []):
                if r["id"] == rid:
                    r.update(self._body())
                    return self._ok(r)
            return self._err("mock: 记录不存在", 404)
        return self._err("mock: 未知路径", 404)

    def do_DELETE(self):
        if not self._auth():
            return self._err("mock: token 无效")
        m = re.match(r"^/zones/([0-9a-f]{32})/dns_records/(\w+)$", self.path)
        if m:
            zid, rid = m.groups()
            recs = RECORDS.get(zid, [])
            for i, r in enumerate(recs):
                if r["id"] == rid:
                    del recs[i]
                    return self._ok({"id": rid})
            return self._err("mock: 记录不存在", 404)
        return self._err("mock: 未知路径", 404)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8787
    print(f"mock Cloudflare API 运行在 http://127.0.0.1:{port}  (token: goodtoken)")
    HTTPServer(("127.0.0.1", port), Handler).serve_forever()
