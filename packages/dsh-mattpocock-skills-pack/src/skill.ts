/**
 * Parser for the Claude/Agent Skills markdown format used by the bundled
 * `mattpocock/skills` tree.
 *
 * The parser follows the DSH filesystem skill provider's contract: required
 * `name` and `description`, optional `whenToUse`, optional `metadata`, and the
 * strict boolean invocation fields `disable-model-invocation` and
 * `user-invocable`. A malformed skill is rejected as a whole rather than
 * silently changing its invocation policy.
 *
 * @module dsh-mattpocock-skills-pack/skill
 */

import { isSkillName, type SkillInvocationPolicy } from '@deepseek-ai/dsh-skill'
import { parse as parseYaml } from 'yaml'

/** A successfully parsed skill: routing metadata plus the markdown body. */
export interface ParsedSkill {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly invocation: SkillInvocationPolicy
  readonly metadata?: Record<string, unknown>
  readonly content: string
}

/** Result of parsing one skill file. */
export type SkillParseResult =
  | { readonly ok: true; readonly skill: ParsedSkill }
  | { readonly ok: false; readonly reason: string }

/** Frontmatter keys that older skills used; the host rejects them too. */
const LEGACY_INVOCATION_KEYS = [
  ['disableModelInvocation', 'disable-model-invocation'],
  ['modelInvocable', 'disable-model-invocation'],
  ['userInvocable', 'user-invocable'],
] as const

type FrontmatterResult =
  | { readonly ok: true; readonly data: Record<string, unknown>; readonly body: string }
  | { readonly ok: false; readonly reason: string }

function splitFrontmatter(raw: string): FrontmatterResult {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  const firstLineEnd = text.indexOf('\n')
  if (firstLineEnd < 0) return { ok: false, reason: 'missing or malformed YAML frontmatter' }
  if (text.slice(0, firstLineEnd).replace(/\r$/u, '') !== '---') {
    return { ok: false, reason: 'missing or malformed YAML frontmatter' }
  }
  const start = firstLineEnd + 1
  let lineStart = start
  while (lineStart <= text.length) {
    const nextNewline = text.indexOf('\n', lineStart)
    const lineEnd = nextNewline < 0 ? text.length : nextNewline
    const line = text.slice(lineStart, lineEnd).replace(/\r$/u, '')
    if (line === '---') {
      const yaml = text.slice(start, lineStart)
      let parsed: unknown
      try {
        parsed = parseYaml(yaml)
      } catch (error) {
        return { ok: false, reason: `invalid YAML frontmatter: ${error instanceof Error ? error.message : String(error)}` }
      }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return { ok: false, reason: 'frontmatter must be a YAML mapping' }
      }
      return {
        ok: true,
        data: parsed as Record<string, unknown>,
        body: text.slice(nextNewline < 0 ? text.length : nextNewline + 1),
      }
    }
    if (nextNewline < 0) return { ok: false, reason: 'missing or malformed YAML frontmatter' }
    lineStart = nextNewline + 1
  }
  return { ok: false, reason: 'missing or malformed YAML frontmatter' }
}

function stringField(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function optionalString(data: Record<string, unknown>, key: string): string | undefined {
  const value = data[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function frontmatterBoolean(data: Record<string, unknown>, key: string): boolean | undefined {
  if (!Object.hasOwn(data, key)) return undefined
  const value = data[key]
  if (typeof value === 'boolean') return value
  if (value === 1 || value === '1') return true
  if (value === 0 || value === '0') return false
  if (typeof value === 'string') {
    switch (value.toLowerCase()) {
      case 'true':
      case 'yes':
      case 'on':
        return true
      case 'false':
      case 'no':
      case 'off':
        return false
    }
  }
  throw new TypeError(`frontmatter field "${key}" must be a boolean`)
}

function parseInvocationPolicy(data: Record<string, unknown>): SkillInvocationPolicy {
  for (const [legacy, canonical] of LEGACY_INVOCATION_KEYS) {
    if (Object.hasOwn(data, legacy)) {
      throw new Error(`frontmatter field "${legacy}" is unsupported; use "${canonical}"`)
    }
  }
  const disableModelInvocation = frontmatterBoolean(data, 'disable-model-invocation')
  const userInvocable = frontmatterBoolean(data, 'user-invocable')
  return {
    modelInvocable: disableModelInvocation !== true,
    userInvocable: userInvocable !== false,
  }
}

function parseMetadata(data: Record<string, unknown>): Record<string, unknown> | undefined {
  const value = data.metadata
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return undefined
}

/**
 * Parse one `SKILL.md` document into the fields DSH's skill registry needs.
 * Never throws: malformed YAML, missing fields, bad names, and invalid
 * invocation values all return a reason so the caller can warn and skip.
 *
 * @param raw - full UTF-8 text of one `SKILL.md` file.
 * @returns the parsed skill, or the reason it was rejected.
 */
export function parseSkillMarkdown(raw: string): SkillParseResult {
  const frontmatter = splitFrontmatter(raw)
  if (!frontmatter.ok) return { ok: false, reason: frontmatter.reason }
  const { data } = frontmatter
  const name = stringField(data, 'name')
  const description = stringField(data, 'description')
  if (name === undefined || description === undefined) {
    return { ok: false, reason: 'frontmatter requires name and description' }
  }
  if (!isSkillName(name)) return { ok: false, reason: `invalid skill name "${name}"` }
  let invocation: SkillInvocationPolicy
  try {
    invocation = parseInvocationPolicy(data)
  } catch (error) {
    return { ok: false, reason: `invalid invocation frontmatter: ${error instanceof Error ? error.message : String(error)}` }
  }
  const whenToUse = optionalString(data, 'whenToUse')
  const metadata = parseMetadata(data)
  return {
    ok: true,
    skill: {
      name,
      description,
      ...(whenToUse === undefined ? {} : { whenToUse }),
      invocation,
      ...(metadata === undefined ? {} : { metadata }),
      content: frontmatter.body.trim(),
    },
  }
}
