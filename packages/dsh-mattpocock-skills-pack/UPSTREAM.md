# Upstream provenance

This package vendors the skills tree from **Matt Pocock's published Claude Code
plugin**, [`mattpocock/skills`](https://github.com/mattpocock/skills).

| Field | Value |
|---|---|
| Repository | https://github.com/mattpocock/skills |
| Pinned commit | `a4351dd7ce7ab86cc94a183efb05abaccbae2470` |
| Claude plugin version | `1.3.2` (`.claude-plugin/plugin.json`) |
| Synced on | 2026-12-28 |
| Scope | Every `SKILL.md` under `skills/`, across all buckets |
| Skill count | 39 |
| Buckets | `engineering` (20), `in-progress` (9), `productivity` (7), `misc` (3), `deprecated` (0) |
| License | MIT, Copyright (c) 2026 Matt Pocock — see [`UPSTREAM-LICENSE`](./UPSTREAM-LICENSE) |

## What is vendored

The complete upstream `skills/` directory is copied verbatim into [`skills/`](./skills):

- Every `SKILL.md` and its sibling resources (reference markdown, templates,
  scripts, examples).
- The bucket `README.md` files and upstream `LICENSE` (as `UPSTREAM-LICENSE`).
- All buckets, not only the promoted set. Upstream's Claude Code plugin
  manifest lists 27 promoted skills from `engineering/` and `productivity/`;
  this package intentionally also includes the 9 `in-progress` and 3 `misc`
  skills, as requested. `deprecated/` currently contains only its README.

The package does **not** vendor the upstream repository's docs, scripts, or
plugin manifests; only `skills/` and the license are needed at runtime.

## Why the bodies are unchanged

Skill bodies are copied **verbatim**. There is no per-skill rewrite, so:

- upstream updates can be re-synced and reviewed as an ordinary diff;
- every skill's `name`, `description`, `disable-model-invocation`,
  `user-invocable`, and resource links stay exactly as Matt published them;
- any future DSH-specific adaptation can be reviewed separately instead of
  being hidden in a vendored copy.

Some upstream skills contain Claude Code-specific instructions (for example
`Skill tool`, `/clear`, `claude --bg`, or `.claude/settings.json` hooks). The
package README documents these compatibility notes.

## Re-syncing

From a **source checkout** of this repository (npm-installed packages do not
ship the sync script):

```sh
# Clone upstream main at its latest commit and replace skills/
pnpm --filter dsh-mattpocock-skills-pack sync:upstream

# Or sync from an existing checkout (its HEAD commit is recorded)
node scripts/sync-upstream.mjs --source /path/to/mattpocock-skills

# Pin an exact commit or branch
node scripts/sync-upstream.mjs --ref <40-char-sha-or-branch>
```

The script replaces `skills/` and `UPSTREAM-LICENSE`, rewrites `upstream.json`
with the new commit, plugin version, date, bucket counts, per-skill SHA-256
hashes, and the SHA-256 of the whole `skills/` tree, and prints a summary. A
`--source` checkout with uncommitted changes is rejected so the recorded pin
matches the copied files. Review `git diff`, update the hard-coded commit,
version, counts, and skill table in `README.md` and this file when they changed,
and run `pnpm check`.

`upstream.json` is the machine-readable pin consumed by the test suite; tests
recompute every `SKILL.md` hash and the whole-tree hash from `skills/`, so a
missing, extra, or modified file fails the suite.
