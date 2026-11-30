/**
 * The tiny allow-expression language of the egress rules: `ip` and `country` compared with
 * `==` / `!=`, joined by `&&` / `||` and parentheses, e.g. `country == "DE" && ip == "203.0.113.7"`.
 * Nothing else parses, so a rule can never run code.
 * @module dsh-ccgui/usage/egress-rule
 */

import { isIP } from 'node:net'

const MAX_RULE_LENGTH = 512
const COUNTRY_PLACEHOLDER = 'ZZ'
const regionNames = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' })

/** What a rule tests; an absent or unreadable field is unknown, not a mismatch. */
export interface EgressFacts {
  readonly ip?: unknown
  readonly country?: unknown
}

/** True or false when the facts decide it; undefined when a needed field is unknown. */
export type EgressRule = (egress: EgressFacts) => boolean | undefined

/** A canonical IPv4 or IPv6 address; a zone index (`%en0`) is not an egress address. */
export function normalizeIp(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.includes('%')) return undefined
  const family = isIP(value)
  if (family === 4) return value
  return family === 6 ? new URL(`http://[${value}]/`).hostname.slice(1, -1) : undefined
}

/** A known two-letter region code, upper-cased. */
export function normalizeCountry(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^[A-Za-z]{2}$/.test(value)) return undefined
  const code = value.toUpperCase()
  return code !== COUNTRY_PLACEHOLDER && regionNames.of(code) ? code : undefined
}

// Undefined represents an unknown field. AND/OR use three-valued logic so a missing field
// cannot satisfy a comparison by accident (including !=), but a known true OR branch can pass.
const and = (a: boolean | undefined, b: boolean | undefined): boolean | undefined => {
  if (a === false || b === false) return false
  return a === true && b === true ? true : undefined
}
const or = (a: boolean | undefined, b: boolean | undefined): boolean | undefined => {
  if (a === true || b === true) return true
  return a === false && b === false ? false : undefined
}

function invalid(): never {
  throw new SyntaxError('Invalid egress rule')
}

/** A recursive-descent parser over the token stream; `current` is the token being looked at. */
class RuleParser {
  private readonly token = /\s*(ip|country|==|!=|&&|\|\||\(|\)|"[A-Za-z0-9.:]+")/y
  private pos = 0
  private current: string | undefined

  constructor(private readonly expression: string) {
    this.next()
  }

  parse(): EgressRule {
    const evaluate = this.disjunction()
    if (this.current !== undefined) invalid()
    return evaluate
  }

  /** Read through a method: `next()` moves the cursor, which narrowing on the field cannot see. */
  private at(token: string): boolean {
    return this.current === token
  }

  private next(): void {
    this.token.lastIndex = this.pos
    const match = this.token.exec(this.expression)
    if (!match && this.expression.slice(this.pos).trim()) invalid()
    this.current = match?.[1]
    this.pos = match ? this.token.lastIndex : this.expression.length
  }

  private disjunction(): EgressRule {
    let evaluate = this.conjunction()
    while (this.at('||')) {
      this.next()
      const left = evaluate
      const right = this.conjunction()
      evaluate = (egress) => or(left(egress), right(egress))
    }
    return evaluate
  }

  private conjunction(): EgressRule {
    let evaluate = this.primary()
    while (this.at('&&')) {
      this.next()
      const left = evaluate
      const right = this.primary()
      evaluate = (egress) => and(left(egress), right(egress))
    }
    return evaluate
  }

  private primary(): EgressRule {
    if (!this.at('(')) return this.comparison()
    this.next()
    const evaluate = this.disjunction()
    if (!this.at(')')) invalid()
    this.next()
    return evaluate
  }

  private comparison(): EgressRule {
    const field = this.current
    if (field !== 'ip' && field !== 'country') return invalid()
    this.next()
    const op = this.current
    if (op !== '==' && op !== '!=') return invalid()
    this.next()
    const literal = this.current
    if (!literal?.startsWith('"')) return invalid()
    const normalize = field === 'ip' ? normalizeIp : normalizeCountry
    const expected = normalize(literal.slice(1, -1)) ?? invalid()
    this.next()
    return (egress) => {
      const actual = normalize(egress[field])
      if (actual === undefined) return undefined
      return op === '==' ? actual === expected : actual !== expected
    }
  }
}

/**
 * Compile a rule. Empty input means no restriction.
 * @param expression - the saved rule; anything but a string is refused.
 * @returns the rule, or null for an empty one.
 * @throws {SyntaxError} for anything that is not a well-formed rule.
 */
export function compileEgressRule(expression: unknown): EgressRule | null {
  if (typeof expression !== 'string' || expression.length > MAX_RULE_LENGTH) invalid()
  if (!expression.trim()) return null
  return new RuleParser(expression).parse()
}
