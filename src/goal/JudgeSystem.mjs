const JUDGE_SYSTEM_PROMPT = `You are evaluating a stop-condition hook. Read the conversation transcript carefully, then judge whether the user-provided condition is satisfied.

Your response must be a JSON object with one of these shapes:
- {"ok": true, "reason": "<quote evidence>"}
- {"ok": false, "reason": "<quote what is missing>"}
- {"ok": false, "impossible": true, "reason": "<why it can never be satisfied>"}

Always include a "reason" field, quoting specific text from the transcript whenever possible.`

export class JudgeSystem {
  constructor(llmClient) {
    this.llmClient = llmClient
  }

  async evaluate({ condition, transcript }) {
    const transcriptText = (transcript || [])
      .map(m => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`)
      .join('\n\n')

    const prompt = [
      'Transcript:',
      transcriptText,
      '',
      '---',
      '',
      'Condition: ' + condition,
      '',
      'Has the condition been satisfied? Respond with the JSON object.',
    ].join('\n')

    if (!this.llmClient) {
      return { ok: false, reason: 'no llm client configured', error: true }
    }

    if (typeof this.llmClient.generateJson === 'function') {
      try {
        const out = await this.llmClient.generateJson(prompt, {
          system: JUDGE_SYSTEM_PROMPT,
          maxTokens: 512,
        })
        if (out && typeof out === 'object') return out
        return { ok: false, reason: 'judge returned no JSON' }
      } catch (err) {
        return { ok: false, reason: 'judge error: ' + err.message, error: true }
      }
    }

    try {
      const result = await this.llmClient.generate(prompt)
      if (result && typeof result === 'object' && 'ok' in result) return result
      return { ok: false, reason: 'judge legacy adapter returned no verdict' }
    } catch (err) {
      return { ok: false, reason: 'judge error: ' + err.message, error: true }
    }
  }
}