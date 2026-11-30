/**
 * The quota rings' Node half: Claude and Codex subscription quota read with the local CLI logins
 * (read-only), an optional per-provider egress guard, and the confirmed use of a banked Codex
 * reset, served to the browser under `/dsh-ccgui/usage`. The only entry point the rest of the
 * plugin uses; nothing here depends on the plugin's other parts.
 * @module dsh-ccgui/usage
 */

import { USAGE_OPERATIONS, USAGE_ROUTE_PREFIX } from '../constants.ts'
import { createClaudeFetcher } from './claude.ts'
import { createCodexFetcher } from './codex.ts'
import { createEgressGate } from './egress-gate.ts'
import {
  createEgressRefreshHandler,
  createEgressRulesHandler,
  createResetHandler,
  createSnapshotHandler,
  guardCodexReset,
} from './usage-handlers.ts'
import { usageHandler } from './usage-routes.ts'
import type { UsageConnection, UsageHandlers, UsageWebServer } from './usage-routes.ts'
import { UsageService } from './usage-service.ts'
import { UsageSettings } from './usage-settings.ts'

export type { UsageConnection } from './usage-routes.ts'
import type { UsageSettingsFile } from './usage-settings.ts'

export interface UsageRoutesOptions {
  /** The egress settings file in the plugin's home. */
  readonly settings: UsageSettingsFile
  readonly warn: (message: string) => void
}

/** Wire the settings, the guard, both fetchers and the cache into one handler per operation. */
function createUsageHandlers(settings: UsageSettings): UsageHandlers {
  const autoDetect = (): boolean => settings.autoDetect()
  const gate = createEgressGate({ getRule: (provider) => settings.rawRule(provider) })
  const codex = createCodexFetcher()
  const service = new UsageService({ fetchers: { claude: createClaudeFetcher(), codex }, gate, autoDetect })
  return {
    [USAGE_OPERATIONS.snapshot]: createSnapshotHandler(service),
    [USAGE_OPERATIONS.codexReset]: createResetHandler(service, guardCodexReset(gate, codex.consumeReset, autoDetect)),
    [USAGE_OPERATIONS.egressRules]: createEgressRulesHandler({
      read: (provider) => settings.rule(provider),
      autoDetect,
      async saveRule(provider, expression) {
        await settings.saveRule(provider, expression)
        service.invalidate(provider)
      },
      async saveAutoDetect(enabled) {
        if (enabled === settings.autoDetect()) return
        await settings.saveAutoDetect(enabled)
        for (const provider of service.providers) service.invalidate(provider)
      },
    }),
    [USAGE_OPERATIONS.egressRefresh]: createEgressRefreshHandler(service),
  }
}

/**
 * Serve the quota rings' routes on the harness's web server.
 * @param server - the harness's web server.
 * @param connection - the harness's trust check.
 * @param options - the settings file and the logger.
 * @returns a disposer that unregisters the route.
 */
export function registerUsageRoutes(
  server: UsageWebServer,
  connection: UsageConnection,
  options: UsageRoutesOptions,
): () => void {
  const handlers = createUsageHandlers(new UsageSettings(options.settings))
  return server.register({
    kind: 'prefix',
    path: USAGE_ROUTE_PREFIX,
    handler: usageHandler(handlers, connection, options.warn),
  })
}
