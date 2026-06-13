# Runtime Event Contract

Chovy Code exposes runtime progress as events. The same event names are used by the CLI JSONL mode, the TUI runtime, and SDK-style integrations that consume `QueryEngine.submitMessage()`.

The compatibility rule is additive: consumers should ignore unknown event types and unknown fields. Removing an event, renaming a field, or changing a field's meaning is a breaking change and requires a product version bump.

The machine-readable source of truth is `src/query/event-contract.mjs`. The regression suite scans runtime sources so newly yielded events must be added to the contract deliberately.

## CLI JSONL Envelope

`chovy run --format json` writes one JSON object per line:

```json
{"type":"text_delta","data":{"text":"hello"}}
```

Most engine events use `{ "type": string, "data": object | null }`. CLI wrapper events add top-level metadata:

```json
{"type":"run_start","sessionId":"...","provider":"mimo_anthropic","model":"mimo-v2.5-pro","mode":"build","restoredMessages":0}
{"type":"run_complete","sessionId":"...","stats":{},"tokenUsage":{}}
{"type":"error","error":"message"}
```

## Engine Events

| Event | Stable fields | Meaning |
| --- | --- | --- |
| `user_message` | `data.text` | A user message was accepted by the engine. |
| `token_estimate` | `data.tokens` | Estimated transcript token count before a model call. |
| `token_warning` | `data.level`, `data.percent` | Context-window warning state. |
| `context_blocked` | `data.message`, `data.tokens`, `data.percent` | The turn cannot continue without compaction. |
| `compact_start` | `data.reason`, `data.tokens`, `data.percent` | Automatic compaction started. |
| `compact_end` | `data.compactCount`, `data.freed` | Automatic compaction completed. |
| `compact_failed` | none | Automatic compaction failed. |
| `text_delta` | `data.text` | Assistant streamed text. Concatenate deltas for final text. |
| `tool_use_start` | `data.id`, `data.name` | The model started a tool call. |
| `usage` | additive usage fields | Provider or engine token/cost usage update. |
| `aborted` | `data.reason` when available | The active turn was cancelled. |
| `goal_continue` | `data.reason` | Goal hook requested another turn. |
| `turn_complete` | `data.reason` | A model or tool-use turn completed. |
| `tools_start` | `data.count` | Tool execution phase started. |
| `tool_result` | `data.name`, `data.result` | A tool result was appended to the transcript. |
| `max_turns_reached` | `data.maxTurns` | The engine stopped after the configured turn limit. |

## Tool Orchestration Events

`runTools()` is an internal but documented surface for tests and future SDK usage.

| Event | Stable fields | Meaning |
| --- | --- | --- |
| `batch_start` | `data.count`, `data.concurrent` | A concurrent read-only tool batch started. |
| `tool_start` | `data.name`, `data.id` | A serial tool started. |
| `tool_result` | `data.block`, `data.message` | A tool finished with a transcript message. |
| `aborted` | `data.reason` | Tool execution stopped because the signal was aborted. |

## Consumer Guidance

- Treat event order as progress-oriented, not transactional. Persist conversation state from session APIs or final engine state, not from individual progress events alone.
- Render `text_delta` incrementally and tolerate empty or repeated chunks from provider adapters.
- Use `tool_use_start` for optimistic UI and `tool_result` for completion UI; tools can fail and still produce a `tool_result` message with an error flag inside the transcript content.
- Handle `aborted`, `context_blocked`, and `max_turns_reached` as terminal states for the current user request.
- Ignore fields you do not recognize. New usage metrics and tool metadata may be added without a breaking change.
