/**
 * Token counts as the harness's meters write them, shared by the context and token meters.
 * @module dsh-ccgui/client/token-format
 */

/**
 * A token count as the harness's meter writes it: under 1,000 as is, then K or M, with one
 * decimal below 100 of the unit.
 * @param value - token count.
 * @returns the compact count.
 */
export function formatTokens(value: number): string {
  const scaled = (candidate: number): string =>
    candidate >= 100 ? String(Math.round(candidate)) : String(Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

/**
 * A token count in full, with thousands separators, as the harness's panel lists it.
 * @param value - token count.
 * @returns the count, such as `1,190,551`.
 */
export function formatTokensInFull(value: number): string {
  return value.toLocaleString('en-US')
}
