# Security and privacy

- Local processing is the default. No external application database, no sign-in, no analytics integration.
- Live mode requires explicit consent. It transmits the required claim evidence only to the chosen provider through the same-origin API. Provider retention policies apply.
- Optional browser keys are held in sessionStorage. Hosted keys are environment variables. The application does not persist or log keys; suspected credential patterns are blocked, but detection cannot catch every secret.
- The endpoint rejects cross-site requests, limits payload, source and token sizes and permits at most two provider calls per run. No paid model fallback. An instance-local live limiter allows 12 runs per minute and three concurrent runs; offline is unaffected. Public deployments should add platform rate limits and monitor provider quota abuse; no cross-instance application rate limit is claimed.
- Model responses are checked against a strict server-side data contract. Model-only support is flagged for human review; this cannot guarantee factual accuracy.
- Export requires a valid individual founder decision for all flagged claims. A decision is not independently verified financial advice.
- Run `npm test` and `npm audit`. No known dependency vulnerabilities were reported at review time; this is not a penetration-test certification.
- Report vulnerabilities privately to the repository owner. Never include actual secrets or confidential customer data in issue reports.
