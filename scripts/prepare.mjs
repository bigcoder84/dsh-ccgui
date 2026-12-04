// `prepare` runs for a developer's `pnpm install` and also when pnpm installs this plugin
// from a Git URL. For GitHub, pnpm downloads a source archive with no `.git`, and the only
// script it runs is `prepare` (not `prepublishOnly`), so this script has two jobs:
// - install the Git hooks, but only in a checkout: `lefthook install` exits non-zero
//   without a repository, which failed the whole plugin install;
// - build `lib/` when it is missing: it is gitignored, and without it the installed
//   package has no entry point.
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const ENTRY = 'lib/index.js'

function run(command) {
  // The package manager puts node_modules/.bin on PATH for lifecycle scripts.
  execSync(command, { stdio: 'inherit' })
}

// A worktree has a `.git` file rather than a directory; both count.
if (existsSync('.git')) run('lefthook install')

if (!existsSync(ENTRY)) {
  // Run the build script's own command so this never drifts from `pnpm build`, and so
  // it works whichever package manager is preparing the package.
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  run(scripts.build)
}
