/**
 * Real-service harness for the `dsh-lifecycle-hooks` integration seam.
 *
 * Real Cordis Context, real agent loop, real tools, and a scripted mock LLM
 * adapter. Nothing in the plugin's own seams is mocked; assertions read the
 * messages the model actually received, whether a tool really ran, and the
 * plugin records the Session retained.
 *
 * Native Windows has no real bash stack here (dsh mounts `tool-pwsh` instead
 * and this repo mounts no pwsh stack yet), so a block that needs a real shell
 * uses `describeBash` and is skipped there instead of failing on a missing tool.
 */

import type { Agent, AgentHandle } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LocalBashExecutor } from '@deepseek-ai/dsh-bash-local'
import type { Context } from '@deepseek-ai/cordis'
import { Context as CordisContext } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import * as BashEnvPlugin from '@deepseek-ai/dsh-shell-env'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolBash from '@deepseek-ai/dsh-tool-bash'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import { describe, vi } from 'vitest'
import * as DshLifecycleHooks from '../../src/index.ts'
import { MockAdapter } from './mock-adapter.ts'
import { dshHomeOf } from './project.ts'

/** One mounted host context and the adapters/agents created in it. */
export interface HooksHarness {
  readonly ctx: Context
  /** `$DSH_HOME` the plugin resolves user-level hooks against. */
  readonly dshHome: string
  /** Every warning the context logged, in order. */
  readonly warnings: string[]
  /**
   * The subset of {@link HooksHarness.warnings} this plugin logged. Host
   * stacks warn about their own environment (process containment, for one), so
   * an assertion about plugin noise reads this list.
   */
  readonly pluginWarnings: string[]
  /**
   * Every line this plugin logged at info level, in order. A module handler's
   * `log` helper writes here, under the plugin's name prefix.
   */
  readonly pluginLogs: string[]
  /** Register one mock model route and return its adapter. */
  registerAdapter(route: string, script: ConstructorParameters<typeof MockAdapter>[0]): MockAdapter
  /**
   * Every approval the host asked the composed answerers, in order. Empty when
   * the test mounted no approval service or no answerer was registered.
   */
  readonly approvalRequests: ApprovalRequest[]
  /**
   * Register a test answerer that grants (or refuses) every approval request.
   * Without one, a mounted service answers `'unavailable'` (fail closed).
   * @param outcome - the outcome every request settles to.
   */
  answerApprovals(outcome: ApprovalOutcome): void
  /** Create a production Agent on one registered route. */
  createAgent(route: string, cwd?: string, meta?: AgentSessionMeta): Promise<Agent>
  /**
   * Dispose the AgentLoop fiber, which disposes every live Agent (and emits
   * `agent/disposed`) while the hooks plugin stays mounted.
   */
  disposeAgents(): Promise<void>
}

/** Fresh-session lineage a test may put on an Agent's Session header. */
export interface AgentSessionMeta {
  /** Durable parent lineage, for a Session standing in for a delegated child. */
  readonly parentSession?: SessionId
  /** Product classification of a delegated child. */
  readonly origin?: 'subagent'
  /** Delegation depth persisted on the child's header. */
  readonly delegationDepth?: number
}

/** Optional real-service stacks a test wants mounted next to the plugin. */
export interface HooksHarnessOptions {
  /**
   * Mount the real bash tool stack (jobs, subprocess, shell env, executor, tool).
   * POSIX only: native Windows has no bash tool, so a block that needs this
   * stack uses {@link describeBash} and never reaches this option there.
   */
  readonly bash?: boolean
  /**
   * Mount the real approval service (`ctx.approval`), so a `tool.pre` `ask`
   * reaches the host's own approval flow and an approval produces the durable
   * `approval/asked` event. Omitted leaves the service unmounted: the
   * deployment has no approval channel at all.
   */
  readonly approval?: boolean
  /**
   * Directory to use as the user's `$DSH_HOME`; defaults to `<root>/.dsh-home`.
   * Every harness stubs the env so a test never reads the developer's real home.
   */
  readonly dshHome?: string
}

/**
 * Whether this machine can mount the real bash tool stack.
 *
 * Native Windows has no `tool-bash`: dsh mounts `tool-pwsh` there instead, and
 * this repo's harness does not mount a pwsh stack yet. A block that drives a
 * real shell — a `bash` tool call, a `command` hook, or a module `exec` — must
 * use {@link describeBash}, so it is reported as skipped with a stated reason
 * instead of failing on a missing tool. Pure-text behaviour (matching, payload
 * shape, the hooks format) keeps plain `describe` and runs on every platform.
 */
export const hasBashStack = process.platform !== 'win32'

/**
 * `describe` for one block that needs the real bash tool stack.
 *
 * The whole block is skipped off POSIX (see {@link hasBashStack}). The skip is
 * deliberate and visible in the runner's skipped count: a missing shell must
 * never turn into a silent pass.
 */
export function describeBash(name: string, body: () => void): void {
  describe.skipIf(!hasBashStack)(name, body)
}

/**
 * Mount the real loop, filesystem tools, the hooks plugin, and an AgentLoop.
 * @param root - project root the mounted filesystem starts in.
 * @param config - row config overrides; every omitted field takes its schema default.
 * @param options - optional extra real-service stacks.
 * @returns the harness.
 */
export async function createHooksHarness(
  root: string,
  config: Partial<DshLifecycleHooks.Config> = {},
  options: HooksHarnessOptions = {},
): Promise<HooksHarness> {
  const ctx = new CordisContext()
  // Discovery reads `DSH_HOME` on every resolve, so a stub here keeps the
  // developer's real `~/.dsh/hooks.json` out of every test.
  const dshHome = options.dshHome ?? dshHomeOf(root)
  vi.stubEnv('DSH_HOME', dshHome)
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  // One mount for both tickets' approval needs: the schema defaults `policy`
  // to `ask`, and naming it keeps the interactive policy explicit.
  if (options.approval === true) await ctx.plugin(ApprovalService, { policy: 'ask' })
  await ctx.plugin(ToolFs)
  if (options.bash === true) {
    // A block that got here without skipping has a real bug: there is no bash
    // tool to call on this platform, so a mounted-but-missing stack would fail
    // later with a confusing tool-lookup error. Fail here with the fix instead.
    if (!hasBashStack) {
      throw new Error('the real bash tool stack is not available on this platform; gate the block with describeBash')
    }
    await ctx.plugin(LocalJobRegistry)
    await ctx.plugin(ToolJobs)
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(BashEnvPlugin, {})
    await ctx.plugin(LocalBashExecutor, { timeoutMs: 20_000 })
    await ctx.plugin(ToolBash)
  }
  // The Loader/schema supplies every default, so the harness only passes overrides.
  await ctx.plugin(DshLifecycleHooks, config as DshLifecycleHooks.Config)
  await ctx.plugin(AgentLoop, {})
  const warnings: string[] = []
  const pluginWarnings: string[] = []
  vi.spyOn(ctx.logger, 'warn').mockImplementation((...args: unknown[]) => {
    const message = args.map(value => String(value)).join(' ')
    warnings.push(message)
    if (message.startsWith(`${DshLifecycleHooks.name}:`)) pluginWarnings.push(message)
  })
  const pluginLogs: string[] = []
  vi.spyOn(ctx.logger, 'info').mockImplementation((...args: unknown[]) => {
    const message = args.map(value => String(value)).join(' ')
    if (message.startsWith(`${DshLifecycleHooks.name}:`)) pluginLogs.push(message)
  })
  let sessions = 0
  const agentHandles: AgentHandle[] = []
  const approvalRequests: ApprovalRequest[] = []
  return {
    ctx,
    dshHome,
    warnings,
    pluginWarnings,
    approvalRequests,
    pluginLogs,
    answerApprovals(outcome) {
      ctx.on('approval/request', (request) => {
        approvalRequests.push(request)
        return Promise.resolve(outcome)
      })
    },
    registerAdapter(route, script) {
      const adapter = new MockAdapter(script)
      ctx.llm.registerAdapter([route], adapter)
      return adapter
    },
    async createAgent(route, cwd = root, meta = {}) {
      sessions += 1
      // The loop's `create` types its meta as `Pick<SessionHeader, 'cwd'>`; a
      // variable carrying the extra lineage fields is assignable and reaches
      // the Session store's prepare(), which folds them into the header.
      const sessionMeta = { cwd, ...meta }
      const handle = await ctx.agents.create({
        sessionId: SessionId(`dsh-lifecycle-hooks-${String(sessions)}`),
        agentOptions: { provider: route, model: 'mock' },
        meta: sessionMeta,
      })
      agentHandles.push(handle)
      return handle.agent
    },
    async disposeAgents() {
      for (const handle of agentHandles.splice(0)) await handle.dispose()
    },
  }
}

/** Flatten every text block of every message in one model request. */
export function requestText(request: GenerateOptions): string {
  return request.messages
    .map(message => message.content.map(block => block.type === 'text' ? block.text : '').join(''))
    .join('\n')
}

/**
 * Messages this plugin injected, matched by the source kind it declares.
 * DSH 0.4+ adds its own `<system-reminder>` runtime-context message, so text
 * matching alone cannot tell whether this plugin spoke.
 */
export function pluginReminderMessages(request: GenerateOptions) {
  return request.messages.filter(message => message.source?.kind === 'dsh-lifecycle-hooks')
}

/** Flatten the text blocks of the messages this plugin injected. */
export function pluginReminderText(request: GenerateOptions): string {
  return pluginReminderMessages(request)
    .flatMap(message => message.content)
    .map(block => block.type === 'text' ? block.text : '')
    .join('\n')
}

/**
 * A response that issues several tool calls in one step.
 * @param calls - calls to issue, in order.
 * @returns model stream chunks.
 */
export function toolCallBatch(calls: readonly { id: string; name: string; arguments: object }[]): StreamChunk[] {
  const chunks: StreamChunk[] = []
  calls.forEach((call, index) => {
    chunks.push(
      { type: 'block-start', index, blockType: 'tool-call' },
      {
        type: 'block-end',
        index,
        block: {
          type: 'tool-call',
          id: ToolCallId(call.id),
          name: call.name,
          arguments: JSON.stringify(call.arguments),
        },
      },
    )
  })
  chunks.push(
    { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  )
  return chunks
}

export { MockAdapter, textResponse, toolCallResponse } from './mock-adapter.ts'
