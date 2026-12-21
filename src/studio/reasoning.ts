import type { ModelConfig } from '../model'

// Resolve once in the shared connection, before previews, cache keys and requests.
// An empty string is an explicit "service default", not a missing preference.
export function withReasoning(config: ModelConfig): ModelConfig {
  const tool = config.provider === 'mcp' ? config.capabilities : undefined
  const limits =
    config.provider === 'codex'
      ? config.codexModels?.find((m) => m.name === config.codexModel)?.levels
      : tool?.levels
  const allowed = (level: string) => !limits?.length || limits.includes(level)
  let effort = config.reasoningEffort
  if (config.provider === 'mcp' && !tool?.effort) {
    // Never invent an input field for a tool whose schema doesn't expose one.
    if (tool) effort = undefined
  } else if (effort === undefined || (effort && !allowed(effort))) {
    effort = allowed('high') ? 'high' : undefined
  }
  return { ...config, reasoningEffort: effort }
}
