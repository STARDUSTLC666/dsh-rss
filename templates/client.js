// Editable browser entry. Build with node scripts/build-client.mjs.
window.__ModuleLoader__.load({ id: 'dsh-rss', factory: require => {
        const React = require('react');
        const W = createWorkbenchUI(React, require);
        const { useState, useEffect, useRef, useId } = React;
        const h = React.createElement;
        const ROUTE = 'api/dsh-rss/subscriptions';
        let language = 'zh';
        const listeners = new Set();
        const words = {
            title: ['RSS 订阅', 'RSS subscriptions'], intro: ['在这里管理订阅，也可以在对话里让 AI 读取和搜索文章。', 'Manage feeds here, then ask AI to read or search articles in a conversation.'],
            previewArticles: ['刷新并预览', 'Refresh and preview'],
            recentArticles: ['最近 5 篇文章', 'Latest 5 articles'], noRecentArticles: ['订阅格式有效，但此时没有文章。有些来源只在发布日提供条目。', 'The feed is valid but currently empty. Some sources only include entries on publication days.'], noTitle: ['无标题', 'Untitled'],
            customCategory: ['可选现有分类，也可填写自定义分类。已有分类原样保留。', 'Choose an existing category or type your own. Existing categories are preserved.'],
            add: ['添加订阅', 'Add feed'], import: ['导入 OPML', 'Import OPML'], export: ['导出 OPML', 'Export OPML'], refresh: ['刷新全部订阅', 'Refresh all feeds'],
            search: ['搜索名称或地址', 'Search name or URL'], category: ['分类', 'Category'], all: ['全部分类', 'All categories'], uncategorized: ['未分类', 'Uncategorized'],
            name: ['显示名称', 'Display name'], nameHint: ['留空时使用订阅源的标题', 'Leave blank to use the feed title'], url: ['订阅源地址', 'Feed URL'], categoryHint: ['例如：科技、阅读', 'For example: Tech, Reading'],
            save: ['保存订阅', 'Save feed'], saving: ['正在处理…', 'Working…'], cancel: ['取消', 'Cancel'], close: ['关闭', 'Close'], edit: ['编辑', 'Edit'], remove: ['移除', 'Remove'], check: ['检查可用性', 'Check feed'],
            empty: ['还没有订阅', 'No subscriptions yet'], emptyHint: ['输入 RSS/Atom 地址或导入 OPML，建立你的订阅列表。', 'Add an RSS/Atom URL or import OPML to build your feed list.'], noMatch: ['没有匹配项，试试清空筛选。', 'No matches. Try clearing the filters.'], clear: ['清空筛选', 'Clear filters'],
            readonly: ['当前配置为只读。你可以查看、检查和导出订阅。', 'These settings are read-only. You can view, check and export feeds.'],
            pending: ['尚未刷新', 'Not refreshed yet'], entries: ['篇文章', 'articles'], checked: ['检查通过', 'Check passed'], failed: ['检查失败', 'Check failed'],
            statusHint: ['刷新结果会保存在本地，重启 DSH 后仍可查看最近 5 篇文章。', 'Refresh results are cached locally; the latest 5 articles remain after a DSH restart.'],
            deleteTitle: ['移除这个订阅？', 'Remove this feed?'], deleteHint: ['只移除订阅，不会删除原网站的文章。', 'This removes the subscription; the original articles remain on the website.'],
            opml: ['OPML 文本', 'OPML text'], file: ['选择 OPML 文件', 'Choose OPML file'], importHint: ['选择文件或粘贴内容，先预览，再确认导入。最多 1 MiB。', 'Choose a file or paste its content, preview, then confirm. Maximum 1 MiB.'],
            update: ['用导入文件的名称和分类更新重复订阅', 'Update duplicate names and categories from this file'], preserve: ['默认保留现有订阅的名称和分类。', 'Existing names and categories are preserved by default.'],
            preview: ['预览导入', 'Preview import'], confirm: ['确认导入', 'Confirm import'], new: ['新增', 'New'], duplicates: ['重复', 'Duplicates'], invalid: ['跳过无效项', 'Invalid items skipped'], previewEmpty: ['文件中没有可导入的订阅。请确认 outline 包含 xmlUrl。', 'No importable feeds. Check that outlines contain xmlUrl.'],
            keep: ['保留', 'Keep'], change: ['更新为', 'Change to'],
            previewLimit: ['预览最多显示前 20 项，确认会处理全部有效项。', 'Preview shows up to 20 items. Confirmation processes all valid items.'], saved: ['订阅已保存', 'Feed saved'], removed: ['订阅已移除', 'Feed removed'], imported: ['导入完成', 'Import complete'], downloaded: ['已下载 OPML 文件', 'OPML downloaded'],
            loading: ['正在读取订阅…', 'Loading subscriptions…'], retry: ['重新读取', 'Retry'], loadError: ['无法读取订阅。请确认 DSH 仍在运行，然后重试。', 'Cannot load feeds. Check that DSH is running, then retry.'],
            conflict: ['订阅列表已变化，请刷新列表，再保存或重新预览。输入已保留。', 'The list has changed. Refresh it, then save or preview again. Your input is preserved.'], duplicate: ['这个地址已经订阅，请编辑现有订阅。', 'This URL is already subscribed. Edit the existing feed.'],
            bodyLarge: ['文件超过 1 MiB，请拆分后导入。', 'File exceeds 1 MiB. Split it before importing.'], session: ['DSH 会话已失效，请重新打开 DSH 页面。', 'The DSH session has expired. Reopen the DSH page.'], fileError: ['无法读取文件，请重新选择或粘贴 OPML 文本。', 'Cannot read this file. Choose it again or paste OPML text.'],
        };
        const t = key => (words[key] || [key, key])[language === 'en' ? 1 : 0];
        function feedError(message, code) {
            if (language !== 'en' || !/[\u3400-\u9fff]/.test(message || ''))
                return message;
            if (['conflict', 'duplicate', 'readonly', 'bodyLarge', 'session'].includes(code))
                return t(code);
            if (/HTTP/.test(message))
                return 'Feed request failed. Check the URL, connection and proxy settings, then retry.';
            if (/YAML|feedsYaml/.test(message))
                return 'The feed configuration is invalid. Fix the feedsYaml list in settings before retrying.';
            if (/OPML|outline|xmlUrl/.test(message))
                return 'The OPML content is invalid. Export it again with xmlUrl attributes on feed outlines.';
            if (/地址|URL|url|http|https|协议/.test(message))
                return 'Enter a valid HTTP or HTTPS feed URL. Local and private-network addresses are not allowed.';
            if (/写入|只读/.test(message))
                return 'Could not save the feed configuration. Check write access and reload the list before retrying; your input is preserved.';
            if (/未找到|找不到|没有找到/.test(message))
                return 'No matching feed was found. Refresh the subscription list.';
            return 'The feed could not be read. Check the URL, network and proxy settings, then retry.';
        }
        async function request(action, args, signal) {
            const response = await fetch(new URL(ROUTE, document.baseURI), action ? {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-DSH-RSS': '1' }, body: JSON.stringify({ action, ...args }), signal,
            } : { credentials: 'same-origin', headers: { 'X-DSH-RSS': '1' }, signal });
            let value;
            try {
                value = await response.json();
            }
            catch {
                throw new Error(response.status === 401 ? t('session') : t('loadError'));
            }
            if (!response.ok) {
                const error = new Error(['conflict', 'duplicate', 'readonly'].includes(value.code) ? t(value.code) : feedError(value.error, value.code) || t('loadError'));
                error.snapshot = value.snapshot;
                throw error;
            }
            return value;
        }
        function Panel({ workbench = false } = {}) {
            const [activeTab, setActiveTab] = useState('feeds');
            const [feedsViewMode, setFeedsViewModeState] = useState(() => {
                try {
                    const saved = typeof window !== 'undefined' ? window.localStorage?.getItem('dsh-rss:feeds-view-mode') : null;
                    return saved === 'list' ? 'list' : 'zine';
                } catch {
                    return 'zine';
                }
            });
            function setFeedsViewMode(next) {
                const mode = next === 'list' ? 'list' : 'zine';
                setFeedsViewModeState(mode);
                try {
                    if (typeof window !== 'undefined') window.localStorage?.setItem('dsh-rss:feeds-view-mode', mode);
                } catch { }
            }
            function exportFeeds() {
                return run('export', {}, value => {
                    const url = URL.createObjectURL(new Blob([value.opml], { type: 'text/x-opml;charset=utf-8' }));
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = 'rss-subscriptions.opml';
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 10000);
                    setNotice(t('downloaded'));
                });
            }
            const [, setLanguage] = useState(language);
            const [state, setState] = useState(null), [loading, setLoading] = useState(true), [busy, setBusy] = useState('');
            const [error, setError] = useState(''), [notice, setNotice] = useState(''), [query, setQuery] = useState(''), [category, setCategory] = useState('*');
            const [modal, setModal] = useState(null), [draft, setDraft] = useState({ url: '', name: '', category: '' });
            const [opml, setOpml] = useState(''), [updateExisting, setUpdateExisting] = useState(false), [preview, setPreview] = useState(null);
            const [reading, setReading] = useState(null);
            const [previews, setPreviews] = useState({});
            const categoryListId = typeof useId === 'function' ? useId() : 'rss-cat-list';
            const feedFormId = categoryListId + '-form';
            const rssTabsId = categoryListId + '-tabs';
            const controller = useRef(null), trigger = useRef(null);
            // Update protection: dsh-rss
            __stardustUpdatesGuard(React, "dsh-rss", { dirty: !!opml.trim(), busy: !!busy || !!modal || !!reading });

            useEffect(() => { listeners.add(setLanguage); return () => listeners.delete(setLanguage); }, []);
            useEffect(() => { void run(null); return () => controller.current?.abort(); }, []);
            async function run(action, args = {}, onSuccess) {
                if (controller.current) return;
                const abort = new AbortController();
                controller.current = abort;
                setBusy(action === 'check' && args.id ? args.id : action || 'load');
                setError('');
                setNotice('');
                try {
                    const value = await request(action, args, abort.signal);
                    abort.signal.throwIfAborted();
                    if (value.snapshot) setState(value.snapshot);
                    if (onSuccess) onSuccess(value);
                    return value;
                }
                catch (failure) {
                    if (!abort.signal.aborted) {
                        if (failure.snapshot) setState(failure.snapshot);
                        setError(failure.message || t('loadError'));
                    }
                }
                finally {
                    if (!abort.signal.aborted) {
                        setBusy('');
                        setLoading(false);
                    }
                    controller.current = null;
                }
            }
            function close() {
                if (!modal && activeTab === 'transfer') setActiveTab('feeds');
                setModal(null);
                setError('');
                setPreview(null);
                queueMicrotask(() => trigger.current?.focus?.());
            }
            function open(type, feed, event) {
                trigger.current = event?.currentTarget || null;
                setError('');
                setNotice('');
                setPreview(null);
                if (type === 'feed')
                    setDraft(feed ? { url: feed.url, name: feed.name, category: feed.category } : { url: '', name: '', category: '' });
                if (type === 'import') {
                    setOpml('');
                    setUpdateExisting(false);
                }
                setModal({ type, feed });
            }
            async function chooseFile(event) {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file) return;
                if (file.size > 1024 * 1024) {
                    setError(t('bodyLarge'));
                    return;
                }
                try {
                    setOpml(await file.text());
                    setPreview(null);
                    setError('');
                }
                catch {
                    setError(t('fileError'));
                }
            }
            const fieldIcon = { url: 'link', name: 'edit', category: 'folder' };
            const field = (key, hint) => h('label', { key, htmlFor: feedFormId + '-' + key, className: 'rss-dialog-field' },
                h('span', null, t(key)),
                h(W.Input, {
                    id: feedFormId + '-' + key,
                    name: key,
                    icon: fieldIcon[key] || 'file',
                    type: key === 'url' ? 'url' : 'text',
                    value: draft[key],
                    placeholder: hint,
                    required: key === 'url',
                    disabled: !!busy,
                    list: key === 'category' ? categoryListId : undefined,
                    autoFocus: key === 'url',
                    onChange: event => setDraft({ ...draft, [key]: event.target.value }),
                }));

            const feeds = state?.feeds || [], writable = state?.writable === true;
            const categories = [...new Set(feeds.map(feed => feed.category))].sort();
            const articlesOf = feed => (feed && (previews[feed.id] || feed.articles)) || null;
            function openArticle(feed, entry) {
                if (!entry || !entry.link) return;
                setReading({ feed, entry });
            }
            function refreshAll() {
                return run('refreshAll', {}, value => {
                    setPreviews({});
                    const summary = value.refresh || { total: 0, ok: 0, failed: 0 };
                    setNotice(rssText('已刷新 ' + summary.ok + '/' + summary.total + ' 个订阅' + (summary.failed ? '，' + summary.failed + ' 个失败' : '') + '。', 'Refreshed ' + summary.ok + '/' + summary.total + ' feeds' + (summary.failed ? '; ' + summary.failed + ' failed' : '') + '.'));
                });
            }
            const filtered = feeds.filter(feed =>
                (category === '*' || feed.category === category) &&
                (feed.name + ' ' + feed.url).toLowerCase().includes(query.trim().toLowerCase()));

            const rssTourSteps = [
                {
                    id: 'zine-strip',
                    selector: '[data-tour="rss-category-filter"]',
                    fallback: '#' + rssTabsId + '-tab-feeds',
                    side: 'bottom',
                    title: rssText('画报桌 / 列表切换与分类筛选', 'Editorial Zine / List toggle & filters'),
                    desc: rssText(
                        '默认进入「画报」编辑部桌面，可用顶部分类胶囊与搜索框快速过滤订阅，也可一键切回经典「列表」双栏视图。',
                        'Start in the Editorial Zine spread with category pills and instant search, or switch back to classic List split view anytime.',
                    ),
                },
                {
                    id: 'zine-hero',
                    selector: '[data-tour="rss-zine-hero"]',
                    fallback: '[data-tour="rss-add"]',
                    side: 'bottom',
                    title: rssText('点击画报卡片 · 原地展开阅读', 'Click any editorial card to expand'),
                    desc: rssText(
                        '点击 12 栏非对称画报中的封面头条或精选卡片，即可通过 View Transitions 原地展开居中阅读单，检查近期文章或收拢回画报桌。',
                        'Click the Hero or Feature cards in the 12-column spread to morph smoothly into a centered Editorial Reader Sheet via View Transitions.',
                    ),
                },
                {
                    id: 'ai-briefing',
                    selector: '[data-tour="rss-briefing-cta"]',
                    fallback: '[data-tour="rss-category-filter"], #' + rssTabsId + '-tab-feeds',
                    side: 'bottom',
                    title: rssText('一键复制 AI 每日简报与单源提炼指令', '1-click AI daily & single-feed briefings'),
                    desc: rssText(
                        '点顶部「复制今日简报指令」或卡片内「复制单源提炼指令」，粘贴到对话即可让助手自动抓取最新更新、提炼要点并附原文链接。',
                        'Copy the daily or per-feed prompt into chat so AI fetches updates across your feeds and summarizes key takeaways with source links.',
                    ),
                    prompt: rssText(
                        '汇总我订阅源里今天的重点更新，按主题提炼要点并附上原文链接',
                        'Summarize today’s key updates across my RSS feeds by topic with source links',
                    ),
                    promptLabel: rssText('复制：汇总今日重点更新', 'Copy: Summarize today’s updates'),
                },
                {
                    id: 'theme-font',
                    selector: '.dsh-style-switcher',
                    fallback: '[data-dsh-header]',
                    side: 'bottom',
                    title: rssText('13 套工作台风格与 8 套字体搭配', '13 workbench styles & 8 font pairings'),
                    desc: rssText(
                        '右上角可一键切换 13 套明亮风格（原生清透 / 铅字晨报 / 波普孔版 / 宋韵朱砂 / 护眼墨水屏等）与 8 套中英文字体搭配，跨插件实时同步。',
                        'Switch between 13 bright themes (Native, Gazette, Riso Zine, Song Xuan, E-Ink…) and 8 font pairings synced across plugins.',
                    ),
                },
            ];

            return h(W.Page, {
                workbench,
                icon: 'rss',
                lang: language,
                title: t('title'),
                className: 'dshr rss-workbench',
                navigation: h(W.Tabs, {
                    id: rssTabsId,
                    label: rssText('RSS 视图', 'RSS views'),
                    value: activeTab,
                    onChange: setActiveTab,
                    items: [
                        { id: 'feeds', label: rssText('我的订阅', 'My feeds'), count: feeds.length },
                        { id: 'transfer', label: rssText('导入与导出', 'Import and export') },
                    ],
                }),
                tourSteps: rssTourSteps,
                tourStorageKey: 'dsh-rss.tour.v1',
                modalOpen: Boolean(modal) || Boolean(reading),
                onTourCopyPrompt: async text => {
                    const ok = await W.writeClipboardText(text);
                    if (ok) {
                        setNotice(rssText('已复制 AI 简报指令，回到对话粘贴发送即可。', 'AI briefing prompt copied — paste it into chat.'));
                    }
                    return ok;
                },
                actions: h(React.Fragment, null,
                    h(W.Button, { icon: 'plus', variant: 'primary', 'data-tour': 'rss-add', disabled: !writable || !!busy, onClick: event => open('feed', null, event) }, t('add')),
                    h(W.IconButton, { icon: 'refresh', spinning: busy === 'refreshAll', label: t('refresh'), disabled: !!busy, onClick: refreshAll })),
            },
                h('style', { 'data-plugin-css': 'dsh-rss/workbench' }, RSS_WORKBENCH_CSS),
                state && !writable ? h(W.Status, { tone: 'warn' }, t('readonly')) : null,
                !modal ? h(W.Status, { tone: 'error' }, error) : null,
                h(W.Status, { tone: 'success' }, notice),
                h(W.TabPanel, { key: activeTab, id: rssTabsId, activeTab },
                    loading ? h('div', { className: 'rss-skeleton-split dsh-split-pane' },
                        h('div', { className: 'rss-skeleton-list dsh-split-leading', style: { '--dsh-split-size': '380px' } },
                            [0, 1, 2, 3, 4].map(i => h(W.Skeleton, { key: i, variant: 'row' }))),
                        h('div', { className: 'rss-skeleton-detail dsh-split-trailing' },
                            h(W.Skeleton, { variant: 'card', label: t('loading') }),
                            h(W.Skeleton, { variant: 'text', lines: 4 })))
                    : !state ? h(W.Empty, { title: t('loadError'), icon: 'rss', action: h(W.Button, { icon: 'refresh', disabled: !!busy, onClick: () => run(null) }, t('retry')) })
                    : activeTab === 'feeds' ? h(RssFeedBrowser, {
                        feeds,
                        filtered,
                        categories,
                        query,
                        setQuery,
                        category,
                        setCategory,
                        viewMode: feedsViewMode,
                        setViewMode: setFeedsViewMode,
                        writable,
                        busy,
                        run,
                        open,
                        setNotice,
                        onOpenTransfer: () => setActiveTab('transfer'),
                        previews,
                        setPreviews,
                        refreshAll,
                        articlesOf,
                        onOpenArticle: openArticle,
                    })
                    : h('div', { className: 'rss-transfer' },
                        h('div', { className: 'rss-transfer-head' },
                            h('div', null,
                                h('h3', null, rssText('订阅备份与迁移', 'Back up and move subscriptions')),
                                h('p', { className: 'rss-muted' }, t('preserve'))),
                            h(W.Button, { icon: 'download', disabled: !state || !!busy, onClick: exportFeeds }, t('export'))),
                        h('form', {
                            className: 'rss-transfer-card',
                            'data-dsh-card': '',
                            onSubmit: event => {
                                event.preventDefault();
                                void run('preview', { opml, updateExisting }, value => setPreview(value.preview));
                            },
                        },
                            h('p', { className: 'rss-muted' }, t('importHint')),
                            h('label', { className: 'rss-transfer-field', htmlFor: feedFormId + '-opml-file' },
                                h('span', null, t('file')),
                                h('input', { id: feedFormId + '-opml-file', className: 'rss-file-input', type: 'file', accept: '.opml,.xml,text/xml,application/xml,text/x-opml', disabled: !!busy, onChange: chooseFile })),
                            h('label', { className: 'rss-transfer-field', htmlFor: feedFormId + '-opml-text' },
                                h('span', null, t('opml')),
                                h('textarea', { id: feedFormId + '-opml-text', className: 'dsh-wb-textarea', required: true, autoFocus: true, value: opml, disabled: !!busy, onChange: event => { setOpml(event.target.value); setPreview(null); } })),
                            h(W.Checkbox, {
                                label: t('update'),
                                checked: updateExisting,
                                disabled: !!busy,
                                onChange: checked => { setUpdateExisting(checked); setPreview(null); },
                            }),
                            preview ? h('div', { className: 'rss-preview-box', role: 'status' },
                                h('strong', null, `${t('new')} ${preview.addedCount} · ${t('duplicates')} ${preview.existedCount} · ${t('invalid')} ${preview.skippedCount}`),
                                !preview.addedCount && !preview.existedCount ? h('p', null, t('previewEmpty')) : null,
                                h('ul', null,
                                    preview.added.slice(0, 20).map(feed => h('li', { key: feed.url }, t('new'), '：', feed.name || feed.url, ' · ', feed.category || t('uncategorized'))),
                                    (preview.duplicates || []).slice(0, 20).map((item, index) => h('li', { key: 'duplicate-' + index }, t('duplicates'), '：', item.before.name || item.url, ' · ', item.before.category || t('uncategorized'), updateExisting ? ' → ' + (item.after.name || item.url) + ' · ' + (item.after.category || t('uncategorized')) : ' · ' + t('keep'))),
                                    preview.skipped.slice(0, 20).map((item, index) => h('li', { key: index }, item.title, ' · ', item.url, language === 'en' ? ': ' : '：', feedError(item.reason)))),
                                preview.added.length > 20 || preview.skipped.length > 20 || (preview.duplicates || []).length > 20 ? h('p', { className: 'rss-muted' }, t('previewLimit')) : null) : null,
                            h('div', { className: 'dsh-wb-toolbar' },
                                h(W.Button, { type: 'button', icon: 'close', disabled: !!busy, onClick: close }, t('cancel')),
                                h(W.Button, { type: 'submit', icon: 'search', disabled: !!busy || !opml.trim() }, t(busy === 'preview' ? 'saving' : 'preview')),
                                preview ? h(W.Button, {
                                    type: 'button',
                                    variant: 'primary',
                                    icon: 'check',
                                    disabled: !!busy || !(preview.addedCount || (updateExisting && preview.existedCount)),
                                    onClick: () => run('import', { opml, updateExisting, revision: preview.revision, token: preview.token }, value => {
                                        close();
                                        setNotice(`${t('imported')} · ${t('new')} ${value.result.addedCount} · ${t('duplicates')} ${value.result.existedCount} · ${t('invalid')} ${value.result.skippedCount}`);
                                    }),
                                }, t(busy === 'import' ? 'saving' : 'confirm')) : null)))),
                reading ? h(RssReader, { feed: reading.feed, entry: reading.entry, onClose: () => setReading(null) }) : null,
                modal ? h(W.Dialog, {
                    title: modal.type === 'remove' ? t('deleteTitle') : modal.feed ? t('edit') : t('add'),
                    tone: modal.type === 'remove' ? 'warn' : undefined,
                    closeLabel: t('close'),
                    busy: !!busy,
                    onClose: close,
                    footer: modal.type === 'feed' ? h(React.Fragment, null,
                        error ? h(W.Button, { icon: 'refresh', disabled: !!busy, onClick: () => run(null) }, t('refresh')) : null,
                        h(W.Button, { disabled: !!busy, onClick: close }, t('cancel')),
                        h(W.Button, { type: 'submit', form: feedFormId, variant: 'primary', icon: 'check', disabled: !!busy }, t(busy ? 'saving' : 'save')))
                    : h(React.Fragment, null,
                        h(W.Button, { disabled: !!busy, onClick: close }, t('cancel')),
                        h(W.Button, { variant: 'danger', icon: 'trash', disabled: !!busy, onClick: () => run('remove', { id: modal.feed.id, revision: state.revision }, () => { close(); setNotice(t('removed')); }) }, t(busy ? 'saving' : 'remove'))),
                },
                    error ? h(W.Status, { tone: 'error', className: 'rss-dialog-status' }, error) : null,
                    modal.type === 'feed' ? h('form', {
                        id: feedFormId,
                        className: 'rss-dialog-form',
                        onSubmit: event => {
                            event.preventDefault();
                            void run(modal.feed ? 'edit' : 'add', { ...draft, id: modal.feed?.id, revision: state.revision }, () => { close(); setNotice(t('saved')); });
                        },
                    },
                        field('url', 'https://example.com/feed.xml'),
                        field('name', t('nameHint')),
                        field('category', t('categoryHint')),
                        h('datalist', { id: categoryListId }, [...new Set(categories)].filter(Boolean).map(value => h('option', { key: value, value }))),
                        h('p', { className: 'rss-dialog-muted' }, t('customCategory')))
                    : h('div', { className: 'rss-dialog-confirm' },
                        h('strong', null, modal.feed.name || modal.feed.url),
                        h('p', { className: 'rss-dialog-url' }, modal.feed.url),
                        h('p', null, t('deleteHint')))) : null);
        }
        function apply(ctx) {
            W.register(ctx, { id: 'dsh-rss.workbench', label: () => t('title'), icon: 'rss', component: Panel, order: 56 });
            ctx.effect(() => {
                const service = ctx.get ? ctx.get('locale') : ctx.locale;
                const update = () => {
                    language = String(service?.getSnapshot?.().active || 'zh').startsWith('en') ? 'en' : 'zh';
                    for (const notify of listeners) notify(language);
                };
                update();
                return service?.subscribe?.(update) || (() => { });
            }, 'dsh-rss: locale');
            ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'dsh-rss', order: 55, label: () => {
                    let lang = language;
                    try {
                        const service = ctx.get ? ctx.get('locale') : ctx.locale;
                        if (service?.getSnapshot)
                            lang = String(service.getSnapshot().active || '').startsWith('en') ? 'en' : 'zh';
                    }
                    catch { }
                    return words.title[lang === 'en' ? 1 : 0];
                }, inject: () => ({}) }, Panel));
        }
        return { apply, inject: ['slots', 'locale'] };
    } });
