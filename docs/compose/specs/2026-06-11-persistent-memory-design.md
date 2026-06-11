# Persistent Memory System — Design Spec

## [S1] Problem

The agent has no memory across sessions. Each conversation starts from scratch. The existing `.claude/memory.md` is a single flat file that doesn't support structured storage, search, or multi-project organization.

**Current state:**
- `cmdMemory()` in `src/services/repl.mjs` reads/writes a single `.claude/memory.md`
- No structured categories, no search, no access tracking
- No distinction between global user preferences and project-specific knowledge

## [S2] Solution Overview

Hybrid memory system: SQLite for structured, searchable entries + Markdown files for detailed project knowledge.

**SQLite** stores: facts, preferences, decisions, and context metadata — fast queries, deduplication, access tracking.

**Markdown** stores: detailed project notes, architectural decisions, long-form context — human-readable, version-controllable.

The agent gets two new tools (`MemoryWrite`, `MemorySearch`) and memories are automatically loaded into the system prompt at session start.

## [S3] Data Model

### SQLite Table: `memories`

| Column | Type | Description |
|--------|------|-------------|
| `id` | INTEGER PRIMARY KEY | Auto-increment |
| `category` | TEXT | One of: `fact`, `preference`, `decision`, `project_context`, `user` |
| `content` | TEXT | The memory content |
| `project_hash` | TEXT | Null for global memories; hash of project path for project-specific |
| `session_id` | TEXT | Session that created this memory |
| `created_at` | DATETIME | When created |
| `updated_at` | DATETIME | Last modified |
| `last_accessed` | DATETIME | Last time loaded into context |
| `access_count` | INTEGER DEFAULT 0 | How many times accessed |

### Markdown Files

```
.claude/memory/
├── global/           # Cross-project user preferences
│   └── MEMORY.md
├── projects/
│   └── {hash}/       # Per-project detailed notes
│       ├── MEMORY.md
│       └── decisions/
```

- `global/MEMORY.md`: User preferences that apply across all projects
- `projects/{hash}/MEMORY.md`: Project-specific knowledge (architecture, conventions, gotchas)
- `projects/{hash}/decisions/`: Architectural decision records (ADR-style)

## [S4] New Tools

### MemoryWrite

```
name: MemoryWrite
description: Write a memory entry for future sessions
input:
  category: fact | preference | decision | project_context | user
  content: string (the memory)
  scope: global | project (default: project)
```

- Writes to SQLite `memories` table
- If `scope=project`, also appends to the project's `MEMORY.md` (for human readability)
- If `scope=global`, also updates `global/MEMORY.md`
- Returns confirmation with memory ID

### MemorySearch

```
name: MemorySearch
description: Search memories by keyword and category
input:
  query: string (search keywords)
  category: optional (filter by category)
  limit: optional (default: 10)
```

- Searches SQLite with `LIKE` on `content` column
- Filters by category if provided
- Orders by `access_count DESC, updated_at DESC` (popular + recent)
- Returns matching entries with metadata
- Increments `access_count` and updates `last_accessed` for returned entries

## [S5] System Integration

### Session Start Loading

At session start, `QueryEngine` loads memories into the system prompt:

1. Query SQLite for all global memories (`project_hash IS NULL`)
2. Query SQLite for project-specific memories (matched by project hash)
3. Read `global/MEMORY.md` and `projects/{hash}/MEMORY.md`
4. Combine into a memory context block

**Token budget:** ~2000 tokens max. If exceeded, truncate oldest/least-accessed first.

### System Prompt Injection

Memories are injected into the system prompt as:

```
## Memory

### User Preferences
- [pref] Always use TypeScript for new files
- [pref] Prefer functional programming style

### Project Facts
- [fact] The API uses REST, not GraphQL
- [decision] Chose SQLite over PostgreSQL for simplicity

### Recent Decisions
- [decision] 2026-06-11: Implemented memory system with hybrid SQLite + Markdown
```

### Project Hash

Project hash = SHA-256 of the absolute project path, truncated to 12 characters. Stored in `.claude/memory/projects/{hash}/`.

## [S6] File Changes

| File | Change |
|------|--------|
| `src/memory/MemoryStore.mjs` | **NEW** — SQLite CRUD operations |
| `src/memory/MemoryManager.mjs` | **NEW** — Orchestrates loading, searching, writing |
| `src/memory/projectHash.mjs` | **NEW** — Project path hashing |
| `src/tools/MemoryWriteTool.mjs` | **NEW** — MemoryWrite tool |
| `src/tools/MemorySearchTool.mjs` | **NEW** — MemorySearch tool |
| `src/tools/index.mjs` | Register new tools |
| `src/query/QueryEngine.mjs` | Load memories at session start |
| `src/services/repl.mjs` | Update `/memory` command |

## [S7] Dependencies

- `better-sqlite3` — Synchronous SQLite bindings for Node.js (simpler than async alternatives for this use case)
- No other new dependencies

## [S8] Testing Strategy

- Unit tests for `MemoryStore` (CRUD operations)
- Unit tests for `MemoryManager` (loading, searching)
- Integration test: agent writes memory in one session, reads it in next
- Manual test: verify memories appear in system prompt
