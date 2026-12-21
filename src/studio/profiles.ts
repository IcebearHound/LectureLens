import type { ModelConfig } from '../model'
import { preferences } from '../preferences.ts'
import { linked } from '../service.ts'
import { withReasoning } from './reasoning.ts'

// Credentials stay in this JS context, just like the active connection. A
// refresh, disconnect or explicit "停用 AI" always invalidates these choices.
const connections = new Map<string, ModelConfig>()
type Tuning = Pick<ModelConfig, 'reasoningEffort' | 'temperature' | 'maxCompletionTokens'>
let translator: { id: string; tuning: Tuning } | undefined
let temporary = ''
export function profileId(v: ModelConfig) {
  const kind = v.provider || 'api'
  return JSON.stringify([
    kind,
    v.url.trim(),
    v.name.trim(),
    kind === 'codex' ? v.codexModel || '' : kind === 'mcp' ? v.mcpModel || '' : '',
  ])
}
export function remember(value: ModelConfig) {
  if (value.enabled) connections.set(profileId(value), { ...value })
}
export function clearConnections() {
  connections.clear()
  translator = undefined
  temporary = ''
}
export const profiles = () => Array.from(connections.values())

// A translation target is separate from the default explanation model. Never
// silently substitute another provider when its credentials are no longer here.
export function translationChoice() {
  const method = linked() ? temporary : preferences.get('ll:translation')
  if (method === 'local') return { local: true, model: undefined }
  if (method !== 'ai' || !translator) return
  const connection = connections.get(translator.id)
  // Follow renewed credentials and capabilities, not the latest lesson's
  // sampling parameters. The connection's daily cap still applies.
  if (connection) return { local: false, model: withReasoning({ ...connection, ...translator.tuning }) }
}
export function saveTranslation(model?: ModelConfig) {
  if (model) {
    remember(model)
    const { reasoningEffort, temperature, maxCompletionTokens } = model
    translator = { id: profileId(model), tuning: { reasoningEffort, temperature, maxCompletionTokens } }
  } else translator = undefined
  temporary = model ? 'ai' : 'local'
  if (!linked()) preferences.set('ll:translation', temporary)
}
