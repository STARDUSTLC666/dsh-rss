import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../templates/panels/feeds.js', import.meta.url), 'utf8')
const context = {}
runInNewContext(source.slice(source.indexOf('function rssReadingList('), source.indexOf('function RssReader({')), context)

test('in-app reading preserves the source order, skips unlinked titles and retains the original focus target', () => {
  const a = { title: 'First', link: 'https://example.com/a' }
  const b = { title: 'Second', link: 'https://example.com/b' }
  const c = { title: 'Title only' }
  const entries = [a, c, b]
  const trigger = {}
  const page = context.rssReadingList({}, b, entries, trigger)
  entries.reverse()
  assert.deepEqual(Array.from(page.items), [a, b])
  assert.equal(page.index, 1)
  assert.equal(page.opener, trigger)
  assert.equal(context.rssReadingList({}, c, entries), null)
  assert.deepEqual(Array.from(context.rssReadingList({}, b, []).items), [b])
})

test('omit only the repeated introductory heading without mutating the article', () => {
  const intro = { type: 'heading', text: '  Title ' }
  const link = { type: 'image', src: 'https://example.com' }
  const body = { type: 'paragraph', text: 'Title' }
  const blocks = [link, intro, body, intro]
  assert.deepEqual(Array.from(context.rssReadingBlocks(blocks, 'Title')), [link, body, intro])
  assert.equal(blocks.length, 4)
  assert.equal(context.rssReadingBlocks(blocks, 'Different'), blocks)
})
