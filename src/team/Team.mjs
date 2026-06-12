// ============================================================
// Team �?团队协作系统
// �?Agent 协作 + 任务分配 + 结果聚合
// ============================================================

import { EventEmitter } from 'events'
import { randomBytes } from 'crypto'
import { getEventBus } from '../bus/index.mjs'
import { getGlobalState } from '../state/index.mjs'

/**
 * @typedef {Object} TeamTask
 * @property {string} id - 任务 ID
 * @property {string} name - 任务
   * @property {string} prompt - 执行提示
   * @property {string} assignee - 分配给谁
 * @property {'pending'|'running'|'completed'|'failed'} status
 * @property {any} result - 执行结果
 * @property {string} [error] - 错误信息
 * @property {number} startTime
 * @property {number} [endTime]
 */

export class Team extends EventEmitter {
  constructor(name, options = {}) {
    super()
    this.id = `team_${randomBytes(4).toString('hex')}`
    this.name = name
    this.members = new Map()
    this.tasks = []
    this.maxParallel = options.maxParallel || 3
    this.eventBus = getEventBus()
    this.globalState = getGlobalState()
    this.created = Date.now()
  }

  addMember(agent, role = 'member') {
    this.members.set(agent.name, { agent, role, joinedAt: Date.now(), status: 'idle' })
    this.emit('member:added', { name: agent.name, role })
    this.eventBus.publish('team:member:added', { teamId: this.id, name: agent.name })
    return this
  }

  removeMember(name) {
    this.members.delete(name)
    this.emit('member:removed', { name })
  }

  getMember(name) {
    return this.members.get(name)
  }

  listMembers() {
    return Array.from(this.members.entries()).map(([name, data]) => ({ name, ...data }))
  }

  /**
   * 分配任务给成�?   */
  assignTask(task, memberName) {
    const member = this.members.get(memberName)
    if (!member) throw new Error(`Member not found: ${memberName}`)

    const assignment = {
      id: `task_${randomBytes(4).toString('hex')}`,
      name: task.name || task.prompt?.slice(0, 50) || 'unnamed',
      prompt: task.prompt,
      assignee: memberName,
      status: 'pending',
      assignedAt: Date.now(),
      result: null,
      error: null,
    }
    this.tasks.push(assignment)
    this.emit('task:assigned', assignment)
    this.eventBus.publish('team:task:assigned', { teamId: this.id, task: assignment })
    return assignment
  }

  /**
   * 并行执行所有待处理任务
   */
  async executeAll(runAgentFn) {
    const pending = this.tasks.filter(t => t.status === 'pending')
    const results = []

    // 分批执行
    for (let i = 0; i < pending.length; i += this.maxParallel) {
      const batch = pending.slice(i, i + this.maxParallel)
      const batchResults = await Promise.allSettled(
        batch.map(task => this._executeTask(task, runAgentFn))
      )
      results.push(...batchResults)
    }

    return results
  }

  /**
   * 执行单个任务
   */
  async _executeTask(task, runAgentFn) {
    const member = this.members.get(task.assignee)
    if (!member) throw new Error(`Member not found: ${task.assignee}`)

    task.status = 'running'
    task.startTime = Date.now()
    member.status = 'busy'
    this.emit('task:start', task)

    try {
      const result = await runAgentFn({
        prompt: task.prompt,
        agentDef: member.agent,
        context: { teamId: this.id, taskId: task.id },
      })

      task.status = 'completed'
      task.result = result
      task.endTime = Date.now()
      member.status = 'idle'
      this.emit('task:complete', task)
      this.eventBus.publish('team:task:complete', { teamId: this.id, task })
      return result
    } catch (err) {
      task.status = 'failed'
      task.error = err.message
      task.endTime = Date.now()
      member.status = 'idle'
      this.emit('task:failed', task)
      this.eventBus.publish('team:task:failed', { teamId: this.id, task, error: err.message })
      throw err
    }
  }

  /**
   * 聚合所有任务结�?   */
  aggregateResults() {
    return this.tasks.map(t => ({
      task: t.name,
      assignee: t.assignee,
      status: t.status,
      result: t.result,
      duration: t.endTime ? t.endTime - t.startTime : null,
    }))
  }

  /**
   * 获取团队状态摘�?   */
  getStatus() {
    return {
      id: this.id,
      name: this.name,
      members: this.listMembers().length,
      tasks: {
        total: this.tasks.length,
        pending: this.tasks.filter(t => t.status === 'pending').length,
        running: this.tasks.filter(t => t.status === 'running').length,
        completed: this.tasks.filter(t => t.status === 'completed').length,
        failed: this.tasks.filter(t => t.status === 'failed').length,
      },
    }
  }

  broadcast(message) {
    this.emit('broadcast', { message, timestamp: Date.now() })
    this.eventBus.publish('team:broadcast', { teamId: this.id, message })
  }
}

export class TeamManager extends EventEmitter {
  constructor() {
    super()
    this.teams = new Map()
    this.eventBus = getEventBus()
  }

  createTeam(name, options) {
    const team = new Team(name, options)
    this.teams.set(team.id, team)
    this.emit('team:created', team)
    this.eventBus.publish('team:created', { id: team.id, name })
    return team
  }

  getTeam(id) {
    return this.teams.get(id)
  }

  listTeams() {
    return Array.from(this.teams.values())
  }

  disbandTeam(id) {
    this.teams.delete(id)
    this.emit('team:disbanded', { id })
  }

  getStatus() {
    return Array.from(this.teams.values()).map(t => t.getStatus())
  }
}

const _instance = new TeamManager()
export function getTeamManager() { return _instance }
