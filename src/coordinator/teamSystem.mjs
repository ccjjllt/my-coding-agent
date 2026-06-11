// ============================================================
// 团队系统 — TeamCreate / TeamDelete / SendMessage
// ============================================================

import { join } from 'path'
import { homedir } from 'os'
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'fs'

/**
 * 团队文件目录
 */
const TEAMS_DIR = join(homedir(), '.my-coding-agent', 'teams')

/**
 * 创建团队
 *
 * @param {object} params
 * @param {string} params.team_name - 团队名
 * @param {string} [params.description] - 团队描述
 * @param {string} [params.agent_type] - 默认 Agent 类型
 * @returns {{team_name: string, team_file_path: string, lead_agent_id: string}}
 */
export function createTeam({ team_name, description, agent_type }) {
  const teamDir = join(TEAMS_DIR, team_name)
  const teamFile = join(teamDir, 'config.json')

  // 检查是否已存在
  if (existsSync(teamFile)) {
    throw new Error(`Team "${team_name}" already exists`)
  }

  // 创建目录
  mkdirSync(teamDir, { recursive: true })
  mkdirSync(join(teamDir, 'mailboxes'), { recursive: true })
  mkdirSync(join(teamDir, 'tasks'), { recursive: true })

  const leadAgentId = `team-lead-${team_name}`
  const teamFileContent = {
    name: team_name,
    description: description || '',
    createdAt: Date.now(),
    leadAgentId,
    members: [{
      agentId: leadAgentId,
      name: 'team-lead',
      agentType: agent_type || 'general-purpose',
      joinedAt: Date.now(),
      cwd: process.cwd(),
      isActive: true,
      subscriptions: ['*'],
    }],
  }

  writeFileSync(teamFile, JSON.stringify(teamFileContent, null, 2), 'utf-8')

  return {
    team_name,
    team_file_path: teamFile,
    lead_agent_id: leadAgentId,
  }
}

/**
 * 删除团队
 *
 * @param {string} team_name - 团队名
 * @returns {{deleted: boolean, team_name: string}}
 */
export function deleteTeam(team_name) {
  const teamDir = join(TEAMS_DIR, team_name)

  if (!existsSync(teamDir)) {
    throw new Error(`Team "${team_name}" not found`)
  }

  // 检查是否有活跃成员（team-lead 除外）
  const team = loadTeam(team_name)
  const activeMembers = team.members.filter(m => m.isActive && m.name !== 'team-lead')

  if (activeMembers.length > 0) {
    // 自动标记为非活跃
    for (const m of team.members) {
      if (m.name !== 'team-lead') m.isActive = false
    }
    saveTeam(team_name, team)
  }

  // 清理目录
  rmSync(teamDir, { recursive: true, force: true })

  return { deleted: true, team_name }
}

/**
 * 加载团队文件
 * @param {string} team_name
 * @returns {object}
 */
export function loadTeam(team_name) {
  const teamFile = join(TEAMS_DIR, team_name, 'config.json')
  if (!existsSync(teamFile)) {
    throw new Error(`Team "${team_name}" not found`)
  }
  return JSON.parse(readFileSync(teamFile, 'utf-8'))
}

/**
 * 保存团队文件
 * @param {string} team_name
 * @param {object} team
 */
function saveTeam(team_name, team) {
  const teamFile = join(TEAMS_DIR, team_name, 'config.json')
  writeFileSync(teamFile, JSON.stringify(team, null, 2), 'utf-8')
}

/**
 * 添加团队成员
 *
 * @param {string} team_name
 * @param {object} member
 * @returns {object}
 */
export function addTeamMember(team_name, member) {
  const team = loadTeam(team_name)

  const newMember = {
    agentId: `${member.name}-${team_name}-${Date.now().toString(36)}`,
    name: member.name,
    agentType: member.agentType || 'general-purpose',
    model: member.model,
    joinedAt: Date.now(),
    cwd: member.cwd || process.cwd(),
    isActive: true,
    subscriptions: member.subscriptions || [],
    ...member,
  }

  team.members.push(newMember)
  saveTeam(team_name, team)

  return newMember
}

/**
 * 移除团队成员
 *
 * @param {string} team_name
 * @param {string} memberName
 */
export function removeTeamMember(team_name, memberName) {
  const team = loadTeam(team_name)
  team.members = team.members.filter(m => m.name !== memberName)
  saveTeam(team_name, team)
}

/**
 * 写入邮箱消息
 *
 * @param {string} team_name
 * @param {string} recipient - 接收者名字
 * @param {object} message
 * @param {string} message.from - 发送者
 * @param {string} message.text - 消息内容
 * @param {string} [message.summary] - 摘要
 */
export function writeToMailbox(team_name, recipient, message) {
  const mailboxDir = join(TEAMS_DIR, team_name, 'mailboxes')
  if (!existsSync(mailboxDir)) {
    mkdirSync(mailboxDir, { recursive: true })
  }

  const mailboxFile = join(mailboxDir, `${recipient}.json`)

  let messages = []
  if (existsSync(mailboxFile)) {
    try { messages = JSON.parse(readFileSync(mailboxFile, 'utf-8')) } catch {}
  }

  messages.push({
    ...message,
    timestamp: Date.now(),
    color: message.color || 'white',
  })

  writeFileSync(mailboxFile, JSON.stringify(messages, null, 2), 'utf-8')
}

/**
 * 读取邮箱消息
 *
 * @param {string} team_name
 * @param {string} agentName
 * @returns {Array}
 */
export function readMailbox(team_name, agentName) {
  const mailboxFile = join(TEAMS_DIR, team_name, 'mailboxes', `${agentName}.json`)
  if (!existsSync(mailboxFile)) return []

  try {
    return JSON.parse(readFileSync(mailboxFile, 'utf-8'))
  } catch {
    return []
  }
}

/**
 * 清空邮箱
 *
 * @param {string} team_name
 * @param {string} agentName
 */
export function clearMailbox(team_name, agentName) {
  const mailboxFile = join(TEAMS_DIR, team_name, 'mailboxes', `${agentName}.json`)
  if (existsSync(mailboxFile)) {
    writeFileSync(mailboxFile, '[]', 'utf-8')
  }
}

/**
 * 广播消息给所有成员
 *
 * @param {string} team_name
 * @param {string} sender - 发送者
 * @param {string} message - 消息内容
 */
export function broadcastMessage(team_name, sender, message) {
  const team = loadTeam(team_name)

  for (const member of team.members) {
    if (member.name === sender) continue
    writeToMailbox(team_name, member.name, {
      from: sender,
      text: message,
      summary: message.slice(0, 100),
    })
  }
}

/**
 * 列出所有团队
 * @returns {string[]}
 */
export function listTeams() {
  if (!existsSync(TEAMS_DIR)) return []

  try {
    return readdirSync(TEAMS_DIR).filter(name => {
      return existsSync(join(TEAMS_DIR, name, 'config.json'))
    })
  } catch {
    return []
  }
}

/**
 * 获取团队状态
 *
 * @param {string} team_name
 * @returns {object}
 */
export function getTeamStatus(team_name) {
  const team = loadTeam(team_name)
  return {
    name: team.name,
    description: team.description,
    memberCount: team.members.length,
    activeMembers: team.members.filter(m => m.isActive).length,
    members: team.members.map(m => ({
      name: m.name,
      agentType: m.agentType,
      isActive: m.isActive,
      agentId: m.agentId?.slice(0, 8),
    })),
  }
}
