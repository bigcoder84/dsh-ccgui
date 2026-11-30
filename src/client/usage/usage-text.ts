/**
 * Every piece of text the quota rings show, keyed the way the Host names statuses and failure
 * details, so a detail the Host reports can be looked up directly. The rest of CC GUI is in
 * Chinese only, and so is this.
 * @module dsh-ccgui/client/usage/usage-text
 */

/** Dates and times follow the plugin's language, not the browser's. */
export const DATE_LOCALE = 'zh-CN'

const TEXT: Readonly<Record<string, string>> = {
  aria: '{name} 用量：{summary}',
  remaining: '剩余 {percent}%',
  resetIn: '{time}后重置',
  updated: '更新于 {time}',
  d: '{n}天',
  h: '{n}小时',
  m: '{n}分',
  soon: '即将重置',
  '5h': '5 小时',
  Weekly: '每周',
  Monthly: '每月',
  modelWeekly: '{model} 每周',
  other: '{window}',
  extraUsage: '额外用量',
  credits: '积分',
  noData: '暂无用量数据',
  'rate-limited': '服务商正在限制用量查询，显示上次的数值。',
  'rate-limited-empty': '服务商正在限制用量查询，稍后自动重试。',
  expired: '登录已过期。用对应 CLI 跑一次（或重新登录）即可刷新。',
  usageCheckFailed: '额度查询异常',
  'claude-credential-expired': '本地用量凭证已过期。请在 Claude CLI 中发一条消息，等额度自动刷新。',
  'claude-http-401': 'Claude 额度查询被拒绝（401）。请在 Claude CLI 中发一条消息，等额度自动刷新。',
  'manual-rate-limited': '服务商正在限制用量查询。请稍等一会儿，再点击「刷新 IP」重试。',
  'manual-claude-credential-expired': '本地用量凭证已过期。请在 Claude CLI 中发一条消息，再点击「刷新 IP」重试。',
  'manual-claude-http-401': 'Claude 额度查询被拒绝（401）。请在 Claude CLI 中发一条消息，再点击「刷新 IP」重试。',
  'claude-http-403': 'Claude 额度查询被拒绝（403）。如果持续出现，请检查当前账号能否在 Claude 官网查看用量。',
  'claude-unreachable': '暂时连不上 Claude 额度接口。请检查网络，稍后再查看。',
  'claude-request-failed': '暂时无法查询 Claude 额度。请稍后再查看。',
  'missing-scope': '当前登录令牌无权读取用量（缺少 user:profile 权限）。',
  'request-failed': '用量请求失败。',
  unreachable: '无法连接用量接口。',
  'no-credentials': '未登录。',
  runsOut: '将在 {duration}后耗尽',
  limitReached: '已达限额',
  showClaude: '显示 Claude 额度',
  showCodex: '显示 Codex 额度',
  settingsHint: '关闭服务后，不再查询用量、探测出口或读取该服务的登录凭证。额度显示设置保存在当前应用或浏览器。',
  saveFailed: '无法保存额度显示设置。',
  'egress-mismatch': '出口不匹配',
  'egress-unverified': '无法确认出口',
  egressPaused: '已暂停查询。',
  egressRecovery: '请检查网络后点击下方的刷新图标，或到「CC GUI 设置 → 额度圆环」查看出口规则。',
  usageUnsupported: '当前账号不支持查询额度。',
  egressResetStopped: '未扣除重置次数。',
  egressResetBlocked: '{reason}，未扣除重置次数。',
  egressTitle: '官网探测出口',
  egressDisclaimer: '此结果不代表用量 API 或 CLI 的实际出口。',
  egressHost: '官网域名',
  egressIp: '公网 IP',
  usageDialog: '{name} 额度详情',
  refreshing: '正在刷新用量…',
  'refresh-failed': '无法刷新用量。',
  refreshUsage: '重试用量查询',
  egressCountry: '国家或地区',
  egressCheckedAt: '探测时间',
  egressUnknown: '未知',
  refreshEgress: '刷新 IP',
  egressRefreshing: '正在探测官网公网 IP…',
  egressRefreshed: '公网 IP 已刷新。',
  egressRefreshUnknown: '官网未返回公网 IP，请检查网络后重试。',
  egressRefreshFailed: '无法刷新公网 IP，请重试。',
  autoDetectEgress: '自动探测出口 IP',
  autoDetectSaving: '正在保存探测设置…',
  autoDetectSaveFailed: '无法保存自动探测设置，请重试。',
  autoDetectHint:
    '关闭后，未设置出口规则的服务仍会自动更新额度。已设置规则的服务需点击额度卡片中的刷新图标，通过检查后才会更新额度。',
  manualQuota: '手动更新额度',
  manualQuotaHint: '点击下方的刷新图标，通过出口检查后更新额度。',
  egressRulesTitle: '出口规则',
  egressRuleLabel: '{name} 出口规则',
  egressRuleSave: '保存',
  egressRuleSaveFor: '保存 {name} 出口规则',
  egressRuleSaving: '正在保存…',
  egressRuleSaved: '规则已保存。',
  egressRuleHelp:
    '仅在官网探测出口符合规则时查询用量。此结果不代表用量 API 或 CLI 的实际出口。支持 ip、country（两字母代码）、==、!=、&&、|| 和括号。规则最多 {max} 个字符，留空并保存即可关闭拦截。',
  egressRuleExample: '示例：',
  egressRuleRetry: '重试加载规则',
  egressRuleLoading: '正在加载出口规则…',
  egressRuleLoadFailed: '无法加载出口规则。',
  egressRuleTooLong: '最多输入 {max} 个字符。',
  egressRuleInvalid: '规则无效，请参照示例检查语法和取值。',
  egressRuleRejected: '规则请求被拒绝。',
  egressRuleSaveFailed: '无法保存出口规则。',
  egressRuleSaveUnconfirmed: '无法确认规则是否已保存。',
  resets: '重置次数',
  resetsAvailable: '{count} 次可用',
  resetTitle: '重置',
  resetStatus_available: '可用',
  resetStatus_redeeming: '使用中',
  resetStatus_redeemed: '已使用',
  resetStatus_expired: '已过期',
  resetStatus_unknown: '未知',
  grantedOn: '{date}获得',
  expiresIn: '{time}后过期（{date}）',
  expiredOn: '{date}已过期',
  noExpiry: '无过期时间',
  useReset: '使用一次重置',
  noUsableReset: '没有可用的重置',
  resetReady: '有可用的重置',
  cancel: '取消',
  confirm: '确认使用',
  continue: '继续',
  useAnyway: '仍然使用',
  confirmUse: '将使用 1 次重置（{date}过期的那次），Codex 额度会立即恢复满额，用掉后无法撤销。',
  confirmWaste: 'Codex 当前还剩 {percent}%，现在重置会浪费这部分额度。确定仍要使用吗？',
  resetting: '正在使用重置…',
  outcome_reset: '已重置，Codex 额度已恢复。',
  outcome_nothingToReset: '当前没有需要重置的额度，未扣除次数。',
  outcome_noCredit: '没有可用的重置次数。',
  outcome_alreadyRedeemed: '这次重置已经用过了。',
  'resetError_account-changed': 'Codex 登录的账号已变化，请刷新后再试。',
  'resetError_no-credit': '这次重置已不可用，请刷新后再试。',
  resetError_busy: '已有一个重置正在进行。',
  'resetError_codex-missing': '没有找到 Codex CLI，无法使用重置。',
  resetError_unknown: '结果不确定，请先查看剩余次数再决定是否重试。',
  'resetError_invalid-request': '请求被拒绝。',
}

/** Values filled into a text's `{name}` placeholders. */
export type TextValues = Readonly<Record<string, string | number>>

/** Looks a text up and fills it in; the shape the components take, so tests can swap texts. */
export type Translate = (key: string, values?: TextValues) => string

/** Whether there is a text for this key; Host details without one fall back to a generic note. */
export const hasText = (key: string): boolean => Object.hasOwn(TEXT, key)

/**
 * @param key - the text's key; an unknown key is shown as itself.
 * @param values - what to put in its `{name}` placeholders.
 * @returns the text.
 */
export const t: Translate = (key, values = {}) =>
  (TEXT[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name]
    return value === undefined ? match : String(value)
  })
