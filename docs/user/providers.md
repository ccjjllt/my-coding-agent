# Providers

Languages: **English** | [简体中文](providers.zh-CN.md)

| Provider | Protocol | Env var | Sample model id |
|---|---|---|---|
| `anthropic` | Anthropic | `ANTHROPIC_API_KEY` | `anthropic/claude-sonnet-4-20250514` |
| `mimo_anthropic` | Anthropic-compatible | `MIMO_API_KEY` | `mimo_anthropic/mimo-v2.5-pro` |
| `mimo` | OpenAI-compatible | `MIMO_API_KEY` | `mimo/mimo-v2.5-pro` |
| `deepseek` | OpenAI-compatible | `DEEPSEEK_API_KEY` | `deepseek/deepseek-chat` |
| `glm` | OpenAI-compatible | `GLM_API_KEY` | `glm/glm-4.5` |
| `kimi` | OpenAI-compatible | `KIMI_API_KEY` | `kimi/kimi-k2` |
| `minimax` | OpenAI-compatible | `MINIMAX_API_KEY` | `minimax/MiniMax-M2.7` |

## Resolution

`src/services/providers.mjs::resolveProvider` resolves the active provider in
this order:

1. Explicit `provider/model` form on the command line or config.
2. Bare model name -> keyword match. `mimo` defaults to the validated
   Anthropic-compatible MiMo endpoint.
3. First env-configured provider when nothing is specified.

## Self-hosted gateways

Set `<PREFIX>_BASE_URL` for any provider, e.g.
`ANTHROPIC_BASE_URL=https://your-gateway`.

## Fail-over

Default ON (`CHOVY_PROXY=1`). On a transient 5xx / 429 / network error
**before** the first streamed token, the proxy marks the provider as cooled
down (30s base, exponential up to 5 min) and routes to the next same-protocol
provider. After-stream errors are not retried; lower-tier provider routes are
picked by `CHOVY_AUTOROUTE=1`.
