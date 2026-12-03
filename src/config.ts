/**
 * The plugin's configuration: the CLIs it runs, how long it waits for them, and the
 * non-CLI routes behind auto-review and the AI commit message.
 * @module dsh-ccgui/config
 */

import z from '@deepseek-ai/schemastery'
import type { CliAgentConfig } from './session-registry.ts'

/** Plugin configuration. */
export interface Config {
  agents: CliAgentConfig[]
  /** Signal-escalation grace when stopping a CLI, in milliseconds. */
  disposeGraceMs: number
  /** Time after stdin EOF for a CLI to exit by itself, in milliseconds. */
  disposeEofGraceMs: number
  /** Time a cancelled CLI may take to end its turn before it is abandoned, in milliseconds. */
  cancelGraceMs: number
  /** Time a CLI may take to start and accept a session, which must allow for a cold `npx` download. */
  startTimeoutMs: number
  /** Stateless, non-CLI provider for auto-review requests; empty leaves auto-review off. */
  reviewProvider: string
  /** Model on that provider; empty picks its first listed model. */
  reviewModel: string
  /** Non-CLI provider for the 变更 panel's AI commit message; empty falls back to the review route, then the default model. */
  commitProvider: string
  /** Model on that provider; empty picks its first listed model. */
  commitModel: string
  /** System prompt for the AI commit message; empty uses the built-in one. */
  commitPrompt: string
}

/** Its schema, with the defaults the harness fills in. */
export const CONFIG_SCHEMA: z<Config> = z.object({
  agents: z
    .array(
      z.object({
        id: z.string().required(),
        name: z.string().required(),
        command: z.string().required(),
        args: z.array(z.string()).default([]),
        env: z.dict(z.string()).default({}),
      }),
    )
    .default([]),
  disposeGraceMs: z.number().min(1).default(3_000),
  disposeEofGraceMs: z.number().min(1).default(6_000),
  cancelGraceMs: z.number().min(1).default(10_000),
  startTimeoutMs: z.number().min(1).default(120_000),
  reviewProvider: z.string().default(''),
  reviewModel: z.string().default(''),
  commitProvider: z.string().default(''),
  commitModel: z.string().default(''),
  commitPrompt: z.string().default(''),
})
