// Minimal .tgz extractor using only Node built-ins (zlib + tar parsing).
// Usage: node extract-tgz.cjs <tgz> <dest>
const { createReadStream } = require('fs')
const { createWriteStream, mkdirSync, rmSync } = require('fs')
const { join, dirname } = require('path')
const { createGunzip } = require('zlib')

const [tgz, dest] = [process.argv[2], process.argv[3]]
if (!tgz || !dest) { console.error('usage: extract-tgz.cjs <tgz> <dest>'); process.exit(2) }

rmSync(dest, { recursive: true, force: true })

// tar header is 512 bytes; ustar has 'ustar' magic at offset 257.
// Each file: 512 header + N*512 data (padded).
const files = []
let buf = Buffer.alloc(0)
let state = 'header'
let pending = null

const gunzip = createGunzip()
const stream = createReadStream(tgz)

gunzip.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk])
  while (true) {
    if (state === 'header') {
      if (buf.length < 512) break
      const header = buf.subarray(0, 512)
      buf = buf.subarray(512)
      const name = header.toString('utf8', 0, 100).replace(/\0/g, '')
      if (!name) { state = 'done'; break } // empty header = end
      const sizeStr = header.toString('utf8', 124, 136).replace(/\0/g, '').trim()
      const size = parseInt(sizeStr || '0', 8)
      const type = String.fromCharCode(header[156])
      pending = { name, size, type }
      state = 'data'
    } else if (state === 'data') {
      if (!pending) break
      const blocks = Math.ceil(pending.size / 512)
      const need = blocks * 512
      if (buf.length < need) break
      const data = buf.subarray(0, pending.size)
      buf = buf.subarray(need)
      if (pending.type === '0' || pending.type === '\0') {
        files.push({ name: pending.name, data })
      }
      pending = null
      state = 'header'
    } else break
  }
})

gunzip.on('end', () => {
  for (const f of files) {
    // strip leading "package/" (npm tarballs nest under package/)
    const rel = f.name.replace(/^package\//, '')
    if (!rel || rel.endsWith('/')) continue
    const out = join(dest, rel)
    mkdirSync(dirname(out), { recursive: true })
    require('fs').writeFileSync(out, f.data)
  }
  console.log(`extracted ${files.length} files to ${dest}`)
})

stream.pipe(gunzip)
