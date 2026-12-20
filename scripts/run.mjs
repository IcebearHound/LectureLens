import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const windows = process.platform === 'win32'
const local = windows ? '.venv/Scripts/python.exe' : '.venv/bin/python'
const python = existsSync(local) ? local : windows ? 'py' : 'python3'
const child = spawnSync(python, ['-X', 'utf8', 'start.py', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
})
if (child.error) console.error(child.error.message)
process.exitCode = child.status ?? 1
