/** Human checkpoint rules and export gate. No UI-dependent bypass. */
export const LABELS = {
  SUPPORTED: 'Supported', CONTRADICTED: 'Contradicted', CHERRY_PICKED: 'Cherry-picked', UNVERIFIED: 'Unverified',
};
export const DECISION_LABELS = { revise: 'Revise claim', narrow: 'Narrow scope / add footnote', keep: 'Keep & justify' };
export function validateDecision(claim, decision) {
  if (!claim || !decision || !Object.hasOwn(DECISION_LABELS, decision.action)) return 'Choose a decision.';
  const text = typeof decision.text === 'string' ? decision.text.trim() : '';
  if (text.length > 4000) return 'Decision text must be under 4,000 characters.';
  if (decision.action === 'revise' && (!text || text === claim.text.trim())) return 'Enter a changed claim, in your own words.';
  if (decision.action === 'narrow' && text.length < 12) return 'Write a meaningful scope or methodology note (at least 12 characters).';
  if (decision.action === 'keep' && text.length < 50) return 'Write at least 50 characters of justification.';
  return null;
}
export function reviewProgress(audit, decisions = {}) {
  if (!audit?.claims?.length || audit.findings?.length !== audit.claims.length) return { total: 0, resolved: 0, ready: false, pending: [] };
  const flagged = audit.findings.filter(f => f.status !== 'SUPPORTED');
  const pending = flagged.filter(f => {
    const claim = audit.claims.find(c => c.id === f.claimId);
    const d = decisions[f.claimId];
    return !d?.savedAt || validateDecision(claim, d) !== null;
  }).map(f => f.claimId);
  return { total: flagged.length, resolved: flagged.length - pending.length, ready: pending.length === 0, pending };
}
export function characterDiff(before, after) {
  const a=[...before], b=[...after];
  let start=0,end=0;
  while(start<a.length && start<b.length && a[start]===b[start]) start++;
  while(end<a.length-start && end<b.length-start && a[a.length-1-end]===b[b.length-1-end]) end++;
  return { prefix:a.slice(0,start).join(''), removed:a.slice(start,a.length-end).join(''), inserted:b.slice(start,b.length-end).join(''), suffix:end?a.slice(a.length-end).join(''):'' };
}
export function finalDraft(input, audit, decisions) {
  if (!reviewProgress(audit, decisions).ready) throw new Error('Resolve all flagged claims before exporting.');
  let result = input.draft;
  const flagged = new Set(audit.findings.filter(f=>f.status!=='SUPPORTED').map(f=>f.claimId));
  for (const c of [...audit.claims].sort((a,b)=>b.start-a.start)) {
    if (input.draft.slice(c.start,c.end)!==c.text) throw new Error('The draft changed after the audit.');
    if (!flagged.has(c.id)) continue;
    const d = decisions[c.id];
    if (d.action === 'revise') result = result.slice(0,c.start)+d.text.trim()+result.slice(c.end);
    if (d.action === 'narrow') result = result.slice(0,c.start)+c.text+' [Scope: '+d.text.trim()+']'+result.slice(c.end);
  }
  return result;
}
const cell = v => String(v ?? 'Not reported').replace(/\|/g,'\\|').replace(/\r?\n/g,' ');
export function timeReport(baseline, seconds) {
  const actual = Math.max(0, Number(seconds) || 0) / 60;
  const manual = Math.max(0, Number(baseline) || 0);
  const saved = manual - actual;
  const pct = manual > 0 ? saved/manual*100 : null;
  return { actual, manual, saved, pct, markdown: '| Time comparison | Minutes |\n|---|---:|\n| Founder-entered manual baseline | '+manual.toFixed(1)+' |\n| Timed Claim AI session | '+actual.toFixed(1)+' |\n| Estimated time saved | '+saved.toFixed(1)+' |\n'+(pct===null?'':'\nEstimated reduction: '+pct.toFixed(1)+'%.')+'\n\nBaseline is self-reported, not independently measured. Session time includes human review.' };
}
export function usageText(r) {
  const tokens = (v, estimate) => v !== null && v !== undefined ? String(v) : estimate !== undefined ? 'Approx. '+estimate+' (not provider-reported)' : 'Not reported';
  return { prompt:tokens(r.promptTokens,r.estimatedPromptTokens), completion:tokens(r.completionTokens,r.estimatedCompletionTokens) };
}
export function disclosure(audit) {
  const r=audit.receipt, t=usageText(r);
  return '# AI disclosure receipt\n\n| Field | Value |\n|---|---|\n'+[
    ['Run mode',r.mode],['Provider',r.provider??'None (local rules)'],['Model ID',r.model??'None'],['Deterministic rules',r.deterministicRules],
    ['API call attempts',r.calls],['Prompt tokens',t.prompt],['Completion tokens',t.completion],
    ['Free-tier basis',r.freeTier],['Runtime cost basis',r.costBasis??'No model calls'],['Configured runtime cost USD',r.runtimeCostUSD?.toFixed(2)],
    ['Provider-reported cost',r.providerReportedCostUSD??(r.calls===0?'0.00 (no calls)':'Not reported')],
  ].map(([k,v])=>'| '+cell(k)+' | '+cell(v)+' |').join('\n')+'\n\n'+(audit.fallbackReason?'Fallback: '+audit.fallbackReason+'\n\n':'')+'Receipt reports observed calls and provider usage where available. Account attestation does not independently verify billing.';
}
export function buildExport({input,audit,decisions,baseline,seconds,createdAt,completedAt}) {
  const draft=finalDraft(input,audit,decisions);
  const trail=audit.findings.map(f=>{
    const c=audit.claims.find(c=>c.id===f.claimId);
    const d=decisions[f.claimId];
    return { claimId:c.id, original:c.text, status:f.status, evidenceIds:f.evidenceIds, origin:f.origin, reasoning:f.reasoning, question:f.question, decision:f.status==='SUPPORTED'?'No flagged review required':DECISION_LABELS[d.action], founderText:f.status==='SUPPORTED'?null:d.text.trim(), decidedAt:f.status==='SUPPORTED'?null:d.savedAt };
  });
  const time=timeReport(baseline,seconds);
  const report='# Claim AI | Founder review certificate\n\nReview completed: '+completedAt+'\nAudit started: '+createdAt+'\n\n**Scope:** '+(input.synthetic?'Synthetic FlowPulse fixture. ':'Founder-uploaded material. ')+'All flagged claims have a recorded founder decision. This is not an independent verification, certification of truth, or investment recommendation. Revisions are founder-authored and not automatically re-audited.\n\n## Decision audit trail\n'+trail.map(t=>[
    '### '+t.claimId+' — '+LABELS[t.status],'> '+t.original,'- Finding origin: '+t.origin,'- Reason: '+t.reasoning,'- Evidence: '+(t.evidenceIds.join(', ')||'No direct evidence found'),'- Founder decision: '+t.decision,...(t.founderText?['- Founder text: '+t.founderText,'- Decision timestamp: '+t.decidedAt]:[]),
  ].join('\n')).join('\n\n')+'\n\n## Cited evidence\n'+audit.evidence.filter(e=>trail.some(t=>t.evidenceIds.includes(e.id))).map(e=>'### '+e.id+' | '+e.location+'\n'+e.text).join('\n\n')+'\n\n## Time comparison\n'+time.markdown+'\n\n'+disclosure(audit);
  const responsible='## Human judgment\nAgent: extracts financial and positioning claims, computes evidence, flags conflicts and asks diligence questions.\nFounder: chooses revision, scope or justified override. The agent never edits or publishes the draft.\n\n## Responsible AI\nNo external application database. Local history is opt-in. Live mode shares relevant evidence only after consent; providers may retain data under their own terms. Deterministic math and strict source-ID validation resist hallucination, and model-only support still requires review. Regex and schema limitations, incomplete or biased source data, language variation and ambiguous scope may cause false positives or missed claims. Not independent financial assurance.';
  return {draft,trail,report,disclosure:disclosure(audit),time:time.markdown,responsible};
}
