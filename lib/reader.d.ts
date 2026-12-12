import type { ResolvedRssConfig } from './config.js';
import type { FetchLike, DnsLookupLike } from './network.js';
import type { RssToolExecution } from './execution.js';
export type ArticleBlock = {
    type: 'heading';
    level: number;
    text: string;
} | {
    type: 'paragraph' | 'quote' | 'code';
    text: string;
} | {
    type: 'list';
    ordered: boolean;
    items: string[];
} | {
    type: 'image';
    src: string;
    alt: string;
} | {
    type: 'hr';
};
export interface ArticleDocument {
    url: string;
    title: string;
    siteName: string;
    byline: string;
    publishedAt: string;
    excerpt: string;
    blocks: ArticleBlock[];
    truncated: boolean;
}
/** 解码常用 HTML 实体；未知实体原样保留。 */
export declare function decodeHtmlEntities(value: unknown): string;
/** 去标签并折叠空白，用于标题、摘要等短文本。 */
export declare function stripHtml(value: unknown): string;
/**
 * 把一段 HTML 片段转成阅读块。识别标题、段落、列表、引用、代码、图片与分隔线。
 */
export declare function htmlToBlocks(fragment: string, baseUrl: string): {
    blocks: ArticleBlock[];
    truncated: boolean;
};
/**
 * 从完整 HTML 文档抽取标题、站点信息与正文块。
 * @param html - 页面 HTML。
 * @param baseUrl - 最终页面地址，用于解析相对图片链接。
 */
export declare function extractArticle(html: string, baseUrl: string): ArticleDocument;
/**
 * 抓取并抽取一篇文章。页面不是 HTML 时按纯文本处理；无法提取正文时抛中文错误。
 */
export declare function readArticlePage(url: string, cfg: ResolvedRssConfig, exec?: RssToolExecution, fetchImpl?: FetchLike, lookupImpl?: DnsLookupLike): Promise<ArticleDocument>;
