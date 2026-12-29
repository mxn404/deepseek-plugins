import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry, { BUNDLED_SKILL_RANK, type SkillCandidate, type SkillProvider } from '@deepseek-ai/dsh-skill'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Plugin from '../src/index.ts'
import { DEFAULT_SKILLS_DIR, MattSkillsProvider, PROVIDER_NAME } from '../src/provider.ts'
import { parseSkillMarkdown } from '../src/skill.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const skillsRoot = join(packageRoot, 'skills')
const upstream = JSON.parse(await readFile(join(packageRoot, 'upstream.json'), 'utf8')) as {
  skillCount: number
  categories: Record<string, number>
  treeSha256: string
  skills: { name: string; directory: string; path: string; sha256: string }[]
}
const contexts: Context[] = []
const tempDirs: string[] = []

async function mount(config: Partial<Plugin.Config> = {}) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SkillRegistry)
  const fiber = await ctx.plugin(Plugin, config)
  return { ctx, fiber }
}

async function tempSkills(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-matt-skills-'))
  tempDirs.push(root)
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, content)
  }
  return root
}

function skill(name: string, body = `${name} body.`): string {
  return `---\nname: ${name}\ndescription: ${name} description.\n---\n${body}\n`
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function treeSha256(root: string): string {
  const files: string[] = []
  function walk(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  walk(root)
  files.sort((a, b) => {
    const left = relative(root, a).split(sep).join('/')
    const right = relative(root, b).split(sep).join('/')
    return left < right ? -1 : left > right ? 1 : 0
  })
  const hash = createHash('sha256')
  for (const path of files) {
    const rel = relative(root, path).split(sep).join('/')
    const executable = (statSync(path).mode & 0o111) !== 0 ? 'x' : '-'
    hash.update(`${rel}\0${executable}\0`)
    hash.update(readFileSync(path))
    hash.update('\0')
  }
  return hash.digest('hex')
}

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of tempDirs.splice(0)) await rm(root, { recursive: true, force: true })
})

describe('packaged skills tree', () => {
  it('contains every upstream skill and matches the pinned inventory', async () => {
    const entries = await readdir(DEFAULT_SKILLS_DIR, { withFileTypes: true })
    const categories = Object.fromEntries(entries.filter(entry => entry.isDirectory()).map(entry => [entry.name, 0]))
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const bucket = await readdir(join(DEFAULT_SKILLS_DIR, entry.name), { withFileTypes: true })
      categories[entry.name] = bucket.filter(item => item.isDirectory()).length
    }
    expect(categories).toEqual(upstream.categories)
    expect(Object.values(categories).reduce((sum, count) => sum + count, 0)).toBe(upstream.skillCount)
  })

  it('parses every packaged SKILL.md with the same name as its directory', async () => {
    const names = new Set<string>()
    for (const bucket of await readdir(skillsRoot, { withFileTypes: true })) {
      if (!bucket.isDirectory()) continue
      for (const dir of await readdir(join(skillsRoot, bucket.name), { withFileTypes: true })) {
        if (!dir.isDirectory()) continue
        const path = join(skillsRoot, bucket.name, dir.name, 'SKILL.md')
        const parsed = parseSkillMarkdown(await readFile(path, 'utf8'))
        expect(parsed.ok, path).toBe(true)
        if (!parsed.ok) continue
        expect(parsed.skill.name).toBe(dir.name)
        expect(names.has(parsed.skill.name)).toBe(false)
        names.add(parsed.skill.name)
      }
    }
    expect(names.size).toBe(upstream.skillCount)
  })

  it('matches the pinned upstream inventory and tree hash', async () => {
    expect(upstream.skills).toHaveLength(upstream.skillCount)
    expect(treeSha256(skillsRoot)).toBe(upstream.treeSha256)
    const names: string[] = []
    for (const pin of upstream.skills) {
      names.push(pin.name)
      const path = join(skillsRoot, ...pin.path.split('/'))
      expect(relative(skillsRoot, dirname(path)).split(sep).join('/')).toBe(pin.directory)
      expect(sha256(readFileSync(path))).toBe(pin.sha256)
      const parsed = parseSkillMarkdown(readFileSync(path, 'utf8'))
      expect(parsed.ok && parsed.skill.name).toBe(pin.name)
    }
    expect(names).toEqual([...names].sort())
  })
})

describe('DSH skill registry integration', () => {
  it('lists all 39 skills as bundled candidates with resource directories', async () => {
    const { ctx } = await mount()
    const catalog = await ctx.skills.list()
    expect(catalog).toHaveLength(upstream.skillCount)
    expect(catalog.map(entry => entry.name)).toEqual([...catalog.map(entry => entry.name)].sort())
    for (const entry of catalog) {
      expect(entry.source).toBe('bundled')
      expect(entry.provider).toBe(PROVIDER_NAME)
      expect(entry.path?.endsWith(`${sep}SKILL.md`)).toBe(true)
      expect(entry.resourceBase?.kind).toBe('directory')
      const directory = (entry.resourceBase as { path: string }).path
      expect(existsSync(directory)).toBe(true)
      expect(relative(DEFAULT_SKILLS_DIR, directory).split(sep).length).toBe(2)
      expect(entry.invocation.userInvocable).toBe(true)
    }
    expect(catalog.filter(entry => entry.invocation.modelInvocable)).toHaveLength(15)
    expect(catalog.filter(entry => !entry.invocation.modelInvocable)).toHaveLength(24)
    expect(catalog.find(entry => entry.name === 'ask-matt')?.invocation).toEqual({ modelInvocable: false, userInvocable: true })
    expect(catalog.find(entry => entry.name === 'tdd')?.invocation).toEqual({ modelInvocable: true, userInvocable: true })
  })

  it('loads every skill body and exposes its bucket as category metadata', async () => {
    const { ctx } = await mount()
    const catalog = await ctx.skills.list()
    for (const entry of catalog) {
      const loaded = await ctx.skills.get(entry.name)
      expect(loaded, entry.name).toBeDefined()
      expect(loaded?.name).toBe(entry.name)
      expect(loaded?.description).toBe(entry.description)
      expect(loaded?.invocation).toEqual(entry.invocation)
      expect(loaded?.resourceBase).toEqual(entry.resourceBase)
      expect(loaded?.metadata?.category).toBe(relative(DEFAULT_SKILLS_DIR, (entry.resourceBase as { path: string }).path).split(sep)[0])
      expect(loaded?.content.length).toBeGreaterThan(0)
      const raw = await readFile(entry.path!, 'utf8')
      const parsed = parseSkillMarkdown(raw)
      expect(loaded?.content).toBe(parsed.ok ? parsed.skill.content : '')
    }
  })

  it('keeps relative resources beside each skill', async () => {
    const { ctx } = await mount()
    for (const [name, resource] of [
      ['ask-matt', 'PHASE-BOUNDARIES.md'],
      ['tdd', 'mocking.md'],
      ['wizard', 'template.sh'],
      ['setup-matt-pocock-skills', 'issue-tracker-local.md'],
    ] as const) {
      const loaded = await ctx.skills.get(name)
      expect(loaded).toBeDefined()
      const base = (loaded!.resourceBase as { path: string }).path
      expect(await readFile(join(base, resource), 'utf8')).not.toBe('')
    }
  })

  it('lets a higher-priority provider win a duplicate name', async () => {
    const { ctx } = await mount()
    const override: SkillProvider = {
      name: 'project-override',
      list: async () => [{
        name: 'tdd',
        description: 'Project TDD override.',
        invocation: { modelInvocable: true, userInvocable: true },
        provider: 'project-override',
        source: 'project-dsh',
        rank: 100,
        locator: { content: 'override body' },
      } satisfies SkillCandidate],
      get: async candidate => ({ ...candidate, content: (candidate.locator as { content: string }).content }),
    }
    ctx.skills.registerProvider(() => override)
    const catalog = await ctx.skills.list()
    expect(catalog.find(entry => entry.name === 'tdd')?.description).toBe('Project TDD override.')
    expect((await ctx.skills.get('tdd'))?.content).toBe('override body')
    expect(catalog).toHaveLength(upstream.skillCount)
  })

  it('simulates the installed deck: a rank-350 provider shadows 27 names and leaves 12 new ones', async () => {
    const { ctx } = await mount()
    const packaged = await ctx.skills.list()
    const shadowed = new Set([
      'ask-matt', 'code-review', 'codebase-design', 'diagnosing-bugs', 'domain-modeling',
      'grill-me', 'grill-with-docs', 'grilling', 'handoff', 'implement-spec', 'implement',
      'improve-codebase-architecture', 'pr', 'prototype', 'research', 'retro',
      'setup-matt-pocock-skills', 'tdd', 'teach', 'to-questionnaire', 'to-spec', 'to-tickets',
      'triage', 'wait-what', 'wayfinder', 'wizard', 'writing-for-agents',
    ])
    const deck: SkillProvider = {
      name: 'bundled-mattpocock',
      list: async () => packaged.filter(entry => shadowed.has(entry.name)).map(entry => ({
        name: entry.name,
        description: 'Deck copy.',
        invocation: entry.invocation,
        provider: 'bundled-mattpocock',
        source: 'bundled',
        rank: 350,
        locator: { content: 'deck body' },
      })),
      get: async candidate => ({ ...candidate, content: 'deck body' }),
    }
    ctx.skills.registerProvider(() => deck)
    const catalog = await ctx.skills.list()
    expect(catalog).toHaveLength(upstream.skillCount)
    expect(catalog.filter(entry => entry.provider === 'bundled-mattpocock')).toHaveLength(27)
    expect(catalog.filter(entry => entry.provider === PROVIDER_NAME).map(entry => entry.name)).toEqual([
      'claude-handoff', 'ea', 'git-guardrails-claude-code', 'loop-me', 'migrate-to-shoehorn',
      'perfect-docs', 'scaffold-exercises', 'setup-ts-deep-modules', 'software-factory',
      'writing-beats', 'writing-fragments', 'writing-shape',
    ])
  })

  it('uses DSH bundled rank and removes candidates when unloaded', async () => {
    const { ctx, fiber } = await mount()
    const candidate = await ctx.skills.list()
    expect(candidate).toHaveLength(upstream.skillCount)
    expect(BUNDLED_SKILL_RANK).toBe(600)
    await fiber.dispose()
    expect(await ctx.skills.list()).toEqual([])
  })

  it('returns undefined for an unknown name and rejects a pre-aborted lookup', async () => {
    const { ctx } = await mount()
    expect(await ctx.skills.get('not-a-real-skill')).toBeUndefined()
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    await expect(ctx.skills.list({ signal: controller.signal })).rejects.toThrow('cancelled')
    await expect(ctx.skills.get('tdd', { signal: controller.signal })).rejects.toThrow('cancelled')
  })

  it('rejects a second provider with the same name in the same layer', async () => {
    const { ctx } = await mount()
    expect(() => ctx.skills.registerProvider(() => ({
      name: PROVIDER_NAME,
      list: async () => [],
      get: async () => undefined,
    }))).toThrow(/already registered|duplicate/i)
  })
})

describe('configuration and failure handling', () => {
  it('serves an explicit skillsDir and keeps its directory as the resource base', async () => {
    const root = await tempSkills({ 'custom/hello-world/SKILL.md': skill('hello-world', 'Custom body.') })
    const { ctx } = await mount({ skillsDir: root })
    const catalog = await ctx.skills.list()
    expect(catalog.map(entry => entry.name)).toEqual(['hello-world'])
    expect(catalog[0]?.resourceBase).toEqual({ kind: 'directory', path: join(root, 'custom', 'hello-world') })
    expect((await ctx.skills.get('hello-world'))?.content).toBe('Custom body.')
  })

  it('rejects an explicit skillsDir that is not a directory', async () => {
    const root = await tempSkills({ 'note.txt': 'not a directory' })
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SkillRegistry)
    await expect(ctx.plugin(Plugin, { skillsDir: join(root, 'missing') })).rejects.toThrow(/skillsDir .* is not a directory/)
  })

  it('skips a malformed skill and keeps its siblings', async () => {
    const root = await tempSkills({
      'bucket/good/SKILL.md': skill('good'),
      'bucket/bad/SKILL.md': '---\nname: bad\n---\nNo description.\n',
    })
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SkillRegistry)
    const warnings: string[] = []
    vi.spyOn(ctx.logger, 'warn').mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    })
    await ctx.plugin(Plugin, { skillsDir: root })
    expect((await ctx.skills.list()).map(entry => entry.name)).toEqual(['good'])
    expect(warnings.some(line => line.includes('bad') && line.includes('description'))).toBe(true)
  })

  it('reports an unavailable root as an incomplete observation', async () => {
    const root = await tempSkills({ 'note.txt': 'x' })
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SkillRegistry)
    const warnings: string[] = []
    vi.spyOn(ctx.logger, 'warn').mockImplementation((...args: unknown[]) => {
      warnings.push(args.map(String).join(' '))
    })
    const controller = new AbortController()
    const provider = new MattSkillsProvider(join(root, 'gone'), ctx.logger, {
      signal: controller.signal,
      invalidate: () => {},
    })
    const observation = await provider.list()
    expect(observation).toEqual({ candidates: [], complete: false })
    expect(warnings.some(line => line.includes('unavailable'))).toBe(true)
  })

  it('invalidates the catalog when a previously listed skill file disappears', async () => {
    const root = await tempSkills({ 'bucket/vanishing/SKILL.md': skill('vanishing') })
    const { ctx } = await mount({ skillsDir: root })
    expect((await ctx.skills.list()).map(entry => entry.name)).toEqual(['vanishing'])
    await rm(join(root, 'bucket', 'vanishing'), { recursive: true, force: true })
    expect(await ctx.skills.get('vanishing')).toBeUndefined()
    expect(await ctx.skills.list()).toEqual([])
  })
})
