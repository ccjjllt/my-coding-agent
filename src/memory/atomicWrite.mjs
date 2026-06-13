import { mkdir, open, rename, rm } from 'fs/promises'
import { dirname, join } from 'path'
import { randomUUID } from 'crypto'

export async function atomicWriteFile(filePath, content, encoding = 'utf-8') {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })

  const tempPath = join(dir, `.${Date.now()}-${randomUUID()}.tmp`)
  try {
    const handle = await open(tempPath, 'w')
    try {
      await handle.writeFile(content, encoding)
      await handle.sync()
    } finally {
      await handle.close()
    }

    await rename(tempPath, filePath)
    await syncDirectory(dir)
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => {})
    throw err
  }
}

async function syncDirectory(dir) {
  let handle
  try {
    handle = await open(dir, 'r')
    await handle.sync()
  } catch {
    // Some platforms/filesystems do not support opening directories for fsync.
  } finally {
    await handle?.close().catch(() => {})
  }
}
