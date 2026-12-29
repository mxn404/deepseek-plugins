---
'dsh-lifecycle-hooks': patch
---

Build and test against dsh 0.4.0-rc.1 (cordis 4.3.0 / schemastery 3.21.0):
`engines.dsh` and the `@deepseek-ai/*` peer ranges move to `^0.4.0-rc.1`, and the
dev dependencies align with the 0.4 line.

- Declare the plugin's `MessageSourceMap` entry on `@deepseek-ai/dsh-llm/types`,
  where dsh 0.4 merges LLM map types, instead of the package root.
- Read and write `plugin:dsh-lifecycle-hooks/run` records through
  `@deepseek-ai/dsh-session-store`, which now exports `appendPluginRecord` and
  `pluginRecordOf`; add it as a peer and dev dependency.
- Migrate the integration harness to `ctx.agents.create()` and the 0.4
  `AgentHandle` lifecycle, preserving the tests' explicit agent disposal.
- Distinguish this plugin's injected reminders from the host's own
  runtime-context `<system-reminder>` message by message source kind rather than
  by scanning text; all existing hook behavior and 323 tests pass on 0.4.
