/**
 * cfdns-1 / pkg-2 — Cloudflare DNS 管理插件（Host 端）
 *
 * 说明：
 *  - 这是动态 Cordis 插件，代码保存在 DSH 会话运行时的插件注册表中
 *    （通过 cordis_define 定义、cordis_run 激活），本身不在磁盘上。
 *  - 本文件是从 cordis_inspect_self(cfdns-1, pkg-2) 导出的副本，仅作查看/修改参考。
 *  - 改动方式：修改此文件后，把 apply 内的函数体通过 cordis_define(kind: existing)
 *    追加为新 Package，再用 cordis_run 激活（不覆盖旧版本）。
 *  - 插件注册了一个模型工具 cloudflare_dns，可在对话中直接调用。
 *
 * 依赖的服务（host）：
 *  - shell: 执行 curl 调用 Cloudflare API（web.fetch 仅支持纯 GET 抓取，不适合 API）
 *  - fs:    读取 token 配置（~/.dsh/cloudflare_token 或 ~/dsh/cloudflare-dns/.env）
 *  - harness.defineTool + registerTool: 注册动态模型工具
 */
return {
  apply(ctx) {
    const shell = ctx.get('shell')
    const fs = ctx.get('fs')
    if (shell === undefined || fs === undefined) return

    const API_DEFAULT = 'https://api.cloudflare.com/client/v4'
    const TOKEN_FILE = '/Users/yes/.dsh/cloudflare_token'
    const ENV_FILE = '/Users/yes/dsh/cloudflare-dns/.env'

    async function readTextOrUndefined(path) {
      try {
        const target = await fs.resolve(path)
        const info = await fs.stat(target)
        if (info === undefined) return undefined
        return await fs.readText(target)
      } catch (e) {
        return undefined
      }
    }

    async function loadConfig() {
      const plain = await readTextOrUndefined(TOKEN_FILE)
      if (plain !== undefined && plain.trim()) {
        return { token: plain.trim(), apiBase: API_DEFAULT }
      }
      const env = await readTextOrUndefined(ENV_FILE)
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

    async function cf(config, method, path, body) {
      let cmd = 'curl -sS -X ' + method + ' "' + config.apiBase + path + '"' +
        ' -H "Authorization: Bearer $CF_API_TOKEN"' +
        ' -H "Content-Type: application/json"'
      const request = { command: cmd, env: { CF_API_TOKEN: config.token }, timeoutMs: 30000 }
      if (body !== undefined) {
        cmd += ' --data-binary @-'
        request.command = cmd
        request.stdin = JSON.stringify(body)
      }
      const spec = shell.resolve(request)
      const res = await shell.run(spec)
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

    async function zoneId(config, zone) {
      if (/^[0-9a-f]{32}$/.test(zone)) return zone
      const zones = await cf(config, 'GET', '/zones?name=' + encodeURIComponent(zone))
      if (!zones || zones.length === 0) {
        throw new Error('找不到域名 ' + zone + '，请确认它已添加到 Cloudflare')
      }
      return zones[0].id
    }

    async function allZones(config) {
      const zones = await cf(config, 'GET', '/zones?per_page=100')
      return (zones || []).map((z) => ({ id: z.id, name: z.name }))
    }

    function formatRecord(r) {
      return { id: r.id, type: r.type, name: r.name, content: r.content, ttl: r.ttl, proxied: r.proxied }
    }

    const tool = harness.defineTool({
      name: 'cloudflare_dns',
      description: '管理 Cloudflare DNS 记录（需要本机已保存 API Token：~/.dsh/cloudflare_token 或 ~/dsh/cloudflare-dns/.env 中的 CLOUDFLARE_TOKEN）。' +
        '支持 zones（列出所有域名）、list（列记录，可 all=true 跨域名或按名称过滤）、' +
        'create（建记录）、update（改记录）、delete（删记录）、find（跨域名搜索记录）。',
      parameters: {
        type: 'object',
        additionalProperties: true,
        properties: {
          action: { type: 'string', enum: ['zones', 'list', 'create', 'update', 'delete', 'find'], description: '要执行的操作' },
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
        required: ['action']
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render(args, value) {
          return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
        }
      },
      async execute(args) {
        try {
          const config = await loadConfig()
          if (!config) {
            return { ok: false, error: '未找到 Cloudflare API Token。请先执行：printf "%s" "你的Token" > ~/.dsh/cloudflare_token，或按 ~/dsh/cloudflare-dns/README.md 保存到 .env' }
          }
          const action = args.action
          if (action === 'zones') {
            return { ok: true, zones: await allZones(config) }
          }
          if (action === 'list') {
            if (args.all) {
              const zones = await allZones(config)
              const out = []
              for (const z of zones) {
                const records = await cf(config, 'GET', '/zones/' + z.id + '/dns_records?per_page=100' + (args.filter ? '&name=' + encodeURIComponent(args.filter) : ''))
                out.push({ zone: z.name, records: (records || []).map(formatRecord) })
              }
              return { ok: true, result: out }
            }
            const zone = args.zone || config.defaultZone
            if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID），或用 all=true 列出所有域名' }
            const records = await cf(config, 'GET', '/zones/' + await zoneId(config, zone) + '/dns_records?per_page=100' + (args.filter ? '&name=' + encodeURIComponent(args.filter) : ''))
            return { ok: true, zone: zone, records: (records || []).map(formatRecord) }
          }
          if (action === 'create') {
            const zone = args.zone || config.defaultZone
            if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID）' }
            if (!args.type || !args.name || args.content === undefined) {
              return { ok: false, error: 'create 需要 type、name、content' }
            }
            const body = { type: args.type, name: args.name, content: args.content, ttl: args.ttl === undefined ? 1 : args.ttl, proxied: !!args.proxied }
            const rec = await cf(config, 'POST', '/zones/' + await zoneId(config, zone) + '/dns_records', body)
            return { ok: true, record: formatRecord(rec) }
          }
          if (action === 'update') {
            const zone = args.zone || config.defaultZone
            if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID）' }
            if (!args.recordId) return { ok: false, error: 'update 需要 recordId' }
            const body = {}
            if (args.name !== undefined) body.name = args.name
            if (args.content !== undefined) body.content = args.content
            if (args.ttl !== undefined) body.ttl = args.ttl
            if (args.proxied !== undefined) body.proxied = !!args.proxied
            if (Object.keys(body).length === 0) return { ok: false, error: 'update 至少需要一个字段：name / content / ttl / proxied' }
            const rec = await cf(config, 'PUT', '/zones/' + await zoneId(config, zone) + '/dns_records/' + args.recordId, body)
            return { ok: true, record: formatRecord(rec) }
          }
          if (action === 'delete') {
            const zone = args.zone || config.defaultZone
            if (!zone) return { ok: false, error: '请提供 zone（域名或 Zone ID）' }
            if (!args.recordId) return { ok: false, error: 'delete 需要 recordId' }
            await cf(config, 'DELETE', '/zones/' + await zoneId(config, zone) + '/dns_records/' + args.recordId)
            return { ok: true, deleted: args.recordId }
          }
          if (action === 'find') {
            if (!args.filter) return { ok: false, error: 'find 需要 filter（搜索词）' }
            const term = encodeURIComponent(args.filter)
            if (args.zone) {
              const zid = await zoneId(config, args.zone)
              const records = await cf(config, 'GET', '/zones/' + zid + '/dns_records?name=' + term + '&per_page=100')
              return { ok: true, zone: args.zone, records: (records || []).map(formatRecord) }
            }
            const zones = await allZones(config)
            const out = []
            for (const z of zones) {
              const records = await cf(config, 'GET', '/zones/' + z.id + '/dns_records?name=' + term + '&per_page=100')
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
    })

    ctx.effect(() => harness.registerTool(ctx, tool))
  }
}
