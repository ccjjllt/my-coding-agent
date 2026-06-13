# 瀛愭櫤鑳戒綋绯荤粺 鈥?璁捐瑙勮寖

## [S1] 闂

褰撳墠绯荤粺缂哄皯锛?- 瀛愭櫤鑳戒綋鐢熸垚锛堝彧鑳芥墜鍔ㄨ皟鐢?AgentTool锛?- 鐢熷懡鍛ㄦ湡杩借釜锛堟棤娉曠洃鎺у瓙鏅鸿兘浣撶姸鎬侊級
- 鍙栨秷鏈哄埗锛堟棤娉曞彇娑堟鍦ㄨ繍琛岀殑瀛愭櫤鑳戒綋锛?- 鍚庡彴鎵ц锛堟棤娉曞苟琛屾墽琛屽涓瓙鏅鸿兘浣擄級
- Workflow 妗嗘灦锛堟棤娉曠紪鎺掑鏉傚伐浣滄祦锛?
## [S2] 瑙ｅ喅鏂规

鍙傝€?Chovy Code 椤圭洰锛屽疄鐜板瓙鏅鸿兘浣撶郴缁燂細

### Actor 鏁版嵁妯″瀷

```javascript
{
  sessionId: 'ses_abc123',      // 浼氳瘽 ID
  actorId: 'explore-1',        // 鏅鸿兘浣?ID
  mode: 'subagent',            // peer | subagent | main
  parentActorId: 'main',       // 鐖舵櫤鑳戒綋 ID
  status: 'running',           // pending | running | idle
  lastOutcome: 'success',      // success | failure | cancelled
  lifecycle: 'ephemeral',      // ephemeral | persistent
  agent: 'Explore',            // 鏅鸿兘浣撶被鍨?  description: 'Search codebase', // 鎻忚堪
  contextMode: 'full',         // none | state | full
  background: true,            // 鏄惁鍚庡彴杩愯
  tools: ['read', 'glob'],     // 宸ュ叿鐧藉悕鍗?  turnCount: 3,                // 瀵硅瘽杞暟
  createdAt: 1686480000000,    // 鍒涘缓鏃堕棿
  updatedAt: 1686480001000,    // 鏇存柊鏃堕棿
  completedAt: null,           // 瀹屾垚鏃堕棿
}
```

### 浠诲姟鐘舵€佹満

```
pending 鈫?running 鈫?idle (success/failure/cancelled)
```

### 鏂囦欢缁撴瀯

```
src/actor/
鈹溾攢鈹€ ActorStore.mjs         # SQLite 瀛樺偍
鈹溾攢鈹€ ActorRegistry.mjs      # Actor 娉ㄥ唽琛?鈹溾攢鈹€ SpawnManager.mjs       # 鐢熸垚绠＄悊鍣?鈹斺攢鈹€ index.mjs              # 缁熶竴瀵煎嚭

src/tools/
鈹溾攢鈹€ ActorTool.mjs          # Actor 宸ュ叿
鈹斺攢鈹€ WorkflowTool.mjs       # Workflow 宸ュ叿
```

## [S3] Actor Registry

### 鍔熻兘

- `register` 鈥?娉ㄥ唽 Actor
- `updateStatus` 鈥?鏇存柊鐘舵€?- `updateTurn` 鈥?鏇存柊杞暟
- `get` 鈥?鑾峰彇 Actor
- `listBySession` 鈥?鎸変細璇濆垪鍑?- `listActive` 鈥?鍒楀嚭娲昏穬 Actor
- `listByParent` 鈥?鎸夌埗 Actor 鍒楀嚭
- `renderForAgent` 鈥?娓叉煋缁?Agent 鐪?- `allocateActorId` 鈥?鍒嗛厤 Actor ID

### 瀛ゅ効鎭㈠

鍚姩鏃跺皢鎵€鏈?pending/running Actor 鏍囪涓?idle + failure銆?
### 鍗℃妫€娴?
姣?60 绉掓壂鎻忎竴娆★紝瓒呰繃 5 鍒嗛挓鏈洿鏂扮殑 Actor 瑙﹀彂 ActorStuck 浜嬩欢銆?
## [S4] Spawn Manager

### 鐢熸垚娴佺▼

1. 鍒嗛厤 Actor ID
2. 鍒涘缓瀛愪細璇?3. 娉ㄥ唽 Actor
4. 鍚庡彴鎵ц锛堝鏋?background=true锛?
### 鍙栨秷鏈哄埗

- 鍙戦€佸彇娑堜俊鍙?- 绛夊緟 Actor 鍝嶅簲
- 鏇存柊鐘舵€佷负 cancelled

## [S5] Actor 宸ュ叿

### Shell 鍛戒护鏍煎紡

```
actor spawn "description" --type Explore --background
actor list
actor get <actor_id>
actor status <actor_id>
actor cancel <actor_id>
actor wait <actor_id> [--timeout 60000]
```

### JSON 鏍煎紡

```json
{
  "operation": {
    "action": "spawn",
    "description": "Search codebase",
    "agent_type": "Explore",
    "background": true
  }
}
```

## [S6] Workflow 宸ュ叿

### 鎿嶄綔

- `run` 鈥?鍚姩宸ヤ綔娴?- `status` 鈥?鏌ヨ鐘舵€?- `wait` 鈥?绛夊緟瀹屾垚
- `cancel` 鈥?鍙栨秷宸ヤ綔娴?
## [S7] 鏂囦欢鍙樻洿

| 鏂囦欢 | 鍙樻洿 |
|------|------|
| `src/actor/ActorStore.mjs` | **鏂板缓** 鈥?SQLite 瀛樺偍 |
| `src/actor/ActorRegistry.mjs` | **鏂板缓** 鈥?Actor 娉ㄥ唽琛?|
| `src/actor/SpawnManager.mjs` | **鏂板缓** 鈥?鐢熸垚绠＄悊鍣?|
| `src/actor/index.mjs` | **鏂板缓** 鈥?缁熶竴瀵煎嚭 |
| `src/tools/ActorTool.mjs` | **鏂板缓** 鈥?Actor 宸ュ叿 |
| `src/tools/WorkflowTool.mjs` | **鏂板缓** 鈥?Workflow 宸ュ叿 |
| `src/tools/index.mjs` | 娉ㄥ唽鏂板伐鍏?|

## [S8] 娴嬭瘯绛栫暐

- Actor Store CRUD 娴嬭瘯
- Actor Registry 娴嬭瘯
- Spawn Manager 娴嬭瘯
- Actor 鐢熷懡鍛ㄦ湡娴嬭瘯
- 鍙栨秷鏈哄埗娴嬭瘯
- 鍚庡彴鎵ц娴嬭瘯
- Workflow 宸ュ叿娴嬭瘯
