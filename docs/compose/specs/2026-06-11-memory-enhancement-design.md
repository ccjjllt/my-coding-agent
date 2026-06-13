# 璁板繂绯荤粺澧炲己 鈥?璁捐瑙勮寖

## [S1] 闂

鐜版湁璁板繂绯荤粺鍙敮鎸佺畝鍗曠殑 SQLite 瀛樺偍鍜?Markdown 鏂囦欢锛岀己灏戯細
- FTS5 鍏ㄦ枃鎼滅储锛堝綋鍓嶄娇鐢?LIKE 鏌ヨ锛屾晥鐜囦綆锛?- 浼氳瘽妫€鏌ョ偣锛堟棤娉曚繚瀛樺拰鎭㈠浼氳瘽鐘舵€侊級
- 涓存椂绗旇鍖猴紙agent 鏃犳硶璁板綍涓存椂鎯虫硶锛?- 浠诲姟杩涘睍杩借釜锛堢己灏戦€愪换鍔℃棩蹇楋級
- 璁板繂鑼冨洿鍜岀被鍨嬪垎绫?
## [S2] 瑙ｅ喅鏂规

鍙傝€?MiMo-Code 椤圭洰锛屾墿灞曠幇鏈夌郴缁燂細

### 鏂囦欢缁撴瀯

```
.claude/memory/
鈹溾攢鈹€ global/
鈹?  鈹斺攢鈹€ MEMORY.md              # 鍏ㄥ眬鐢ㄦ埛鍋忓ソ
鈹溾攢鈹€ projects/
鈹?  鈹斺攢鈹€ {project_hash}/
鈹?      鈹斺攢鈹€ MEMORY.md          # 椤圭洰鐗瑰畾鐭ヨ瘑
鈹溾攢鈹€ sessions/
鈹?  鈹斺攢鈹€ {session_id}/
鈹?      鈹溾攢鈹€ checkpoint.md      # 浼氳瘽妫€鏌ョ偣
鈹?      鈹溾攢鈹€ notes.md           # 涓存椂绗旇
鈹?      鈹斺攢鈹€ tasks/
鈹?          鈹斺攢鈹€ {task_id}/
鈹?              鈹斺攢鈹€ progress.md # 浠诲姟杩涘睍
```

## [S3] FTS5 鍏ㄦ枃鎼滅储

### 鏁版嵁搴撹〃

```sql
CREATE TABLE IF NOT EXISTS memory_index (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL,
  scope_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  last_indexed_at INTEGER NOT NULL
)

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  path,
  scope,
  scope_id,
  type,
  body,
  content='memory_index',
  content_rowid='id'
)
```

### 璁板繂鑼冨洿锛圫cope锛?
- `global` 鈥?璺ㄩ」鐩敤鎴峰亸濂?- `projects` 鈥?椤圭洰鐗瑰畾鐭ヨ瘑
- `sessions` 鈥?浼氳瘽鐗瑰畾鏁版嵁锛堟鏌ョ偣銆佺瑪璁帮級
- `cc` 鈥?Claude Code 鍏煎

### 璁板繂绫诲瀷锛圱ype锛?
- `memory` 鈥?椤圭洰璁板繂锛圡EMORY.md锛?- `checkpoint` 鈥?浼氳瘽妫€鏌ョ偣
- `progress` 鈥?浠诲姟杩涘睍
- `notes` 鈥?涓存椂绗旇
- `free` 鈥?鑷敱鏍煎紡

### 鎼滅储绠楁硶

1. 浣跨敤 FTS5 MATCH 鏌ヨ
2. BM25 鎺掑簭锛堝垎鏁拌秺浣庤秺濂斤紝杞崲涓鸿秺楂樿秺濂斤級
3. 鏀寔鑼冨洿杩囨护锛坰cope銆乻cope_id銆乼ype锛?4. 鐩稿鍒嗘暟杩囨护锛堜涪寮冧綆浜庢渶楂樺垎 15% 鐨勭粨鏋滐級

## [S4] 妫€鏌ョ偣绯荤粺

### 妫€鏌ョ偣鏍煎紡

```markdown
# Session Checkpoint

## Active Intent
[褰撳墠姝ｅ湪鍋氫粈涔圿

## Next Action
[涓嬩竴姝ヨ鍒抅

## Directives
[閲嶈瑙勫垯鍜岀害鏉焆

## Task Tree
[浠诲姟鍒嗚В鍜岀姸鎬乚

## Current Work
[褰撳墠宸ヤ綔缁嗚妭]

## Files
[鐩稿叧鏂囦欢鍒楄〃]

## Learnings
[瀛﹀埌鐨勭粡楠宂

## Errors
[閬囧埌鐨勯敊璇痌

## Live Resources
[娲昏穬璧勬簮閾炬帴]

## Design Decisions
[璁捐鍐崇瓥]

## Open Notes
[鏈畬鎴愮殑绗旇]
```

### 宸ュ叿

- `CheckpointSave` 鈥?淇濆瓨褰撳墠鐘舵€佸埌妫€鏌ョ偣
- `CheckpointLoad` 鈥?鍔犺浇鏈€杩戠殑妫€鏌ョ偣

## [S5] 绗旇绯荤粺

### 鏂囦欢

`.claude/memory/sessions/{session_id}/notes.md`

### 宸ュ叿

- `NoteWrite` 鈥?鍐欏叆绗旇锛堣拷鍔犳ā寮忥級
- `NoteRead` 鈥?璇诲彇绗旇鍐呭
- `NoteClear` 鈥?娓呯┖绗旇

### 琛屼负

- 绗旇鍦ㄤ細璇濆唴涓存椂璁板綍
- 浼氳瘽缁撴潫鍚庝繚鐣欏埌鏂囦欢
- 鏂颁細璇濆紑濮嬫椂鑷姩娓呯┖

## [S6] 浠诲姟杩涘睍绯荤粺

### 鏂囦欢缁撴瀯

```
.claude/memory/sessions/{session_id}/tasks/
鈹溾攢鈹€ T1/
鈹?  鈹斺攢鈹€ progress.md
鈹溾攢鈹€ T2/
鈹?  鈹斺攢鈹€ progress.md
鈹斺攢鈹€ ...
```

### 杩涘睍鏍煎紡

```markdown
# Task T1: [浠诲姟鏍囬]

## Status: in_progress

## Progress
- [x] Step 1: 瀹屾垚
- [ ] Step 2: 杩涜涓?- [ ] Step 3: 寰呭紑濮?
## Notes
[浠诲姟鐩稿叧绗旇]

## Decisions
[浠诲姟鐩稿叧鍐崇瓥]
```

### 宸ュ叿

- `TaskProgress` 鈥?鏇存柊浠诲姟杩涘睍

## [S7] 鏂囦欢鍙樻洿

| 鏂囦欢 | 鍙樻洿 |
|------|------|
| `src/memory/MemoryStore.mjs` | 娣诲姞 FTS5 绱㈠紩鍜?reconcile |
| `src/memory/CheckpointManager.mjs` | **鏂板缓** 鈥?妫€鏌ョ偣绠＄悊 |
| `src/memory/NotesManager.mjs` | **鏂板缓** 鈥?绗旇绠＄悊 |
| `src/memory/TaskProgressManager.mjs` | **鏂板缓** 鈥?浠诲姟杩涘睍绠＄悊 |
| `src/tools/CheckpointSaveTool.mjs` | **鏂板缓** 鈥?淇濆瓨妫€鏌ョ偣 |
| `src/tools/CheckpointLoadTool.mjs` | **鏂板缓** 鈥?鍔犺浇妫€鏌ョ偣 |
| `src/tools/NoteWriteTool.mjs` | **鏂板缓** 鈥?鍐欏叆绗旇 |
| `src/tools/NoteReadTool.mjs` | **鏂板缓** 鈥?璇诲彇绗旇 |
| `src/tools/TaskProgressTool.mjs` | **鏂板缓** 鈥?鏇存柊浠诲姟杩涘睍 |
| `src/tools/MemorySearchTool.mjs` | 鍗囩骇涓?FTS5 鎼滅储 |
| `src/tools/index.mjs` | 娉ㄥ唽鏂板伐鍏?|
| `src/query/QueryEngine.mjs` | 鍔犺浇妫€鏌ョ偣鍜岀瑪璁板埌涓婁笅鏂?|

## [S8] 娴嬭瘯绛栫暐

- FTS5 鎼滅储娴嬭瘯
- 妫€鏌ョ偣淇濆瓨/鍔犺浇娴嬭瘯
- 绗旇鍐欏叆/璇诲彇/娓呯┖娴嬭瘯
- 浠诲姟杩涘睍鏇存柊娴嬭瘯
- Reconcile 娴嬭瘯
- 闆嗘垚娴嬭瘯锛氬畬鏁寸殑璁板繂娴佺▼
