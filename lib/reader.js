/**
 * 内置文章阅读：抓取文章网页并抽取可读的结构化段落。
 *
 * 只返回纯文本块与图片地址，不把原始 HTML 交给浏览器渲染，避免脚本注入；
 * 网络请求复用 network.js 的地址校验、重定向、体积上限与取消边界。
 *
 * @module dsh-rss/reader
 */
import { articleLink } from './feeds.js';
import { fetchDocument } from './network.js';
const ARTICLE_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5';
const MAX_BLOCKS = 400;
const MAX_BLOCK_CHARS = 4000;
const MAX_TEXT_CHARS = 100000;
const MAX_CANDIDATES = 400;
const CONTENT_HINT = /(?:article|content|entry|main|markdown|post|prose|rich_media|story|text)/i;
const ENTITIES = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
    laquo: '«', raquo: '»', middot: '·', bull: '•', copy: '©', reg: '®', trade: '™',
    times: '×', divide: '÷', deg: '°', euro: '€', pound: '£', yen: '¥',
    sect: '§', para: '¶', prime: '′', Prime: '″', frac12: '½', frac14: '¼', frac34: '¾',
};
function codePoint(value) {
    if (!Number.isInteger(value) || value <= 0 || value > 0x10ffff)
        return '';
    try {
        return String.fromCodePoint(value);
    }
    catch {
        return '';
    }
}
/** 解码常用 HTML 实体；未知实体原样保留。 */
export function decodeHtmlEntities(value) {
    return String(value ?? '')
        .replace(/&#x([0-9a-f]+);?/gi, (_match, hex) => codePoint(parseInt(hex, 16)))
        .replace(/&#([0-9]+);?/g, (_match, dec) => codePoint(parseInt(dec, 10)))
        .replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (match, name) => {
        const named = ENTITIES[name] ?? ENTITIES[name.toLowerCase()];
        return named === undefined ? match : named;
    });
}
/** 去标签并折叠空白，用于标题、摘要等短文本。 */
export function stripHtml(value) {
    return decodeHtmlEntities(String(value ?? '').replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function removeNoise(html) {
    return html
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed|form|button|select|textarea|nav|footer|aside)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
        .replace(/<(script|style|noscript|template|svg|canvas|iframe|object|embed|form|nav|footer|aside)\b[^>]*>/gi, ' ');
}
function elementBody(html, start, tag) {
    const tokenRe = new RegExp('</?' + tag + '\\b[^>]*>', 'gi');
    tokenRe.lastIndex = start;
    let depth = 0;
    let contentStart = -1;
    let match;
    while ((match = tokenRe.exec(html))) {
        if (match[0][1] === '/') {
            depth -= 1;
            if (depth <= 0)
                return html.slice(contentStart < 0 ? match.index : contentStart, match.index);
        }
        else {
            if (depth === 0)
                contentStart = tokenRe.lastIndex;
            depth += 1;
        }
    }
    return contentStart < 0 ? '' : html.slice(contentStart);
}
function bestElement(html, tags, candidate) {
    let best = '';
    const openRe = /<(article|main|div|section)\b([^>]*)>/gi;
    let match;
    let seen = 0;
    while ((match = openRe.exec(html)) && seen < MAX_CANDIDATES) {
        const tag = match[1].toLowerCase();
        if (tags.indexOf(tag) === -1 || !candidate(tag, match[2]))
            continue;
        seen += 1;
        const body = elementBody(html, match.index, tag);
        if (body.length > best.length)
            best = body;
    }
    return best;
}
function metaContent(html, key) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
        new RegExp('<meta[^>]+(?:property|name)=["\']' + escaped + '["\'][^>]*content=["\']([^"\']*)', 'i'),
        new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + escaped + '["\']', 'i'),
    ];
    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match && match[1].trim() !== '')
            return stripHtml(match[1]);
    }
    return '';
}
function htmlTitle(html) {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return match ? stripHtml(match[1]) : '';
}
function firstHeading(html) {
    const match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    return match ? stripHtml(match[1]) : '';
}
function bodyContent(html) {
    const start = html.search(/<body\b[^>]*>/i);
    if (start === -1)
        return '';
    return elementBody(html, start, 'body');
}
function imageBlock(attrs, baseUrl) {
    const src = /(?:^|\s)src\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!src)
        return null;
    const url = articleLink(decodeHtmlEntities(src[1]).trim(), baseUrl);
    if (url === '')
        return null;
    const alt = /(?:^|\s)alt\s*=\s*["']([^"']*)["']/i.exec(attrs);
    return { type: 'image', src: url, alt: alt ? decodeHtmlEntities(alt[1]).trim().slice(0, 300) : '' };
}
/**
 * 把一段 HTML 片段转成阅读块。识别标题、段落、列表、引用、代码、图片与分隔线。
 */
export function htmlToBlocks(fragment, baseUrl) {
    const blocks = [];
    let text = '';
    let list = null;
    let quoteDepth = 0;
    let preDepth = 0;
    let headingLevel = 0;
    let total = 0;
    let truncated = false;
    function add(block) {
        if (blocks.length >= MAX_BLOCKS || total >= MAX_TEXT_CHARS) {
            truncated = true;
            return;
        }
        if (block.type === 'image') {
            if (!block.src)
                return;
            const previous = blocks[blocks.length - 1];
            if (!previous || previous.type !== 'image' || previous.src !== block.src) {
                blocks.push({ type: 'image', src: block.src, alt: block.alt ?? '' });
            }
            return;
        }
        if (block.type === 'hr') {
            blocks.push({ type: 'hr' });
            return;
        }
        let value = typeof block.text === 'string' ? block.text : '';
        if (block.type === 'code') {
            value = value.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
            if (value === '')
                return;
        }
        else {
            value = value.replace(/\s+/g, ' ').trim();
            if (value.length < 2)
                return;
        }
        if (value.length > MAX_BLOCK_CHARS) {
            value = value.slice(0, MAX_BLOCK_CHARS).trimEnd() + '…';
            truncated = true;
        }
        const previous = blocks[blocks.length - 1];
        if (previous && 'text' in previous && previous.type === block.type && previous.text === value)
            return;
        if (block.type === 'heading')
            blocks.push({ type: 'heading', level: block.level ?? 2, text: value });
        else if (block.type === 'quote' || block.type === 'code')
            blocks.push({ type: block.type, text: value });
        else
            blocks.push({ type: 'paragraph', text: value });
        total += value.length;
    }
    function flush() {
        if (text.trim() !== '') {
            if (list) {
                const item = text.replace(/\s+/g, ' ').trim();
                if (item !== '')
                    list.items.push(item.slice(0, MAX_BLOCK_CHARS));
            }
            else if (preDepth > 0) {
                add({ type: 'code', text });
            }
            else if (quoteDepth > 0) {
                add({ type: 'quote', text });
            }
            else if (headingLevel > 0) {
                add({ type: 'heading', level: headingLevel, text });
            }
            else {
                add({ type: 'paragraph', text });
            }
            text = '';
        }
        else {
            text = '';
        }
    }
    const tagRe = /<(\/?)([a-zA-Z][\w:-]*)([^>]*)>/g;
    let lastIndex = 0;
    let match;
    while ((match = tagRe.exec(fragment))) {
        if (match.index > lastIndex)
            text += decodeHtmlEntities(fragment.slice(lastIndex, match.index));
        lastIndex = tagRe.lastIndex;
        const closing = match[1] === '/';
        const tag = match[2].toLowerCase();
        const attrs = match[3] || '';
        if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
            const level = Number(tag.slice(1));
            if (closing) {
                flush();
                headingLevel = 0;
            }
            else {
                flush();
                headingLevel = level;
            }
        }
        else if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article' || tag === 'header' || tag === 'table' || tag === 'tr' || tag === 'td' || tag === 'th' || tag === 'figure' || tag === 'figcaption') {
            flush();
        }
        else if (tag === 'blockquote') {
            flush();
            quoteDepth = closing ? Math.max(0, quoteDepth - 1) : quoteDepth + 1;
        }
        else if (tag === 'pre') {
            flush();
            preDepth = closing ? Math.max(0, preDepth - 1) : preDepth + 1;
        }
        else if (tag === 'ul' || tag === 'ol') {
            if (closing) {
                flush();
                if (list && list.items.length > 0)
                    blocks.push({ type: 'list', ordered: list.ordered, items: list.items });
                list = null;
            }
            else {
                flush();
                if (!list)
                    list = { ordered: tag === 'ol', items: [] };
            }
        }
        else if (tag === 'li') {
            flush();
            if (!list)
                list = { ordered: false, items: [] };
        }
        else if (tag === 'br') {
            text += '\n';
        }
        else if (tag === 'img') {
            if (!closing) {
                flush();
                const image = imageBlock(attrs, baseUrl);
                if (image)
                    add(image);
            }
        }
        else if (tag === 'hr') {
            flush();
            add({ type: 'hr' });
        }
    }
    if (lastIndex < fragment.length)
        text += decodeHtmlEntities(fragment.slice(lastIndex));
    flush();
    return { blocks: blocks.slice(0, MAX_BLOCKS), truncated: truncated || blocks.length >= MAX_BLOCKS };
}
function siteNameFromUrl(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    }
    catch {
        return '';
    }
}
function publishedAt(html) {
    const meta = metaContent(html, 'article:published_time') || metaContent(html, 'datePublished') || metaContent(html, 'og:published_time');
    if (meta !== '')
        return meta.slice(0, 64);
    const time = /<time[^>]+datetime=["']([^"']+)["']/i.exec(html);
    return time ? time[1].slice(0, 64) : '';
}
/**
 * 从完整 HTML 文档抽取标题、站点信息与正文块。
 * @param html - 页面 HTML。
 * @param baseUrl - 最终页面地址，用于解析相对图片链接。
 */
export function extractArticle(html, baseUrl) {
    const document = removeNoise(String(html ?? ''));
    const article = bestElement(document, ['article'], () => true)
        || bestElement(document, ['main'], () => true)
        || bestElement(document, ['div', 'section'], (_tag, attrs) => CONTENT_HINT.test(attrs))
        || bodyContent(document)
        || document;
    const title = metaContent(document, 'og:title') || firstHeading(article) || htmlTitle(document) || siteNameFromUrl(baseUrl);
    const converted = htmlToBlocks(article, baseUrl);
    const first = converted.blocks[0];
    if (first && first.type === 'heading' && first.text.trim().toLowerCase() === title.trim().toLowerCase())
        converted.blocks.shift();
    const byline = metaContent(document, 'author') || metaContent(document, 'article:author');
    return {
        url: baseUrl,
        title: title.slice(0, 400),
        siteName: (metaContent(document, 'og:site_name') || siteNameFromUrl(baseUrl)).slice(0, 200),
        byline: byline.slice(0, 200),
        publishedAt: publishedAt(document),
        excerpt: metaContent(document, 'og:description').slice(0, 500),
        blocks: converted.blocks,
        truncated: converted.truncated,
    };
}
function plainTextArticle(text, baseUrl) {
    const normalized = String(text ?? '').replace(/\r\n?/g, '\n').trim();
    const blocks = [];
    let total = 0;
    for (const paragraph of normalized.split(/\n{2,}/)) {
        const value = paragraph.replace(/[ \t]+/g, ' ').trim();
        if (value === '')
            continue;
        blocks.push({ type: 'paragraph', text: value.slice(0, MAX_BLOCK_CHARS) });
        total += value.length;
        if (blocks.length >= MAX_BLOCKS || total >= MAX_TEXT_CHARS)
            break;
    }
    return {
        url: baseUrl,
        title: (normalized.split('\n')[0] || siteNameFromUrl(baseUrl)).slice(0, 400),
        siteName: siteNameFromUrl(baseUrl),
        byline: '',
        publishedAt: '',
        excerpt: '',
        blocks,
        truncated: total >= MAX_TEXT_CHARS,
    };
}
/**
 * 抓取并抽取一篇文章。页面不是 HTML 时按纯文本处理；无法提取正文时抛中文错误。
 */
export async function readArticlePage(url, cfg, exec, fetchImpl, lookupImpl) {
    const { text, finalUrl, contentType } = await fetchDocument(url, cfg, exec, {
        accept: ARTICLE_ACCEPT, fetchImpl, lookupImpl,
    });
    const type = String(contentType ?? '').toLowerCase();
    if (type.indexOf('application/json') !== -1 || type.indexOf('application/pdf') !== -1 || type.indexOf('image/') === 0) {
        throw new Error('这个地址不是可阅读的网页文章。');
    }
    const looksHtml = type.indexOf('html') !== -1 || type.indexOf('xml') !== -1 || /^\s*</.test(text);
    const article = looksHtml ? extractArticle(text, finalUrl) : plainTextArticle(text, finalUrl);
    if (article.blocks.length === 0)
        throw new Error('未能从这个页面提取正文（页面可能需要登录、由脚本渲染，或不是文章页）。');
    return article;
}
