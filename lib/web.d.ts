/** Authenticated, local settings route; no separate copy of subscription data. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { RssSettingsScope } from './tools.js';
import type { ResolvedRssConfig } from './config.js';
import { type FetchLike, type DnsLookupLike } from './network.js';
import { type ArticleCache } from './cache.js';
export declare const RSS_SETTINGS_ROUTE = "/_dsh/dsh-rss/subscriptions";
export declare const RSS_API_ROUTE = "/api/dsh-rss/subscriptions";
export declare function createRssSettingsBackend(config: ResolvedRssConfig, scope: RssSettingsScope, options?: {
    writable?: () => boolean;
    fetchImpl?: FetchLike;
    lookupImpl?: DnsLookupLike;
    cache?: ArticleCache;
}): {
    snapshot: () => {
        revision: string;
        writable: boolean;
        feeds: {
            id: string;
            check: import("./subscriptions.js").FeedCheck | null;
            articles: {
                checkedAt: string;
                entryCount: number;
                entries: import("./cache.js").CachedArticle[];
            } | null;
            url: string;
            name: string;
            category: string;
        }[];
    };
    /** Called only by a registered, host-authenticated connection fetch route. */
    fetch(request: Request): Promise<Response>;
    handle(req: IncomingMessage, res: ServerResponse, transport?: symbol): Promise<void>;
};
export declare function installRssSettingsWeb(ctx: {
    inject?: Function;
}, backend: ReturnType<typeof createRssSettingsBackend>): void;
