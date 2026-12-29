/**
 * Skill provider that serves the vendored `mattpocock/skills` tree to DSH.
 *
 * The provider is read-only and filesystem-backed: `list()` walks the packaged
 * `skills/<bucket>/<name>/SKILL.md` tree, and `get()` re-reads the selected file
 * so every load sees the current body. Bundled skills use DSH's standard
 * bundled rank, so project, custom, and user skills of the same name win.
 *
 * @module dsh-mattpocock-skills-pack/provider
 */

import { readdir, readFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BUNDLED_SKILL_RANK,
  SkillError,
  type SkillCandidate,
  type SkillDefinition,
  type SkillLookupOptions,
  type SkillProvider,
  type SkillProviderControl,
  type SkillProviderObservation,
} from '@deepseek-ai/dsh-skill'
import { parseSkillMarkdown } from './skill.ts'

/** Provider name registered on `ctx.skills`; also prefixes this plugin's warnings. */
export const PROVIDER_NAME = 'dsh-mattpocock-skills-pack'

/** The packaged skills tree, resolved relative to this module (src or lib). */
export const DEFAULT_SKILLS_DIR = fileURLToPath(new URL('../skills', import.meta.url))

/** Minimal logger surface the provider uses; Cordis's logger satisfies it. */
export interface ProviderLogger {
  warn(message: string): void
}

/** Where a candidate came from, kept in the opaque locator so `get()` can reload it. */
export interface SkillLocator {
  /** Absolute path to the skill's `SKILL.md`. */
  readonly skillPath: string
  /** Absolute directory that is the skill's resource base. */
  readonly directory: string
  /** Top-level bucket under `skills/`, such as `engineering`. */
  readonly category: string
  /** Path relative to the skills root, using `/` separators. */
  readonly relativePath: string
}

interface DiscoveryResult {
  readonly files: readonly string[]
  readonly complete: boolean
}

function isLocator(value: unknown): value is SkillLocator {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<SkillLocator>
  return typeof candidate.skillPath === 'string'
    && typeof candidate.directory === 'string'
    && typeof candidate.category === 'string'
    && typeof candidate.relativePath === 'string'
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function toPosix(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/')
}

function locatorFor(root: string, skillPath: string): SkillLocator {
  const directory = dirname(skillPath)
  const relativePath = toPosix(relative(root, directory)) || '.'
  const category = relativePath === '.' ? 'root' : relativePath.split('/')[0]!
  return { skillPath, directory, category, relativePath }
}

function metadataFor(parsed: { readonly metadata?: Record<string, unknown> }, category: string): Record<string, unknown> {
  return { ...(parsed.metadata ?? {}), category }
}

/**
 * Read one skill body, translating missing files to `undefined` and other I/O
 * failures to the registry's `SKILL_READ_FAILED` error.
 */
async function readSkillBody(path: string, signal: AbortSignal | undefined): Promise<string | undefined> {
  signal?.throwIfAborted()
  let raw: string
  try {
    raw = await readFile(path, signal === undefined ? 'utf8' : { encoding: 'utf8', signal })
  } catch (error) {
    if (signal?.aborted === true) throw signal.reason
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined
    throw new SkillError(`failed to read skill file ${path}: ${errorMessage(error)}`, 'SKILL_READ_FAILED', { cause: error })
  }
  signal?.throwIfAborted()
  return raw
}

async function discover(
  root: string,
  directory: string,
  isRoot: boolean,
  signal: AbortSignal | undefined,
  logger: ProviderLogger,
  state: { files: string[]; complete: boolean },
): Promise<void> {
  signal?.throwIfAborted()
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (isRoot) throw error
    state.complete = false
    logger.warn(`${PROVIDER_NAME}: skill directory ${directory} skipped: ${errorMessage(error)}`)
    return
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    signal?.throwIfAborted()
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      await discover(root, path, false, signal, logger, state)
    } else if (entry.isFile() && entry.name === 'SKILL.md') {
      state.files.push(path)
    }
  }
}

/** Read-only DSH skill provider over one vendored skills tree. */
export class MattSkillsProvider implements SkillProvider {
  readonly name = PROVIDER_NAME
  readonly root: string

  constructor(
    root: string,
    private readonly logger: ProviderLogger,
    private readonly control: SkillProviderControl,
  ) {
    this.root = resolve(root)
  }

  async list(options: SkillLookupOptions = {}): Promise<SkillProviderObservation> {
    options.signal?.throwIfAborted()
    let discovered: DiscoveryResult
    try {
      const state = { files: [] as string[], complete: true }
      await discover(this.root, this.root, true, options.signal, this.logger, state)
      discovered = state
    } catch (error) {
      if (options.signal?.aborted === true) throw options.signal.reason
      this.logger.warn(`${PROVIDER_NAME}: skills root ${this.root} is unavailable: ${errorMessage(error)}`)
      return { candidates: [], complete: false }
    }

    const candidates: SkillCandidate[] = []
    let complete = discovered.complete
    for (const skillPath of discovered.files) {
      options.signal?.throwIfAborted()
      let raw: string | undefined
      try {
        raw = await readSkillBody(skillPath, options.signal)
      } catch (error) {
        if (options.signal?.aborted === true) throw options.signal.reason
        complete = false
        this.logger.warn(`${PROVIDER_NAME}: skill file ${skillPath} skipped: ${errorMessage(error)}`)
        continue
      }
      if (raw === undefined) {
        complete = false
        continue
      }
      const parsed = parseSkillMarkdown(raw)
      if (!parsed.ok) {
        this.logger.warn(`${PROVIDER_NAME}: skill file ${skillPath} ignored: ${parsed.reason}`)
        continue
      }
      const { skill } = parsed
      const locator = locatorFor(this.root, skillPath)
      candidates.push({
        name: skill.name,
        description: skill.description,
        ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
        invocation: skill.invocation,
        source: 'bundled',
        provider: PROVIDER_NAME,
        rank: BUNDLED_SKILL_RANK,
        locator,
        path: skillPath,
        resourceBase: { kind: 'directory', path: locator.directory },
        metadata: metadataFor(skill, locator.category),
      })
    }
    candidates.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    return { candidates, complete }
  }

  async get(candidate: SkillCandidate, options: SkillLookupOptions = {}): Promise<SkillDefinition | undefined> {
    options.signal?.throwIfAborted()
    const locator = isLocator(candidate.locator)
      ? candidate.locator
      : candidate.path === undefined
        ? undefined
        : locatorFor(this.root, candidate.path)
    if (locator === undefined) return undefined

    const raw = await readSkillBody(locator.skillPath, options.signal)
    if (raw === undefined) {
      this.control.invalidate()
      return undefined
    }
    const parsed = parseSkillMarkdown(raw)
    if (!parsed.ok) {
      this.logger.warn(`${PROVIDER_NAME}: skill file ${locator.skillPath} ignored: ${parsed.reason}`)
      this.control.invalidate()
      return undefined
    }
    const { skill } = parsed
    return {
      name: skill.name,
      description: skill.description,
      ...(skill.whenToUse === undefined ? {} : { whenToUse: skill.whenToUse }),
      invocation: skill.invocation,
      source: 'bundled',
      provider: PROVIDER_NAME,
      path: locator.skillPath,
      resourceBase: { kind: 'directory', path: locator.directory },
      metadata: metadataFor(skill, locator.category),
      content: skill.content,
    }
  }
}
