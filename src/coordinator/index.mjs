// ============================================================
// 多 Agent 协调入口
// ============================================================

export {
  isCoordinatorMode,
  setCoordinatorMode,
  getCoordinatorSystemPrompt,
  getCoordinatorUserContext,
} from './coordinatorMode.mjs'

export {
  createTeam,
  deleteTeam,
  loadTeam,
  addTeamMember,
  removeTeamMember,
  writeToMailbox,
  readMailbox,
  clearMailbox,
  broadcastMessage,
  listTeams,
  getTeamStatus,
} from './teamSystem.mjs'

export {
  BACKEND_TYPES,
  detectBackend,
  isTmuxAvailable,
  isITermAvailable,
  InProcessBackend,
  selectBackend,
} from './swarmRunner.mjs'

export {
  generateCompanion,
  generateName,
  getRandomQuip,
  detectCategory,
  renderCompanion,
  getCompanionPrompt,
} from './buddy.mjs'
