import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import {
  addTeamMember,
  createTeam,
  loadTeam,
  readMailbox,
  writeToMailbox,
} from './teamSystem.mjs'

let tempRoots = []

async function makeTempDir(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempRoots.push(dir)
  return dir
}

async function assertNoAtomicTemps(dir) {
  const files = await readdir(dir)
  assert.deepEqual(files.filter(file => file.startsWith('.') && file.endsWith('.tmp')), [])
}

async function withTeamsDir(fn) {
  const previous = process.env.CHOVY_TEAMS_DIR
  const teamsDir = await makeTempDir('team-system-')
  process.env.CHOVY_TEAMS_DIR = teamsDir
  try {
    return await fn(teamsDir)
  } finally {
    if (previous === undefined) delete process.env.CHOVY_TEAMS_DIR
    else process.env.CHOVY_TEAMS_DIR = previous
  }
}

afterEach(async () => {
  await Promise.all(tempRoots.map(dir => rm(dir, { recursive: true, force: true })))
  tempRoots = []
})

describe('team system durability and config boundaries', () => {
  it('stores team config and mailboxes atomically in an isolated directory', async () => {
    await withTeamsDir(async teamsDir => {
      const created = createTeam({ team_name: 'alpha', description: 'test team' })
      assert.equal(created.team_name, 'alpha')

      const member = addTeamMember('alpha', { name: 'builder', subscriptions: ['*'] })
      assert.equal(member.name, 'builder')

      writeToMailbox('alpha', 'builder', { from: 'lead', text: 'ship it' })
      const messages = readMailbox('alpha', 'builder')

      assert.equal(loadTeam('alpha').members.length, 2)
      assert.equal(messages.length, 1)
      assert.equal(messages[0].text, 'ship it')
      await assertNoAtomicTemps(join(teamsDir, 'alpha'))
      await assertNoAtomicTemps(join(teamsDir, 'alpha', 'mailboxes'))
    })
  })

  it('fails instead of overwriting malformed mailbox JSON', async () => {
    await withTeamsDir(async teamsDir => {
      createTeam({ team_name: 'alpha' })
      const mailboxPath = join(teamsDir, 'alpha', 'mailboxes', 'builder.json')
      await writeFile(mailboxPath, '{bad json', 'utf-8')

      assert.throws(
        () => writeToMailbox('alpha', 'builder', { from: 'lead', text: 'new message' }),
        /Failed to parse mailbox JSON/
      )
      assert.equal(await readFile(mailboxPath, 'utf-8'), '{bad json')
    })
  })

  it('rejects unsafe team and mailbox names', async () => {
    await withTeamsDir(async () => {
      assert.throws(
        () => createTeam({ team_name: '../escape' }),
        /unsafe path characters/
      )
      createTeam({ team_name: 'alpha' })
      assert.throws(
        () => writeToMailbox('alpha', '../escape', { from: 'lead', text: 'nope' }),
        /unsafe path characters/
      )
    })
  })
})
