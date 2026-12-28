// Runs Vitest with a consistent spelling of the project folder.
//
// Windows quirk: the same folder can appear as "c:\..." or "C:\..." depending
// on how the terminal was opened. Vitest then loads ITSELF twice (once per
// spelling) and every test fails with "Vitest failed to find the current
// suite". Starting Vitest from the upper-case spelling avoids that.
// On Linux/macOS (and in CI) the path is unchanged.
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const upperDrive = (path) => path.replace(/^[a-z]:/, (drive) => drive.toUpperCase())

// BOTH the working folder and Vitest's own file path need the same spelling:
// this script's location may itself be spelled "c:\..." if npm was started that way.
const cwd = upperDrive(process.cwd())
const vitestPackage = createRequire(import.meta.url).resolve('vitest/package.json')
const vitestCli = upperDrive(join(dirname(vitestPackage), 'vitest.mjs'))

const result = spawnSync(process.execPath, [vitestCli, ...process.argv.slice(2)], { cwd, stdio: 'inherit' })
process.exit(result.status ?? 1)
