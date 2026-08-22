// @deepseek-ai/dsh-tool-cloudflare-dns
//
// Cloudflare DNS 管理工具（DeepSeek Harness / Cordis 插件包）。
//
// 注册一个模型工具 `cloudflare_dns`：
//   - zones   列出 token 可访问的所有域名
//   - list    列出某域名（或全部域名 all=true）的 DNS 记录，可按名称过滤
//   - create  新建记录（A / AAAA / CNAME / MX / TXT ...）
//   - update  修改记录（name / content / ttl / proxied）
//   - delete  删除记录
//   - find    跨域名搜索记录
//
// 认证：通过 `shell` 服务执行 curl 调用 Cloudflare API v4。
// Token 读取优先级：
//   1. config.tokenFile（默认 ~/.dsh/cloudflare_token，纯文本 token）
//   2. config.envFile   （默认 ~/dsh/cloudflare-dns/.env，解析 CLOUDFLARE_TOKEN / CLOUDFLARE_ZONE / CLOUDFLARE_API）
//
// 用法（cordis.yml 行）：
//   - id: tool-cloudflare-dns
//     name: '@deepseek-ai/dsh-tool-cloudflare-dns'
//     config:
//       tokenFile: /Users/yes/.dsh/cloudflare_token
//       envFile: /Users/yes/dsh/cloudflare-dns/.env

import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'dsh-tool-cloudflare-dns'
export const inject = ['tools', 'shell', 'fs']

export function apply(ctx, config = {}) {
  const API_DEFAULT = 'https://api.cloudflare.com/client/v4'
  const tokenFile = config.tokenFile ?? '/Users/yes/.dsh/cloudflare_token'
  const envFile = config.envFile ?? '/Users/yes/dsh/cloudflare-dns/.env'

  async function readTextOrUndefined(path) {
    try {
      const target = await ctx.fs.resolve(path)
      const info = await ctx.fs.stat(target)
      if (info === undefined) return undefined
      return await ctx.fs.readText(target)
    } catch (e) {
      return undefined
    }
  }

  async function loadConfig() {
    const plain = await readTextOrUndefined(tokenFile)
    if (plain !== undefined && plain.trim()) {
      return { token: plain.trim(), apiBase: API_DEFAULT }
    }
    const env = await readTextOrUndefined(envFile)
    if (env !== undefined) {
      const grab = (key) => {
        const m = env.match(new RegExp(key + '\\s*=\\s*["\']?([^"\'\\s]+)["\']?'))
        return m ? m[1] : undefined
      }
      const token = grab('CLOUDFLARE_TOKEN')
      if (token) {
        return {
          token: token,
          apiBase: grab('CLOUDFLARE_API') || API_DEFAULT,
          defaultZone: grab('CLOUDFLARE_ZONE')
        }
      }
    }
    return undefined
  }

  async function cf(cfg, method, path, body) {
    let cmd = 'curl -sS -X ' + method + ' "' + cfg.apiBase + path + '"' +
      ' -H "Authorization: Bearer $CF_API_TOKEN"' +
      ' -H "Content-Type: application/json"'
    const request = { command: cmd, env: { CF_API_TOKEN: cfg.token }, timeoutMs: 30000 }
    if (body !== undefined) {
      cmd += ' --data-binary @-'
      request.command = cmd
      request.stdin = JSON.stringify(body)
    }
    const spec = ctx.shell.resolve(request)
    const res = await ctx.shell.run(spec)
    if (res.exitCode !== 0) {
      throw new Error('请求失败: ' + ((res.stderr && res.stderr.text) || ('exit ' + res.exitCode)))
    }
    let data
    try {
      data = JSON.parse(res.stdout.text)
    } catch (e) {
      throw new Error('无法解析 API 响应: ' + String(res.stdout.text).slice(0, 300))
    }
    if (!data.success) {
      const msg = (data.errors && data.errors[0] && data.errors[0].message) || '未知错误'
      throw new Error('Cloudflare API 错误: ' + msg)
    }
    return data.result
  }

  async function zoneId(cfg, zone) {
    if (/^[0-9a-f]{32}$/.test(zone)) return zone
    const zones = await cf(cfg, 'GET', '/zones?name=' + encodeURIComponent(zone))
    if (!zones || zones.length === 0) {
      throw new Error('找不到域名 ' + zone + '，请确认它已添加到 Cloudflare')
    }
    return zones[0].id
  }

  async function allZones(cfg) {
    const zones = await cf(cfg, 'GET', '/zones?per_page=100')
    return (zones || []).map((z) => ({ id: z.id, name: z.name }))
  }

  function formatRecord(r) {
    return { id: r.id, type: r.type, name: r.name, content: r.content, ttl: r.ttl, proxied: r.proxied }
  }

  ctx.tools.register(defineTool({
    name: 'cloudflare_dns',
    description: '管理 Cloudflare DNS 记录（需要本机已保存 API Token：~/.dsh/cloudflare_token 或 ~/dsh/cloudflare-dns/.env 中的 CLOUDFLARE_TOKEN）。' +
      '支持 zones（列出所有域名）、list（列记录，可 all=true 跨域名或按名称过滤）、' +
      'create（建记录）、update（改记录）、delete（删记录）、find（跨域名搜索记录）。',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['zones', 'list', 'create', 'update', 'delete', 'find'],
        description: '要执行的操作'
      },
      zone: { type: 'string', description: '域名或 Zone ID；list/create/update/delete/find 使用，不填则用默认域名' },
      all: { type: 'boolean', description: 'list 时设为 true：一次列出所有域名的记录' },
      filter: { type: 'string', description: 'list 的名称过滤词，或 find 的搜索词' },
      type: { type: 'string', description: 'create 的记录类型：A / AAAA / CNAME / MX / TXT 等' },
      name: { type: 'string', description: '记录名，如 home.example.com（create 必填）' },
      content: { type: 'string', description: '记录内容：IP、目标域名等（create/update）' },
      ttl: { type: 'number', description: 'TTL 秒数，1=Auto（默认 1）' },
      proxied: { type: 'boolean', description: '是否走 Cloudflare CDN 代理（默认 false；true 时 TTL 必须为 1）' },
      recordId: { type: 'string', description: '记录 ID（update/delete 必填）' }
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(args, value) {
        return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
      }
    },
    async execute(args) {
      try {
        const cfg = await loadConfig()
        if (!cfg) {
          return { ok: false, error: '未找到 Cloudflare API Token。请先执行：printf "%s" "你的Token" > ~/.dsh/cloudflare_token，或按项目 README 保存到 .env' }
        }
        const action = args.action
        if (action === 'zones') {
          return { ok: true, zones: await allZones(cfg) }
        }
        if (action === 'list') {
          if (args.all) {
            const zones = await allZones(cfg)
            const out = []
            for (const z of zones) {
              const records = await cf(cfg, 'GET', '/zones/' + z.id + '/dns_records?per_page=100' + (args.filter ? '&name=' + encodeURIComponent(args.filter) : ''))
              out.push({ zone: z.name, records: (records || []).map(formatRecord) })
            }
            return { ok: true, result: out }
          }
          const zone = args.zone || cfg.defaultZone
          if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID），或用 all=true 列出所有域名' }
          const records = await cf(cfg, 'GET', '/zones/' + await zoneId(cfg, zone) + '/dns_records?per_page=100' + (args.filter ? '&name=' + encodeURIComponent(args.filter) : ''))
          return { ok: true, zone: zone, records: (records || []).map(formatRecord) }
        }
        if (action === 'create') {
          const zone = args.zone || cfg.defaultZone
          if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID）' }
          if (!args.type || !args.name || args.content === undefined) {
            return { ok: false, error: 'create 需要 type、name、content' }
          }
          const body = { type: args.type, name: args.name, content: args.content, ttl: args.ttl === undefined ? 1 : args.ttl, proxied: !!args.proxied }
          const rec = await cf(cfg, 'POST', '/zones/' + await zoneId(cfg, zone) + '/dns_records', body)
          return { ok: true, record: formatRecord(rec) }
        }
        if (action === 'update') {
          const zone = args.zone || cfg.defaultZone
          if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID）' }
          if (!args.recordId) return { ok: false, error: 'update 需要 recordId' }
          const body = {}
          if (args.name !== undefined) body.name = args.name
          if (args.content !== undefined) body.content = args.content
          if (args.ttl !== undefined) body.ttl = args.ttl
          if (args.proxied !== undefined) body.proxied = !!args.proxied
          if (Object.keys(body).length === 0) return { ok: false, error: 'update 至少需要一个字段：name / content / ttl / proxied' }
          const rec = await cf(cfg, 'PUT', '/zones/' + await zoneId(cfg, zone) + '/dns_records/' + args.recordId, body)
          return { ok: true, record: formatRecord(rec) }
        }
        if (action === 'delete') {
          const zone = args.zone || cfg.defaultZone
          if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID）' }
          if (!args.recordId) return { ok: false, error: 'delete 需要 recordId' }
          await cf(cfg, 'DELETE', '/zones/' + await zoneId(cfg, zone) + '/dns_records/' + args.recordId)
          return { ok: true, deleted: args.recordId }
        }
        if (action === 'find') {
          if (!args.filter) return { ok: false, error: 'find 需要 filter（搜索词）' }
          const term = encodeURIComponent(args.filter)
          if (args.zone) {
            const zid = await zoneId(cfg, args.zone)
            const records = await cf(cfg, 'GET', '/zones/' + zid + '/dns_records?name=' + term + '&per_page=100')
            return { ok: true, zone: args.zone, records: (records || []).map(formatRecord) }
          }
          const zones = await allZones(cfg)
          const out = []
          for (const z of zones) {
            const records = await cf(cfg, 'GET', '/zones/' + z.id + '/dns_records?name=' + term + '&per_page=100')
            for (const r of records || []) {
              out.push(Object.assign({ zone: z.name }, formatRecord(r)))
            }
          }
          return { ok: true, result: out }
        }
        return { ok: false, error: '未知 action: ' + action }
      } catch (e) {
        console.error('cloudflare_dns 调用失败:', e && e.message)
        return { ok: false, error: e && e.message ? String(e.message) : String(e) }
      }
    }
  }))
}
