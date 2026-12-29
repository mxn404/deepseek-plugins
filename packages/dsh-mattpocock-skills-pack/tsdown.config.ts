import { defineConfig } from 'tsdown'
import { hostConfig } from '../../tooling/index.mjs'

/**
 * Host-only build: `lib/index.js` plus `lib/index.d.ts`, a Cordis plugin the
 * Host imports as ESM. This package has no browser half; its skills ship as
 * static files under `skills/` and are served by the provider at runtime.
 */
export default defineConfig([hostConfig()])
