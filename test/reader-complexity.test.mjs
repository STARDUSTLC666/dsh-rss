import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { extractArticle, htmlToBlocks } from '../lib/reader.js'

test('malformed article markup cannot block the DSH process', () => {
  // A separate process bounds regressions even while extraction blocks its event loop.
  // With backtracking tag regexes, 100 KB of "<meta " alone took about 46 seconds.
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { extractArticle, htmlToBlocks } from ${JSON.stringify(new URL('../lib/reader.js', import.meta.url).href)};
    const size = 512 * 1024;
    const fill = part => part.repeat(Math.ceil(size / part.length));
    const pages = ['<meta ', '<div ', '<time ', '<a', '<title>', '<script>', '<!--', '<a b="', '<div class="content">', '<a>', '<h1>', '<li>x']
      .map(part => '<html><head>' + fill(part));
    pages.push('<article><pre>' + ' '.repeat(size) + 'x</pre></article>');
    for (const page of pages) {
      const article = extractArticle(page, 'https://example.invalid/post');
      if (!Array.isArray(article.blocks)) throw Error('no blocks');
    }
    htmlToBlocks('<pre>' + ' '.repeat(size) + 'x</pre>', 'https://example.invalid/post');
  `], { timeout: 8000, encoding: 'utf8', windowsHide: true })
  assert.equal(result.error, undefined, result.error?.message)
  assert.equal(result.status, 0, result.stderr)
})

test('linear extraction keeps the structure of ordinary articles', () => {
  const html = '<!doctype html><html><head><title>Fallback &amp; title</title>'
    + '<meta content="Meta title" property="og:title"><meta name="author" content="Ada">'
    + '<meta property="article:published_time" content="2026-12-01T08:00:00Z"></head><body>'
    + '<nav><a href="/">Home</a></nav><form><input name="q"></form>'
    + '<article><h1>Meta title</h1><p>First &lt;para&gt; with <a href="/x" title="a>b">a link</a>.</p>'
    + '<script>if (a < b) document.write("</p>")</script><style>p { color: red }</style>'
    + '<pre>  line one   \n\n\n\n  line two  </pre><ul><li>One</li><li>Two</li></ul>'
    + '<img alt="Pic" src="/pic.png?a=1&amp;b=2"><img src="javascript:alert(1)"><svg><title>icon</title></svg>'
    + '<blockquote>Quoted</blockquote><hr><footer>Footer text</footer></article></body></html>'
  const article = extractArticle(html, 'https://news.example/post')
  assert.equal(article.title, 'Meta title')
  assert.equal(article.byline, 'Ada')
  assert.equal(article.publishedAt, '2026-12-01T08:00:00Z')
  assert.deepEqual(article.blocks, [
    { type: 'paragraph', text: 'First <para> with a link.' },
    { type: 'code', text: 'line one\n\n  line two' },
    { type: 'list', ordered: false, items: ['One', 'Two'] },
    { type: 'image', src: 'https://news.example/pic.png?a=1&b=2', alt: 'Pic' },
    { type: 'quote', text: 'Quoted' },
    { type: 'hr' },
  ])
  assert.deepEqual(htmlToBlocks('<p>A</p><p>Bb</p>', 'https://news.example/').blocks, [{ type: 'paragraph', text: 'Bb' }])
})

test('a single marked story body excludes duplicate author panels but preserves the title and article sections', () => {
  const text = 'The text of the article starts with this paragraph.'
  const body = '<p>' + text + '</p><h2>Second section</h2><p>After the break.</p>'
  for (const attr of ['itemprop="articleBody"', 'class="article-body"', 'class="post-single-content entry-content"']) {
    const html = '<article><h1>Front page</h1><div>Author profile</div><div ' + attr + '>' + body + '</div><div>Share this</div></article>'
    const result = extractArticle(html, 'https://news.example/item')
    assert.equal(result.title, 'Front page')
    assert.deepEqual(result.blocks.map(block => block.text), [text, 'Second section', 'After the break.'])
  }
})

test('partial, repeated or empty body markers never discard adjacent story text', () => {
  const a = '<div class="entry-content"><p>First long paragraph of the full report.</p></div>'
  const b = '<div class="entry-content"><p>Second long paragraph of the full report.</p></div>'
  for (const html of [a+b, '<section itemprop="articleBody"><p>Short</p></section><p>Second part</p>',
    '<div class="article-body"><p>First</p><p>Second part</p>']) {
    const result = extractArticle('<article>' + html + '</article>', 'https://news.example/item')
    assert.equal(result.blocks.length, 2)
    assert.match(result.blocks[1].text, /Second/)
  }
})
