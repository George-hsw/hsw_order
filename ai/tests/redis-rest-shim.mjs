// LOCAL TEST HELPER: speaks Upstash's REST format (POST a JSON array, get {"result": ...}) in front of a real Redis over TCP,
// so cache.ts's upstashCache adapter can be tested against real Redis without an Upstash account. Not used in production.
import { createServer } from 'node:http'
import { createConnection } from 'node:net'

const [, , listen = '54332', redisPort = '54331'] = process.argv
const CRLF = String.fromCharCode(13, 10)

const resp = (args) => `*${args.length}${CRLF}${args.map((a) => `$${Buffer.byteLength(String(a))}${CRLF}${a}${CRLF}`).join('')}`

// Minimal RESP reader for the replies GET and SET produce: simple string, error, integer, bulk string, null.
function parse(buf) {
  const eol = buf.indexOf(CRLF), head = buf.toString('utf8', 1, eol), t = String.fromCharCode(buf[0])
  if (t === '+') return head
  if (t === ':') return Number(head)
  if (t === '-') throw new Error(head)
  if (t === '$') { const n = Number(head); return n < 0 ? null : buf.subarray(eol + 2, eol + 2 + n).toString('utf8') } // n counts BYTES, so slice the buffer
  throw new Error('unsupported reply')
}

const call = (args) => new Promise((res, rej) => {
  const chunks = []
  const c = createConnection({ host: '127.0.0.1', port: Number(redisPort) }, () => c.write(resp(args)))
  c.on('data', (d) => {
    chunks.push(d)
    const all = Buffer.concat(chunks)
    // A bulk reply may arrive in pieces: wait until the whole thing is here.
    if (all[0] === 0x24) {
      const eol = all.indexOf(CRLF), n = Number(all.toString('utf8', 1, eol))
      if (eol < 0 || (n >= 0 && all.length < eol + 2 + n + 2)) return
    }
    try { res(parse(all)) } catch (e) { rej(e) }
    c.end()
  })
  c.once('error', rej)
  c.setTimeout(2000, () => { c.destroy(); rej(new Error('redis timeout')) })
})

createServer((req, res) => {
  let body = ''
  req.on('data', (d) => (body += d))
  req.on('end', async () => {
    if (req.headers.authorization !== 'Bearer local-token') { res.writeHead(401).end('{"error":"unauthorized"}'); return }
    try { const result = await call(JSON.parse(body)); res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ result })) }
    catch (e) { res.writeHead(500).end(JSON.stringify({ error: String(e.message) })) }
  })
}).listen(Number(listen), '127.0.0.1')
