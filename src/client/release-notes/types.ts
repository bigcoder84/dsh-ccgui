/**
 * The shape of one release's notes on the 版本记录 tab.
 * @module dsh-ccgui/client/release-notes/types
 */

/** One line of a release's notes; the optional `title` is the bold lead-in. */
export interface ReleaseNoteItem {
  readonly title?: string
  readonly text: string
}

/** One heading and its lines. */
export interface ReleaseNoteSection {
  /** The category, e.g. `✨ 新功能`, as the release notes file writes it. */
  readonly heading: string
  readonly items: readonly ReleaseNoteItem[]
}

/** One page of the 版本记录 tab. */
export interface ReleaseNote {
  /** Without the leading `v`, like package.json's version. */
  readonly version: string
  /** The release date, ISO-shaped like the notes file's 发布日期. */
  readonly date: string
  readonly sections: readonly ReleaseNoteSection[]
}

/** In display order: the first page is the newest release. */
