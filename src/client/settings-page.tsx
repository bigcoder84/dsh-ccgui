/**
 * The plugin's section inside the harness's Settings dialog: a header with the version and
 * contact pills, then one tab per group of options: the CLI switcher's order and choice of
 * providers (cli-prefs-section.tsx), the AI commit message's model and prompt
 * (commit-settings-section.tsx), the quota rings' providers and egress checks
 * (usage/usage-settings-section.tsx), the switches for the plugin's interface additions
 * (features-section.tsx), and 插件更新: updating the plugin from git (plugin-update-section.tsx),
 * where the install allows it, above the release notes paged by version (release-notes-section.tsx).
 * The dialog owns the chrome, title and scrolling; this renders content only.
 * @module dsh-ccgui/client/settings-page
 */

import type { ReactElement, ReactNode } from 'react'
import { IconSlidersTwoOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { CliPrefs } from './cli-prefs.ts'
import type { CliSwitches } from './cli-switches.ts'
import { CLI_PREFS_STYLES, CliPrefsSection } from './cli-prefs-section.tsx'
import type { CommitSettingsApi } from './commit-settings-api.ts'
import { COMMIT_SETTINGS_STYLES, CommitSettingsSection } from './commit-settings-section.tsx'
import type { FeatureSettings } from './feature-settings.ts'
import { FeaturesSection } from './features-section.tsx'
import type { PluginUpdateApi } from './plugin-update-api.ts'
import { PLUGIN_UPDATE_STYLES, PluginUpdateSection, usePluginUpdatable } from './plugin-update-section.tsx'
import { RELEASE_NOTES_STYLES, ReleaseNotesSection } from './release-notes-section.tsx'
import { SETTINGS_ABOUT_STYLES, SettingsAbout } from './settings-about.tsx'
import { SETTINGS_TABS_STYLES, SettingsTabs } from './settings-tabs.tsx'
import type { SettingsTab } from './settings-tabs.tsx'
import { UsageSettingsSection } from './usage/index.ts'
import type { UsageStore } from './usage/index.ts'
import type { BackgroundSettingsApi } from './background/index.ts'

export const SETTINGS_TITLE = 'CC GUI 设置'
const CLI_TAB_LABEL = 'CLI 列表'
const COMMIT_TAB_LABEL = '提交信息'
const USAGE_TAB_LABEL = '额度圆环'
const FEATURES_TAB_LABEL = '界面交互'
export const UPDATE_TAB_LABEL = '插件更新'
const PAGE_CLASS = 'dsh-ccgui-settings'

// Type sizes and colors follow the harness's own settings sections (e.g. ModelsSection): a
// 16px section heading, 14px intro, and rows sized like the neighbouring fields. The options
// column already pads 24px and scrolls, so the section must not add page chrome of its own.
export const SETTINGS_PAGE_STYLES = `
.${PAGE_CLASS} { display: flex; flex-direction: column; gap: 12px; box-sizing: border-box; max-width: 720px; color: var(--dsw-alias-label-primary); }
.${PAGE_CLASS}-header { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; }
.${PAGE_CLASS} h1 { margin: 0; color: var(--dsw-alias-label-primary); font-size: 16px; line-height: 24px; font-weight: 500; }
.${PAGE_CLASS}-intro { margin: 0 0 12px; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px; }
.${PAGE_CLASS}-list { margin: 0; padding: 0; list-style: none; }
/* The host paints an on switch with the brand color, which is near-white in the dark theme;
   a green track (with a white thumb) reads as "on" at a glance in both themes. */
.${PAGE_CLASS} [role="switch"][aria-checked="true"] { background: var(--dsw-alias-state-success-primary, #2da44e); }
.${PAGE_CLASS} [role="switch"][aria-checked="true"] > span { background: #fff; }
.${PAGE_CLASS}-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; }
.${PAGE_CLASS}-row + .${PAGE_CLASS}-row { border-top: 0.5px solid var(--dsw-alias-border-l2); }
.${PAGE_CLASS}-title { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 500; line-height: 20px; }
.${PAGE_CLASS}-stack { display: flex; flex-direction: column; gap: 28px; }
.${PAGE_CLASS}-desc { margin-top: 2px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; }
${SETTINGS_TABS_STYLES}${CLI_PREFS_STYLES}${COMMIT_SETTINGS_STYLES}${SETTINGS_ABOUT_STYLES}${RELEASE_NOTES_STYLES}${PLUGIN_UPDATE_STYLES}`

/** A tab whose content needs a service the host may not have; none without it. */
function optionalTab<T>(
  service: T | undefined,
  id: string,
  label: string,
  render: (service: T) => ReactNode,
): readonly SettingsTab[] {
  return service === undefined ? [] : [{ id, label, render: () => render(service) }]
}

/** 插件更新: the update where the install allows it, then the release notes, which every install has. */
function UpdateTab({ api }: { readonly api: PluginUpdateApi | undefined }): ReactElement {
  return (
    <div className={`${PAGE_CLASS}-stack`}>
      {api === undefined ? null : <PluginUpdateSection api={api} />}
      <ReleaseNotesSection />
    </div>
  )
}

/**
 * @param props.settings - the feature settings the switches read and write.
 * @param props.cliPrefs - the CLI switcher order the CLI list reads and writes.
 * @param props.cliSwitches - the plugin's CLI switches the CLI list reads and writes.
 * @param props.commitSettings - the AI commit message settings; absent hides their tab.
 * @param props.usage - the quota rings' state, which holds their settings; absent hides their tab.
 * @param props.backgroundSettings - the background settings; absent leaves their switch out.
 * @param props.pluginUpdate - checks and runs the plugin's update from git; the 插件更新 tab shows
 *   it only for a plugin installed from a local clone or a Git URL, above the release notes.
 * @returns the settings page.
 */
export function SettingsPage({
  settings,
  cliPrefs,
  cliSwitches,
  commitSettings,
  usage,
  backgroundSettings,
  pluginUpdate,
}: {
  readonly settings: FeatureSettings
  readonly cliPrefs: CliPrefs
  readonly cliSwitches: CliSwitches
  readonly commitSettings?: CommitSettingsApi | undefined
  readonly usage?: UsageStore | undefined
  readonly backgroundSettings?: BackgroundSettingsApi | undefined
  readonly pluginUpdate?: PluginUpdateApi | undefined
}): ReactElement {
  const updatable = usePluginUpdatable(pluginUpdate)
  const tabs: readonly SettingsTab[] = [
    { id: 'cli', label: CLI_TAB_LABEL, render: () => <CliPrefsSection prefs={cliPrefs} switches={cliSwitches} /> },
    ...optionalTab(commitSettings, 'commit', COMMIT_TAB_LABEL, (api) => <CommitSettingsSection api={api} />),
    ...optionalTab(usage, 'usage', USAGE_TAB_LABEL, (store) => <UsageSettingsSection store={store} />),
    {
      id: 'features',
      label: FEATURES_TAB_LABEL,
      render: () => <FeaturesSection settings={settings} background={backgroundSettings} />,
    },
    { id: 'update', label: UPDATE_TAB_LABEL, render: () => <UpdateTab api={updatable ? pluginUpdate : undefined} /> },
  ]
  return (
    <div className={PAGE_CLASS}>
      <div className={`${PAGE_CLASS}-header`}>
        <h1>{SETTINGS_TITLE}</h1>
        <SettingsAbout />
      </div>
      <SettingsTabs tabs={tabs} label={SETTINGS_TITLE} />
    </div>
  )
}

/**
 * The glyph of the settings navigation row; the dialog draws the row and its label around it.
 * @param props.size - the edge the settings navigation asks for.
 * @returns the icon.
 */
export function SettingsIcon({ size }: { readonly size?: number }): ReactElement {
  return <IconSlidersTwoOutlineRegular size={size} />
}
