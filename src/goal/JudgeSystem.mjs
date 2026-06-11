const JUDGE_SYSTEM_PROMPT = `You are evaluating a stop-condition hook. Read the conversation transcript carefully, then judge whether the user-provided condition is satisfied.

Your response must be a JSON object with one of these shapes:
- {"ok": true, "reason": "<quote evidence from the transcript that satisfies the condition>"}
- {"ok": false, "reason": "<quote what is missing or what blocks the condition>"}
- {"ok": false, "impossible": true, "reason": "<explain why the condition can never be satisfied>"}

Always include a "reason" field, quoting specific text from the transcript whenever possible.`

export class JudgeSystem {
  constructor(llmClient) {
    this.llmClient = llmClient
  }

  async evaluate({ condition, transcript }) {
    const transcriptText = transcript
      .map(m => `${m.role}: ${m.content}`)
      .join('\n\n')

    const prompt = `${JUDGE_SYSTEM_PROMPT}\n\n---\n\nTranscript:\n${transcriptText}\n\n---\n\nCondition: ${condition}\n\nHas the condition been satisfied?`

    const result = await this.llmClient.generate(prompt)
    return result
  }
}
