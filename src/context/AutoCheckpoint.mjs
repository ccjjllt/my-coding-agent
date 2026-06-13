export class AutoCheckpoint {
  constructor(checkpointManager, interval = 5, options = {}) {
    this.checkpointManager = checkpointManager
    this.interval = interval
    this.pressureThreshold = Number.isFinite(options.pressureThreshold) ? options.pressureThreshold : 0.8
    this.turnCount = 0
  }

  async shouldCheckpoint(metrics = {}) {
    this.turnCount++
    if (metrics.force || metrics.beforeCompaction) return true

    const usage = metrics.tokenUsage || metrics
    const percent = Number.isFinite(usage.percent)
      ? usage.percent / (usage.percent > 1 ? 100 : 1)
      : Number.isFinite(usage.used) && Number.isFinite(usage.limit) && usage.limit > 0
        ? usage.used / usage.limit
        : 0
    if (percent >= this.pressureThreshold) return true

    return this.turnCount > this.interval
  }

  async save(sessionId, context) {
    if (this.checkpointManager) {
      await this.checkpointManager.save(sessionId, context)
    }
    this.turnCount = 0
  }
}
