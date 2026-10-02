# fixtures

Recorded provider/API response fixtures used by tests and verification (e.g.
the WaveSpeedAI balance-endpoint fixture verified during planning).

Rules:
- fixtures are committed and must **never** contain real API keys or secrets —
  CI greps this directory for key-shaped strings;
- use obviously fake placeholders (`fixture-test-value`) instead.
