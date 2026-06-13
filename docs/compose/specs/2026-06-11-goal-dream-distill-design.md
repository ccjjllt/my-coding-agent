# Goal / Dream / Distill 鈥?璁捐瑙勮寖

## [S1] 闂

褰撳墠绯荤粺缂哄皯锛?- 鍋滄鏉′欢鏈哄埗锛堟棤娉曡瀹氱洰鏍囧苟鑷姩鍒ゆ柇鏄惁瀹屾垚锛?- 鐭ヨ瘑鎻愬彇锛堟棤娉曚粠浼氳瘽鍘嗗彶涓彁鍙栨寔涔呯煡璇嗭級
- 宸ヤ綔娴佹墦鍖咃紙鏃犳硶鍙戠幇骞舵墦鍖呴噸澶嶅伐浣滄祦锛?
## [S2] 瑙ｅ喅鏂规

鍙傝€?Chovy Code 椤圭洰锛屽疄鐜颁笁涓姛鑳斤細

### 鏂囦欢缁撴瀯

```
src/goal/
鈹溾攢鈹€ GoalManager.mjs       # Goal 绠＄悊鍣?鈹斺攢鈹€ index.mjs

src/dream/
鈹溾攢鈹€ DreamManager.mjs      # Dream 绠＄悊鍣?鈹斺攢鈹€ index.mjs

src/distill/
鈹溾攢鈹€ DistillManager.mjs    # Distill 绠＄悊鍣?鈹斺攢鈹€ index.mjs

src/tools/
鈹溾攢鈹€ GoalTool.mjs          # Goal 宸ュ叿
鈹溾攢鈹€ DreamTool.mjs         # Dream 宸ュ叿
鈹斺攢鈹€ DistillTool.mjs       # Distill 宸ュ叿
```

## [S3] Goal 绯荤粺

### 鏁版嵁妯″瀷

```javascript
{
  sessionId: 'ses_abc123',
  condition: '鎵€鏈夋祴璇曢€氳繃',
  react: 0,                    // 瑁佸垽閲嶆柊杩涘叆娆℃暟
  createdAt: 1686480000000,
}
```

### 瑁佸垽绯荤粺

```javascript
// src/goal/JudgeSystem.mjs
export class JudgeSystem {
  constructor(llmClient) {
    this.llmClient = llmClient
  }

  async evaluate({ condition, transcript }) {
    // 浣跨敤鐙珛妯″瀷璇勪及瀵硅瘽鍐呭
    // 杩斿洖 { ok: boolean, impossible?: boolean, reason: string }
  }
}
```

### Goal 宸ュ叿

```
goal set "鏉′欢"        # 璁剧疆鍋滄鏉′欢
goal get               # 鑾峰彇褰撳墠鏉′欢
goal clear             # 娓呴櫎鏉′欢
goal evaluate          # 璇勪及鏄惁婊¤冻
```

## [S4] Dream 绯荤粺

### 宸ヤ綔娴佺▼

1. **Phase 0 - 瀹氫綅鏁版嵁** 鈥?鎼滅储璁板繂鏂囦欢鍜屾暟鎹簱
2. **Phase 1 - 瀹氬悜** 鈥?璇诲彇褰撳墠椤圭洰璁板繂鍜屾鏌ョ偣
3. **Phase 2 - 鏀堕泦** 鈥?浠庤蹇嗘枃浠舵彁鍙栧€欓€夌煡璇?4. **Phase 3 - 楠岃瘉** 鈥?瀵圭収鍘熷杞ㄨ抗楠岃瘉
5. **Phase 4 - 鏁村悎** 鈥?缂栬緫椤圭洰璁板繂
6. **Phase 5 - 娓呯悊** 鈥?鍒犻櫎杩囨椂鏉＄洰

### Dream 宸ュ叿

```
dream                    # 杩愯 Dream 娴佺▼
dream status             # 鏌ョ湅鐘舵€?```

## [S5] Distill 绯荤粺

### 宸ヤ綔娴佺▼

1. **Phase 0 - 瀹氫綅鏁版嵁** 鈥?鎼滅储璁板繂鍜屾暟鎹簱
2. **Phase 1 - 鐩樼偣鐜版湁璧勪骇** 鈥?妫€鏌ュ凡鏈夋妧鑳?鍛戒护
3. **Phase 2 - 鍙戠幇閲嶅宸ヤ綔娴?* 鈥?浠庤蹇嗕腑鍙戠幇妯″紡
4. **Phase 3 - 瀵圭収楠岃瘉** 鈥?瀵圭収鍘熷杞ㄨ抗纭
5. **Phase 4 - 鐭悕鍗?* 鈥?鐢熸垚鍊欓€夊垪琛?6. **Phase 5 - 閫夋嫨鏈€灏忓舰寮?* 鈥?skill/subagent/command
7. **Phase 6 - 鍒涘缓楠岃瘉** 鈥?鍒涘缓骞堕獙璇佽祫浜?
### Distill 宸ュ叿

```
distill                  # 杩愯 Distill 娴佺▼
distill status           # 鏌ョ湅鐘舵€?```

## [S6] 鏂囦欢鍙樻洿

| 鏂囦欢 | 鍙樻洿 |
|------|------|
| `src/goal/GoalManager.mjs` | **鏂板缓** 鈥?Goal 绠＄悊 |
| `src/goal/JudgeSystem.mjs` | **鏂板缓** 鈥?瑁佸垽绯荤粺 |
| `src/dream/DreamManager.mjs` | **鏂板缓** 鈥?Dream 绠＄悊 |
| `src/distill/DistillManager.mjs` | **鏂板缓** 鈥?Distill 绠＄悊 |
| `src/tools/GoalTool.mjs` | **鏂板缓** 鈥?Goal 宸ュ叿 |
| `src/tools/DreamTool.mjs` | **鏂板缓** 鈥?Dream 宸ュ叿 |
| `src/tools/DistillTool.mjs` | **鏂板缓** 鈥?Distill 宸ュ叿 |
| `src/tools/index.mjs` | 娉ㄥ唽鏂板伐鍏?|

## [S7] 娴嬭瘯绛栫暐

- Goal 绠＄悊鍣ㄦ祴璇?- 瑁佸垽绯荤粺娴嬭瘯
- Dream 绠＄悊鍣ㄦ祴璇?- Distill 绠＄悊鍣ㄦ祴璇?- 宸ュ叿娴嬭瘯
- 闆嗘垚娴嬭瘯
