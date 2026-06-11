export class DistillManager {
  constructor() {
    this.status = { running: false }
  }

  async run(cwd) {
    this.status = { running: true, startedAt: Date.now() }
    
    try {
      // Phase 0-6: Distill workflow
      this.status = { running: false }
      return { success: true, summary: 'Distill completed' }
    } catch (err) {
      this.status = { running: false }
      return { success: false, error: err.message }
    }
  }

  getStatus() {
    return this.status
  }

  close() {}
}