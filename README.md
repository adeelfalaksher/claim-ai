# Claim AI

A local-first investor and GTM claim audit workspace. Built for the HETIC AI Agents for Founders Challenge.

Live production: https://claimledger-ai.vercel.app/

## Run locally

Use Node.js 22 and npm.

```sh
npm ci
npm run dev
```

Open the URL Vite prints. No account or API key is required for the local engine or synthetic FlowPulse replay. The Vite development plugin serves the same API as Vercel.

```sh
npm test
npm run audit:sample
npm run build
npm run preview
```

For a standalone API, run `npm run dev:api`.

## Public website and workspace (v2)
The homepage introduces the product, shows an interactive claim checker using the actual deterministic engine and synthetic FlowPulse evidence, explains the four pipeline stages, supported inputs, free access and privacy. The audit workspace starts with blank inputs at /#workspace; the sample replay opens a real audit immediately. /#history reopens local sessions. The visual design uses original artwork and an editorial layout inspired by the referenced site's friendly approach, not copied interface assets.

## Product workflow

- Paste or import Markdown/plain text, a metrics CSV, and competitor notes.
- Run pure JavaScript extraction, CSV parsing, and metric calculations without model calls.
- Audit findings against source evidence in local mode, or opt into the free-model API.
- Review risk classifications, raw evidence references, calculations, and investor questions.
- Resolve every flagged claim individually with a revised claim, a scope footnote, or a minimum 50-character override rationale. No preselected decisions or bulk approvals.
- Export the founder-approved Markdown, timestamped decisions, audit certificate, timed-session comparison and usage disclosure. Human-approved is not independent verification.
- History is opt-in, stored locally, and may be disabled or cleared. Optional API keys live in sessionStorage. Explicit consent is required before sending evidence to the API.

```mermaid
flowchart LR
  A[Draft and sources] --> B[Deterministic JavaScript]
  B --> C{Audit mode}
  C -->|Local| D[Evidence rules and questions]
  C -->|Opt-in| E[Allowlisted free-model API]
  E -->|Unavailable| D
  D --> F[Founder decisions]
  E --> F
  F --> G{Every flagged claim resolved?}
  G -->|No| F
  G -->|Yes| H[Export and disclosure]
```

![Claim AI architecture](docs/architecture.png)

## Deploy to Vercel

```sh
npm ci
npm run build
npx vercel
npx vercel --prod
```

Select Vite, Node 22, build command `npm run build`, and output directory `dist`. The supplied vercel.json and api/audit.js configure the SPA and serverless endpoint. No database or authentication setup. Optional provider credentials belong in Vercel project Environment Variables, not the frontend. Redeploy after changes. The current published instance requires no API keys for local and replay modes; provider keys are not configured.

## Verification

37 Node tests cover deterministic metrics, sample classifications, API handling with mocked providers, conservative evidence mapping, and founder review/export requirements. The production UI was manually exercised with editable homepage examples (11.8% versus 50% six-month CMGR), the six-claim sample, all four founder decisions, custom CSV with correct and incorrect assertions, privacy controls, gated export, server fallback and a narrow mobile viewport. The revised engine also checks explicit CMGR horizons, cash balance, net burn, paying team count and strictly structured competitor category, currency and billing units. No claims without sufficient evidence are automatically certified. A real external LLM response was not verified because no eligible provider credentials were supplied.

## API

POST /api/audit, content-type application/json:

```json
{
  "draft": "Your pitch text",
  "csv": "Month,MRR_USD\n2026-11,42000",
  "notes": "Uploaded competitor notes",
  "provider": "auto",
  "mode": "live",
  "consent": true
}
```

provider: auto, groq, gemini, openrouter. mode: live or offline. Offline is always zero provider calls. The response includes exact claim offsets, named evidence IDs and original CSV line numbers, computed metrics, findings and a transparent receipt. Each finding includes claimId, status, reasoning, evidenceIds, question, and origin. Findings are keyed by claimId, not text duplication.

BYOK: optional x-claimledger-key header with an explicit provider. For Groq or Gemini supply freeTierConfirmed: true only if the account has no paid plan/credits and billing is disabled. The app stores the key in sessionStorage only and never in localStorage. The same-origin Vercel proxy necessarily receives a BYOK key transiently to forward the provider request. No secrets are persisted or logged by application code; do not paste secrets into draft/evidence.

For hosted free-account keys, copy .env.example to .env, then configure secrets in Vercel Environment Variables. Set GROQ_FREE_TIER_CONFIRMED or GEMINI_FREE_TIER_CONFIRMED to true only for genuine free accounts. Do not use a paid account even where a model happens to have included quota. The API cannot independently inspect account billing. An in-memory live limiter allows 12 runs per minute and three concurrent runs per instance; local mode is unaffected. This is not a global distributed rate limit. Also configure platform-level rate limits where available and monitor free quotas. No authentication wall is required. This is not a billing verification service.

Default model allowlist (as of 2026-12-18):
- Groq: openai/gpt-oss-20b, supported strict JSON schema. Original Llama endpoint was retired for free/developer users.
- Gemini: gemini-3.5-flash-lite. The old Gemini 2.5 Flash endpoint is deprecated and redirects to its replacement.
- OpenRouter: meta-llama/llama-3.3-70b-instruct:free. No paid-model fallback.

The provider is selected once per run. No retries, no automatic forwarding to other providers, no external model access without eligible credentials. Strict server-side shape and ID validation for all providers; OpenRouter is JSON-object mode rather than a guaranteed constrained-schema provider. If the provider fails, the engine reports its attempted calls, known usage or null, and actual deterministic findings on the founder's own data. If the second pass fails, preserve valid first-pass findings and flag partial live mode. Zero cost is a configured expectation or free-model rate, not proof of a user's actual bill. A reported nonzero charge stops the run and is disclosed. Always use the actual response fields, not invented dashboard counters.

## Evidence contract

CSV column Month uses YYYY-MM. Other numeric columns must be plain decimals, without currency symbols or separators. Missing fields are null. Churned_MRR_USD is an optional additional field needed for a valid NRR calculation. Logo churn uses prior-month paying teams, not ending teams. ARPA uses paying teams and does not pretend to be person-level ARPU. Burn multiple here is monthly net burn / annualized net new MRR. Runway assumes constant positive net burn. Annualized logo survival is a projection, not observed yearly cohort retention.

Sample is synthetic, 12 months ending November 2026 (Dec 2025 to Nov 2026). H2-to-date June baseline to November is five monthly intervals; May to November is a distinct six-month period. Both yield approximately 11.8% CMGR by construction. November logo retention is 96%, its constant-rate annualized projection is 61.27%, and NRR is 88%.

Offline code uses conservative regex and math rules, not a general semantic model. Claims outside the narrow patterns are UNVERIFIED. An uploaded competitor note is user evidence, not an independent market audit. Live semantic mappings are labelled model-origin, not guaranteed factual entailment. Model-only support remains UNVERIFIED, requiring founder review. Schema validation prevents invented evidence IDs, not every incorrect inference. Human review remains mandatory.

## Limits and privacy

The sample workflow is synthetic. Its cached replay is clearly marked and does not count as a model call. The manual baseline time is editable and illustrative, not an independently measured saving. Data is retained in this browser only if local history is enabled. Live audits send uploaded evidence to the selected provider via the same-origin serverless proxy. Use only authorized data and free-tier credentials. Audit findings and founder revisions are not independent financial assurance. A revised claim is a human decision, not automatically re-verified.

## Competition references

- https://ai-agents-founders-hetic-26.devpost.com/
- https://ai-agents-founders-hetic-26.devpost.com/rules
- https://console.groq.com/docs/changelog
- https://console.groq.com/docs/structured-outputs
- https://ai.google.dev/gemini-api/docs/deprecations
- https://ai.google.dev/gemini-api/docs/pricing
- https://openrouter.ai/meta-llama/llama-3.3-70b-instruct:free

ChatGPT/Codex assisted coding, design, testing and documentation; original illustrations were made with ImageGen. This is declared in the competition submission. Time-saved figures are a hypothetical comparison until measured in a real user session.
