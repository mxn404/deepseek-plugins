/**
 * Real-service harness for the `dsh-path-rules` integration seam.
 *
 * Real Cordis Context, real agent loop, real filesystem tools, and a scripted
 * mock LLM adapter. Nothing in the plugin's own seams is mocked; assertions
 * read the messages the model actually received and the process log.
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  mountAgentLoopTestDependencies,
  mountAgentLoopTestHarness,
  type AgentLoopTestHarness,
} from '@deepseek-ai/dsh-agent-loop-testkit'
import { LocalBashExecutor } from '@deepseek-ai/dsh-bash-local'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as BashEnvPlugin from '@deepseek-ai/dsh-shell-env'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import * as ToolBash from '@deepseek-ai/dsh-tool-bash'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import * as ToolJobs from '@deepseek-ai/dsh-tool-jobs'
import { Context as CordisContext } from '@deepseek-ai/cordis'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { vi } from 'vitest'
import * as DshRules from '../../src/index.ts'
import { MockAdapter } from './mock-adapter.ts'

/** One mounted host context and the adapters/agents created in it. */
export interface RulesHarness {
  readonly ctx: Context
  /** Warnings the plugin emitted, in order. */
  readonly warnings: string[]
  /** Register one mock model route and return its adapter. */
  registerAdapter(route: string, script: ConstructorParameters<typeof MockAdapter>[0]): MockAdapter
  /** Create a production Agent on one registered route. */
  createAgent(route: string, cwd?: string): Promise<Agent>
}

/**
 * Whether this machine can mount the real bash tool stack.
 *
 * Native Windows mounts `tool-pwsh` instead, and this repository has no pwsh
 * stack to mount here yet. A block that drives a real shell must skip itself
 * with this flag (`describe.skipIf(!hasBashStack)`) and state the reason; asking
 * the harness for the bash stack anyway is a bug and throws below.
 */
export const hasBashStack = process.platform !== 'win32'

/** Optional real-service stacks a test wants mounted next to the plugin. */
export interface RulesHarnessOptions {
  /** Mount the real bash tool stack (jobs, subprocess, shell env, executor, tool). POSIX only. */
  readonly bash?: boolean
  /** Mount a test-only `pwsh` tool that reports success without running a shell. */
  readonly pwsh?: boolean
}

/**
 * Mount the real loop, filesystem tools, the rules plugin, and an AgentLoop.
 * @param root - project root the mounted filesystem starts in.
 * @param config - row config overrides; every omitted field takes its schema default.
 * @param options - optional extra real-service stacks.
 * @returns the harness.
 */
export async function createRulesHarness(
  root: string,
  config: Partial<DshRules.Config> = {},
  options: RulesHarnessOptions = {},
): Promise<RulesHarness> {
  const ctx = new CordisContext()
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(ToolFs)
  if (options.bash === true) {
    // A block that reached here without skipping has a real bug: there is no
    // bash tool to call on this platform, so a mounted-but-missing stack would
    // fail later with a confusing tool-lookup error. Fail here with the fix.
    if (!hasBashStack) {
      throw new Error('the real bash tool stack is not available on this platform; gate the block with hasBashStack')
    }
    await ctx.plugin(LocalJobRegistry)
    await ctx.plugin(ToolJobs)
    await ctx.plugin(LocalSubprocessRuntime)
    await ctx.plugin(BashEnvPlugin, {})
    await ctx.plugin(LocalBashExecutor, { timeoutMs: 20_000 })
    await ctx.plugin(ToolBash)
  }
  if (options.pwsh === true) {
    // A test-only stand-in for dsh's Windows `pwsh` tool. The trigger decision
    // is pure text, so the command never has to run.
    ctx.tools.register(defineContentToolFixture({
      name: 'pwsh',
      description: 'Run a PowerShell command (test double).',
      parameters: {
        command: { type: 'string', required: true, description: 'PowerShell command to run.' },
        workdir: { type: 'string', description: 'Directory to run the command in.' },
      },
      async execute() {
        return [{ type: 'text', text: 'pwsh test double: command succeeded' }]
      },
    }))
  }
  // The Loader/schema supplies every default, so the harness only passes overrides.
  await ctx.plugin(DshRules, config as DshRules.Config)
  const loop: AgentLoopTestHarness = await mountAgentLoopTestHarness(ctx)
  const warnings: string[] = []
  vi.spyOn(ctx.logger, 'warn').mockImplementation((...args: unknown[]) => {
    warnings.push(args.map(value => String(value)).join(' '))
  })
  let sessions = 0
  return {
    ctx,
    warnings,
    registerAdapter(route, script) {
      const adapter = new MockAdapter(script)
      ctx.llm.registerAdapter([route], adapter)
      return adapter
    },
    async createAgent(route, cwd = root) {
      sessions += 1
      return loop.create(
        SessionId(`dsh-path-rules-${String(sessions)}`),
        { provider: route, model: 'mock' },
        { cwd },
      )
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
 * Flatten only the messages this plugin injected, matched by the producer
 * source it declares. DSH 0.3+ also adds its own `<system-reminder>` messages
 * (runtime context), so `requestText` cannot answer whether this plugin spoke.
 */
export function rulesText(request: GenerateOptions): string {
  return request.messages
    .filter(message => message.source?.kind === 'dsh-path-rules')
    .map(message => message.content.map(block => block.type === 'text' ? block.text : '').join(''))
    .join('\n')
}

/** Count non-overlapping occurrences of one probe in a request. */
export function countOccurrences(haystack: string, needle: string): number {
  let count = 0
  let index = haystack.indexOf(needle)
  while (index >= 0) {
    count += 1
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}

/** Extract the first `<system-reminder>` block from a model request. */
export function reminderText(request: GenerateOptions): string | undefined {
  return /<system-reminder>[\s\S]*?<\/system-reminder>/.exec(rulesText(request))?.[0]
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
