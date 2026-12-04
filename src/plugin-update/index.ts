/**
 * The plugin's update from git, served to the settings page's 插件更新 tab: the one entry the
 * host plugin wires in.
 * @module dsh-ccgui/plugin-update
 */

import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registerPluginUpdateRoute } from './route.ts'
import type { UpdateConnection, UpdateWebServer } from './route.ts'
import { runCommand } from './run.ts'
import { createPluginUpdater } from './updater.ts'

/** The plugin's own folder: this file sits in `src/plugin-update/` or, built, in `lib/plugin-update/`. */
const PLUGIN_DIR = dirname(dirname(dirname(fileURLToPath(import.meta.url))))

/**
 * Serve the update routes for the plugin this module was loaded from.
 * @param server - the harness's web server.
 * @param connection - the harness's trust check.
 * @param env - the environment git and pnpm run with (the login shell's PATH).
 * @param warn - logs an unexpected failure.
 * @returns a disposer that unregisters the routes.
 */
export function servePluginUpdate(
  server: UpdateWebServer,
  connection: UpdateConnection,
  env: () => Readonly<Record<string, string>>,
  warn: (message: string) => void,
): () => void {
  const updater = createPluginUpdater({ pluginDir: PLUGIN_DIR, run: runCommand, env, platform: process.platform })
  return registerPluginUpdateRoute(server, connection, updater, warn)
}
