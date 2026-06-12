export class GoalManager {
  constructor() {
    this.goals = new Map()
  }

  set(sessionId, condition) {
    this.goals.set(sessionId, { condition, react: 0, createdAt: Date.now() })
  }

  get(sessionId) {
    return this.goals.get(sessionId)
  }

  clear(sessionId) {
    this.goals.delete(sessionId)
  }

  bumpReact(sessionId) {
    const goal = this.goals.get(sessionId)
    if (!goal) return 0
    goal.react += 1
    return goal.react
  }
}
