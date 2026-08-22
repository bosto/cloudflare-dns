# Cloudflare DNS 管理工具

在 Cloudflare 上管理你的 DNS 记录。本仓库提供三种使用方式：

1. **命令行脚本** [`cf-dns.sh`](./cf-dns.sh) — 在本机终端直接管理
2. **DSH 插件包** [`plugin/dsh-tool-cloudflare-dns/`](./plugin/dsh-tool-cloudflare-dns/) — 让 DeepSeek Harness 的 Agent 在对话中直接操作
3. **DSH agent preset（持久化）** — 新开会话可选该预设，`cloudflare_dns` 工具自动可用、重启不丢

GitHub: <https://github.com/bosto/cloudflare-dns>

## 项目结构

```
cloudflare-dns/
├── cf-dns.sh                                  # 命令行脚本（zones/list/create/update/delete/find）
├── plugin/
│   └── dsh-tool-cloudflare-dns/               # DSH 插件包（Cordis plugin，注册 cloudflare_dns 工具）
│       ├── package.json
│       └── index.js
├── plugin-cloudflare-dns.js                   # 会话级动态插件源码副本（同一套逻辑）
├── tests/
│   └── mock_api.py                            # 本地模拟 Cloudflare API（安全测试用）
├── .gitignore                                 # 已排除 .env（token 不入库）
└── README.md
```

## 一、前提条件

1. 一个 Cloudflare 账号，并且你的域名已经作为 **Zone** 添加到 Cloudflare
   （Dashboard → 添加站点；若域名尚未托管在 Cloudflare，需按提示修改注册商的
   nameserver 指向 Cloudflare 提供的两个 NS，生效后即可在这里管理记录）。
2. 本机已有 `curl` 和 `jq`（本机已具备，无需安装）。

## 二、创建 API Token（一次性，最重要的一步）

1. 登录 Cloudflare Dashboard → 右上角头像 → **My Profile** → **API Tokens**。
2. 点 **Create Token**：
   - 快速模板选 **"Edit zone DNS"**（自带 Zone.DNS 编辑权限），或者
   - 点 **Create Custom Token**，添加两条权限：
     - `Zone` → `Zone` → **Read**（用于按域名解析 zone id）
     - `Zone` → `DNS` → **Edit**（管理记录）
   - 在 **Zone Resources** 里选择：
     - 只有一个域名：**Include → Specific zone → 你的域名**；
     - 多个域名：**Include → All zones**（或逐个勾选要管理的域名）。
     授权范围越小越安全。
3. 创建后**立刻复制保存** token（只显示一次）。
4. 需要改权限时，随时可以在 API Tokens 页面 **Roll / Edit**。

## 三、配置环境变量

把下面两行加到 `~/.zshrc`（macOS 默认 shell），或每次使用时 export：

```bash
export CLOUDFLARE_TOKEN="你的_API_Token"
export CLOUDFLARE_ZONE="example.com"        # 默认域名（可选，多域名时用 -z 临时指定）
```

不想写进 `~/.zshrc` 的话，可以存到本目录的 `.env`（保存时终端不回显，文件权限 600）：

```bash
read -s -p "粘贴你的 API Token: " T && \
  printf 'export CLOUDFLARE_TOKEN="%s"\n' "$T" > .env && chmod 600 .env && echo "已保存到 .env"
# 以后这样使用：
source .env && ./cf-dns.sh zones
```

> `.env` 是本机文件，**不要**提交到 git（建议把它加进 `.gitignore`）。

> 也可以只对当前终端生效：`export CLOUDFLARE_TOKEN=...` 后直接用脚本。
> 强烈建议把 token 放进密码管理器（如 1Password），**不要**提交到任何 git 仓库。
> 调试/代理场景可用 `CLOUDFLARE_API` 覆盖 API 地址（默认 `https://api.cloudflare.com/client/v4`）。

## 四、使用脚本

```bash
chmod +x cf-dns.sh
./cf-dns.sh zones                                    # 列出 token 可访问的全部域名
./cf-dns.sh -z example.com list                      # 查看某域名全部记录
./cf-dns.sh list --all                               # 一次列出所有域名的记录
./cf-dns.sh -z example.com create A home.example.com 1.2.3.4
./cf-dns.sh -z example.com create CNAME www.example.com example.com. 1 true
./cf-dns.sh -z example.com find www                  # 在某域名里搜索记录
./cf-dns.sh find www                                 # 不写 -z：跨全部域名搜索
./cf-dns.sh -z example.com update <记录ID> --content 5.6.7.8 --ttl 300
./cf-dns.sh -z example.com delete <记录ID>
```

- **多域名**：每个命令都可以用 `-z <域名或zoneid>` 指定操作哪个域名；不写 `-z`
  就用 `CLOUDFLARE_ZONE` 里的默认值。`zones`、`list --all`、`find` 这三个命令会
  自动跨域名工作（token 需要对这些域名都有 Zone Read 权限）。
- `list` 输出的第一列就是记录 ID，`update` / `delete` 需要它。
- `proxied=true`（橙色云朵）时 TTL 必须为 1 (Auto)，且仅 A/AAAA/CNAME 支持。
- 常用 TTL：`1`=Auto，`300`=5 分钟，`3600`=1 小时。

## 五、进阶：用 dnscontrol 做声明式管理（推荐长期使用）

`dnscontrol`（StackExchange 出品）把 DNS 配置写成代码，支持 git 版本管理、
批量迁移、diff 预览，适合记录较多的场景。

```bash
brew install dnscontrol
```

`dnsconfig.js` 示例：

```js
var REG_NONE = NewRegistrar("none");
var CF = NewDnsProvider("cloudflare");

D("example.com", REG_NONE, DnsProvider(CF),
  A("@", "1.2.3.4"),
  A("home", "5.6.7.8"),
  CNAME("www", "example.com.")
);
```

`credentials.json`（勿提交到 git，可加进 .gitignore）：

```json
{
  "cloudflare": {
    "TYPE": "CLOUDFLAREAPI",
    "apitoken": "你的_API_Token"
  }
}
```

```bash
dnscontrol preview   # 对比现状，只显示将要做的改动
dnscontrol push      # 确认后应用
```

## 六、不碰真实 DNS 的本地测试

仓库里带了一个本地模拟 Cloudflare API 的小服务器（`tests/mock_api.py`，
内置 `example.com` / `other.com` 两个模拟域名），可以先练手再上真实环境：

```bash
python3 tests/mock_api.py 8787                 # 终端 1：启动模拟服务器

# 终端 2：
export CLOUDFLARE_API=http://127.0.0.1:8787
export CLOUDFLARE_TOKEN=goodtoken
./cf-dns.sh zones
./cf-dns.sh -z example.com list
./cf-dns.sh -z example.com create A test.example.com 8.8.8.8
./cf-dns.sh -z other.com delete r3
```

换回真实环境时，去掉 `CLOUDFLARE_API` 的 export 即可。

## 七、DSH 对话内插件（cloudflare_dns 工具）

除了命令行脚本，还在 DSH 环境里注册了一个对话内工具 **`cloudflare_dns`**，你可以直接用自然语言让我操作，不用自己敲命令。支持的操作：

| 你想做的事 | 这样说 |
| --- | --- |
| 列出所有域名 | 「列出我的所有域名」 |
| 查看某域名记录 | 「看看 example.com 有哪些记录」 |
| 跨域名看全部 | 「列出所有域名的 DNS 记录」 |
| 新建记录 | 「在 example.com 加一条 A 记录 home → 1.2.3.4」 |
| 修改记录 | 「把 example.com 的记录 r1 改成指向 5.6.7.8，TTL 300」 |
| 删除记录 | 「删掉 example.com 的记录 r3」 |
| 搜索记录 | 「在所有域名里找名字含 www 的记录」 |

**Token 读取**：与脚本共用同一份配置——`~/.dsh/cloudflare_token`（纯 token）或本目录 `.env` 里的 `CLOUDFLARE_TOKEN`（也支持 `CLOUDFLARE_ZONE` 默认域名、`CLOUDFLARE_API` 调试地址）。所以按第三节保存好 token 后，脚本和插件都能直接用。

**注意事项**：
- 动态插件在 DSH 进程重启后需要重新激活；重启后对我说「重新启用 cloudflare_dns 插件」即可（版本包已保留，无需重建）。
- 插件的写操作（create/update/delete）会真实改动你的 DNS，确认时我会先展示将要执行的操作。

## 七·五、持久化 agent preset（发布到 DSH）

为了让工具**重启不丢、开新会话即可用**，已把它发布成 DSH 的用户级 agent preset：

- 预设目录：`~/.dsh/.agent-presets/cloudflare-dns/`（基于 `standard` 复制，含 `cloudflare_dns` 工具行）
- 插件包已安装到：`~/.dsh/profiles/node_modules/@deepseek-ai/dsh-tool-cloudflare-dns/`（从本仓库 `plugin/` 拷贝）
- 已验证：`standingKeyFor('cloudflare-dns')` → mount OK

**使用方法**：在 DSH 新建会话时选择预设 **Cloudflare DNS**，会话里即可直接用自然语言操作 DNS（见第七节表格）。

**在别的机器上重新安装**：

```bash
# 1. 克隆仓库，把插件包拷进 profile 依赖目录
git clone https://github.com/bosto/cloudflare-dns.git
cp -R cloudflare-dns/plugin/dsh-tool-cloudflare-dns \
  ~/.dsh/profiles/node_modules/@deepseek-ai/dsh-tool-cloudflare-dns

# 2. 创建预设（standard 为基础）
mkdir -p ~/.dsh/.agent-presets/cloudflare-dns
cp -R <DSH安装路径>/config/agent-presets/standard/* ~/.dsh/.agent-presets/cloudflare-dns/
# 3. 在 agent.cordis.yml 中加入：
#   - id: tool-cloudflare-dns
#     name: '@deepseek-ai/dsh-tool-cloudflare-dns'
# 4. 保存 token：printf "%s" "你的Token" > ~/.dsh/cloudflare_token
```

## 八、安全注意事项

- Token 权限最小化：只给目标 zone 的 `DNS:Edit` + `Zone:Read`，不要用全局 token。
- 不要把 token 写进脚本、提交进 git、或贴到聊天里。
- 定期在 Cloudflare 后台轮换（Roll）token。
- 本脚本只做 DNS 管理，不改 nameserver、不碰其他资源。

## 九、常见错误

| 现象 | 原因 / 处理 |
| --- | --- |
| `请求失败` / HTTP 400 | 参数不合法，检查 TTL、proxied 组合 |
| HTTP 403 / `not authorized` | Token 权限不足或范围不含该 zone，去 API Tokens 页面调整 |
| `找不到域名 ...` | token 的 Zone.Read 权限缺失，或域名不在 token 授权范围内（用 `zones` 命令可确认） |
| `invalid TTL` | proxied=true 时 TTL 必须为 1 (Auto) |
