import { sampleReplay } from '../src/data/sampleStartup.js';
console.table(sampleReplay.findings.map(f => ({
  claim: f.claimId, status: f.status, sourceCount: f.evidenceIds.length,
})));
console.log({
  latest: sampleReplay.metrics.latest,
  sixMonthCMGR: sampleReplay.metrics.sixMonthCMGR,
  h2ToDateCMGR: sampleReplay.metrics.h2ToDateCMGR,
  receipt: sampleReplay.receipt,
});
