// ============================================================
// SSH �?远程 SSH 支持
// ============================================================

import { exec as execCb } from 'child_process'
import { promisify } from 'util'

const execAsync = promisify(execCb)

export class SSHClient {
  constructor(options = {}) {
    this.host = options.host
    this.port = options.port || 22
    this.user = options.user || process.env.USER || process.env.USERNAME
    this.keyPath = options.keyPath
  }

  async exec(command, options = {}) {
    const args = [
      '-o', 'StrictHostKeyChecking=no',
      '-o', 'ConnectTimeout=10',
      '-p', this.port,
    ]
    if (this.keyPath) args.push('-i', this.keyPath)

    const sshCmd = `ssh ${args.join(' ')} ${this.user}@${this.host} "${command.replace(/"/g, '\\"')}"`
    const { stdout, stderr } = await execAsync(sshCmd, { timeout: options.timeout || 30000 })
    return { stdout: stdout.trim(), stderr: stderr?.trim() || '' }
  }

  async upload(localPath, remotePath) {
    const args = ['-o', 'StrictHostKeyChecking=no']
    if (this.keyPath) args.push('-i', this.keyPath)
    await execAsync(`scp ${args.join(' ')} -P ${this.port} "${localPath}" ${this.user}@${this.host}:"${remotePath}"`)
  }

  async download(remotePath, localPath) {
    const args = ['-o', 'StrictHostKeyChecking=no']
    if (this.keyPath) args.push('-i', this.keyPath)
    await execAsync(`scp ${args.join(' ')} -P ${this.port} ${this.user}@${this.host}:"${remotePath}" "${localPath}"`)
  }

  async test() {
    try {
      await this.exec('echo ok')
      return { connected: true }
    } catch (err) {
      return { connected: false, error: err.message }
    }
  }
}

export function createSSH(options) {
  return new SSHClient(options)
}
