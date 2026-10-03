# fixtures

Recorded provider/API response fixtures used by tests and verification (e.g.
the WaveSpeedAI balance-endpoint fixture verified during planning).

Rules:
- fixtures are committed and must **never** contain real API keys or secrets —
  CI greps this directory for key-shaped strings;
- use obviously fake placeholders (`fixture-test-value`) instead.

Fixture → endpoint mapping (the recorded verification, Story 1.3 practice):
- `wavespeed/balance-*.json` — GET /api/v3/balance
- `wavespeed/prediction-submit-200.json` — POST /api/v3/{providerModelId}
- `wavespeed/prediction-result-*.json` — GET /api/v3/predictions/{id}/result
- `wavespeed/prediction-delete-200.json` — POST /api/v3/predictions/delete
- `wavespeed/billings-search-200.json` — POST /api/v3/billings/search
- `openrouter/key-test-*.json` — GET /api/v1/key
- `openrouter/images-200.json` — POST /api/v1/images
- `openrouter/generation-200.json` — GET /api/v1/generation?id= (BYOK semantics verification artifact, AD-6/F2)
- `openrouter/videos-submit-202.json` — POST /api/v1/videos
- `openrouter/videos-poll-*.json` — GET /api/v1/videos/{id}
- `openrouter/chat-completions-200.json` — POST /api/v1/chat/completions
- `openrouter/models-200.json` — GET /api/v1/models (PUBLIC, keyless —
  verified live 2026-10-03; `architecture.output_modalities` filter +
  string-decimal `pricing` mapping, Story 2.2)
- `wavespeed/models-200.json` — GET /api/v3/models (Bearer REQUIRED — keyless
  verified 401; ASSUMED envelope/entry shape, To-verify on first live sync:
  envelope `code` 200, entry `{ id, name, modality, pricing: { price, currency } }`,
  Story 2.2)
