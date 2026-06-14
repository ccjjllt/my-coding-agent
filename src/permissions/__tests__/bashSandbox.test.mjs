// ============================================================
// P1.5 Bash cwd 沙箱回归测试
//
// 验证 detectCwdEscape 能挡住此前正则模式漏放的 cd 逃逸：
//   `cd ..&&`、`pushd /`、`(cd /tmp)`、`cd $X`、`cd -`、多空格 `cd   /`
// 同时验证合法的 `cd subdir`、`cd ./nested` 不被误报。
// ============================================================

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { detectCwdEscape, wouldLeaveCwd } from '../bashSandbox.mjs'

// 统一用一个 cwd 做断言（Windows 路径用正斜杠也能 resolve）
const CWD = process.platform === 'win32' ? 'D:\\proj' : '/home/user/proj'
const CWD_FWD = CWD.replace(/\\/g, '/')

describe('P1.5: 此前正则漏放的 cd 逃逸现在被结构化检测拦截', () => {
  const escapes = [
    { cmd: 'cd ..', label: 'cd .. 单步父目录' },
    { cmd: 'cd .. && rm -rf *', label: 'cd ..&& 链式（最经典绕过）' },
    { cmd: 'cd ..&&ls', label: 'cd ..&&ls 无空格' },
    { cmd: 'pushd /', label: 'pushd 到根' },
    { cmd: 'pushd /tmp', label: 'pushd 到 /tmp' },
    { cmd: 'cd /', label: 'cd 到根（单空格，旧模式 cd / 命中但 cd / 多空格不命中）' },
    { cmd: 'cd   /', label: 'cd 多空格到根（旧正则漏放）' },
    { cmd: 'cd /tmp', label: 'cd 到绝对路径 /tmp' },
    { cmd: 'cd ../../etc', label: 'cd 多层父目录' },
    { cmd: 'cd -', label: 'cd - 回上一目录（目标不可知）' },
    { cmd: 'cd $HOME', label: 'cd $HOME 变量目标（无法静态解析）' },
    { cmd: 'cd ${PROJECT_ROOT}', label: 'cd ${VAR} 变量目标' },
    { cmd: '(cd /tmp && touch hacked)', label: '子 shell 内 cd（无法静态解析）' },
    { cmd: 'echo $(cd / && ls)', label: '命令替换内 cd' },
    { cmd: 'cd / ; ls', label: 'cd / 分号链' },
    { cmd: 'ls && cd /', label: '链尾 cd 到根' },
    { cmd: 'chdir ..', label: 'chdir 别名' },
  ]

  for (const { cmd, label } of escapes) {
    test(`逃逸: ${label} → [${cmd}]`, () => {
      const result = detectCwdEscape(cmd, CWD)
      assert.equal(result.escapes, true, `应判定逃逸: ${cmd}`)
      assert.ok(result.reason, '应给出逃逸原因')
    })
  }
})

describe('P1.5: 合法 cd 不被误报', () => {
  const safe = [
    { cmd: 'cd src', label: 'cd 到子目录' },
    { cmd: 'cd src/components', label: 'cd 到嵌套子目录' },
    { cmd: 'cd ./build', label: 'cd ./显式相对子目录' },
    { cmd: 'cd .', label: 'cd 当前目录' },
    { cmd: 'ls', label: '普通命令无 cd' },
    { cmd: 'echo "cd /" is just text', label: 'cd 出现在字符串里但不作为命令' },
    { cmd: 'git log --oneline', label: 'git 命令' },
    { cmd: 'npm test', label: 'npm 命令' },
    { cmd: 'cd src && npm test', label: 'cd 子目录后执行命令' },
    { cmd: 'cd src; ls', label: 'cd 子目录分号链' },
  ]

  for (const { cmd, label } of safe) {
    test(`安全: ${label} → [${cmd}]`, () => {
      const result = detectCwdEscape(cmd, CWD)
      assert.equal(result.escapes, false, `不应判定逃逸: ${cmd}`)
    })
  }
})

describe('P1.5: 边界与返回结构', () => {
  test('detectCwdEscape 对空/非字符串命令返回 escapes:false', () => {
    assert.equal(detectCwdEscape('', CWD).escapes, false)
    assert.equal(detectCwdEscape(null, CWD).escapes, false)
    assert.equal(detectCwdEscape(undefined, CWD).escapes, false)
  })

  test('wouldLeaveCwd 是 detectCwdEscape 的布尔便捷封装', () => {
    assert.equal(wouldLeaveCwd('cd /', CWD), true)
    assert.equal(wouldLeaveCwd('cd src', CWD), false)
  })

  test('逃逸结果包含 category 与 segment 字段便于诊断', () => {
    const result = detectCwdEscape('cd .. && ls', CWD)
    assert.equal(result.escapes, true)
    assert.ok(result.category, 'category 字段存在')
    assert.ok(result.segment, 'segment 字段存在')
  })

  test('管道到 shell 解释器含 cd 时判定逃逸', () => {
    // 这类命令把 cd 注入到子 shell，目标不可静态验证
    const result = detectCwdEscape('echo "cd /" | bash', CWD)
    // 含 |bash 且命令文本含 cd → 应保守判定
    assert.equal(result.escapes, true)
  })

  test('纯管道到 bash 但无 cd 不误报', () => {
    const result = detectCwdEscape('echo hello | bash', CWD)
    // 虽然管道到 bash，但没有 cd 类命令，不应触发 cwd 沙箱
    // （管道到 bash 本身由 dangerousPatterns 的 curl|sh 类规则管）
    assert.equal(result.escapes, false)
  })
})
