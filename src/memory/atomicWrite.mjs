import { mkdir, open, rename, rm } from 'fs/promises'
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'fs'
import { basename, dirname, extname, join } from 'path'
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

export async function atomicWriteWithTempFile(filePath, writer) {
  const dir = dirname(filePath)
  await mkdir(dir, { recursive: true })

  const ext = extname(filePath)
  const name = basename(filePath, ext) || 'file'
  const tempPath = join(dir, `.${name}.${Date.now()}-${randomUUID()}.tmp${ext}`)
  try {
    await writer(tempPath)
    await syncFile(tempPath)
    await rename(tempPath, filePath)
    await syncDirectory(dir)
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => {})
    throw err
  }
}

export function atomicWriteFileSync(filePath, content, encoding = 'utf-8') {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })

  const tempPath = join(dir, `.${Date.now()}-${randomUUID()}.tmp`)
  let fd
  try {
    fd = openSync(tempPath, 'w')
    writeFileSync(fd, content, encoding)
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined

    renameSync(tempPath, filePath)
    syncDirectorySync(dir)
  } catch (err) {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
    try { rmSync(tempPath, { force: true }) } catch {}
    throw err
  }
}

async function syncFile(filePath) {
  let handle
  try {
    handle = await open(filePath, 'r+')
    await handle.sync()
  } finally {
    await handle?.close().catch(() => {})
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

function syncDirectorySync(dir) {
  let fd
  try {
    fd = openSync(dir, 'r')
    fsyncSync(fd)
  } catch {
    // Some platforms/filesystems do not support opening directories for fsync.
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
  }
}
