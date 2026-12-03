/**
 * The CLI's own choices for one session: its model, reasoning level, native mode and fast
 * mode. Every report of the CLI's options passes through here, and the harness's picks go
 * out from here, the model first since switching it changes which of the rest exist.
 * @module dsh-ccgui/session/cli-settings
 */

import { readEffortList, readModeList, readModelList } from '../model-options.ts'
import type { CliEffortList, CliModeList, CliSpeedList } from '../model-options.ts'
import { EffortState } from './effort-state.ts'
import { ModelState } from './model-state.ts'
import type { ConfigOptions, ModelTarget } from './model-state.ts'
import { NativeSettings } from './native-settings.ts'
import type { CliSessionOptions } from './types.ts'

/** What the harness asks for in one step. */
export interface Selection {
  /** The model selected in the harness; omitted or `default` means the CLI's own. */
  readonly model?: string
  /** The reasoning level selected in the harness; omitted leaves the CLI's own. */
  readonly reasoningEffort?: string
}

/** The settings side of one CLI session. */
export class CliSettings {
  readonly model: ModelState
  private readonly effort: EffortState
  private readonly native: NativeSettings
  /** Levels the CLI reported, by model, not yet passed on; see `onEfforts`. */
  private heldEfforts: ReadonlyMap<string, CliEffortList | undefined> = new Map()

  constructor(private readonly options: CliSessionOptions) {
    this.model = new ModelState(options.knownModels, (reported, isNewSession) => {
      this.note(reported, isNewSession)
    })
    this.effort = new EffortState((reported) => this.model.observe(reported))
    this.native = new NativeSettings(options, (reported) => this.model.observe(reported))
  }

  /** The CLI's own modes, exactly as it last reported them. */
  get modes(): CliModeList | undefined {
    return this.native.mode.current()
  }

  /** A mode the user picked that the CLI has not confirmed yet. */
  get pendingMode(): string | undefined {
    return this.native.mode.pending
  }

  /** The active model's fast mode, as the CLI last reported it; undefined while it has none. */
  get speed(): CliSpeedList | undefined {
    return this.native.speed.current()
  }

  /** A fast mode the user picked that the CLI has not confirmed yet. */
  get pendingSpeed(): string | undefined {
    return this.native.speed.pending
  }

  /**
   * Take in a report of the CLI's options.
   * @param options - the options the CLI reported.
   */
  observe(options: ConfigOptions): void {
    this.model.observe(options)
  }

  /**
   * Switch the CLI to one of its own modes; see `CliSession.switchMode`.
   * @param mode - the mode id, unchanged.
   * @param where - the started session, or undefined before the CLI has started.
   * @param signal - cancellation for the wait.
   * @returns the modes as the CLI now reports them, or the known list when it has not started.
   */
  switchMode(mode: string, where: ModelTarget | undefined, signal?: AbortSignal): Promise<CliModeList | undefined> {
    return this.native.change(this.native.mode, mode, where, signal)
  }

  /**
   * Turn the CLI's fast mode on or off; see `CliSession.switchSpeed`.
   * @param value - the value, unchanged.
   * @param where - the started session, or undefined before the CLI has started.
   * @param signal - cancellation for the wait.
   * @returns the fast mode as the CLI now reports it, or the known one when it has not started.
   */
  switchSpeed(value: string, where: ModelTarget | undefined, signal?: AbortSignal): Promise<CliSpeedList | undefined> {
    return this.native.change(this.native.speed, value, where, signal)
  }

  /**
   * Send the harness's picks to the CLI before a fresh prompt.
   * @param selection - what this step asks for.
   * @param where - the started session.
   * @param signal - cancellation for the waits.
   * @returns notices for the user about picks the CLI did not take.
   */
  async apply({ model, reasoningEffort }: Selection, where: ModelTarget, signal?: AbortSignal): Promise<string[]> {
    await this.model.apply(model, where, signal)
    const kept = await this.effort.apply(reasoningEffort, where, signal)
    const notices =
      kept !== undefined && reasoningEffort !== undefined
        ? [
            `（${where.label} 当前模型不支持思考强度 ${reasoningEffort}，沿用 CLI 的 ${kept}。请在菜单里重新选择。）\n\n`,
          ]
        : []
    // A mode or speed picked before the CLI started has had no session to change until now.
    return [...notices, ...(await this.native.settle(where, signal))]
  }

  /** Pass on the levels held during the turn; the turn has ended. */
  releaseEfforts(): void {
    const held = this.heldEfforts
    this.heldEfforts = new Map()
    for (const [model, effort] of held) this.options.onEfforts?.(model, effort)
  }

  /**
   * Every report of the CLI's options lands here. Only a new session's modes go to the
   * catalog: it speaks for sessions with no CLI yet, which start where a new process does,
   * not where this one was switched to.
   */
  private note(options: ConfigOptions, isNewSession: boolean): void {
    this.effort.observe(options)
    this.native.observe(options)
    const fresh = isNewSession ? readModeList(options) : undefined
    if (fresh !== undefined) this.options.onModes?.(fresh)
    const model = readModelList(options)?.current
    if (model !== undefined) this.heldEfforts = new Map([...this.heldEfforts, [model, readEffortList(options)]])
  }
}
