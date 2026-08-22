# @deepseek-ai/dsh-tool-cloudflare-dns

DeepSeek Harness（Cordis）插件包：注册模型工具 `cloudflare_dns`，在对话中直接管理
Cloudflare DNS 记录。

## 功能

- `zones` — 列出 token 可访问的所有域名
- `list` — 列出某域名（或 `all: true` 全部域名）的 DNS 记录，可按名称过滤
- `create` — 新建记录（A / AAAA / CNAME / MX / TXT …）
- `update` — 修改记录（name / content / ttl / proxied）
- `delete` — 删除记录
- `find` — 跨域名搜索记录

## 安装

把本目录拷贝到 profile 依赖目录：

```bash
cp -R plugin/dsh-tool-cloudflare-dns ~/.dsh/profiles/node_modules/@deepseek-ai/dsh-tool-cloudflare-dns
```

## 用法（cordis.yml 行）

```yaml
- id: tool-cloudflare-dns
  name: '@deepseek-ai/dsh-tool-cloudflare-dns'
  config:
    tokenFile: /Users/yes/.dsh/cloudflare_token   # 可选，默认 ~/.dsh/cloudflare_token
    envFile: /Users/yes/dsh/cloudflare-dns/.env   # 可选，默认 ~/dsh/cloudflare-dns/.env
```

## 认证

Token 读取优先级：`config.tokenFile`（纯文本）→ `config.envFile`（解析
`CLOUDFLARE_TOKEN`，可选 `CLOUDFLARE_ZONE` 默认域名、`CLOUDFLARE_API` 调试地址）。
工具通过 `shell` 服务执行 curl 调用 Cloudflare API v4。
