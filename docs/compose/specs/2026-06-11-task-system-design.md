# 鏍戠姸浠诲姟绯荤粺 鈥?璁捐瑙勮寖

## [S1] 闂

褰撳墠绯荤粺缂哄皯锛?- 鏍戠姸浠诲姟缁撴瀯锛堝彧鏈夋墎骞崇殑浠诲姟鍒楄〃锛?- 浠诲姟鐘舵€佹満锛堝彧鏈?pending/in_progress/done/blocked锛?- 浠诲姟浜嬩欢鏃ュ織
- 涓庢鏌ョ偣绯荤粺鐨勮嚜鍔ㄨ仈鍔?
## [S2] 瑙ｅ喅鏂规

鍙傝€?Chovy Code 椤圭洰锛屽疄鐜版爲鐘朵换鍔＄郴缁燂細

### 浠诲姟鏁版嵁妯″瀷

```javascript
{
  id: 'T1',                    // 浠诲姟 ID (T1, T1.1, T1.2...)
  sessionId: 'ses_abc123',     // 浼氳瘽 ID
  parentTaskId: null,          // 鐖朵换鍔?ID锛堟敮鎸佹爲鐘讹級
  status: 'open',              // open | in_progress | blocked | done | abandoned
  summary: 'Implement FTS5',   // 浠诲姟鎽樿
  owner: 'agent',              // 鎵€鏈夎€?  createdAt: 1686480000000,    // 鍒涘缓鏃堕棿
  lastEventAt: 1686480000000,  // 鏈€鍚庝簨浠舵椂闂?  endedAt: null,               // 缁撴潫鏃堕棿
  cleanupAfter: null,          // 娓呯悊鏃堕棿
}
```

### 浠诲姟浜嬩欢妯″瀷

```javascript
{
  id: 1,                       // 浜嬩欢 ID
  taskId: 'T1',                // 浠诲姟 ID
  at: 1686480000000,           // 浜嬩欢鏃堕棿
  kind: 'created',             // created | started | blocked | unblocked | done | abandoned | renamed
  summary: 'Task created',     // 浜嬩欢鎽樿
}
```

### 浠诲姟鐘舵€佹満

```
open 鈫?in_progress 鈫?done
  鈫?        鈫?blocked 鈫?unblock 鈫?in_progress
  鈫?abandoned
```

## [S3] 浠诲姟娉ㄥ唽琛?
### 鍔熻兘

- `create` 鈥?鍒涘缓浠诲姟锛堟敮鎸佺埗瀛愬叧绯伙級
- `list` 鈥?鍒楀嚭浠诲姟锛堟敮鎸佺姸鎬佽繃婊ゃ€佸寘鍚粓绔姸鎬侊級
- `get` 鈥?鑾峰彇鍗曚釜浠诲姟
- `start` 鈥?寮€濮嬩换鍔?- `block` 鈥?闃诲浠诲姟
- `unblock` 鈥?瑙ｉ櫎闃诲
- `done` 鈥?瀹屾垚浠诲姟
- `abandon` 鈥?鏀惧純浠诲姟
- `rename` 鈥?閲嶅懡鍚嶄换鍔?- `events` 鈥?鑾峰彇浠诲姟浜嬩欢鍘嗗彶

### 浠诲姟 ID 鐢熸垚

- 椤跺眰浠诲姟锛歍1, T2, T3...
- 瀛愪换鍔★細T1.1, T1.2, T2.1...
- 鑷姩妫€娴嬪悓绾т换鍔″苟閫掑

## [S4] 浠诲姟宸ュ叿

### Shell 鍛戒护鏍煎紡

```
task create "Summary" [--parent T1]
task list [status] [--include-terminal]
task get T1
task start T1
task block T1 "reason"
task unblock T1
task done T1 "summary"
task abandon T1 "reason"
task rename T1 "new summary"
```

### JSON 鏍煎紡

```json
{
  "operation": {
    "action": "create",
    "summary": "Implement FTS5",
    "parent_id": "T1"
  }
}
```

## [S5] 妫€鏌ョ偣闆嗘垚

### 浠诲姟杩涘害鍔犺浇

鍦ㄤ笂涓嬫枃閲嶅缓鏃惰嚜鍔ㄥ姞杞戒换鍔¤繘搴︼細

```markdown
## Tasks ledger

- T1 馃攧 鈥?Implement memory system
  - T1.1 鉁?鈥?FTS5 search
  - T1.2 馃攧 鈥?Checkpoint system
  - T1.3 馃數 鈥?Notes system
```

### 棰勭畻鍒嗛厤

浠诲姟杩涘害鍗犱笂涓嬫枃棰勭畻鐨?20%銆?
## [S6] 鏂囦欢鍙樻洿

| 鏂囦欢 | 鍙樻洿 |
|------|------|
| `src/task/TaskRegistry.mjs` | **鏂板缓** 鈥?浠诲姟娉ㄥ唽琛?|
| `src/task/TaskStore.mjs` | **鏂板缓** 鈥?SQLite 瀛樺偍 |
| `src/task/index.mjs` | **鏂板缓** 鈥?缁熶竴瀵煎嚭 |
| `src/tools/TaskTool.mjs` | **鏂板缓** 鈥?浠诲姟宸ュ叿 |
| `src/tools/index.mjs` | 娉ㄥ唽鏂板伐鍏?|
| `src/context/ContextRebuilder.mjs` | 闆嗘垚浠诲姟杩涘害鍔犺浇 |

## [S7] 娴嬭瘯绛栫暐

- 浠诲姟娉ㄥ唽琛?CRUD 娴嬭瘯
- 浠诲姟鐘舵€佹満娴嬭瘯
- 浠诲姟浜嬩欢鏃ュ織娴嬭瘯
- 鏍戠姸浠诲姟缁撴瀯娴嬭瘯
- 浠诲姟宸ュ叿娴嬭瘯
- 妫€鏌ョ偣闆嗘垚娴嬭瘯
