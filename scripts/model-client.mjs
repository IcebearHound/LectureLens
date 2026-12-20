/**
 * Private bridge to a user-selected, text-generation MCP tool.
 * stdin/stdout only. Never executes server-provided commands. listTools is
 * discovery, not consent to call any tool. No auto-retries of callTool.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

function describe(tool) {
  const fields = tool.inputSchema.properties || {}
  const arg = ['prompt', 'input', 'text', 'query', 'question', 'messages'].find(
    (name) => fields[name]?.type === (name === 'messages' ? 'array' : 'string'),
  )
  const model = fields.model?.type === 'string'
  const required = tool.inputSchema.required ?? []
  if (
    !arg ||
    required.some((k) => k !== arg && !(model && k === 'model')) ||
    tool.annotations?.destructiveHint === true ||
    !/^[a-zA-Z0-9._-]{1,128}$/.test(tool.name)
  )
    return
  return {
    name: tool.name,
    description: (tool.description || '').slice(0, 160),
    arg,
    model,
    required: required.includes('model'),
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
    if (tool.model && request.model) args.model = request.model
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
