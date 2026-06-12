export class AutoCheckpoint {
  constructor(checkpointManager, interval = 5) {
    this.checkpointManager = checkpointManager
    this.interval = interval
    this.turnCount = 0
  }

  async shouldCheckpoint() {
    this.turnCount++
    return this.turnCount > this.interval
  }

  async save(sessionId, context) {
    if (this.checkpointManager) {
      await this.checkpointManager.save(sessionId, context)
    }
    this.turnCount = 0
  }
}