---
'dsh-path-rules': patch
---

Build and test against dsh 0.4.0-rc.1 (and cordis 4.3.0 / schemastery 3.21.0):
`engines.dsh` and the `@deepseek-ai/*` peer ranges move to `^0.4.0-rc.1`, so an
installation on the current harness no longer refuses the plugin as
incompatible, and the dev dependencies move to the 0.4 packages.

Adapt to the host changes that 0.4 makes visible:

- The injected rules message declares its `MessageSourceMap` entry on
  `@deepseek-ai/dsh-llm/types`, where dsh 0.4 merges LLM map types.
- The test harness creates Agents through `mountAgentLoopTestHarness`, since
  `ctx.agentLoop.create()` was removed; integration assertions also pin the
  plugin reminder beside the host's runtime-context snapshot.
