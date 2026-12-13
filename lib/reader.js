/**
 * 内置文章阅读：抓取文章网页并抽取可读的结构化段落。
 *
 * 只返回纯文本块与图片地址，不把原始 HTML 交给浏览器渲染，避免脚本注入；
 * 网络请求复用 network.js 的地址校验、重定向、体积上限与取消边界。
 *
 * 解析是单遍扫描：游标只向前移动，每个字符最多读一次，耗时与页面大小成正比。
 * 抽取在宿主进程里同步执行，所以这里不用会回溯的正则去匹配标签。
 *
 * @module dsh-rss/reader
 */
import { articleLink } from './feeds.js';
import { fetchDocument } from './network.js';
const ARTICLE_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5';
const MAX_BLOCKS = 400;
const MAX_BLOCK_CHARS = 4000;
const MAX_TEXT_CHARS = 100000;
/** 列表项总数上限，避免前端一次渲染过多节点。 */
const MAX_LIST_ITEMS = 2000;
/** 标签与文本片段总数上限：超出部分按截断处理，内存与耗时都有上界。 */
const MAX_TOKENS = 200000;
/** 标题、meta 等短文本在去标签前先截到这个长度。 */
const MAX_META_CHARS = 4096;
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
/** 内容不再解析标签、整段跳过的元素；title 的内容会单独保留。 */
const RAW_TEXT = new Set(['script', 'style', 'noscript', 'textarea', 'xmp', 'iframe', 'noembed', 'noframes', 'title']);
/** 抽取正文前整段去掉的元素（与原先 removeNoise 的列表一致）。 */
const NOISE = new Set(['template', 'svg', 'canvas', 'object', 'embed', 'form', 'button', 'select', 'nav', 'footer', 'aside']);
/** 需要读取属性的标签；其余标签只找到结尾，不保存属性。 */
const ATTRIBUTE_TAGS = new Set(['meta', 'img', 'time', 'article', 'main', 'div', 'section']);
const CONTAINERS = new Set(['article', 'main', 'div', 'section', 'body']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
function isAsciiLetter(code) {
    return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}
function isSpace(code) {
    return code === 32 || code === 9 || code === 10 || code === 12 || code === 13;
}
const closingPatterns = new Map();
/** 从 from 起向后找 `</name`（不区分大小写），返回位置或 -1；只向前扫一次。 */
function findClosing(html, name, from) {
    let pattern = closingPatterns.get(name);
    if (pattern === undefined) {
        pattern = new RegExp('</' + name + '(?=[\\s/>]|$)', 'gi');
        closingPatterns.set(name, pattern);
    }
    pattern.lastIndex = from;
    const match = pattern.exec(html);
    return match === null ? -1 : match.index;
}
/**
 * 从标签名之后扫到结尾的 `>`，按需记录属性；引号里的 `>` 不算结尾。
 * 返回 `>` 之后的位置；直到文末都没有结尾时返回 -1。
 */
function scanTagEnd(html, from, attrs) {
    const length = html.length;
    let position = from;
    while (position < length) {
        let code = html.charCodeAt(position);
        if (code === 62)
            return position + 1;
        if (isSpace(code) || code === 47) {
            position += 1;
            continue;
        }
        const keyStart = position;
        position += 1;
        while (position < length) {
            code = html.charCodeAt(position);
            if (isSpace(code) || code === 47 || code === 62 || code === 61)
                break;
            position += 1;
        }
        const key = attrs === null ? '' : html.slice(keyStart, position).toLowerCase();
        let next = position;
        while (next < length && isSpace(html.charCodeAt(next)))
            next += 1;
        if (html.charCodeAt(next) !== 61) {
            if (attrs !== null && !attrs.has(key))
                attrs.set(key, '');
            position = next;
            continue;
        }
        position = next + 1;
        while (position < length && isSpace(html.charCodeAt(position)))
            position += 1;
        code = html.charCodeAt(position);
        let valueStart = position;
        let valueEnd;
        if (code === 34 || code === 39) {
            valueEnd = html.indexOf(code === 34 ? '"' : "'", position + 1);
            if (valueEnd === -1)
                return -1;
            valueStart = position + 1;
            position = valueEnd + 1;
        }
        else {
            while (position < length) {
                code = html.charCodeAt(position);
                if (isSpace(code) || code === 62)
                    break;
                position += 1;
            }
            valueEnd = position;
        }
        if (attrs !== null && !attrs.has(key))
            attrs.set(key, html.slice(valueStart, valueEnd));
    }
    return -1;
}
/**
 * 把 HTML 切成文本片段和标签。游标只向前移动：没有结尾的标签、注释或脚本
 * 会让扫描直接在文末结束，不会从下一个字符重新尝试。
 */
function tokenize(html) {
    const tokens = [];
    const length = html.length;
    let cursor = 0;
    let textStart = 0;
    let truncated = false;
    const pushText = (end) => {
        if (end > textStart)
            tokens.push(html.slice(textStart, end));
    };
    while (cursor < length) {
        if (tokens.length >= MAX_TOKENS) {
            truncated = true;
            textStart = length;
            break;
        }
        const open = html.indexOf('<', cursor);
        if (open === -1)
            break;
        const next = html.charCodeAt(open + 1);
        if (next === 33 || next === 63) {
            // 注释、DOCTYPE 与处理指令整段跳过。
            pushText(open);
            const comment = html.startsWith('<!--', open);
            const close = comment ? html.indexOf('-->', open + 4) : html.indexOf('>', open + 2);
            cursor = textStart = close === -1 ? length : close + (comment ? 3 : 1);
            continue;
        }
        const closing = next === 47;
        const nameStart = closing ? open + 2 : open + 1;
        if (!isAsciiLetter(html.charCodeAt(nameStart))) {
            // 不构成标签的 '<' 留在文本里。
            cursor = open + 1;
            continue;
        }
        let position = nameStart + 1;
        while (position < length) {
            const code = html.charCodeAt(position);
            if (isSpace(code) || code === 47 || code === 62)
                break;
            position += 1;
        }
        const name = html.slice(nameStart, position).toLowerCase();
        const attrs = !closing && ATTRIBUTE_TAGS.has(name) ? new Map() : null;
        const end = scanTagEnd(html, position, attrs);
        pushText(open);
        if (end === -1) {
            // 标签直到文末都没有结尾：和浏览器一样丢弃剩余内容。
            textStart = length;
            break;
        }
        cursor = textStart = end;
        if (!closing && RAW_TEXT.has(name)) {
            // 脚本、样式等元素的内容不是标记，直接找它的结束标签。
            const close = findClosing(html, name, end);
            const contentEnd = close === -1 ? length : close;
            if (name === 'title') {
                tokens.push({ name, closing: false, attrs: null, raw: '', size: contentEnd - open, text: html.slice(end, contentEnd) });
            }
            if (close === -1) {
                textStart = length;
                break;
            }
            const closeEnd = html.indexOf('>', close + name.length + 2);
            cursor = textStart = closeEnd === -1 ? length : closeEnd + 1;
            continue;
        }
        tokens.push({
            name,
            closing,
            attrs,
            raw: !closing && CONTAINERS.has(name) ? html.slice(position, Math.min(end - 1, position + MAX_META_CHARS)) : '',
            size: end - open,
        });
    }
    pushText(length);
    return { tokens, truncated };
}
/** 每个开始标签配对的结束标签下标；同名标签按嵌套层数配对，没有配对时为 -1。 */
function pairTags(tokens) {
    const pairs = new Int32Array(tokens.length).fill(-1);
    const stacks = new Map();
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        if (typeof token === 'string' || token.name === 'title' || VOID.has(token.name))
            continue;
        let stack = stacks.get(token.name);
        if (!token.closing) {
            if (stack === undefined) {
                stack = [];
                stacks.set(token.name, stack);
            }
            stack.push(index);
        }
        else if (stack !== undefined && stack.length > 0) {
            pairs[stack.pop()] = index;
        }
    }
    return pairs;
}
/** 去掉导航、表单、页脚等元素；没有闭合的只去掉开始标签，与原先的正则一致。 */
function withoutNoise(tokens) {
    const pairs = pairTags(tokens);
    const kept = [];
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        if (typeof token !== 'string' && !token.closing && NOISE.has(token.name)) {
            if (pairs[index] !== -1)
                index = pairs[index];
            continue;
        }
        kept.push(token);
    }
    return kept;
}
/** 前缀和：prefix[i] 是前 i 个片段在源 HTML 中的总字符数。 */
function prefixSizes(tokens) {
    const prefix = new Float64Array(tokens.length + 1);
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        prefix[index + 1] = prefix[index] + (typeof token === 'string' ? token.length : token.size);
    }
    return prefix;
}
/** 候选元素里内容最长的一个（与原先 bestElement 的比较方式一致）；没有非空候选时返回 null。 */
function bestRange(tokens, pairs, prefix, names, accept) {
    let best = null;
    let bestLength = 0;
    for (let index = 0; index < tokens.length; index++) {
        const token = tokens[index];
        if (typeof token === 'string' || token.closing || !names.includes(token.name) || !accept(token))
            continue;
        const end = pairs[index] === -1 ? tokens.length : pairs[index];
        const length = prefix[end] - prefix[index + 1];
        if (length > bestLength) {
            best = { start: index + 1, end };
            bestLength = length;
        }
    }
    return best;
}
/** 一次遍历收集 meta：键是小写的 property / name，值是第一个非空的 content。 */
function metaIndex(tokens) {
    const index = new Map();
    for (const token of tokens) {
        if (typeof token === 'string' || token.closing || token.name !== 'meta' || token.attrs === null)
            continue;
        const content = token.attrs.get('content');
        if (content === undefined || content.trim() === '')
            continue;
        for (const attribute of ['property', 'name']) {
            const key = token.attrs.get(attribute)?.trim().toLowerCase();
            if (key && !index.has(key))
                index.set(key, content);
        }
    }
    return index;
}
function metaText(meta, key) {
    const value = meta.get(key.toLowerCase());
    return value === undefined ? '' : stripHtml(value.slice(0, MAX_META_CHARS));
}
/** 范围内第一个带结束标签的 h1 的纯文本；标签按 stripHtml 的规则换成空格。 */
function firstHeading(tokens, range) {
    let index = range.start;
    while (index < range.end) {
        const token = tokens[index];
        if (typeof token !== 'string' && !token.closing && token.name === 'h1')
            break;
        index += 1;
    }
    let text = '';
    for (index += 1; index < range.end; index++) {
        const token = tokens[index];
        if (typeof token !== 'string' && token.closing && token.name === 'h1')
            return stripHtml(text);
        if (text.length < MAX_META_CHARS)
            text += typeof token === 'string' ? token.slice(0, MAX_META_CHARS) : ' ';
    }
    return '';
}
function htmlTitle(tokens) {
    for (const token of tokens) {
        if (typeof token !== 'string' && token.name === 'title' && token.text !== undefined) {
            return stripHtml(token.text.slice(0, MAX_META_CHARS));
        }
    }
    return '';
}
function imageBlock(attrs, baseUrl) {
    const src = attrs?.get('src');
    // articleLink 只接受 4096 字符以内的地址；过长的值不必解码。
    if (!src || src.length > 32768)
        return null;
    const url = articleLink(decodeHtmlEntities(src).trim(), baseUrl);
    if (url === '')
        return null;
    const alt = attrs?.get('alt');
    return { type: 'image', src: url, alt: alt ? decodeHtmlEntities(alt.slice(0, MAX_META_CHARS)).trim().slice(0, 300) : '' };
}
/**
 * 把一段 HTML 片段转成阅读块。识别标题、段落、列表、引用、代码、图片与分隔线。
 */
export function htmlToBlocks(fragment, baseUrl) {
    const parsed = tokenize(String(fragment ?? ''));
    const converted = blocksFromTokens(parsed.tokens, { start: 0, end: parsed.tokens.length }, baseUrl);
    return { blocks: converted.blocks, truncated: converted.truncated || parsed.truncated };
}
function blocksFromTokens(tokens, range, baseUrl) {
    const blocks = [];
    let text = '';
    let list = null;
    let quoteDepth = 0;
    let preDepth = 0;
    let headingLevel = 0;
    let total = 0;
    let listItems = 0;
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
            // 逐行去掉行尾空白。`/[ \t]+\n/` 在一长串空格后面没有换行时也会按平方回溯。
            value = value.split('\n').map(line => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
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
                const item = text.replace(/\s+/g, ' ').trim().slice(0, MAX_BLOCK_CHARS);
                if (item !== '') {
                    // 列表项也计入正文总量，避免超长列表绕过上限。
                    if (listItems >= MAX_LIST_ITEMS || total >= MAX_TEXT_CHARS) {
                        truncated = true;
                    }
                    else {
                        list.items.push(item);
                        listItems += 1;
                        total += item.length;
                    }
                }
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
    for (let index = range.start; index < range.end; index++) {
        const token = tokens[index];
        if (typeof token === 'string') {
            text += decodeHtmlEntities(token);
            continue;
        }
        if (token.text !== undefined) {
            // 正文里的 <title>：原先也把它的内容当作普通文字。
            text += decodeHtmlEntities(token.text);
            continue;
        }
        const closing = token.closing;
        const tag = token.name;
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
                const image = imageBlock(token.attrs, baseUrl);
                if (image)
                    add(image);
            }
        }
        else if (tag === 'hr') {
            flush();
            add({ type: 'hr' });
        }
    }
    flush();
    return { blocks: blocks.slice(0, MAX_BLOCKS), truncated: truncated || blocks.length >= MAX_BLOCKS };
}
/** Prefer a single explicit story body over the surrounding author and sharing UI.
 * Never pick just one section from a page with several sibling bodies. */
function articleBody(tokens, pairs, range) {
    let found = null;
    for (let index = range.start; index < range.end; index++) {
        const token = tokens[index];
        if (typeof token === 'string' || token.closing || !token.attrs || !CONTAINERS.has(token.name))
            continue;
        const end = pairs[index];
        if (end <= index + 1 || end > range.end)
            continue;
        const semantic = token.attrs.get('itemprop')?.split(/\s+/).includes('articleBody');
        const content = token.attrs.get('class')?.split(/\s+/).some(name => /^(?:article[-_](?:content|body)|article__main__content|entry[-_]content|post[-_]content)$/i.test(name));
        if (!semantic && !content)
            continue;
        if (found)
            return null;
        found = { start: index + 1, end };
        index = end;
    }
    return found;
}
function siteNameFromUrl(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    }
    catch {
        return '';
    }
}
function publishedAt(meta, tokens) {
    const value = metaText(meta, 'article:published_time') || metaText(meta, 'datePublished') || metaText(meta, 'og:published_time');
    if (value !== '')
        return value.slice(0, 64);
    for (const token of tokens) {
        if (typeof token === 'string' || token.closing || token.name !== 'time' || token.attrs === null)
            continue;
        const datetime = token.attrs.get('datetime');
        if (datetime)
            return datetime.slice(0, 64);
    }
    return '';
}
/**
 * 从完整 HTML 文档抽取标题、站点信息与正文块。
 * @param html - 页面 HTML。
 * @param baseUrl - 最终页面地址，用于解析相对图片链接。
 */
export function extractArticle(html, baseUrl) {
    const parsed = tokenize(String(html ?? ''));
    const tokens = withoutNoise(parsed.tokens);
    const pairs = pairTags(tokens);
    const prefix = prefixSizes(tokens);
    const body = bestRange(tokens, pairs, prefix, ['body'], () => true);
    const range = bestRange(tokens, pairs, prefix, ['article'], () => true)
        ?? bestRange(tokens, pairs, prefix, ['main'], () => true)
        ?? bestRange(tokens, pairs, prefix, ['div', 'section'], token => CONTENT_HINT.test(token.raw))
        ?? body
        ?? { start: 0, end: tokens.length };
    const meta = metaIndex(tokens);
    const title = metaText(meta, 'og:title') || firstHeading(tokens, range) || htmlTitle(tokens) || siteNameFromUrl(baseUrl);
    const bodyRange = articleBody(tokens, pairs, range);
    const story = bodyRange && blocksFromTokens(tokens, bodyRange, baseUrl);
    const converted = story?.blocks.some(block => block.type === 'paragraph' && block.text.length >= 24)
        ? story : blocksFromTokens(tokens, range, baseUrl);
    const first = converted.blocks[0];
    if (first && first.type === 'heading' && first.text.trim().toLowerCase() === title.trim().toLowerCase())
        converted.blocks.shift();
    const byline = metaText(meta, 'author') || metaText(meta, 'article:author');
    return {
        url: baseUrl,
        title: title.slice(0, 400),
        siteName: (metaText(meta, 'og:site_name') || siteNameFromUrl(baseUrl)).slice(0, 200),
        byline: byline.slice(0, 200),
        publishedAt: publishedAt(meta, tokens),
        excerpt: metaText(meta, 'og:description').slice(0, 500),
        blocks: converted.blocks,
        truncated: converted.truncated || parsed.truncated,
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
