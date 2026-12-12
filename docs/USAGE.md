# dsh-rss 使用说明

出版者收录与移除申请见[推荐订阅源收录规则](CATALOG-POLICY.md)：欢迎独立媒体，免费、非独家，先确认出版者的收录条件；目录许可不包含文章或图片的额外使用权。

## 完全权限下的确认

插件保留单独确认要求。会话审批策略为 `never` 时不能弹框，会明确说明操作未执行；请切到可询问模式，或由用户明确设置 `opmlWriteApproval: false`。其它宿主拒绝仍生效，不自动放宽权限。

[返回简介](../README.md) · [更新记录](../CHANGELOG.md) · [验证记录](VALIDATION.md)

## 本次改进

rss_fetch { incremental: true, limit: 20 } 可重复调用取得余下新条目；remaining 表示本次剩余数量。每源最多保留 5000 个去重 ID，不是永久文章归档。OPML 文本最多 1 MiB、嵌套最多 64 层。

## 安装

```bash
dsh plugin --profile web add dsh-rss
```

安装后重启 Web 服务即可。直接对助手说「订阅这个 RSS 地址，命名为技术资讯」或「列出我的订阅」即可使用，日常增删订阅不需要编辑配置文件。

桌面版使用 `dsh plugin --profile desktop add dsh-rss`，安装或更新后重新打开 DSH。网页和桌面的共享设置页面均可显示订阅面板；已安装的旧版本请先通过插件管理器更新。

若桌面端点击「订阅」出现「请从当前 DSH 设置页面操作」，请更新至 0.9.11 或更新版本并重开 DSH；该版本使用官方认证接口，兼容桌面端转发时移除页面来源信息的行为。

## 订阅面板

从左侧栏打开 **RSS 订阅**（或 **设置 → RSS 订阅**），提供「我的订阅」「推荐订阅源」「导入与导出」三个标签，以及右上角 `? 引导` 分步导览、13 套风格与 8 套字体搭配切换。

「我的订阅」默认以 **「画报」编辑部画报桌面（Editorial Zine Spread）** 呈现：顶部悬浮条提供 **`画报 / 列表`** 视图切换、分类胶囊、实时搜索与「复制今日简报指令」；下方采用 12 栏非对称杂志排版（7 栏封面头条 + 5 栏精选快讯 + 3 栏 Bento 网格）。点击任意画报卡片可通过原生 View Transitions 原地展开居中阅读单，检查更新并预览最多 5 篇近期文章，或点「收拢回画报桌」平滑返回；随时可一键切回经典「列表」双栏视图。

推荐目录收录 17 个网站原生 RSS/Atom，按科技资讯、AI 与科研、软件更新、阅读与博客、生活与兴趣分类。可按名称、关键词和内容语言筛选；每个来源可查看原网站与订阅地址。「预览并检查」只抓取所选来源，显示最多 5 篇近期文章；「订阅」通过抓取验证后才保存，已添加的地址显示「已订阅」。目录不会自动订阅、批量抓取或改动原有名称和分类。arXiv 等按发布日更新的源可能有效但没有当前条目。

选择「添加订阅」填写自己的 RSS/Atom 地址，名称可留空。分类可选择目录提供的分类、现有分类，也可直接输入自定义分类。新地址通过抓取检查后才会保存；编辑原地址的名称或分类不需要源网站在线。

导入可选择不超过 1 MiB 的 OPML 文件或粘贴文本。先检查预览，再点击确认；跳过的地址会说明原因。已有订阅发生变化时重新预览即可，原输入仍保留。导出通过浏览器下载 OPML，不会修改订阅。

点击「刷新列表」会逐源检查全部订阅并汇报失败数。每源最近 5 篇的标题、链接、时间及简短摘要保存在 DSH 主目录的 `data/dsh-rss/articles.json`，重启后仍能查看。私有订阅地址也可能出现在缓存中，备份时请一并保护。打开文章才抓取正文，阅读器保留「查看原文」，图片需点击查看。

列表卡片显示最近一次手动检查或工具抓取的时间和文章数，失败时显示具体原因。只读配置仍可查看、检查和导出。

RSS 来自网站或用户选择的实例，不由插件自己生产。网站没有原生源时，可粘贴你选择的 [RSSHub 实例](https://github.com/DIYgod/RSSHub) 生成的完整地址；目录中的来源不依赖 RSSHub。不要把普通网页地址当作 RSS 地址。可用性取决于来源网站与用户当前网络，插件不要求使用 VPN；当前网络无法访问某个网站时，可重试或改选其他源。保存失败时不会清空输入。

## 卸载

```bash
dsh plugin --profile web remove dsh-rss
```

卸载后重启 Web 服务。如需彻底清理，可再手动删除自己 profile `cordis.patch.yml` 中覆盖的插件行。

## 配置

在你自己的 profile 的 `cordis.patch.yml` 里覆盖本插件行（缺省时插件也能加载，只是全部用默认值）：

```yaml
- id: rss
  name: 'dsh-rss'
  config:
    # proxyUrl: http://127.0.0.1:7890   # 可选；覆盖自动读取的 Windows 系统代理
    # useSystemProxy: true             # 默认读取 Windows 已启用的手动系统代理
    # fakeIpDnsFallback: true          # 默认在 Fake-IP 下查询并校验真实公网地址
    timeoutMs: 15000                     # 抓取超时（毫秒，默认 15000）
    # maxBodyBytes: 5242880              # 订阅源体积上限（默认 5MB，防超大响应）
    # userAgent: 'dsh-rss/0.12.1 (DeepSeek Harness RSS plugin)'  # 自定义抓取 UA（默认自动匹配当前包版本）
    # allowPrivateNetwork: false         # 默认拒绝私网/回环地址；可信内网源需显式开启
    # opmlWriteApproval: true            # 默认导出 OPML 到文件前要求人工确认；设为 false 跳过
    # feedsYaml: |                        # 可选：预置订阅列表（也可用 rss_add 工具添加）
    #   - url: https://example.com/feed.xml
    #     name: 示例订阅
    #     category: 技术
```

## 工具一览

| 工具 | 作用 | 关键参数 |
| :-- | :-- | :-- |
| `rss_list` | 列出已订阅源 | 无 |
| `rss_add` | 添加订阅（先抓取校验地址） | `url` 必填；`name`/`category` 可选 |
| `rss_remove` | 删除订阅 | `url` 或 `name` 至少一个 |
| `rss_fetch` | 抓取解析订阅源，返回源信息与条目（含正文 content） | `url` 或 `name` 至少一个；`limit` 1-100 默认 20；`incremental` 可选（设为 `true` 仅拉取新增条目） |
| `rss_check` | 校验地址是否为可解析的订阅源 | `url` 必填 |
| `rss_opml_export` | 导出订阅列表为 OPML 2.0 文本（可写入文件） | `path` 可选 |
| `rss_opml_import` | 从 OPML 2.0 文本批量导入订阅源 | `opml` 必填 |
| `rss_search` | 跨订阅源关键词搜索条目（标题/摘要/正文/作者） | `query` 必填；`name`/`url`/`since`/`limit` 可选 |
| `rss_health` | 插件自检（配置/订阅/游标/解析器，离线） | 无 |

### 示例

```text
rss_add { url: https://example.com/feed.xml, name: 我的订阅 }
rss_fetch { name: 我的订阅, limit: 10 }
rss_check { url: https://example.com/feed.xml }
rss_opml_export { path: subscriptions.opml }
rss_opml_import { opml: "<?xml version=\"1.0\"?>..." }
```

## 订阅存储

Harness 0.1.7 把订阅列表和读取游标保存在当前 profile 的 `rss` 配置行；增删后立即生效，重启仍保留。默认安装会自动导入旧 `settings.yaml` 或 `settings.yaml.imported` 的 `dsh-rss` 数据一次，保留原文件，且不覆盖已有 profile 值。旧版宿主继续使用原 settings 存储。同名订阅请用 URL 区分。

## 代理与 VPN

每个订阅可以在 `feedsYaml` 里指定自己的 `proxyUrl`。省略时使用插件级 `config.proxyUrl`。两者都留空时，Windows 默认读取已启用的手动 HTTP(S) 系统代理并遵循绕过列表。设置 `useSystemProxy: false` 可关闭自动读取。

下面的配置只让 Hacker News 使用本地 SOCKS5 端口，其他源直连。请按代理软件实际开放的端口填写完整地址，HTTP 或混合端口可用 `http://127.0.0.1:7890`，HTTPS 代理用 `https://`。设置后可用 `rss_fetch(name="Hacker News")` 或工作台的「预览并检查」验证。

```yaml
- id: rss
  name: dsh-rss
  config:
    useSystemProxy: false
    feedsYaml: |
      - url: https://news.ycombinator.com/rss
        name: Hacker News
        proxyUrl: socks5://127.0.0.1:10800
      - url: https://nodejs.org/en/feed/blog.xml
        name: Node.js Blog
```

当系统 DNS 返回 VPN 的 Fake-IP（`198.18.0.0/15`）时，默认只向 [Cloudflare HTTPS DNS](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-json/) 查询订阅源域名；服务不可用时尝试 Google HTTPS DNS。查询不会发送订阅源路径、正文、密钥或订阅列表，回答仍须通过公网地址检查；实际连接固定到检查过的地址。`fakeIpDnsFallback: false` 可关闭该兼容方式。普通公网 DNS、私网 DNS 和 IP 字面量不会触发此查询。可信内网订阅仍需单独显式配置 `allowPrivateNetwork: true`。

## 解析能力

- RSS 2.0 / RSS 1.0（RDF）/ Atom 三种格式，统一归一化输出
- 实体解码、CDATA、`content:encoded`、`dc:creator`、`itunes` 等常见字段
- RFC 822 / ISO 8601 日期统一转 ISO 8601 UTC（`pubDate`），原始文本保留在 `pubDateRaw`
- 相对链接按订阅源地址解析成绝对链接
- 摘要去 HTML 标签并截断到 500 字符；RSS `content:encoded` / Atom `content` 作为 `content` 字段保留（去标签后最多 20000 字符）
- 安全：不解析 DTD/外部实体，内容只做文本抽取；响应体积上限 5MB；抓取超时可配

## 排错

先跑 `rss_health`：它不发网络请求，只报订阅数、代理、游标与解析器自检，失败时直接给出修复动作。工作台里同一份状态在「我的订阅」页的状态标签上可见。

- **某个源一直失败**：用 `rss_check`（或工作台「检查可用性」）单独验一个地址。HTTP 4xx/5xx 是源站问题，换源或稍后重试；预览失败不会改动订阅列表。
- **提示地址非法**：只接受 http(s) 公网地址，私网/回环地址和带账号密码的 URL 会被拒绝；可信内网订阅需要显式配置 `allowPrivateNetwork: true`。
- **OPML 导入 0 项**：outline 必须带 `xmlUrl`；文件上限 1 MiB；截断的 XML 会被整体拒绝，不会「导入一半」。
- **配置显示只读**：快照里 `writable=false` 时仍可查看、检查和导出，但增删改会被拒绝；先修好 profile 配置的写权限再重启。
- **提示「地址已订阅」**：改用编辑修改现有条目，不要新增同名重复项。
- **国内/国外站点可用性不同**：见上面「代理与 VPN」；Fake-IP 兜底仍会校验真实公网地址。

## 开发

```bash
pnpm install
pnpm test       # 构建 + 离线测试（fetch 与 DNS 均使用夹具）
```

发布前门禁：危险模式扫描、manifest 自检、`pnpm audit --prod`、全量测试，以及全新 profile 的真实启动冒烟测试。

## License

MIT
