import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../templates/panels/feeds.js', import.meta.url), 'utf8')
const search = runInNewContext(source.slice(0, source.indexOf('function rssText(')) + 'rssSearch')

test('feed search combines name, URL, category and source language without changing the URL', () => {
  const fields = Object.freeze(['Tech Notes', 'https://example.org/News/RSS?x=1', '软件更新', '英文 English'])
  assert(search(' ＲＳＳ　软件  TECH ')(fields))
  assert(search('英文 notes')(fields))
  assert(search('news/rss?x=1')(fields))
  assert(!search('news missing')(fields))
  assert(search('  ')([]))
  assert(!search('undefined')([undefined, null]))
  assert.equal(fields[1], 'https://example.org/News/RSS?x=1')
})

test('short Latin searches avoid accidental matches inside descriptions', () => {
  const it = search('科技　中文 ＩＴ')
  assert(it(['IT之家', '科技资讯', '中文']))
  assert(!it(['少数派', '科技资讯', '中文', 'Digital life, productivity tools']))
  assert(!search('AI')(['daily newsletter']))
  assert(search('AI')(['AI 与科研']))
})
