/**
 * A stand-in for the harness's command registry (`@deepseek-ai/dsh-commands`) that, like it,
 * ties each registration to the context it was made through, so disposing that context
 * withdraws the command.
 */
import { Service } from '@deepseek-ai/cordis'
import type { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition } from '../../src/compact-command.ts'

export interface FakeRegistry {
  readonly definitions: readonly CommandDefinition[]
}

/**
 * Build the registry as a service plugin.
 * @param onCreate - receives the registry once the service starts.
 * @returns the plugin to load as `commands`.
 */
export function fakeCommands(onCreate: (registry: FakeRegistry) => void): new (ctx: Context) => Service {
  return class FakeCommands extends Service {
    definitions: readonly CommandDefinition[] = []

    constructor(ctx: Context) {
      super(ctx, 'commands')
      onCreate(this)
    }

    register(definition: CommandDefinition): void {
      this.ctx.effect(() => {
        this.definitions = [...this.definitions, definition]
        return () => {
          this.definitions = this.definitions.filter((entry) => entry !== definition)
        }
      }, 'fake command')
    }
  }
}
