import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { projectHash, memoryDir } from '../projectHash.mjs'

describe('projectHash', () => {
  it('returns consistent hash for same path', () => {
    const h1 = projectHash('/home/user/project')
    const h2 = projectHash('/home/user/project')
    assert.equal(h1, h2)
  })

  it('returns different hash for different paths', () => {
    const h1 = projectHash('/home/user/project-a')
    const h2 = projectHash('/home/user/project-b')
    assert.notEqual(h1, h2)
  })

  it('returns 12 character hash', () => {
    const h = projectHash('/home/user/project')
    assert.equal(h.length, 12)
  })
})

describe('memoryDir', () => {
  it('returns path with hash', () => {
    const dir = memoryDir('/home/user/project')
    assert.ok(dir.includes(projectHash('/home/user/project')))
  })
})