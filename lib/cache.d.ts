export declare const ENTRY_LIMIT = 5;
export interface CachedArticle {
    title: string;
    link: string;
    pubDate: string;
    summary?: string;
    author?: string;
}
export interface CachedFeedArticles {
    checkedAt: string;
    entryCount: number;
    name?: string;
    entries: CachedArticle[];
    ok?: false;
    error?: string;
}
export interface RememberFeedInput {
    url?: string;
    name?: string;
    checkedAt?: string;
    entryCount?: number;
    entries?: CachedArticle[];
    ok?: boolean;
    error?: string;
}
export interface ArticleCacheOptions {
    file?: string;
    logger?: {
        warn?: (message: string) => void;
    };
}
export interface ArticleCache {
    get(url: string): CachedFeedArticles | null;
    remember(url: string, payload: RememberFeedInput): CachedFeedArticles;
    forget(url: string): void;
    flush(): Promise<void>;
    debugState(): {
        version: number;
        feeds: number;
        file: string;
    };
}
/** 解析 DSH 主目录（支持 DSH_HOME 与 ~ 前缀）。 */
export declare function rssDataRoot(home?: string): string;
/** 缓存文件位置。 */
export declare function cacheFilePath(): string;
/**
 * 创建一个进程内缓存对象。构造时同步读取磁盘，之后所有读取都是同步的；
 * 写入排队串行执行，失败只影响持久化，不影响本次刷新结果。
 */
export declare function createArticleCache(options?: ArticleCacheOptions): ArticleCache;
