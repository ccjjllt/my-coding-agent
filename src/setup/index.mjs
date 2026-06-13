// ============================================================
// 启动系统入口
// ============================================================

// 环境检查
export {
  checkNodeVersion,
  checkGit,
  isGitRepo,
  getGitInfo,
  checkDirectoryPermissions,
  runAllChecks,
} from './envCheck.mjs'

// 会话管理
export {
  createSessionId,
  Session,
  getCurrentSession,
  createSession,
  endCurrentSession,
} from './session.mjs'

// Hook 快照
export {
  captureHooksConfigSnapshot,
  getHooksConfigFromSnapshot,
  shouldDisableAllHooks,
  shouldAllowManagedHooksOnly,
  resetSnapshot,
} from './hookSnapshot.mjs'

// 文件监听
export {
  startFileWatcher,
  onFileChange,
  stopAllWatchers,
  getWatcherStatus,
  resetWatcherDiagnostics,
} from './fileWatcher.mjs'

// setup 主函数
export {
  setup,
  printStartupInfo,
} from './setup.mjs'
