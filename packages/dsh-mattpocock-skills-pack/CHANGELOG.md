# dsh-mattpocock-skills-pack

## 0.1.0

### Minor Changes

- 5581430: Add `dsh-mattpocock-skills-pack`: a host-only bundle that vendors every skill under
  `skills/` from Matt Pocock's published Claude Code plugin (`mattpocock/skills` v1.3.2,
  commit `a4351dd7ce7ab86cc94a183efb05abaccbae2470`) and registers a
  `dsh-mattpocock-skills-pack` provider on `ctx.skills` at DSH's bundled rank.
  
  - All 39 skills are included across `engineering` (20), `in-progress` (9),
    `productivity` (7), and `misc` (3), with their sibling reference files, templates,
    and scripts preserved verbatim.
  - `disable-model-invocation` and `user-invocable` frontmatter are mapped to DSH's
    invocation policy, leaving 15 model-invocable skills and 24 user-only `/name`
    skills.
  - Each skill loads with its own directory as `resourceBase`; project, custom, and
    user skills of the same name override the bundled copy.
  - An optional `skillsDir` row config serves a local `mattpocock/skills` checkout, and
    `sync:upstream` refreshes the vendored tree and `upstream.json` provenance pin.
