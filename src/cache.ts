/**
 * dsh-rss 本地文章缓存：把每次成功刷新得到的最近 5 篇文章写到
 * `$DSH_HOME/data/dsh-rss/articles.json`，工作台在没有刷新时直接读取。
 *
 * 写入是排队且原子的（临时文件 + rename），读入在插件启动时同步完成，
 * 因此设置面板的 snapshot 仍然可以是同步函数。
 *
 * @module dsh-rss/cache
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { articleLink } from './feeds.js'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

const CACHE_VERSION = 1
export const ENTRY_LIMIT = 5
const MAX_FEEDS = 400

export interface CachedArticle {
  title: string
  link: string
  pubDate: string
  summary?: string
  author?: string
}

export interface CachedFeedArticles {
  checkedAt: string
  entryCount: number
  name?: string
  entries: CachedArticle[]
  ok?: false
  error?: string
}

export interface RememberFeedInput {
  url?: string
  name?: string
  checkedAt?: string
  entryCount?: number
  entries?: CachedArticle[]
  ok?: boolean
  error?: string
}

export interface ArticleCacheOptions {
  file?: string
  logger?: { warn?: (message: string) => void }
}

export interface ArticleCache {
  get(url: string): CachedFeedArticles | null
  remember(url: string, payload: RememberFeedInput): CachedFeedArticles
  forget(url: string): void
  flush(): Promise<void>
  debugState(): { version: number; feeds: number; file: string }
}

interface CacheRecord extends CachedFeedArticles {
  url: string
}

interface CacheState {
  version: number
  feeds: Record<string, CacheRecord>
}

/** 解析 DSH 主目录（支持 DSH_HOME 与 ~ 前缀）。 */
export function rssDataRoot(home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')): string {
  let base = home
  if (base === '~') base = homedir()
  else if (base.startsWith('~/') || base.startsWith('~\\')) base = join(homedir(), base.slice(2))
  return resolve(base, 'data', 'dsh-rss')
}

/** 缓存文件位置。 */
export function cacheFilePath(): string {
  return join(rssDataRoot(), 'articles.json')
}

function normalizeUrl(url: string | undefined | null): string {
  return articleLink(String(url ?? '').trim())
}

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

/** 只保留渲染最近 5 篇所需的字段，避免把整份订阅源塞进磁盘。 */
function cleanEntry(entry: CachedArticle | undefined): CachedArticle {
  const record: CachedArticle = {
    title: clip(entry?.title, 400),
    link: articleLink(clip(entry?.link, 4096)),
    pubDate: clip(entry?.pubDate, 64),
  }
  const summary = clip(entry?.summary, 500)
  if (summary !== '') record.summary = summary
  const author = clip(entry?.author, 200)
  if (author !== '') record.author = author
  return record
}

function cleanRecord(url: string | undefined, payload: RememberFeedInput | undefined): CacheRecord {
  const entries = Array.isArray(payload?.entries)
    ? payload.entries.slice(0, ENTRY_LIMIT).map(cleanEntry).filter(entry => entry.title !== '' || entry.link !== '')
    : []
  const record: CacheRecord = {
    url: normalizeUrl(payload?.url ?? url),
    name: clip(payload?.name, 200),
    checkedAt: clip(payload?.checkedAt, 64) || new Date().toISOString(),
    entryCount: Number.isInteger(payload?.entryCount) ? Number(payload?.entryCount) : entries.length,
    entries,
  }
  if (payload?.ok === false) record.ok = false
  const error = clip(payload?.error, 300)
  if (error !== '') record.error = error
  return record
}

function readState(file: string): CacheState {
  const state: CacheState = { version: CACHE_VERSION, feeds: {} }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // 缓存损坏或尚未生成时从空状态开始；订阅本身仍保存在 settings 里。
    return state
  }
  if (!parsed || typeof parsed !== 'object') return state
  const feeds = (parsed as { feeds?: unknown }).feeds
  if (!feeds || typeof feeds !== 'object' || Array.isArray(feeds)) return state
  for (const [key, value] of Object.entries(feeds as Record<string, unknown>)) {
    const record = value as Partial<CacheRecord> | null
    if (!record || typeof record !== 'object' || !Array.isArray(record.entries)) continue
    const cleaned = cleanRecord(record.url ?? key, record)
    if (cleaned.url === '') continue
    state.feeds[cleaned.url] = cleaned
  }
  return state
}

function publicRecord(record: CacheRecord): CachedFeedArticles {
  return {
    checkedAt: record.checkedAt,
    entryCount: record.entryCount,
    name: record.name,
    entries: record.entries.map(entry => ({ ...entry })),
    ...(record.ok === false ? { ok: false as const } : {}),
    ...(record.error ? { error: record.error } : {}),
  }
}

/**
 * 创建一个进程内缓存对象。构造时同步读取磁盘，之后所有读取都是同步的；
 * 写入排队串行执行，失败只影响持久化，不影响本次刷新结果。
 */
export function createArticleCache(options: ArticleCacheOptions = {}): ArticleCache {
  const file = options.file ?? cacheFilePath()
  const logger = options.logger
  const state = readState(file)
  prune()
  let queue: Promise<void> = Promise.resolve()
  let dirty = false

  function prune(): void {
    const entries = Object.entries(state.feeds)
    if (entries.length <= MAX_FEEDS) return
    entries.sort((a, b) => String(a[1].checkedAt).localeCompare(String(b[1].checkedAt)))
    for (const [key] of entries.slice(0, entries.length - MAX_FEEDS)) delete state.feeds[key]
  }

  function writeFile(): void {
    if (!dirty) return
    dirty = false
    const body = JSON.stringify({ version: CACHE_VERSION, updatedAt: new Date().toISOString(), feeds: state.feeds })
    try {
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      const temp = file + '.' + randomUUID() + '.tmp'
      try {
        writeFileSync(temp, body, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
        renameSync(temp, file)
      } finally {
        try { unlinkSync(temp) } catch { /* temporary file was already renamed */ }
      }
    } catch (error) {
      logger?.warn?.('dsh-rss: 无法写入本地文章缓存 ' + file + '：' + (error instanceof Error ? error.message : String(error)))
    }
  }

  function scheduleWrite(): Promise<void> {
    dirty = true
    queue = queue.then(writeFile, writeFile).catch(() => {})
    return queue
  }

  return {
    /** 读取某个订阅的缓存（同步），未缓存的 URL 返回 null。 */
    get(url: string): CachedFeedArticles | null {
      const record = state.feeds[normalizeUrl(url)]
      return record ? publicRecord(record) : null
    },
    /** 记录最近一次成功刷新的最近 5 篇文章。 */
    remember(url: string, payload: RememberFeedInput): CachedFeedArticles {
      const record = cleanRecord(url, payload)
      if (record.url === '') throw new Error('本地缓存需要有效的订阅源地址。')
      state.feeds[record.url] = record
      prune()
      scheduleWrite()
      return publicRecord(record)
    },
    /** 订阅被移除后清理对应缓存。 */
    forget(url: string): void {
      const key = normalizeUrl(url)
      if (!state.feeds[key]) return
      delete state.feeds[key]
      scheduleWrite()
    },
    /** 等待已排队的磁盘写入完成（测试与关停时使用）。 */
    flush(): Promise<void> {
      return queue
    },
    /** 调试/自检用快照。 */
    debugState(): { version: number; feeds: number; file: string } {
      return { version: state.version, feeds: Object.keys(state.feeds).length, file }
    },
  }
}
