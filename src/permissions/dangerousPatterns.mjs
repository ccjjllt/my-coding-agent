// ============================================================
// 危险模式 — 危险命令和操作的检测
// ============================================================

/**
 * 跨平台代码执行命令（可执行任意代码）
 */
export const CROSS_PLATFORM_CODE_EXEC = [
  'python', 'python3', 'python2',
  'node', 'deno', 'tsx',
  'ruby', 'perl', 'php', 'lua',
  'npx', 'bunx',
  'npm run', 'yarn run', 'pnpm run', 'bun run',
  'bash', 'sh',
  'ssh',
]

/**
 * 危险的 Bash 命令模式
 *
 * 注意：裸 `env` 与 `xargs` 不再列入危险模式。
 *   - `env VAR=val cmd` 是标准 Unix 惯用法（临时设置环境变量），
 *     误判会阻塞大量正常操作。
 *   - `xargs` 同理（如 `find . -name x | xargs rm` 已被 `rm` 危险模式覆盖）。
 * 仅当 `env` 显式启动一个 shell 解释器时才视为代码执行逃逸。
 */
export const DANGEROUS_BASH_PATTERNS = [
  ...CROSS_PLATFORM_CODE_EXEC,
  'zsh', 'fish',
  'eval', 'exec',
  'env sh', 'env bash', 'env zsh', 'env fish',
  'sudo',
]

/**
 * 危险的文件操作模式
 *
 * 注意：Bash 工具本身无 cwd 沙箱（path-safety 仅覆盖 FileWrite/Edit/Notebook），
 * 仅靠命令 pattern 匹配挡 cd 逃逸。下列 cd 逃逸模式保守标记为危险（E5）。
 */
export const DANGEROUS_FILE_PATTERNS = [
  'rm -rf',
  'rm -r /',
  'rm -f /',
  'rmdir /',
  'mkfs',
  'dd if=',
  'format',
  // E5：cd 逃出工作区的危险模式（Bash 无 cwd 沙箱的补丁）
  'cd / ',
  'cd /;',
  'cd /&&',
]

/**
 * 危险的 Git 操作模式
 */
export const DANGEROUS_GIT_PATTERNS = [
  'git push --force',
  'git push -f',
  'git reset --hard',
  'git clean -fd',
  'git checkout -- .',
  'git branch -D',
  'git tag -d',
]

/**
 * 危险的权限变更模式
 */
export const DANGEROUS_PERMISSION_PATTERNS = [
  'chmod 777',
  'chmod -R 777',
  'chown -R',
  'chmod +x',
]

/**
 * 检查命令是否包含危险模式
 * @param {string} command
 * @returns {{dangerous: boolean, pattern?: string, category?: string}}
 */
export function checkDangerousPatterns(command) {
  const cmd = command.trim().toLowerCase()

  // 检查文件操作
  for (const pattern of DANGEROUS_FILE_PATTERNS) {
    if (cmd.includes(pattern.toLowerCase())) {
      return { dangerous: true, pattern, category: 'file_destructive' }
    }
  }

  // 检查 Git 操作
  for (const pattern of DANGEROUS_GIT_PATTERNS) {
    if (cmd.includes(pattern.toLowerCase())) {
      return { dangerous: true, pattern, category: 'git_destructive' }
    }
  }

  // 检查权限变更
  for (const pattern of DANGEROUS_PERMISSION_PATTERNS) {
    if (cmd.includes(pattern.toLowerCase())) {
      return { dangerous: true, pattern, category: 'permission_change' }
    }
  }

  // 检查代码执行
  for (const pattern of DANGEROUS_BASH_PATTERNS) {
    // 精确匹配命令开头
    const regex = new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`)
    if (regex.test(cmd)) {
      return { dangerous: true, pattern, category: 'code_execution' }
    }
  }

  return { dangerous: false }
}

/**
 * 检查命令是否为只读操作
 * @param {string} command
 * @returns {boolean}
 */
export function isReadOnlyCommand(command) {
  const cmd = command.trim()

  // 只读命令前缀
  const readOnlyPrefixes = [
    'ls', 'tree', 'find', 'cat', 'head', 'tail', 'less', 'more',
    'wc', 'stat', 'file', 'strings',
    'grep', 'rg', 'ag', 'ack',
    'git status', 'git log', 'git diff', 'git show', 'git branch',
    'git remote', 'git tag',
    'echo', 'printf',
    'which', 'whereis', 'type',
    'pwd', 'whoami', 'id', 'date',
    'du', 'df',
    'ps', 'top', 'htop',
    'curl -I', 'curl --head',
    'wget --spider',
  ]

  return readOnlyPrefixes.some(prefix => {
    if (cmd === prefix) return true
    return cmd.startsWith(`${prefix} `)
  })
}

/**
 * 检查命令是否为危险操作
 * @param {string} command
 * @returns {boolean}
 */
export function isDangerousCommand(command) {
  return checkDangerousPatterns(command).dangerous
}
