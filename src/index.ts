import { registerUpdates } from '@stardustlc/dsh-updates'
/**
 * dsh-rss —— RSS/Atom 订阅工具插件（node 半身，配置走 cordis.patch.yml）。
 *
 * 插件导出 apply(ctx, config)：把九个面向模型的 RSS 工具注册进宿主进程的工具注册表，
 * 并把订阅列表接入 settings 命名空间（dsh-rss.feedsYaml）。
 *
 * @module dsh-rss
 */

import { resolveConfig, type RssConfig } from './config.js'
import { RSS_SETTINGS_NAMESPACE, RssSettingsSchema, liveConfig } from './settings.js'
import { buildRssTools, type RssSettingsScope, type RssToolDefinition } from './tools.js'
import { installLegacySettingsImport } from './legacy-settings.js'
import { createRssSettingsBackend, installRssSettingsWeb } from './web.js'
import { createArticleCache } from './cache.js'
import { approvalPolicy, approvalProblem, type ApprovalContext } from './approval.js'

/** cordis 服务注入：apply 里要用 ctx.settings 与 ctx.tools，必须显式声明，否则宿主会抛 cannot get property without inject。 */
export const name = 'rss'
export const inject = ['settings', 'tools']

type RssPreToolDecision =
  | { kind: 'allow' }
  | { kind: 'deny'; reason: string }
  | { kind: 'ask'; reason?: string }

interface RssPendingToolExecution {
  readonly name: string
  readonly arguments: unknown
}

type RssPreExecuteListener = (
  exec: RssPendingToolExecution,
  next: () => Promise<RssPreToolDecision>,
) => Promise<RssPreToolDecision>

/** 插件所需的最小 ctx 面（社区插件不依赖宿主内部类型）。 */
export interface RssPluginContext extends ApprovalContext {
  settings: {
    readonly writable?: boolean
    register?(ns: string, schema: unknown, options?: { base?: Record<string, unknown>; applies?: string }): RssSettingsScope
    update?(ns: string, patch: Record<string, unknown>): Promise<void>
  }
  fiber?: { entry?: { options: { id: string } } }
  inject?: Function
  effect?(fn: () => (() => unknown) | void): unknown
  tools: { register(definition: RssToolDefinition): () => void }
  on(event: 'tools/pre-execute', listener: RssPreExecuteListener): () => void
  on(event: 'dispose', listener: () => void): () => void
}

/**
 * 插件入口：严格解析配置、注册 settings 命名空间、九个 RSS 工具与 OPML 写入审批门。
 * @param ctx - 宿主上下文（至少含 settings.register 与 tools.register）。
 * @param config - 插件配置（可缺省）。
 */
export function apply(ctx: RssPluginContext, config?: RssConfig | null): void {
  registerUpdates(ctx, { name: "dsh-rss" })

  config = liveConfig(config ?? {})
  const cfg = resolveConfig(config)
  installLegacySettingsImport(ctx, config, RSS_SETTINGS_NAMESPACE, 'rss', ['feedsYaml', 'cursorsJson'])

  const settingsScope: RssSettingsScope = typeof ctx.settings.register === 'function' ? ctx.settings.register(RSS_SETTINGS_NAMESPACE, RssSettingsSchema, {
    base: { feedsYaml: cfg.feedsYaml },
    applies: 'live',
  }) : {
    get: () => ({ feedsYaml: config?.feedsYaml ?? '', cursorsJson: config?.cursorsJson ?? '' }),
    update: async patch => {
      if (!ctx.settings.update) throw new Error('当前宿主不支持保存 RSS 配置')
      await ctx.settings.update(ctx.fiber?.entry?.options.id ?? 'rss', patch)
    },
  }

  const disposers: Array<() => void> = []
  const articleCache = createArticleCache()
  installRssSettingsWeb(ctx, createRssSettingsBackend(cfg, settingsScope, { writable: () => ctx.settings.writable !== false, cache: articleCache }))
  for (const definition of buildRssTools(cfg, settingsScope)) {
    disposers.push(ctx.tools.register(definition))
  }

  if (cfg.opmlWriteApproval && typeof ctx.on === 'function') {
    const offPre = ctx.on('tools/pre-execute', async (exec, next) => {
      if (exec.name !== 'rss_opml_export') return next()
      const args = typeof exec.arguments === 'object' && exec.arguments !== null
        ? exec.arguments as Record<string, unknown>
        : {}
      const path = typeof args.path === 'string' ? args.path.trim() : ''
      if (path === '') return next()
      const downstream = await next()
      if (downstream.kind === 'deny') return downstream
      const problem = approvalProblem(approvalPolicy(ctx, exec), 'opmlWriteApproval')
      if (problem) return { kind: 'deny', reason: problem }
      const safeLabel = path.replace(/[\r\n]/g, ' ').slice(0, 200)
      return { kind: 'ask', reason: '将 RSS 订阅列表导出并写入当前会话工作区文件：' + safeLabel }
    })
    if (typeof offPre === 'function') disposers.push(offPre)
  }
  const cleanup = () => {
    for (const dispose of disposers.splice(0)) dispose()
  }
  if (typeof ctx.effect === 'function') ctx.effect(() => cleanup)
  if (typeof ctx.on === 'function') ctx.on('dispose', cleanup)
}

export * from './config.js'
export * from './feeds.js'
export * from './opml.js'
export * from './parser.js'
export * from './proxy-fetch.js'
export * from './settings.js'
export * from './tools.js'
export * from './web.js'
