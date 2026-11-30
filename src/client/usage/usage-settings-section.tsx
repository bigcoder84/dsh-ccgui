/**
 * The settings page's 额度圆环 tab: which providers get a ring, whether the Host checks the
 * website egress automatically, and an optional egress rule per provider. The provider
 * switches are kept in this browser; the egress settings live on the Host and are read when
 * the tab opens. While one setting saves, the others wait: every reply carries them all.
 * @module dsh-ccgui/client/usage/usage-settings-section
 */

import { useEffect, useId, useState } from 'react'
import type { ReactElement } from 'react'
import { Button, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { useStore } from '../store.ts'
import type { SettingsResult } from './usage-api.ts'
import { nameOf } from './usage-model.ts'
import { MAX_RULE_LENGTH } from './usage-store.ts'
import type { UsageState, UsageStore } from './usage-store.ts'
import { t } from './usage-text.ts'
import { PROVIDERS } from './usage-types.ts'
import type { ProviderId } from './usage-types.ts'

const PAGE_CLASS = 'dsh-ccgui-settings'
const INTRO =
  '在左侧边栏用圆环显示 Claude 与 Codex 订阅的剩余额度（外圈每周、内圈 5 小时），悬停或点击查看各窗口的剩余比例、重置时间与用量预测。只读复用本机 CLI 的登录凭证，不刷新、不保存、不上传令牌。'
const RULE_EXAMPLE = 'country == "DE" && ip == "203.0.113.7"'
const RULE_MESSAGES: Readonly<Record<string, string>> = {
  'too-long': 'egressRuleTooLong',
  'invalid-rule': 'egressRuleInvalid',
  'invalid-request': 'egressRuleRejected',
  'save-failed': 'egressRuleSaveFailed',
  'save-unconfirmed': 'egressRuleSaveUnconfirmed',
}
const INVALID_CODES = new Set(['too-long', 'invalid-rule'])

function Row({
  title,
  description,
  children,
}: {
  readonly title: string
  readonly description?: string
  readonly children: ReactElement
}) {
  return (
    <li className={`${PAGE_CLASS}-row`}>
      <div>
        <div className={`${PAGE_CLASS}-title`}>{title}</div>
        {description ? <div className={`${PAGE_CLASS}-desc`}>{description}</div> : null}
      </div>
      {children}
    </li>
  )
}

function ruleMessage(result: SettingsResult): string {
  if (result.ok) return t('egressRuleSaved')
  return t(RULE_MESSAGES[result.code] ?? 'egressRuleSaveFailed', { max: MAX_RULE_LENGTH })
}

/** A rule's draft until it is saved, and how the last save went. */
function useRuleDraft(provider: ProviderId, state: UsageState, store: UsageStore) {
  const [draft, setDraft] = useState<string | null>(null)
  const [result, setResult] = useState<SettingsResult | null>(null)
  const rule = state.rules?.[provider]
  const locked = state.ruleLoad !== 'ready' || Boolean(state.savingRule || state.savingAutoDetect)
  const value = draft ?? rule ?? ''
  const submit = async (): Promise<void> => {
    if (locked || value === rule) return
    setResult(null)
    const saved = await store.saveRule(provider, value)
    if (saved.ok) setDraft((current) => (current === value ? null : current))
    setResult(saved)
  }
  const edit = (next: string): void => {
    setDraft(next)
    setResult(null)
  }
  return { rule, locked, value, result, submit, edit }
}

function RuleInput(props: {
  readonly id: string
  readonly value: string
  readonly disabled: boolean
  readonly readOnly: boolean
  readonly invalid: boolean
  readonly describedBy: string
  readonly edit: (next: string) => void
}): ReactElement {
  return (
    <input
      id={props.id}
      type="text"
      value={props.value}
      disabled={props.disabled}
      readOnly={props.readOnly}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      dir="ltr"
      aria-invalid={props.invalid || undefined}
      aria-describedby={props.describedBy}
      onChange={(event) => props.edit(event.currentTarget.value)}
    />
  )
}

interface RuleFieldProps {
  readonly provider: ProviderId
  readonly state: UsageState
  /** The id of the rule help every field points to. */
  readonly help: string
  readonly store: UsageStore
}

function EgressRuleField({ provider, state, help, store }: RuleFieldProps): ReactElement {
  const { rule, locked, value, result, submit, edit } = useRuleDraft(provider, state, store)
  const id = useId()
  const feedback = `${id}-feedback`
  const saving = state.savingRule === provider
  const name = nameOf(provider)
  const send = (event: { preventDefault(): void }): void => {
    event.preventDefault()
    void submit()
  }
  return (
    <form className="dsh-pu-rule" onSubmit={send}>
      <label htmlFor={id}>{t('egressRuleLabel', { name })}</label>
      <div className="dsh-pu-rule-row">
        <RuleInput
          id={id}
          value={value}
          disabled={rule === undefined}
          readOnly={saving}
          invalid={result !== null && !result.ok && INVALID_CODES.has(result.code)}
          describedBy={result ? `${help} ${feedback}` : help}
          edit={edit}
        />
        {/* Submitting on click as well keeps 保存 working whether or not the host's Button honours `type`. */}
        <Button
          type="submit"
          variant="outline"
          size="sm"
          disabled={locked || value === rule}
          aria-label={saving ? undefined : t('egressRuleSaveFor', { name })}
          onClick={send}
        >
          {t(saving ? 'egressRuleSaving' : 'egressRuleSave')}
        </Button>
      </div>
      {result ? (
        <p id={feedback} role={result.ok ? 'status' : 'alert'}>
          {ruleMessage(result)}
        </p>
      ) : null}
    </form>
  )
}

function DisplaySwitches({ state, store }: { readonly state: UsageState; readonly store: UsageStore }) {
  return (
    <>
      <ul className={`${PAGE_CLASS}-list`}>
        {PROVIDERS.map((provider) => {
          const title = t(provider === 'claude' ? 'showClaude' : 'showCodex')
          return (
            <Row key={provider} title={title}>
              <Switch
                checked={!state.disabled.includes(provider)}
                label={title}
                onChange={(next) => {
                  store.setEnabled(provider, next)
                }}
              />
            </Row>
          )
        })}
      </ul>
      <p className="dsh-pu-settings-note">{t('settingsHint')}</p>
      {state.saveFailed ? <p role="alert">{t('saveFailed')}</p> : null}
    </>
  )
}

function AutoDetectSwitch({ state, store }: { readonly state: UsageState; readonly store: UsageStore }) {
  const locked = state.ruleLoad !== 'ready' || Boolean(state.savingRule || state.savingAutoDetect)
  const title = t('autoDetectEgress')
  let status: string | null = null
  if (state.savingAutoDetect) status = t('autoDetectSaving')
  else if (state.autoDetectSaveFailed) status = t('autoDetectSaveFailed')
  return (
    <>
      <ul className={`${PAGE_CLASS}-list`}>
        <Row title={title} description={t('autoDetectHint')}>
          <Switch
            checked={state.autoDetect}
            label={title}
            disabled={locked}
            onChange={(next) => {
              if (!locked) void store.setAutoDetect(next)
            }}
          />
        </Row>
      </ul>
      <p role={state.autoDetectSaveFailed ? 'alert' : 'status'}>{status}</p>
    </>
  )
}

function EgressRules({ state, store }: { readonly state: UsageState; readonly store: UsageStore }) {
  const help = useId()
  return (
    <>
      <div className="dsh-pu-rule-help">
        <div className="dsh-pu-rule-title">{t('egressRulesTitle')}</div>
        <div id={help}>
          <p>{t('egressRuleHelp', { max: MAX_RULE_LENGTH })}</p>
          <p>
            {t('egressRuleExample')} <code dir="ltr">{RULE_EXAMPLE}</code>
          </p>
        </div>
      </div>
      {state.ruleLoad === 'loading' ? <p role="status">{t('egressRuleLoading')}</p> : null}
      {state.ruleLoad === 'error' ? (
        <>
          <p role="alert">{t('egressRuleLoadFailed')}</p>
          <Button variant="outline" size="sm" className="dsh-pu-rule-retry" onClick={() => void store.loadRules()}>
            {t('egressRuleRetry')}
          </Button>
        </>
      ) : null}
      {PROVIDERS.map((provider) => (
        <EgressRuleField key={provider} provider={provider} state={state} help={help} store={store} />
      ))}
    </>
  )
}

/**
 * @param props.store - the rings' state, which also holds the settings.
 * @returns the tab.
 */
export function UsageSettingsSection({ store }: { readonly store: UsageStore }): ReactElement {
  const state = useStore(store)
  // Read the egress settings when the tab opens, not during background polling or startup.
  useEffect(() => {
    void store.loadRules()
  }, [store])
  return (
    <section className="dsh-pu-settings">
      <p className={`${PAGE_CLASS}-intro`}>{INTRO}</p>
      <DisplaySwitches state={state} store={store} />
      <AutoDetectSwitch state={state} store={store} />
      <EgressRules state={state} store={store} />
    </section>
  )
}
