/**
 * Host half of `dsh-mattpocock-skills-pack`.
 *
 * Registers the packaged `mattpocock/skills` tree as a DSH skill provider.
 * Every skill under `skills/` (all buckets, including in-progress and misc) is
 * listed in the session skill catalog; `disable-model-invocation` and
 * `user-invocable` from each upstream `SKILL.md` are preserved.
 *
 * @module dsh-mattpocock-skills-pack
 */

import { readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'
import { DEFAULT_SKILLS_DIR, MattSkillsProvider } from './provider.ts'

/** Plugin id: package name and bundle row id. */
export const name = 'dsh-mattpocock-skills-pack'

/** Services this plugin needs before `apply` runs. */
export const inject = ['skills']

/** Row config accepted from `cordis.patch.yml`. */
export interface Config {
  /**
   * Directory holding the skills tree. Defaults to the tree packaged with this
   * plugin; set it to a local `mattpocock/skills` checkout for development.
   */
  skillsDir?: string
}

/** Schemastery schema for {@link Config}. */
export const Config: Schema<Config> = Schema.object({
  skillsDir: Schema.string().min(1).description(
    'Skills tree to serve instead of the packaged one (an upstream mattpocock/skills checkout).',
  ),
})

export { DEFAULT_SKILLS_DIR, MattSkillsProvider, PROVIDER_NAME } from './provider.ts'

/**
 * Register the packaged skill provider on `ctx.skills`.
 * @param ctx - the Cordis context.
 * @param config - optional override for the skills tree.
 * @throws when an explicit `skillsDir` is not a readable directory.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const root = config.skillsDir === undefined ? DEFAULT_SKILLS_DIR : resolve(config.skillsDir)
  if (config.skillsDir !== undefined) {
    const stats = statSync(root, { throwIfNoEntry: false })
    if (stats?.isDirectory() !== true) {
      throw new Error(`dsh-mattpocock-skills-pack: skillsDir ${root} is not a directory`)
    }
    try {
      readdirSync(root)
    } catch (error) {
      throw new Error(
        `dsh-mattpocock-skills-pack: skillsDir ${root} is not readable: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      )
    }
  }
  ctx.skills.registerProvider(control => new MattSkillsProvider(root, ctx.logger, control))
}
