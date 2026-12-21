/**
 * Private bridge to a user-selected, text-generation MCP tool.
 * stdin/stdout only. Never executes server-provided commands. listTools is
 * discovery, not consent to call any tool. No auto-retries of callTool.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

function asText(field) {
  if (field?.type === 'string' || (Array.isArray(field?.type) && field.type.includes('string'))) return field
  return [...(field?.anyOf || []), ...(field?.oneOf || [])].find((f) => f.type === 'string')
}
function choices(field) {
  return (field?.enum || (field?.const ? [field.const] : [])).filter((v) => typeof v === 'string')
}
function describe(tool) {
  const fields = tool.inputSchema.properties || {}
  const arg = ['prompt', 'input', 'text', 'query', 'question', 'messages'].find(
    (name) => fields[name]?.type === (name === 'messages' ? 'array' : 'string'),
  )
  const model = asText(fields.model)
  let effort = ['reasoning_effort', 'reasoningEffort', 'effort'].find((k) => asText(fields[k]))
  if (
    !effort &&
    fields.reasoning?.type === 'object' &&
    asText(fields.reasoning.properties?.effort) &&
    !fields.reasoning.required?.some((k) => k !== 'effort')
  )
    effort = 'reasoning'
  const levels =
    effort && asText(effort === 'reasoning' ? fields.reasoning.properties.effort : fields[effort])
  const required = tool.inputSchema.required ?? []
  if (
    !arg ||
    required.some((k) => k !== arg && !(model && k === 'model') && k !== effort) ||
    tool.annotations?.destructiveHint === true ||
    !/^[a-zA-Z0-9._-]{1,128}$/.test(tool.name)
  )
    return
  return {
    name: tool.name,
    description: (tool.description || '').slice(0, 160),
    arg,
    model: !!model,
    models: choices(model),
    required: required.includes('model'),
    effort: effort || '',
    levels: choices(levels),
    effortRequired: !!effort && required.includes(effort),
  }
}

async function run(request) {
  const url = new URL(request.url)
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
  if (
    !(url.protocol === 'https:' || (local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error()
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: {
      headers: request.key ? { Authorization: 'Bearer ' + request.key } : {},
      redirect: 'error',
    },
    fetch: (resource, init) => fetch(resource, { ...init, redirect: 'error' }),
  })
  const client = new Client({ name: 'LectureLens', version: '1.0' })
  try {
    await client.connect(transport)
    const choices = []
    const visited = new Set()
    let cursor
    do {
      if (visited.has(cursor)) throw Error()
      visited.add(cursor)
      const page = await client.listTools({ cursor })
      choices.push(...page.tools.map(describe).filter(Boolean))
      cursor = page.nextCursor
    } while (cursor)
    if (request.action === 'list') return { tools: choices }
    const tool = choices.find((v) => v.name === request.name)
    if (!tool || (tool.required && !request.model)) return { error: 'schema' }
    const value =
      tool.arg === 'messages'
        ? request.messages
        : request.messages.map((v) => v.role + ':\n' + v.content).join('\n\n')
    const args = { [tool.arg]: value }
    if (
      (request.model && (!tool.model || (tool.models.length && !tool.models.includes(request.model)))) ||
      (request.effort && (!tool.effort || (tool.levels.length && !tool.levels.includes(request.effort)))) ||
      (tool.effortRequired && !request.effort)
    )
      return { error: 'settings' }
    if (tool.model && request.model) args.model = request.model
    if (tool.effort && request.effort)
      args[tool.effort] = tool.effort === 'reasoning' ? { effort: request.effort } : request.effort
    const reply = await client.callTool({ name: tool.name, arguments: args }, undefined, { timeout: 235000 })
    if (reply.isError) return { error: 'refused' }
    const obj = reply.structuredContent
    const body =
      obj?.text ??
      obj?.answer ??
      obj?.output ??
      obj?.result ??
      (obj ||
        reply.content
          .filter((v) => v.type === 'text')
          .map((v) => v.text)
          .join('\n'))
    if (!body) return { error: 'empty' }
    return { answer: typeof body === 'string' ? body : JSON.stringify(body) }
  } finally {
    if (transport.sessionId) await transport.terminateSession().catch(() => {})
    await client.close().catch(() => {})
  }
}

try {
  let body = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) body += chunk
  process.stdout.write(JSON.stringify(await run(JSON.parse(body))))
} catch {
  process.stdout.write(JSON.stringify({ error: 'connection' }))
}
