/**
 * The plugin's update from git, served to the settings page's 插件更新 tab: the one entry the
 * host plugin wires in.
 * @module dsh-ccgui/plugin-update
 */

import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withUpdateNotice } from './notice.ts'
import { registerPluginUpdateRoute } from './route.ts'
import type { UpdateConnection, UpdateWebServer } from './route.ts'
import { runCommand } from './run.ts'
import { createPluginUpdater } from './updater.ts'
import type { PluginManager } from './updater.ts'

export type { PluginManager } from './updater.ts'

/** The plugin's own folder: this file sits in `src/plugin-update/` or, built, in `lib/plugin-update/`. */
const PLUGIN_DIR = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/** What serving the routes needs from the host plugin. */
export interface PluginUpdateHost {
  /** The environment git and pnpm run with (the login shell's PATH). */
  readonly env: () => Readonly<Record<string, string>>
  /** DSH's plugin manager, which a Git URL install updates through. */
  readonly pluginManager: () => PluginManager | undefined
  /** Logs an unexpected failure. */
  readonly warn: (message: string) => void
}

/**
 * Serve the update routes for the plugin this module was loaded from.
 * @param server - the harness's web server.
 * @param connection - the harness's trust check.
 * @param host - the environment, the plugin manager and the logger.
 * @returns a disposer that unregisters the routes.
 */
export function servePluginUpdate(
  server: UpdateWebServer,
  connection: UpdateConnection,
  { env, pluginManager, warn }: PluginUpdateHost,
): () => void {
  const updater = withUpdateNotice(
    createPluginUpdater({
      pluginDir: PLUGIN_DIR,
      run: runCommand,
      env,
      pluginManager,
      platform: process.platform,
    }),
  )
  return registerPluginUpdateRoute(server, connection, updater, warn)
}
