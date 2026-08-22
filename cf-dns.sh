#!/usr/bin/env bash
#
# cf-dns.sh — 使用 Cloudflare API v4 在本机命令行管理【多个域名】的 DNS 记录
#
# 依赖: curl, jq  (macOS: brew install jq)
#
# 环境变量:
#   CLOUDFLARE_TOKEN  Cloudflare API Token (必填)
#   CLOUDFLARE_ZONE   默认域名或 Zone ID (可选，可用 -z 临时覆盖)
#
# 用法:
#   cf-dns.sh zones
#       列出 token 可访问的所有域名 (zone)
#   cf-dns.sh [-z <域名或zoneid>] list [名称过滤]
#       列出记录；--all 表示列出所有域名的记录
#   cf-dns.sh [-z <域名或zoneid>] create <类型> <名称> <内容> [TTL] [proxied]
#   cf-dns.sh [-z <域名或zoneid>] update <记录ID> [--name X] [--content X] [--ttl N] [--proxied true|false]
#   cf-dns.sh [-z <域名或zoneid>] delete <记录ID>
#   cf-dns.sh [-z <域名或zoneid>] find <名称>
#       在所有域名中搜索匹配的记录（不写 -z 则搜全部域名）
#   cf-dns.sh zone
#       显示当前 zone id
#
# 示例:
#   cf-dns.sh zones
#   cf-dns.sh -z example.com list
#   cf-dns.sh list --all
#   cf-dns.sh -z example.com create A home.example.com 1.2.3.4
#   cf-dns.sh -z a.com find www
#   cf-dns.sh -z b.com update abc123... --content 5.6.7.8 --ttl 300
#
# 注意: proxied=true (橙色云朵/CDN) 时 TTL 必须为 1 (Auto)，
#       且仅 A/AAAA/CNAME 记录支持 proxied。

set -euo pipefail

API="${CLOUDFLARE_API:-https://api.cloudflare.com/client/v4}"
TOKEN="${CLOUDFLARE_TOKEN:-}"

usage() {
  sed -n '2,33p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

[[ -n "$TOKEN" ]] || { echo "错误: 请先设置环境变量 CLOUDFLARE_TOKEN" >&2; exit 1; }

auth=(-H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json")

# 解析 -z/--zone 全局参数（可出现在子命令之前）
ZONE_INPUT="${CLOUDFLARE_ZONE:-}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    -z|--zone)
      [[ $# -ge 2 ]] || { echo "错误: -z 需要一个参数 (域名或 zone id)" >&2; exit 1; }
      ZONE_INPUT="$2"; shift 2 ;;
    *) break ;;
  esac
done

# 统一请求入口: api <METHOD> <path> [data]  → 校验成功并输出 .result 到 stdout
api() {
  local method="$1" path="$2" data="${3:-}"
  local args=(-sS -X "$method" "$API$path" "${auth[@]}")
  [[ -n "$data" ]] && args+=(-d "$data")
  local resp
  resp="$(curl "${args[@]}")" || { echo "错误: Cloudflare API 请求失败" >&2; exit 1; }
  if ! jq -e '.success' <<<"$resp" >/dev/null 2>&1; then
    echo "错误: $(jq -r '.errors[0].message // "未知错误"' <<<"$resp")" >&2
    exit 1
  fi
  jq -c '.result' <<<"$resp"
}

# 列出 token 可访问的全部 zone，输出: id<TAB>name（每行一个）
all_zones() {
  api GET "/zones?per_page=100" | jq -r '.[]? | "\(.id)\t\(.name)"'
}

# 域名或 zone id -> zone id
zone_id_of() {
  local input="$1"
  if [[ "$input" =~ ^[0-9a-f]{32}$ ]]; then
    echo "$input"
    return
  fi
  local id
  id="$(api GET "/zones?name=$input" | jq -r '.[0].id // empty')"
  [[ -n "$id" ]] || { echo "错误: 找不到域名 '$input'，请确认它已添加到 Cloudflare" >&2; exit 1; }
  echo "$id"
}

need_zone() {
  [[ -n "$ZONE_INPUT" ]] || {
    echo "错误: 请用 -z <域名或zoneid> 指定域名，或设置 CLOUDFLARE_ZONE" >&2
    exit 1
  }
}

list_zone() { # list_zone <zone_id> [名称过滤]
  local zid="$1" filter="${2:-}"
  local url="$API/zones/$zid/dns_records?per_page=100"
  [[ -n "$filter" ]] && url="$url&name=$filter"
  api GET "${url#$API}" \
    | jq -r '.[]? | "\(.id)\t\(.type)\t\(.name)\t\(.content)\tTTL=\(.ttl)\tproxied=\(.proxied)"'
}

find_in_zone() { # find_in_zone <zone_id> <zone名称> <记录名称>
  local zid="$1" zname="$2" name="$3"
  api GET "/zones/$zid/dns_records?name=$name&per_page=100" \
    | jq -r --arg zn "$zname" \
        '.[]? | "[\($zn)] \(.type)\t\(.name)\t\(.content)\tTTL=\(.ttl)"'
}

[[ $# -ge 1 ]] || usage
cmd="$1"; shift

case "$cmd" in
  zones)
    all_zones | awk -F'\t' '{printf "%-40s %s\n", $2, $1}'
    ;;

  list)
    if [[ "${1:-}" == "--all" ]]; then
      shift
      while IFS=$'\t' read -r zid zname; do
        echo "== $zname =="
        list_zone "$zid" "${1:-}"
      done < <(all_zones)
    else
      need_zone
      list_zone "$(zone_id_of "$ZONE_INPUT")" "${1:-}"
    fi
    ;;

  create)
    [[ $# -ge 3 ]] || usage
    need_zone
    type="$1"; name="$2"; content="$3"; ttl="${4:-1}"; proxied="${5:-false}"
    data="$(jq -nc --arg t "$type" --arg n "$name" --arg c "$content" \
                  --argjson ttl "$ttl" --argjson px "$proxied" \
                  '{type: $t, name: $n, content: $c, ttl: $ttl, proxied: $px}')"
    api POST "/zones/$(zone_id_of "$ZONE_INPUT")/dns_records" "$data" \
      | jq '. | {id, type, name, content, ttl, proxied}'
    ;;

  update)
    [[ $# -ge 2 ]] || usage
    need_zone
    rid="$1"; shift
    payload="{}"
    while [[ $# -gt 0 ]]; do
      case "$1" in
        --name)    payload="$(jq -c --arg v "$2" '.name = $v'    <<<"$payload")"; shift 2 ;;
        --content) payload="$(jq -c --arg v "$2" '.content = $v' <<<"$payload")"; shift 2 ;;
        --ttl)     payload="$(jq -c --argjson v "$2" '.ttl = $v' <<<"$payload")"; shift 2 ;;
        --proxied) payload="$(jq -c --argjson v "$2" '.proxied = $v' <<<"$payload")"; shift 2 ;;
        *) echo "未知参数: $1" >&2; exit 1 ;;
      esac
    done
    api PUT "/zones/$(zone_id_of "$ZONE_INPUT")/dns_records/$rid" "$payload" \
      | jq '. | {id, type, name, content, ttl, proxied}'
    ;;

  delete)
    [[ $# -ge 1 ]] || usage
    need_zone
    rid="$1"
    api DELETE "/zones/$(zone_id_of "$ZONE_INPUT")/dns_records/$rid" | jq -r '"已删除记录: \(.id)"'
    ;;

  find)
    [[ $# -ge 1 ]] || usage
    name="$1"
    if [[ -n "$ZONE_INPUT" ]]; then
      find_in_zone "$(zone_id_of "$ZONE_INPUT")" "$ZONE_INPUT" "$name"
    else
      while IFS=$'\t' read -r zid zname; do
        find_in_zone "$zid" "$zname" "$name"
      done < <(all_zones)
    fi
    ;;

  zone)
    need_zone
    echo "$(zone_id_of "$ZONE_INPUT")"
    ;;

  *)
    usage ;;
esac
