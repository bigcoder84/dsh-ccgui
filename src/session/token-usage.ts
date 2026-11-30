/**
 * The tokens a CLI session has spent, summed over its turns from the `usage` each ACP prompt
 * response carries. Kept apart from the harness's token accounting for the reason
 * read-step gives: a CLI turn of many model requests reports one figure.
 *
 * The figures follow the adapters this plugin ships (Claude and Codex): `inputTokens` leaves
 * out the cached tokens, which come as `cachedReadTokens` and `cachedWriteTokens`. ACP itself
 * does not say whether input includes them, so a CLI that counts them twice would read high.
 * @module dsh-ccgui/session/token-usage
 */

/** Tokens spent, by kind. Input is the part read neither from nor into the cache. */
export interface TokenUsage {
  readonly input: number
  readonly cachedRead: number
  readonly cachedWrite: number
  readonly output: number
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
/** The cache counters are optional in ACP; a CLI without a cache reports none. */
const countOrZero = (value: unknown): number => (isCount(value) ? value : 0)

/**
 * Read one turn's `usage`, checked as the SDK does not validate it.
 * @param usage - the prompt response's `usage`, as the CLI sent it.
 * @returns the figures, or undefined when the CLI reported none it could be read from.
 */
export function readTurnTokens(usage: unknown): TokenUsage | undefined {
  if (!isObject(usage) || !isCount(usage.inputTokens) || !isCount(usage.outputTokens)) return undefined
  return {
    input: usage.inputTokens,
    cachedRead: countOrZero(usage.cachedReadTokens),
    cachedWrite: countOrZero(usage.cachedWriteTokens),
    output: usage.outputTokens,
  }
}

/**
 * Sum two tallies, either of which may be missing.
 * @param a - one tally.
 * @param b - the other.
 * @returns the sum, or undefined when both are missing.
 */
export function addTokens(a: TokenUsage | undefined, b: TokenUsage | undefined): TokenUsage | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return {
    input: a.input + b.input,
    cachedRead: a.cachedRead + b.cachedRead,
    cachedWrite: a.cachedWrite + b.cachedWrite,
    output: a.output + b.output,
  }
}
