/** RSS 网络边界：地址校验、重定向、响应大小与调用取消。 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { ResolvedRssConfig } from './config.js'
import type { RssToolExecution } from './execution.js'
import { createFeedTransport } from './proxy-fetch.js'
import { lookupPublicDns } from './public-dns.js'
import { readResponseText } from './response.js'
import { readWindowsProxy, selectWindowsProxy } from './system-proxy.js'

/** 可注入的 fetch 实现（测试用假 fetch 替换真网络）。 */
export type FetchLike = (url: string, init?: { headers?: Record<string, string>; redirect?: string; signal?: AbortSignal }) => Promise<Response>

/** 可注入的 DNS 查询（测试不依赖公网 DNS）。 */
export type DnsLookupLike = (hostname: string) => Promise<readonly { address: string; family: number }[]>


const MAX_REDIRECTS = 5
const PROXY_HINT = '。请检查网络与代理连接；也可在 dsh-rss 配置中指定 proxyUrl。'


function parseHttpUrl(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('订阅源地址必须是 http(s):// 开头的完整地址，例如 https://example.com/feed.xml。')
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.hostname === '') {
    throw new Error('订阅源地址必须是 http(s):// 开头的完整地址，例如 https://example.com/feed.xml。')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new Error('订阅源地址不能包含用户名或密码。')
  }
  return parsed
}

export function assertHttpUrl(url: string): void {
  parseHttpUrl(url)
}

function ipv4Bytes(address: string): number[] | null {
  if (isIP(address) !== 4) return null
  return address.split('.').map((part) => Number(part))
}

function ipv6Words(address: string): number[] | null {
  let input = address.toLowerCase().replace(/^\[|\]$/g, '').split('%', 1)[0]
  if (isIP(input) !== 6) return null
  if (input.includes('.')) {
    const lastColon = input.lastIndexOf(':')
    const v4 = ipv4Bytes(input.slice(lastColon + 1))
    if (v4 === null) return null
    input = input.slice(0, lastColon) + ':' + ((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16)
  }
  const halves = input.split('::')
  if (halves.length > 2) return null
  const left = halves[0] === '' ? [] : halves[0].split(':')
  const right = halves.length === 1 || halves[1] === '' ? [] : halves[1].split(':')
  const zeroCount = halves.length === 2 ? 8 - left.length - right.length : 0
  if (zeroCount < 0 || (halves.length === 1 && left.length !== 8)) return null
  const words = [...left, ...Array.from({ length: zeroCount }, () => '0'), ...right].map((word) => Number.parseInt(word, 16))
  return words.length === 8 && words.every((word) => Number.isInteger(word) && word >= 0 && word <= 0xffff) ? words : null
}

/** 仅允许可公开路由的地址，避免回环、私网、链路本地和保留地址。 */
export function isBlockedNetworkAddress(address: string): boolean {
  // 网段以 IANA 特殊用途地址登记表里“不可全球访问”的条目为准。
  const v4 = ipv4Bytes(address)
  if (v4 !== null) {
    const [a, b, c] = v4
    return a === 0
      || a === 10
      || a === 127
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 0 && c === 0)
      || (a === 192 && b === 0 && c === 2)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && c === 100)
      || (a === 203 && b === 0 && c === 113)
      || a >= 224
  }
  const v6 = ipv6Words(address)
  if (v6 === null) return true
  const isUnspecified = v6.every((word) => word === 0)
  const isLoopback = v6.slice(0, 7).every((word) => word === 0) && v6[7] === 1
  if (isUnspecified || isLoopback) return true
  const isMappedV4 = v6.slice(0, 5).every((word) => word === 0) && v6[5] === 0xffff
  const isCompatibleV4 = v6.slice(0, 6).every((word) => word === 0)
  // NAT64 知名前缀：纯 IPv6 网络里 DNS64 会为只有 IPv4 的站点合成这类地址，所以按嵌入的 IPv4 判断。
  const isWellKnownNat64 = v6[0] === 0x64 && v6[1] === 0xff9b && v6.slice(2, 6).every((word) => word === 0)
  if (isMappedV4 || isCompatibleV4 || isWellKnownNat64) {
    const mapped = [v6[6] >> 8, v6[6] & 0xff, v6[7] >> 8, v6[7] & 0xff].join('.')
    return isBlockedNetworkAddress(mapped)
  }
  // 其余地址只放行全球单播 2000::/3。ULA、链路本地、站点本地、组播、NAT64 本地前缀和未分配的地址都在它之外。
  if ((v6[0] & 0xe000) !== 0x2000) return true
  // 2000::/3 里不可全球访问的网段：IETF 协议分配 2001::/23（含 Teredo）、两段文档地址和 6to4。
  // Teredo 和 6to4 会把流量封装后发给地址里嵌入的 IPv4，那个 IPv4 可以是内网地址。
  const isProtocolAssignment = v6[0] === 0x2001 && v6[1] <= 0x01ff
  const isDocumentation = (v6[0] === 0x2001 && v6[1] === 0x0db8) || (v6[0] === 0x3fff && v6[1] <= 0x0fff)
  const is6to4 = v6[0] === 0x2002
  return isProtocolAssignment || isDocumentation || is6to4
}

function mergedSignal(timeoutMs: number, callerSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  return callerSignal === undefined ? timeoutSignal : AbortSignal.any([callerSignal, timeoutSignal])
}

async function lookupWithSignal(hostname: string, lookupImpl: DnsLookupLike, signal: AbortSignal): Promise<readonly { address: string; family: number }[]> {
  signal.throwIfAborted()
  return await new Promise((resolveLookup, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener('abort', onAbort, { once: true })
    void Promise.resolve().then(() => lookupImpl(hostname)).then(
      (addresses) => {
        signal.removeEventListener('abort', onAbort)
        resolveLookup(addresses)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function isFakeIp(address: string): boolean {
  const bytes = ipv4Bytes(address)
  return bytes !== null && bytes[0] === 198 && (bytes[1] === 18 || bytes[1] === 19)
}

async function resolvePublicUrl(url: URL, cfg: ResolvedRssConfig, lookupImpl: DnsLookupLike, signal: AbortSignal,
  fallbackLookup: DnsLookupLike): Promise<Awaited<ReturnType<DnsLookupLike>> | undefined> {
  if (cfg.allowPrivateNetwork) return
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new Error('出于安全原因，默认禁止访问 localhost。若确需访问可信内网源，请显式配置 allowPrivateNetwork: true。')
  }
  if (isIP(hostname) !== 0) {
    if (isBlockedNetworkAddress(hostname)) {
      throw new Error('出于安全原因，默认禁止访问回环、私网、链路本地或保留地址：' + hostname + '。若确需访问可信内网源，请显式配置 allowPrivateNetwork: true。')
    }
    return [{ address: hostname, family: isIP(hostname) }]
  }
  let addresses: readonly { address: string; family: number }[]
  try {
    addresses = await lookupWithSignal(hostname, lookupImpl, signal)
  } catch (error) {
    signal.throwIfAborted()
    throw new Error('无法安全解析订阅源域名 ' + hostname + '：' + (error instanceof Error ? error.message : String(error)))
  }
  if (addresses.length === 0) throw new Error('无法安全解析订阅源域名 ' + hostname + '：DNS 未返回地址。')
  const privateAddress = addresses.find(entry => isBlockedNetworkAddress(entry.address) && !isFakeIp(entry.address))
  if (privateAddress !== undefined) {
    throw new Error('出于安全原因，域名 ' + hostname + ' 解析到了非公网地址 ' + privateAddress.address + '，已拒绝访问。若确需访问可信内网源，请显式配置 allowPrivateNetwork: true。')
  }
  if (addresses.some(entry => isFakeIp(entry.address))) {
    if (!cfg.fakeIpDnsFallback) {
      throw new Error('无法安全解析订阅源域名 ' + hostname + '：检测到代理 Fake-IP。可启用 fakeIpDnsFallback 查询真实 IP 后重试，VPN 可以保持开启。')
    }
    addresses = await lookupWithSignal(hostname, fallbackLookup, signal)
    if (addresses.length === 0) throw new Error('无法安全解析订阅源域名 ' + hostname + '：HTTPS DNS 未返回地址。')
  }
  const blocked = addresses.find((entry) => isBlockedNetworkAddress(entry.address))
  if (blocked !== undefined) {
    throw new Error('出于安全原因，域名 ' + hostname + ' 解析到了非公网地址 ' + blocked.address + '，已拒绝访问。若确需访问可信内网源，请显式配置 allowPrivateNetwork: true。')
  }
  return addresses
}

const FEED_ACCEPT = 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*'

export interface FetchDocumentOptions {
  accept?: string
  fetchImpl?: FetchLike
  lookupImpl?: DnsLookupLike
}

/** 抓取任意文本资源（订阅源 XML 或文章 HTML），复用地址校验、重定向、体积与取消边界。 */
export async function fetchDocument(
  url: string,
  cfg: ResolvedRssConfig,
  exec: RssToolExecution | undefined,
  options: FetchDocumentOptions = {},
): Promise<{ text: string; finalUrl: string; contentType: string }> {
  const fetchImpl = options.fetchImpl
  const lookupImpl = options.lookupImpl ?? (async (hostname: string) => await lookup(hostname, { all: true, verbatim: true }))
  const accept = options.accept ?? FEED_ACCEPT
  let currentUrl = parseHttpUrl(url)
  const signal = mergedSignal(cfg.timeoutMs, exec?.signal)
  let response: Response | undefined
  let transport: ReturnType<typeof createFeedTransport> | undefined
  try {
    const systemProxy = fetchImpl === undefined && cfg.proxyUrl === '' && cfg.useSystemProxy
      ? await readWindowsProxy(signal) : undefined
    const fallbackLookup: DnsLookupLike = hostname => lookupPublicDns(hostname, signal, cfg.proxyUrl, systemProxy, fetchImpl)
    const validate = (target: URL) => resolvePublicUrl(target, cfg, lookupImpl, signal, fallbackLookup)
    try {
      for (let redirectCount = 0; ; redirectCount++) {
        signal.throwIfAborted()
        const addresses = await validate(currentUrl)
        transport = fetchImpl === undefined ? createFeedTransport(currentUrl, cfg.proxyUrl || selectWindowsProxy(systemProxy, currentUrl), addresses) : undefined
        response = await (fetchImpl ?? transport!.fetch)(currentUrl.href, {
          headers: {
            'user-agent': cfg.userAgent,
            accept,
          },
          redirect: 'manual',
          signal,
        })
        signal.throwIfAborted()
        if (![301, 302, 303, 307, 308].includes(response.status)) break
        const location = response.headers.get('location')
        if (location === null) break
        await response.body?.cancel('following validated redirect')
        await transport?.dispose()
        transport = undefined
        if (redirectCount >= MAX_REDIRECTS) throw new Error('抓取失败：重定向次数超过 ' + MAX_REDIRECTS + ' 次上限。')
        currentUrl = parseHttpUrl(new URL(location, currentUrl).href)
      }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Error && (error.message.includes('出于安全原因') || error.message.includes('无法安全解析') || error.message.includes('重定向次数超过'))) throw error
      throw new Error('抓取失败：' + (error instanceof Error ? error.message : String(error)) + PROXY_HINT)
    }
    if (response === undefined) throw new Error('抓取失败：未收到服务器响应。')
    if (!response.ok) {
      await response.body?.cancel('unsuccessful feed response')
      throw new Error('抓取失败：服务器返回 HTTP ' + response.status + '。')
    }
    const reportedUrl = response.url === '' ? currentUrl : parseHttpUrl(response.url)
    if (reportedUrl.href !== currentUrl.href) await validate(reportedUrl)
    let text: string
    try {
      text = await readResponseText(response, cfg.maxBodyBytes, signal)
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof Error && error.message.includes('字节上限')) throw error
      throw new Error('读取订阅源内容失败：' + (error instanceof Error ? error.message : String(error)))
    }
    text = text.replace(/^\uFEFF/, '')
    return { text, finalUrl: reportedUrl.href, contentType: response.headers.get('content-type') || '' }
  } finally {
    await response?.body?.cancel().catch(() => {})
    await transport?.dispose()
  }
}

/** 订阅源 XML：保持原有签名与返回值。 */
export async function fetchFeedXml(
  url: string,
  cfg: ResolvedRssConfig,
  exec: RssToolExecution | undefined,
  fetchImpl?: FetchLike,
  lookupImpl?: DnsLookupLike,
): Promise<{ xml: string; finalUrl: string }> {
  const { text, finalUrl } = await fetchDocument(url, cfg, exec, { fetchImpl, lookupImpl })
  return { xml: text, finalUrl }
}
