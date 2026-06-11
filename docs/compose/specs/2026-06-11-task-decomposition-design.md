# Task Decomposition System â€?Design Spec

## [S1] Problem

The agent can plan but can't systematically decompose complex tasks or track progress. When given a large task, it either does everything at once or asks the user what to do next.

**Current state:**
- Plan agent produces read-only planning documents
- Task tool exists but is only used internally by the compose system
- No tool exists for the agent to decompose tasks during a conversation
- No progress tracking visible to the agent or user

## [S2] Solution Overview

Two additions:
1. **TaskDecompose tool** â€?lets the agent break a complex task into subtasks with dependencies
2. **Enhanced Plan agent** â€?adds progress tracking and task status to its output

Both use the existing `Task` tool infrastructure (in-memory state machine).

## [S3] TaskDecompose Tool

### Purpose

Allow the agent to decompose a complex task into manageable subtasks, establish dependencies, and track progress.

### Input Schema

```json
{
  "type": "object",
  "properties": {
    "task": {
      "type": "string",
      "description": "High-level task description"
    },
    "subtasks": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": { "type": "string", "description": "Unique subtask ID (e.g., T1, T2)" },
          "description": { "type": "string", "description": "What this subtask does" },
          "dependencies": {
            "type": "array",
            "items": { "type": "string" },
            "description": "IDs of subtasks that must complete first"
          }
        },
        "required": ["id", "description"]
      },
      "description": "List of subtasks"
    }
  },
  "required": ["task", "subtasks"]
}
```

### Behavior

1. Creates a parent task with the high-level description
2. Creates each subtask as a child of the parent
3. Stores dependencies as metadata on each subtask
4. Returns the task tree with status

### Output

```
Task tree for: "Implement user authentication"

T1: Set up auth database schema (done)
T2: Create user model (done)
T3: Implement login endpoint (in_progress) â†?depends on T1, T2
T4: Add session management (pending) â†?depends on T3
T5: Write integration tests (pending) â†?depends on T3, T4

Progress: 2/5 done, 1 in_progress, 2 pending
```

## [S4] TaskUpdate Tool

### Purpose

Allow the agent to update task status as work progresses.

### Input Schema

```json
{
  "type": "object",
  "properties": {
    "task_id": {
      "type": "string",
      "description": "Task ID to update"
    },
    "status": {
      "type": "string",
      "enum": ["in_progress", "done", "blocked"],
      "description": "New status"
    },
    "notes": {
      "type": "string",
      "description": "Optional notes about the status change"
    }
  },
  "required": ["task_id", "status"]
}
```

### Behavior

1. Updates the task status in memory
2. If status is "done", checks if any dependent tasks can be unblocked
3. Returns confirmation with updated task tree

## [S5] Enhanced Plan Agent

### Changes to `src/agents/built-in/planAgent.mjs`

The Plan agent's system prompt is updated to include:

1. **Task decomposition recommendation** â€?for complex tasks, recommend breaking into subtasks
2. **Progress tracking format** â€?include task status in plan output
3. **Dependency awareness** â€?identify which steps depend on others

### Updated Output Format

```
## Implementation Steps

### Phase 1: Foundation (T1-T3)
1. [T1] Set up database schema
2. [T2] Create data models
3. [T3] Implement base repository

### Phase 2: Business Logic (T4-T6)
4. [T4] Implement service layer â†?depends on T3
5. [T5] Add validation â†?depends on T2
6. [T6] Create API endpoints â†?depends on T4, T5

### Phase 3: Testing (T7-T8)
7. [T7] Write unit tests â†?depends on T4, T5, T6
8. [T8] Write integration tests â†?depends on T6

## Task Status
- T1-T3: Pending (Phase 1)
- T4-T6: Pending (Phase 2)
- T7-T8: Pending (Phase 3)

## Critical Files
- ...

## Risks
- ...
```

## [S6] File Changes

| File | Change |
|------|--------|
| `src/tools/TaskDecomposeTool.mjs` | **NEW** â€?Task decomposition tool |
| `src/tools/TaskUpdateTool.mjs` | **NEW** â€?Update task status tool |
| `src/tools/index.mjs` | Register new tools |
| `src/agents/built-in/planAgent.mjs` | Enhanced system prompt with progress tracking |

## [S7] Dependencies

No new dependencies â€?uses existing Task tool infrastructure.

## [S8] Testing Strategy

- Unit test for TaskDecompose tool (create subtasks, return tree)
- Unit test for TaskUpdate tool (update status, check dependencies)
- Integration test: decompose â†?update â†?verify progress tracking
- Manual test: verify Plan agent output includes task status
