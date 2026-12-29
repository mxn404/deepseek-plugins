#!/usr/bin/env node
/**
 * Re-sync the packaged skills from mattpocock/skills.
 *
 * Usage:
 *   node scripts/sync-upstream.mjs
 *   node scripts/sync-upstream.mjs --source /path/to/mattpocock-skills
 *   node scripts/sync-upstream.mjs --ref main
 *   node scripts/sync-upstream.mjs --upstream https://github.com/mattpocock/skills.git
 *
 * The whole upstream `skills/` tree is copied verbatim (all buckets), together
 * with its LICENSE, and `upstream.json` records the pinned commit, plugin
 * version, and per-bucket counts. No skill body is rewritten.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const targetSkills = resolve(packageRoot, 'skills')
if (basename(targetSkills) !== 'skills' || dirname(targetSkills) !== packageRoot) {
  throw new Error(`refusing to write unexpected skills target: ${targetSkills}`)
}

const { values } = parseArgs({
  options: {
    source: { type: 'string' },
    ref: { type: 'string', default: 'main' },
    upstream: { type: 'string', default: 'https://github.com/mattpocock/skills.git' },
    commit: { type: 'string' },
  },
})

function git(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function isCommit(value) {
  return /^[0-9a-f]{40}$/iu.test(value)
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function relativePosix(root, path) {
  return path.slice(root.length + 1).split(/[\\/]/u).join('/')
}

let cloneDir
let sourceRoot
try {
  if (values.source !== undefined) {
    sourceRoot = resolve(values.source)
  } else {
    cloneDir = mkdtempSync(join(tmpdir(), 'dsh-matt-skills-upstream-'))
    const repository = join(cloneDir, 'repo')
    if (isCommit(values.ref)) {
      execFileSync('git', ['init', '--quiet', repository], { stdio: 'ignore' })
      git(['remote', 'add', 'origin', values.upstream], repository)
      git(['fetch', '--depth', '1', '--quiet', 'origin', values.ref], repository)
      git(['checkout', '--quiet', 'FETCH_HEAD'], repository)
    } else {
      git(['clone', '--depth', '1', '--branch', values.ref, '--quiet', values.upstream, repository], undefined)
    }
    sourceRoot = repository
  }

  const sourceSkills = join(sourceRoot, 'skills')
  if (!existsSync(sourceSkills) || !statSync(sourceSkills).isDirectory()) {
    throw new Error(`source has no skills/ directory: ${sourceRoot}`)
  }
  if (resolve(sourceSkills) === targetSkills) {
    throw new Error('source and target skills directories are the same; refusing to overwrite in place')
  }

  let isGit = true
  try {
    git(['rev-parse', '--is-inside-work-tree'], sourceRoot)
  } catch {
    isGit = false
  }
  if (isGit && git(['status', '--porcelain'], sourceRoot) !== '') {
    throw new Error('source checkout has uncommitted changes; commit or use a clean checkout so provenance matches the pin')
  }
  let commit = values.commit
  if (commit === undefined) {
    if (!isGit) throw new Error('source is not a git checkout; pass --commit <40-char sha> to record provenance')
    commit = git(['rev-parse', 'HEAD'], sourceRoot)
  }
  if (!isCommit(commit)) throw new Error(`commit must be a 40-character git SHA, got: ${commit}`)

  let pluginVersion = null
  const manifestPath = join(sourceRoot, '.claude-plugin', 'plugin.json')
  if (existsSync(manifestPath)) {
    try {
      pluginVersion = JSON.parse(readFileSync(manifestPath, 'utf8')).version ?? null
    } catch {
      pluginVersion = null
    }
  }

  const allFiles = []
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) allFiles.push(path)
    }
  }
  walk(sourceSkills)
  allFiles.sort((a, b) => {
    const left = relativePosix(sourceSkills, a)
    const right = relativePosix(sourceSkills, b)
    return left < right ? -1 : left > right ? 1 : 0
  })
  const skillFiles = allFiles.filter(path => basename(path) === 'SKILL.md')
  const categories = {}
  for (const entry of readdirSync(sourceSkills, { withFileTypes: true })) {
    if (entry.isDirectory()) categories[entry.name] = 0
  }
  for (const path of skillFiles) {
    const relativePath = relativePosix(sourceSkills, path).split('/')
    if (relativePath.length >= 2) categories[relativePath[0]] = (categories[relativePath[0]] ?? 0) + 1
  }
  const sortedCategories = Object.fromEntries(Object.entries(categories).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  const skills = skillFiles.map(path => {
    const relativePath = relativePosix(sourceSkills, path)
    const parts = relativePath.split('/')
    return {
      name: parts[parts.length - 2] ?? parts[0],
      directory: parts.slice(0, -1).join('/'),
      path: relativePath,
      sha256: sha256(readFileSync(path)),
    }
  }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const tree = createHash('sha256')
  for (const path of allFiles) {
    const relativePath = relativePosix(sourceSkills, path)
    const executable = (statSync(path).mode & 0o111) !== 0 ? 'x' : '-'
    tree.update(`${relativePath}\0${executable}\0`)
    tree.update(readFileSync(path))
    tree.update('\0')
  }
  const treeSha256 = tree.digest('hex')

  rmSync(targetSkills, { recursive: true, force: true })
  cpSync(sourceSkills, targetSkills, { recursive: true, preserveTimestamps: true })
  const licensePath = join(sourceRoot, 'LICENSE')
  if (existsSync(licensePath)) cpSync(licensePath, join(packageRoot, 'UPSTREAM-LICENSE'))
  const today = new Date().toISOString().slice(0, 10)
  const pin = {
    repository: values.upstream.replace(/\.git$/u, '').replace(/^git\+/u, ''),
    commit,
    pluginVersion,
    syncedAt: today,
    scope: 'skills/**/SKILL.md (all buckets)',
    skillCount: skillFiles.length,
    categories: sortedCategories,
    treeSha256,
    skills,
  }
  writeFileSync(join(packageRoot, 'upstream.json'), `${JSON.stringify(pin, null, 2)}\n`)

  console.log(`synced ${skillFiles.length} skills from ${pin.repository} @ ${commit}`)
  console.log(`plugin version: ${pluginVersion ?? 'unknown'}`)
  console.log(`categories: ${Object.entries(sortedCategories).map(([name, count]) => `${name}=${count}`).join(', ')}`)
  console.log(`tree sha256: ${treeSha256}`)
  console.log('review README.md and UPSTREAM.md if the pinned commit, version, counts, or skill list changed')
} finally {
  if (cloneDir !== undefined) rmSync(cloneDir, { recursive: true, force: true })
}
