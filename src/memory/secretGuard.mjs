// ============================================================
// Secret Guard（P2.2）— 防止密钥/令牌泄漏到共享记忆
//
// 对标 cc-haha 的 teamMemSecretGuard。team memory 跨成员共享，若误把
// API key/密码/token 写入，会造成凭据泄漏。本模块在写入 team memory 前
// 扫描内容，命中则拒绝并返回检测到的敏感类型。
//
// 检测策略（多层，零依赖）：
//   1. 已知环境变量名后跟赋值（API_KEY=...、TOKEN=...、SECRET=...）
//   2. 高熵字符串（base64/hex 长度 ≥32，像随机生成的凭据）
//   3. 常见凭据前缀（sk-、Bearer、AKIA、ghp_、glpat-、xoxb-）
//   4. 私钥/证书标记（BEGIN ... PRIVATE KEY）
// ============================================================

/** 敏感环境变量名后缀（含这些词的 KEY/VAR 名通常持有凭据） */
const SENSITIVE_NAME_PATTERNS = [
  /[_-]API[_-]?KEY/i,
  /[_-]SECRET/i,
  /[_-]TOKEN/i,
  /[_-]PASSWORD/i,
  /[_-]PASSWD/i,
  /[_-]CREDENTIAL/i,
  /[_-]AUTH/i,
  /^(AWS|GCP|AZURE|ANTHROPIC|OPENAI|DEEPSEEK|GLM|KIMI|MINIMAX|MIMO)_[A-Z]/i,
]

/** 常见凭据前缀（在内容任意位置匹配，不锚定行首） */
const CREDENTIAL_PREFIXES = [
  /sk-[a-zA-Z0-9]{16,}/, // OpenAI / Anthropic
  /Bearer\s+[a-zA-Z0-9._-]{16,}/i,
  /AKIA[0-9A-Z]{16}/, // AWS access key
  /ghp_[a-zA-Z0-9]{20,}/, // GitHub PAT
  /glpat-[a-zA-Z0-9_-]{16,}/, // GitLab PAT
  /xox[baprs]-[a-zA-Z0-9-]{10,}/, // Slack token
  /eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,}/, // JWT
]

/** 私钥/证书标记 */
const PRIVATE_KEY_MARKERS = /-----BEGIN (?:[A-Z ]*)PRIVATE KEY-----/

/**
 * Shannon 熵：检测高熵字符串（随机生成的凭据）。
 * base64/hex 凭据的熵通常 > 4.0。
 */
function shannonEntropy(str) {
  if (!str || str.length < 32) return 0
  const freq = new Map()
  for (const ch of str) freq.set(ch, (freq.get(ch) || 0) + 1)
  let entropy = 0
  const len = str.length
  for (const count of freq.values()) {
    const p = count / len
    entropy -= p * Math.log2(p)
  }
  return entropy
}

/**
 * 扫描文本中是否存在敏感信息。
 *
 * @param {string} content - 待写入 team memory 的内容
 * @returns {{safe: boolean, findings?: Array<{type: string, snippet: string}>}}
 *   safe=true 表示可安全写入；safe=false 时 findings 列出检测到的敏感类型
 */
export function scanForSecrets(content) {
  if (!content || typeof content !== 'string') return { safe: true }
  const findings = []
  const lines = content.split(/\r?\n/)

  // 1. 环境变量赋值（NAME=value）
  for (const line of lines) {
    const m = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*[:=]\s*(\S.{5,})\s*$/)
    if (m && SENSITIVE_NAME_PATTERNS.some(p => p.test(m[1]))) {
      findings.push({ type: 'env-credential', snippet: `${m[1]}=***` })
    }
  }

  // 2. 凭据前缀
  for (const prefixRe of CREDENTIAL_PREFIXES) {
    const m = content.match(prefixRe)
    if (m) {
      findings.push({ type: 'credential-prefix', snippet: `${m[0].slice(0, 8)}***` })
    }
  }

  // 3. 私钥/证书
  if (PRIVATE_KEY_MARKERS.test(content)) {
    findings.push({ type: 'private-key', snippet: '-----BEGIN *** PRIVATE KEY-----' })
  }

  // 4. 高熵 token（提取疑似 base64/hex 的长 token）
  const tokenMatches = content.matchAll(/['"]?([A-Za-z0-9+/=_-]{32,})['"]?/g)
  for (const tm of tokenMatches) {
    const token = tm[1]
    // 跳过明显是文件路径/hash 的（含大量重复字符或全是数字）
    if (/^(\d)\1{20,}|^(0x)?[0-9a-f]{64}$/.test(token)) continue
    const entropy = shannonEntropy(token)
    if (entropy >= 4.0) {
      findings.push({ type: 'high-entropy-token', snippet: `${token.slice(0, 6)}***(entropy=${entropy.toFixed(1)})` })
    }
  }

  return {
    safe: findings.length === 0,
    findings: findings.length ? findings : undefined,
  }
}

/**
 * 便捷封装：断言内容安全（用于写入前的守卫）。
 * @throws {Error} 含敏感信息时抛错（message 列出检测类型）
 */
export function assertNoSecrets(content, context = 'team memory write') {
  const result = scanForSecrets(content)
  if (!result.safe) {
    const types = [...new Set(result.findings.map(f => f.type))].join(', ')
    const err = new Error(`Refused ${context}: detected potential secrets (${types}). Scrub credentials before writing shared memory.`)
    err.code = 'SECRET_DETECTED'
    err.findings = result.findings
    throw err
  }
}
