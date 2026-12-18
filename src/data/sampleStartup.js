import { runDeterministicAudit } from '../utils/deterministicAudit.js';

// Invented company, competitors, and figures. Not a real market snapshot.
export const sampleStartup = Object.freeze({
  name: 'FlowPulse SaaS',
  synthetic: true,
  draft: `# FlowPulse SaaS | Seed investor brief

## The problem
RevOps teams spend their working day transferring information between disconnected workflows.

## Traction
$42,000 MRR as of November 2026 across 140 paying teams ($300 ARPA).

## Growth
Growing 22% Month-over-Month consistently across H2 2026.

## Customer value
96% customer retention rate proving deep product stickiness.

## Market positioning
The only EU-hosted workflow automation platform under €50/seat.

## Operational outcomes
Cuts onboarding operations time by 68% for mid-market RevOps teams.

## Financial discipline
18.5 months of cash runway at current net burn of $14,000/month.`,
  csv: `Month,Gross_Signups,Active_Paying_Teams,MRR_USD,Churned_Teams,Expansion_USD,Contraction_USD,Net_Burn_USD,Cash_Balance_USD,Churned_MRR_USD
2025-12,150,48,12000,2,500,150,22500,464000,500
2026-01,180,52,13000,2,600,200,22000,442000,500
2026-02,195,58,14500,3,700,250,21750,420250,750
2026-03,230,65,16250,3,800,250,20500,399750,750
2026-04,250,72,18000,3,950,300,20100,379650,750
2026-05,300,82,21507.92,4,1000,400,19650,360000,1000
2026-06,320,89,24045.86,4,1200,450,19000,341000,1000
2026-07,345,97,26000,4,1300,600,18000,323000,1080
2026-08,385,105,28000,5,1400,700,17500,305500,1250
2026-09,410,112,30737.70,5,1500,750,16500,289000,1400
2026-10,550,125,37500,5,2000,950,16000,273000,1500
2026-11,490,140,42000,5,500,3500,14000,259000,1500`,
  notes: `Synthetic competitor market snapshot (as of 2026-11-30).
RelayFlow EU | EU-hosted workflow automation platform | Frankfurt-hosted tier launched October 2026 | €39/seat/month | targets European RevOps teams.
OrbitOps | US-hosted workflow automation platform | €49/seat/month | operational analytics and connectors.
Northstack | Stockholm-hosted workflow automation platform | €65/seat/month | enterprise audit trails.`,
});

// Replay is computed from the exact sample inputs, not a canned pretend AI success.
export function getSampleReplay() {
  const result = runDeterministicAudit(sampleStartup);
  return {
    ...result,
    receipt: { ...result.receipt, mode: 'sample_replay' },
    fallbackReason: 'Synthetic FlowPulse fixture; zero live model calls. Findings and questions are deterministic.',
  };
}

export const sampleReplay = getSampleReplay();
