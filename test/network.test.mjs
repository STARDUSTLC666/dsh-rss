import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchFeedXml } from '../lib/network.js'
import { buildRssTools, isBlockedNetworkAddress, resolveConfig } from '../lib/index.js'
import { publicLookup } from './helpers.mjs'

const cfg = resolveConfig({ timeoutMs: 1000 })
const url = 'https://feed.example/rss'
const scope = { get: () => ({ feedsYaml: '- https://feed.example/rss\n- https://other.example/rss' }), update: async () => {} }

test('private IPv4, IPv6 and mapped IPv4 addresses are blocked', () => {
  for (const address of ['127.0.0.1', '10.2.3.4', '192.168.1.2', '169.254.169.254', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1']) {
    assert.equal(isBlockedNetworkAddress(address), true, address)
  }
  for (const address of ['93.184.216.34', '2606:4700:4700::1111']) assert.equal(isBlockedNetworkAddress(address), false)
})

test('NAT64, 6to4, Teredo, site-local and 192.0.0.0/24 addresses are blocked', () => {
  for (const address of [
    // NAT64 well-known prefix 64:ff9b::/96: judged by the embedded IPv4.
    '64:ff9b::7f00:1', '64:ff9b::10.0.0.1', '64:ff9b::c0a8:101', '64:ff9b::a9fe:a9fe', '64:ff9b::', '64:ff9b::c000:aa',
    '[64:ff9b::7f00:1]', '64:FF9B::7F00:1',
    // Local-use NAT64 64:ff9b:1::/48, 6to4 2002::/16 and Teredo 2001::/32: blocked whatever IPv4 they embed.
    '64:ff9b:1::5db8:d822', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff',
    '2002::', '2002:5db8:d822::1', '2002:c0a8:101::1', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001::', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:0:ffff:ffff:ffff:ffff:ffff:ffff',
    // Deprecated site-local fec0::/10.
    'fec0::1', 'fec0:0:0:ffff::1', 'feff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    // IETF protocol assignments 192.0.0.0/24, also as a mapped address.
    '192.0.0.0', '192.0.0.1', '192.0.0.170', '192.0.0.255', '::ffff:192.0.0.8',
  ]) assert.equal(isBlockedNetworkAddress(address), true, address)
})

test('IPv6 outside 2000::/3, non-global blocks inside it and documentation ranges are blocked', () => {
  for (const address of [
    // Outside global unicast 2000::/3: discard-only, dummy prefix, SIIT, SRv6 SIDs and unassigned space.
    '100::1', '100:0:0:1::1', '::ffff:0:7f00:1', '5f00::1', '1::1', '64:ff9b:2::1',
    '1fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '4000::', 'dead:beef::1',
    // IETF protocol assignments 2001::/23, its anycast exceptions included, and both IPv6 documentation ranges.
    '2001:1::1', '2001:2::1', '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff',
    '2001:db8::1', '3fff::1', '3fff:fff:ffff:ffff:ffff:ffff:ffff:ffff',
    // IPv4 documentation ranges, also as a mapped address.
    '192.0.2.1', '198.51.100.1', '203.0.113.1', '::ffff:203.0.113.1',
  ]) assert.equal(isBlockedNetworkAddress(address), true, address)
})

test('global unicast addresses next to the new ranges stay allowed', () => {
  for (const address of [
    // What DNS64 returns for a site that only has the public IPv4 93.184.216.34.
    '64:ff9b::5db8:d822', '64:ff9b::93.184.216.34',
    // First and last addresses of 2000::/3.
    '2000::1', '3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    // Right after 2001::/23 and 2001:db8::/32, and further into 2001::/16.
    '2001:200::1', '2001:db9::1', '2001:4860:4860::8888',
    // Right after 6to4's 2002::/16 and the documentation range 3fff::/20.
    '2003::1', '3fff:1000::1',
    // Next to 192.0.0.0/24 and the IPv4 documentation ranges.
    '192.0.1.1', '192.0.3.1', '198.51.101.1', '203.0.112.1',
  ]) assert.equal(isBlockedNetworkAddress(address), false, address)
})

test('DNS answers in the new ranges never reach fetch, a DNS64 answer for a public IPv4 does', async () => {
  for (const address of ['64:ff9b::a9fe:a9fe', '64:ff9b:1::5db8:d822', '2002:5db8:d822::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2', 'fec0::1', '5f00::1', '2001:db8::1', '192.0.0.1', '203.0.113.5']) {
    let fetches = 0
    await assert.rejects(fetchFeedXml(url, cfg, undefined, async () => { fetches++; return new Response('') },
      async () => [{ address, family: address.includes(':') ? 6 : 4 }]), /非公网地址/, address)
    assert.equal(fetches, 0, address)
  }
  const dns64 = async () => [{ address: '64:ff9b::5db8:d822', family: 6 }]
  assert.equal((await fetchFeedXml(url, cfg, undefined, async () => new Response('<rss>via NAT64</rss>'), dns64)).xml, '<rss>via NAT64</rss>')
})

test('NAT64 literals of private IPv4 addresses are refused, also as redirect targets', async () => {
  const never = async () => { assert.fail('network must not start') }
  await assert.rejects(fetchFeedXml('http://[64:ff9b::7f00:1]/rss', cfg, undefined, never, never), /默认禁止访问.*64:ff9b::7f00:1/)
  let fetches = 0
  await assert.rejects(fetchFeedXml(url, cfg, undefined, async () => {
    fetches++
    return new Response('', { status: 302, headers: { location: 'http://[64:ff9b::a9fe:a9fe]/latest/meta-data/' } })
  }, publicLookup), /默认禁止访问/)
  assert.equal(fetches, 1)
})

test('DNS resolving to a private address never reaches fetch', async () => {
  let fetches = 0
  await assert.rejects(fetchFeedXml(url, cfg, undefined, async () => { fetches++; return new Response('') }, async () => [{ address: '127.0.0.1', family: 4 }]), /非公网地址/)
  assert.equal(fetches, 0)
})

test('disabled fake-IP fallback rejects without changing the VPN or allowing private networks', async () => {
  for (const address of ['198.18.0.67', '198.19.255.254']) {
    let fetched = false
    await assert.rejects(fetchFeedXml(url, resolveConfig({ fakeIpDnsFallback: false }), undefined, async () => { fetched = true; return new Response('') }, async () => [{ address, family: 4 }]), error => {
      assert.match(error.message, /Fake-IP/)
      assert.match(error.message, /真实 IP/)
      assert.match(error.message, /VPN 可以保持开启/)
      assert.doesNotMatch(error.message, /allowPrivateNetwork: true/)
      return true
    })
    assert.equal(fetched, false)
  }
})

const fakeLookup = async () => [{ address: '198.18.0.67', family: 4 }]
const dnsAnswer = (address, type = 1) => new Response(JSON.stringify({ Status: 0, Answer: [{ type, data: address }] }))

test('fake-IP uses bounded HTTPS DNS before fetching the public feed', async () => {
  const calls = []
  const fetcher = async (target, init) => {
    calls.push(target)
    assert.equal(init.redirect, 'manual')
    if (new URL(target).hostname === 'cloudflare-dns.com') {
      assert.equal(new URL(target).searchParams.get('name'), 'feed.example')
      return dnsAnswer('93.184.216.34')
    }
    return new Response('<rss>public content</rss>')
  }
  assert.equal((await fetchFeedXml(url, cfg, undefined, fetcher, fakeLookup)).xml, '<rss>public content</rss>')
  assert.equal(calls.length, 2)
})

test('mixed private and fake-IP native answers never contact HTTPS DNS or the feed', async () => {
  await assert.rejects(fetchFeedXml(url, cfg, undefined, async () => assert.fail('must not fetch'),
    async () => [{ address: '198.18.0.67', family: 4 }, { address: '127.0.0.1', family: 4 }]), /非公网地址/)
})

test('private HTTPS DNS answers are rejected before feed fetch, without resolver retries', async () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '198.18.0.10']) {
    let calls = 0
    await assert.rejects(fetchFeedXml(url, cfg, undefined, async target => {
      calls++
      assert.equal(new URL(target).hostname, 'cloudflare-dns.com')
      return dnsAnswer(address)
    }, fakeLookup), /非公网地址/)
    assert.equal(calls, 1)
  }
})

test('HTTPS DNS does not follow redirects and fails over only to the other fixed resolver', async () => {
  const hosts = []
  const result = await fetchFeedXml(url, cfg, undefined, async (target, init) => {
    assert.equal(init.redirect, 'manual')
    const host = new URL(target).hostname
    hosts.push(host)
    if (host === 'cloudflare-dns.com') return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/private' } })
    if (host === 'dns.google') return dnsAnswer('93.184.216.34')
    return new Response('feed')
  }, fakeLookup)
  assert.equal(result.xml, 'feed')
  assert.deepEqual(hosts, ['cloudflare-dns.com', 'dns.google', 'feed.example'])
})

test('fake-IP fallback supports IPv6-only public feeds', async () => {
  let dnsCalls = 0
  const result = await fetchFeedXml(url, cfg, undefined, async target => {
    if (new URL(target).hostname === 'cloudflare-dns.com') {
      dnsCalls++
      return new URL(target).searchParams.get('type') === 'A'
        ? new Response(JSON.stringify({ Status: 0, Answer: [] })) : dnsAnswer('2606:4700:4700::1111', 28)
    }
    return new Response('feed')
  }, fakeLookup)
  assert.equal(result.xml, 'feed')
  assert.equal(dnsCalls, 2)
})

test('HTTPS DNS cancellation retains its original reason and never starts a feed request', async () => {
  const controller = new AbortController()
  const reason = new Error('cancel real DNS')
  let calls = 0
  await assert.rejects(fetchFeedXml(url, cfg, { signal: controller.signal }, async (_target, init) => {
    calls++
    return new Response(new ReadableStream({
      pull() { queueMicrotask(() => controller.abort(reason)) },
    }, { highWaterMark: 0 }))
  }, fakeLookup), error => error === reason)
  assert.equal(calls, 1)
})

test('HTTPS DNS responses have a separate small body cap and no partial answer is used', async () => {
  let calls = 0
  await assert.rejects(fetchFeedXml(url, cfg, undefined, async target => {
    calls++
    assert.notEqual(new URL(target).hostname, 'feed.example')
    return new Response(new Uint8Array(64 * 1024 + 1))
  }, fakeLookup), /无法安全解析.*65536/)
  assert.equal(calls, 2)
})

test('a fake-IP feed redirect to a private target is rejected before another DNS or fetch', async () => {
  let calls = 0
  await assert.rejects(fetchFeedXml(url, cfg, undefined, async target => {
    calls++
    if (new URL(target).hostname === 'cloudflare-dns.com') return dnsAnswer('93.184.216.34')
    return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/private' } })
  }, fakeLookup), /默认禁止访问/)
  assert.equal(calls, 2)
})

test('redirect destinations are checked before the next request', async () => {
  let fetches = 0
  const fetcher = async (_url, init) => {
    fetches++
    assert.equal(init.redirect, 'manual')
    return new Response('', { status: 302, headers: { location: 'http://127.0.0.1/internal' } })
  }
  await assert.rejects(fetchFeedXml(url, cfg, undefined, fetcher, publicLookup), /默认禁止访问/)
  assert.equal(fetches, 1)
})

test('a pre-aborted caller never starts DNS or fetch and retains its reason', async () => {
  const reason = new Error('caller stopped')
  const never = async () => { assert.fail('network must not start') }
  await assert.rejects(fetchFeedXml(url, cfg, { signal: AbortSignal.abort(reason) }, never, never), (error) => error === reason)
})

test('cancellation while DNS is pending retains the original reason', async () => {
  const controller = new AbortController()
  const reason = new Error('cancel DNS')
  const lookup = () => new Promise(() => { queueMicrotask(() => controller.abort(reason)) })
  await assert.rejects(fetchFeedXml(url, cfg, { signal: controller.signal }, async () => { assert.fail('no fetch') }, lookup), (error) => error === reason)
})

test('cancellation of a stalled response cancels the body and retains its reason', async () => {
  const controller = new AbortController()
  const reason = new Error('cancel body')
  let cancelled = false
  const body = new ReadableStream({
    pull() { queueMicrotask(() => controller.abort(reason)) },
    cancel() { cancelled = true },
  }, { highWaterMark: 0 })
  await assert.rejects(fetchFeedXml(url, cfg, { signal: controller.signal }, async () => new Response(body), publicLookup), (error) => error === reason)
  assert.equal(cancelled, true)
})

test('streamed bodies are bounded even without Content-Length', async () => {
  let cancelled = false
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(cfg.maxBodyBytes + 1)) },
    cancel() { cancelled = true },
  })
  await assert.rejects(fetchFeedXml(url, cfg, undefined, async () => new Response(body), publicLookup), /字节上限/)
  assert.equal(cancelled, true)
})

test('search cancellation stops traversal instead of returning failedFeeds', async () => {
  const controller = new AbortController()
  const reason = new Error('cancel search')
  let fetches = 0
  const fetcher = async () => {
    fetches++
    controller.abort(reason)
    throw new Error('transport closed')
  }
  const search = buildRssTools(cfg, scope, fetcher, publicLookup).find((tool) => tool.name === 'rss_search')
  await assert.rejects(search.execute({ query: 'news' }, { signal: controller.signal }), (error) => error === reason)
  assert.equal(fetches, 1)
})
