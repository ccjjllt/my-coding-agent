# 模型与服务商

Languages: [English](providers.md) | **简体中文**

| 服务商 | 协议 | 环境变量 | 示例 model id |
|---|---|---|---|
| `anthropic` | Anthropic | `ANTHROPIC_API_KEY` | `anthropic/claude-sonnet-4-20250514` |
| `mimo_anthropic` | Anthropic 兼容 | `MIMO_API_KEY` | `mimo_anthropic/mimo-v2.5-pro` |
| `mimo` | OpenAI 兼容 | `MIMO_API_KEY` | `mimo/mimo-v2.5-pro` |
| `deepseek` | OpenAI 兼容 | `DEEPSEEK_API_KEY` | `deepseek/deepseek-chat` |
| `glm` | OpenAI 兼容 | `GLM_API_KEY` | `glm/glm-4.5` |
| `kimi` | OpenAI 兼容 | `KIMI_API_KEY` | `kimi/kimi-k2` |
| `minimax` | OpenAI 兼容 | `MINIMAX_API_KEY` | `minimax/MiniMax-M2.7` |

## 解析顺序

`src/services/providers.mjs::resolveProvider` 按以下顺序解析当前服务商：

1. 命令行 / 配置中显式的 `provider/model`。
2. 仅给出 model 名时按关键字匹配；裸写 `mimo` 默认走经过校验的
   Anthropic 兼容 MiMo 端点。
3. 都没指定时取首个有 key 的服务商。

## 自建网关

为任意服务商设置 `<PREFIX>_BASE_URL`，例如
`ANTHROPIC_BASE_URL=https://your-gateway`。

## 故障切换

默认开启（`CHOVY_PROXY=1`）。在**首字 token 之前**遇到 5xx / 429 / 网络
错误时，proxy 会把当前服务商置入冷却（30s 起，指数退避至 5 分钟），并切到
下一家同协议服务商。流式中断不自动重试；不同档位的备选由
`CHOVY_AUTOROUTE=1` 选择。
