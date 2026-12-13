import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRssSettingsBackend } from '../lib/web.js'
import { resolveConfig } from '../lib/config.js'
import { serializeFeeds } from '../lib/feeds.js'
import { createArticleCache } from '../lib/cache.js'

function rss(title, count) {
  const items = Array.from({ length: count }, (_, i) =>
    '<item><title>' + title + ' item ' + (i + 1) + '</title><link>/post/' + (i + 1) + '</link>'
    + '<pubDate>Mon, 0' + (i + 1) + ' Dec 2026 08:00:00 GMT</pubDate><description>Summary ' + (i + 1) + '</description></item>').join('')
  return '<?xml version="1.0"?><rss version="2.0"><channel><title>' + title + '</title>' + items + '</channel></rss>'
}

const articleHtml = '<!doctype html><html><head><meta property="og:title" content="Reader test">'
  + '<meta property="og:site_name" content="Example"></head><body><article><h1>Reader test</h1>'
  + '<p>First paragraph.</p><p>Second <strong>paragraph</strong>.</p>'
  + '<h2>Section</h2><ul><li>One</li><li>Two</li></ul>'
  + '<blockquote>Quote.</blockquote><img src="/pic.png" alt="Pic"><script>alert(1)</script>'
  + '</article></body></html>'

function makeBackend(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-rss-refresh-'))
  const cacheFile = join(dir, 'articles.json')
  const cache = createArticleCache({ file: cacheFile })
  const scope = {
    yaml: serializeFeeds(options.feeds ?? [
      { url: 'https://a.example.com/feed.xml', name: 'Feed A', category: 'Tech' },
      { url: 'https://c.example.com/feed.xml', name: 'Feed C', category: '' },
    ]),
    get() { return { feedsYaml: this.yaml } },
    async update(patch) { this.yaml = patch.feedsYaml },
  }
  const lookupImpl = async () => [{ address: '93.184.216.34', family: 4 }]
  const backend = createRssSettingsBackend(resolveConfig({ timeoutMs: 5000 }), scope, {
    writable: () => true, cache, lookupImpl, ...options,
  })
  const request = async body => {
    const response = await backend.fetch(new Request('http://127.0.0.1:3080/api/dsh-rss/subscriptions', {
      method: body ? 'POST' : 'GET',
      headers: {
        'x-dsh-rss': '1', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    }))
    return { status: response.status, ...await response.json() }
  }
  return { dir, cacheFile, cache, scope, backend, request }
}

test('refreshAll caches the latest five articles and reports per-feed failures', async t => {
  const fetchImpl = async url => {
    const host = new URL(url).hostname
    if (host === 'a.example.com') return new Response(rss('Feed A', 7), { headers: { 'content-type': 'application/rss+xml' } })
    return new Response('down', { status: 500 })
  }
  const f = makeBackend({ fetchImpl })
  t.after(() => rmSync(f.dir, { recursive: true, force: true }))

  const result = await f.request({ action: 'refreshAll' })
  assert.equal(result.status, 200)
  assert.equal(result.refresh.total, 2)
  assert.equal(result.refresh.ok, 1)
  assert.equal(result.refresh.failed, 1)
  const feedA = result.snapshot.feeds.find(feed => feed.name === 'Feed A')
  const feedC = result.snapshot.feeds.find(feed => feed.name === 'Feed C')
  assert.equal(feedA.articles.entries.length, 5)
  assert.equal(feedA.articles.entryCount, 7)
  assert.equal(feedA.articles.entries[0].title, 'Feed A item 1')
  assert.equal(feedA.articles.entries[0].link, 'https://a.example.com/post/1')
  assert.ok(feedA.check.checkedAt)
  assert.equal(feedC.articles, null)
  assert.equal(feedC.check.ok, false)

  await f.cache.flush()
  assert.ok(existsSync(f.cacheFile))
  const stored = JSON.parse(readFileSync(f.cacheFile, 'utf8'))
  assert.equal(Object.keys(stored.feeds).length, 1)
  assert.ok(result.snapshot.catalog.sources.length > 0)
})

test('cached articles survive a restart and are served without network access', async t => {
  const first = makeBackend({
    fetchImpl: async () => new Response(rss('Feed A', 2), { headers: { 'content-type': 'application/rss+xml' } }),
  })
  t.after(() => rmSync(first.dir, { recursive: true, force: true }))
  const refreshed = await first.request({ action: 'refreshAll' })
  assert.equal(refreshed.refresh.ok, 2)
  await first.cache.flush()

  const cache = createArticleCache({ file: first.cacheFile })
  const backend = createRssSettingsBackend(resolveConfig({}), first.scope, {
    writable: () => true, cache,
    fetchImpl: async () => { throw new Error('network must not be used') },
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
  })
  const loaded = await backend.fetch(new Request('http://127.0.0.1:3080/api/dsh-rss/subscriptions', {
    headers: { 'x-dsh-rss': '1', origin: 'http://127.0.0.1:3080', 'sec-fetch-site': 'same-origin' },
  })).then(response => response.json())
  const feedA = loaded.snapshot.feeds.find(feed => feed.name === 'Feed A')
  assert.equal(feedA.articles.entries.length, 2)
  assert.ok(feedA.check.checkedAt, 'check time restored from local cache')

  await first.request({ action: 'remove', id: feedA.id, revision: loaded.snapshot.revision })
  await cache.flush()
  const stored = JSON.parse(readFileSync(first.cacheFile, 'utf8'))
  assert.equal(stored.feeds[feedA.id] ?? stored.feeds[feedA.url], undefined)
})

test('readArticle extracts readable blocks and never returns raw HTML', async t => {
  const f = makeBackend({
    feeds: [{ url: 'https://article.example.com/feed.xml', name: 'Article feed', category: '' }],
    fetchImpl: async url => {
      const host = new URL(url).hostname
      if (host === 'article.example.com' && url.endsWith('.pdf')) {
        return new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } })
      }
      return host === 'article.example.com'
        ? new Response(articleHtml, { headers: { 'content-type': 'text/html; charset=utf-8' } })
        : new Response(rss('Unused', 1), { headers: { 'content-type': 'application/rss+xml' } })
    },
  })
  t.after(() => rmSync(f.dir, { recursive: true, force: true }))

  const result = await f.request({ action: 'readArticle', url: 'https://article.example.com/post' })
  assert.equal(result.status, 200)
  assert.equal(result.article.title, 'Reader test')
  assert.equal(result.article.siteName, 'Example')
  assert.deepEqual(result.article.blocks.map(block => block.type), ['paragraph', 'paragraph', 'heading', 'list', 'quote', 'image'])
  assert.equal(result.article.blocks[0].text, 'First paragraph.')
  assert.equal(result.article.blocks[3].items.length, 2)
  assert.equal(result.article.blocks[5].src, 'https://article.example.com/pic.png')
  assert.doesNotMatch(JSON.stringify(result.article), /<script|alert\(1\)|First paragraph\.<\/p>/)

  const rejected = await f.request({ action: 'readArticle', url: 'https://article.example.com/file.pdf' })
  assert.equal(rejected.status, 400)
})

test('adding a feed immediately exposes five headlines, with no extra request or cache on failure', async t => {
  let requests = 0
  const f = makeBackend({ feeds: [], fetchImpl: async () => {
    requests++
    return new Response(rss('Today', 8), { headers: { 'content-type': 'application/rss+xml' } })
  } })
  t.after(() => rmSync(f.dir, { recursive: true, force: true }))
  const initial = (await f.request()).snapshot
  const url = 'https://a.example.com/feed.xml'
  const add = await f.request({ action: 'add', url, revision: initial.revision })
  assert.equal(add.status, 200)
  assert.equal(requests, 1)
  const feed = add.snapshot.feeds[0]
  assert.equal(feed.name, 'Today')
  assert.equal(feed.articles.entries.length, 5)
  assert.equal(feed.articles.entries[0].link, 'https://a.example.com/post/1')
  const edit = await f.request({ action: 'edit', url, name: 'Journal', id: feed.id, revision: add.snapshot.revision })
  assert.equal(edit.status, 200)
  assert.equal(requests, 1)
  assert.equal(edit.snapshot.feeds[0].articles.entries[0].title, 'Today item 1')
  f.scope.update = async () => { throw new Error('Unavailable') }
  const rejected = 'https://b.example.com/feed.xml'
  const failure = await f.request({ action: 'edit', url: rejected, id: feed.id, revision: edit.snapshot.revision })
  assert.notEqual(failure.status, 200)
  assert.equal(f.cache.get(rejected), null)
  assert.equal(f.cache.get(url).entries.length, 5)
  await f.cache.flush()
})
