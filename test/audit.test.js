import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleStartup, getSampleReplay } from '../src/data/sampleStartup.js';
import { parseCSV, computeMetrics, extractClaims, runDeterministicAudit, calculateCMGR, estimateTokens } from '../src/utils/deterministicAudit.js';
import { auditRequest, PROVIDERS } from '../api/audit.js';

const replay = getSampleReplay();
const payload = { draft: sampleStartup.draft, csv: sampleStartup.csv, notes: sampleStartup.notes };
const statuses = ['SUPPORTED', 'CONTRADICTED', 'CHERRY_PICKED', 'CONTRADICTED', 'UNVERIFIED', 'SUPPORTED'];
const body = (data, extraHeaders = {}) => new Request('http://local/api/audit', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify({mode:'live',consent:true,...data}),
});
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `${actual} != ${expected}`);

test('sample: exactly six extracted claims and expected status distribution', () => {
  assert.equal(replay.claims.length, 6);
  assert.deepEqual(replay.findings.map(f => f.status), statuses);
  for (const c of replay.claims) assert.equal(sampleStartup.draft.slice(c.start, c.end), c.text);
  for (const f of replay.findings) {
    assert.ok(f.evidenceIds.every(id => replay.evidence.some(e => e.id === id)));
    if (f.status !== 'SUPPORTED') assert.ok(f.question.length > 20);
  }
});
test('sample: financial and retention formulas reconcile across 12 chronological rows', () => {
  const { rows } = parseCSV(sampleStartup.csv);
  assert.equal(rows.length, 12);
  assert.equal(rows[0].month, '2025-12');
  const m = replay.metrics;
  close(m.latest.mrr, 42000); close(m.latest.teams, 140);
  close(m.latest.arpa, 300); close(m.latest.runwayMonths, 18.5);
  close(m.latest.monthlyLogoRetentionPct, 96); close(m.latest.monthlyLogoChurnPct, 4);
  close(m.latest.annualizedLogoRetentionPct, 61.27); close(m.latest.monthlyNRRPct, 88);
  close(m.sixMonthCMGR, 11.8); close(m.h2ToDateCMGR, 11.8);
  close(m.monthly.find(x => x.month === '2026-10').momGrowthPct, 22);
  close(m.latest.burnMultiple, 14000 / 54000);
});
test('CSV handles quoted commas, escaped quotes, BOM, CRLF and quoted newlines', () => {
  const result = parseCSV('\uFEFFMonth,MRR_USD,Note\r\n2026-01,12,"hello, ""quoted""\nline"\r\n2026-02,15,end');
  assert.equal(result.rows[0].values.Note, 'hello, "quoted"\nline');
  assert.equal(result.rows[1].line, 4);
});
test('CSV rejects malformed, duplicate and nonnumeric input', () => {
  for (const x of ['Month,MRR_USD\n2026-01,abc','Month,MRR_USD\n2026-01,1\n2026-01,2','Month,MRR_USD\n2026-01,"3','Month,MRR_USD\n2026-01,1,2','Month,MRR_USD\n2026-13,2','Month,MRR_USD\n2026-01,"2"x']) {
    assert.throws(() => parseCSV(x));
  }
});
test('missing months and missing churn MRR do not invent growth or NRR', () => {
  const parsed = parseCSV('Month,MRR_USD,Active_Paying_Teams,Churned_Teams,Net_Burn_USD,Cash_Balance_USD\n2026-01,100,10,1,0,100\n2026-03,200,12,2,0,100');
  const m = computeMetrics(parsed.rows);
  assert.equal(m.latest.momGrowthPct, null);
  assert.equal(m.latest.monthlyNRRPct, null);
  assert.equal(m.latest.runwayMonths, null);
  assert.equal(m.latest.monthlyLogoRetentionPct, null);
  assert.ok(parsed.warnings.some(x => x.includes('Missing month')));
  assert.equal(calculateCMGR(0, 10, 3), null);
});
test('sentence extraction preserves decimal claims and offsets', () => {
  const draft = 'Revenue is $12.5k. Only product under $50.\nNo claim here.';
  const claims = extractClaims(draft);
  assert.equal(claims.length, 2);
  assert.equal(claims[0].text, 'Revenue is $12.5k.');
  assert.equal(claims[1].text, 'Only product under $50.');
  assert.equal(draft.slice(claims[1].start, claims[1].end), claims[1].text);
  assert.equal(estimateTokens('12345678'), 2);
});
test('custom claims are evaluated from their own values, not from sample replay', () => {
  const input = { draft: 'MRR is $123. Monthly logo retention: 90%.', csv: 'Month,MRR_USD,Active_Paying_Teams,Churned_Teams\n2026-01,100,10,0\n2026-02,123,13,1' };
  const r = runDeterministicAudit(input);
  assert.deepEqual(r.findings.map(f => f.status), ['SUPPORTED','SUPPORTED']);
  const changed = runDeterministicAudit({ ...input, draft: 'MRR is $999.' });
  assert.equal(changed.findings[0].status, 'CONTRADICTED');
});
test('unknown claim, unrelated competitor, and no evidence stay unverified', () => {
  const r = runDeterministicAudit({ draft: 'Only EU-hosted workflow automation platform under €50/seat.', notes: 'An unconfirmed planned workflow automation EU-hosted €10/seat tier.' });
  assert.equal(r.findings[0].status, 'UNVERIFIED');
  assert.equal(r.receipt.calls, 0);
});
test('API rejects unsupported methods, malformed JSON, unknown provider and cross-site calls', async () => {
  assert.equal((await auditRequest(new Request('http://local/api/audit'))).status, 405);
  assert.equal((await auditRequest(new Request('http://local/api/audit', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{'}))).status, 400);
  assert.equal((await auditRequest(body({ ...payload, provider: 'paid' }))).status, 400);
  assert.equal((await auditRequest(body(payload, {'sec-fetch-site':'cross-site'}))).status, 403);
});
test('offline mode and absent eligible credentials never call provider', async () => {
  const fetchImpl = async () => { throw new Error('Unexpected provider call'); };
  for (const [input, env] of [
    [{...payload, mode:'offline'}, {OPENROUTER_API_KEY:'free-test'}],
    [payload, {}],
    [{...payload, provider:'gemini'}, {GEMINI_API_KEY:'not-attested'}],
  ]) {
    const result = await (await auditRequest(body(input), {env, fetchImpl})).json();
    assert.equal(result.receipt.calls, 0);
    assert.deepEqual(result.findings.map(x => x.status), statuses);
  }
});

function mockFindings() {
  return { findings: replay.findings.map(({ claimId, status, reasoning, evidenceIds }) =>
    ({claimId, status, reasoning, evidenceIds: evidenceIds.slice(0, 12)})) };
}
const mockQuestions = () => ({ questions: replay.findings.filter(f => f.status !== 'SUPPORTED').map(f => ({ claimId: f.claimId, question: 'What source and exact calculation would you show to a skeptical buyer?' })) });
function providerResponse(provider, data) {
  if (provider === 'gemini') return Response.json({
    candidates: [{ finishReason:'STOP', content:{parts:[{text:JSON.stringify(data)}]} }],
    usageMetadata:{promptTokenCount:100, candidatesTokenCount:40, thoughtsTokenCount:10},
  });
  return Response.json({ choices:[{finish_reason:'stop', message:{content:JSON.stringify(data)}}], usage:{prompt_tokens:100, completion_tokens:50, ...(provider === 'openrouter' ? {cost:0} : {})} });
}
for (const provider of Object.keys(PROVIDERS)) {
  test(`${provider}: two-pass request shape, validated response and exact token receipt`, async () => {
    let calls = 0;
    const fetchImpl = async (url, opts) => {
      calls++;
      const request = JSON.parse(opts.body);
      if (provider === 'gemini') {
        assert.ok(url.includes(PROVIDERS.gemini.model));
        assert.equal(opts.headers['x-goog-api-key'],'test-only-key');
        assert.ok(request.generationConfig.responseJsonSchema);
      } else {
        assert.equal(url, PROVIDERS[provider].url);
        assert.equal(request.model, PROVIDERS[provider].model);
        assert.equal(opts.headers.Authorization,'Bearer test-only-key');
      }
      return providerResponse(provider, calls === 1 ? mockFindings() : mockQuestions());
    };
    const response = await auditRequest(body({...payload, provider, freeTierConfirmed:true}, {'x-claimledger-key':'test-only-key'}), {env:{},fetchImpl});
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.receipt.mode, 'live');
    assert.equal(calls, 2);
    assert.equal(result.receipt.calls, 2);
    assert.equal(result.receipt.promptTokens, 200);
    assert.equal(result.receipt.completionTokens, 100);
    assert.deepEqual(result.findings.map(f => f.status), statuses);
    assert.ok(!JSON.stringify(result).includes('test-only-key'));
  });
}
test('invalid citation fails schema validation and falls back without inventing tokens', async () => {
  const result = mockFindings();
  result.findings[0].evidenceIds = ['invented:999'];
  const response = await auditRequest(body({...payload, provider:'openrouter'}), {
    env:{OPENROUTER_API_KEY:'mock-key'}, fetchImpl: async () => providerResponse('openrouter',result),
  });
  const data = await response.json();
  assert.equal(data.receipt.mode,'fallback');
  assert.equal(data.receipt.calls,1);
  assert.deepEqual(data.findings.map(x=>x.status),statuses);
});
test('429 preserves real input findings and leaves failed-call usage unknown', async () => {
  const response = await auditRequest(body({...payload, provider:'openrouter'}), {
    env:{OPENROUTER_API_KEY:'mock-key'}, fetchImpl: async () => new Response('limit',{status:429}),
  });
  const data = await response.json();
  assert.equal(data.receipt.mode,'fallback');
  assert.equal(data.receipt.calls,1);
  assert.equal(data.receipt.promptTokens,null);
  assert.ok(data.fallbackReason.includes('rate limit'));
});
test('model cannot erase a known contradiction and second pass failure is labelled', async () => {
  const fake = mockFindings();
  fake.findings[1].status = 'SUPPORTED';
  let calls = 0;
  const response = await auditRequest(body({...payload, provider:'openrouter'}), {
    env:{OPENROUTER_API_KEY:'mock-key'}, fetchImpl: async () => ++calls === 1 ? providerResponse('openrouter',fake) : new Response('',{status:429}),
  });
  const data = await response.json();
  assert.equal(data.receipt.mode,'partial_live');
  assert.equal(data.findings[1].status,'CONTRADICTED');
  assert.equal(data.receipt.calls,2);
  assert.equal(data.failedStage,'stress-test');
});
test('nonzero provider cost is not hidden', async () => {
  const r = await auditRequest(body({...payload,provider:'openrouter'}), {env:{OPENROUTER_API_KEY:'mock'},
    fetchImpl: async () => Response.json({usage:{prompt_tokens:3,completion_tokens:5,cost:0.01},choices:[{finish_reason:'stop',message:{content:'{}'}}]})});
  const result = await r.json();
  assert.equal(result.receipt.freeTier,'nonzero_cost_reported');
  assert.equal(result.receipt.runtimeCostUSD,0.01);
  assert.equal(result.receipt.mode,'fallback');
});

test('Vercel Node adapter serves a real local HTTP request', async () => {
  const { createServer } = await import('node:http');
  const { default: handler } = await import('../api/audit.js');
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    req.body = Buffer.concat(chunks);
    await handler(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/audit`, {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload,mode:'offline'}),
    });
    assert.equal(response.status,200);
    assert.equal(response.headers.get('Cache-Control'),'no-store');
    assert.deepEqual((await response.json()).findings.map(f=>f.status), statuses);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('explicit CMGR claims reconcile the stated period and cite endpoint calculation', () => {
  const result=runDeterministicAudit({...payload,draft:'6-month CMGR is 11.8%. 22% six-month CMGR. H2-to-date CMGR is 11.8%. CMGR is 12%. Full-period CMGR is 100%.'});
  assert.deepEqual(result.findings.map(x=>x.status),['SUPPORTED','CONTRADICTED','SUPPORTED','UNVERIFIED','CONTRADICTED']);
  assert.equal(result.findings[0].evidenceIds[0],'math:cmgr:six-month');
  assert.ok(result.findings[1].reasoning.includes('11.8%'));
});

test('a matching MRR claim with unreported paying teams and ARPA is not wrongly contradicted',()=>{
  const result=runDeterministicAudit({draft:'$100 MRR as of November 2026 across 10 paying teams ($10 ARPA).',csv:'Month,MRR_USD\n2026-11,100'});
  assert.equal(result.findings[0].status,'UNVERIFIED');
  const different=runDeterministicAudit({draft:'$200 MRR as of November 2026 across 10 paying teams ($20 ARPA).',csv:'Month,MRR_USD\n2026-11,100'});
  assert.equal(different.findings[0].status,'CONTRADICTED');
});

test('growth and retention remain unverified for a missing month and unsupported cohorts',()=>{
  const result=runDeterministicAudit({draft:'MoM growth is 50% in November 2026. 96% customer retention rate.',csv:'Month,MRR_USD,Active_Paying_Teams,Churned_Teams\n2026-09,100,20,1\n2026-11,150,25,1'});
  assert.deepEqual(result.findings.map(x=>x.status),['UNVERIFIED','UNVERIFIED']);
});

test('explicit category competitor claims use the same currency and billing unit',()=>{
  const draft='The only CRM platform under $50/seat.';
  const r=runDeterministicAudit({draft,notes:'ExampleCRM | CRM platform | $39/seat | current product tier.'});
  assert.equal(r.findings[0].status,'CONTRADICTED');
  assert.deepEqual(r.findings[0].evidenceIds,['note:1']);
  const incomparable=runDeterministicAudit({draft,notes:'ExampleCRM | CRM platform | €39/seat.\nOtherCRM | CRM platform | $39/month.\nFutureCRM | CRM platform | $39/seat planned.'});
  assert.equal(incomparable.findings[0].status,'UNVERIFIED');
});

test('monthly cash, burn and paying team claims map directly to source rows',()=>{
  const r=runDeterministicAudit({draft:'Cash balance is $259,000. Net burn is $14,000. Paying teams is 140. Cash balance is $100.',csv:sampleStartup.csv});
  assert.deepEqual(r.findings.map(f=>f.status),['SUPPORTED','SUPPORTED','SUPPORTED','CONTRADICTED']);
  assert.ok(r.findings.every(f=>f.evidenceIds[0]==='csv:13'));
});

test('live request requires explicit consent and offline is the default',async()=>{
  const env={GROQ_API_KEY:'mock-private-key',GROQ_FREE_TIER_CONFIRMED:'true'};
  let called=0;
  const fetchImpl=async()=>{called++;throw new Error('must not call')};
  for(const v of [{...payload,mode:'live',consent:false},{...payload,mode:undefined,consent:true}]){
    const response=await auditRequest(body(v),{env,fetchImpl});
    const result=await response.json();
    assert.equal(result.receipt.calls,0);
  }
  assert.equal(called,0);
});

test('host mismatch denied independently of sec-fetch-site and oversized bodies rejected',async()=>{
  const cross=await auditRequest(body(payload,{host:'claimledger-ai.vercel.app',origin:'https://not-our-site.invalid'}));
  assert.equal(cross.status,403);
  const large=await auditRequest(body({...payload,notes:'a'.repeat(100001)}));
  assert.equal(large.status,413);
  const invalid=await auditRequest(body({...payload,consent:'yes'}));
  assert.equal(invalid.status,400);
});

test('likely credentials block live sharing and unknown CSV columns are omitted from evidence',async()=>{
  const marker='gsk_'+ 'X'.repeat(30);
  const env={GROQ_API_KEY:'mock-private-key',GROQ_FREE_TIER_CONFIRMED:'true'};
  let calls=0;const fetchImpl=async()=>{calls++;throw Error('must not call')};
  const result=await (await auditRequest(body({...payload,notes:marker}),{env,fetchImpl})).json();
  assert.equal(calls,0);assert.equal(result.receipt.calls,0);assert.match(result.fallbackReason,/credential/i);
  const r=runDeterministicAudit({draft:'MRR is $100.',csv:'Month,MRR_USD,CustomerEmail\n2026-11,100,private@example.invalid'});
  assert.equal(r.findings[0].status,'SUPPORTED');
  assert.ok(!JSON.stringify(r).includes('private@example.invalid'));
  assert.ok(r.warnings.some(w=>w.includes('Extra CSV columns')));
});

test('a model-only supported claim cannot bypass human review or expose the proxy key',async()=>{
  const unknown={draft:'68% onboarding improvement.',csv:'Month,MRR_USD\n2026-11,100',notes:''};
  const model={findings:[{claimId:'claim-1',status:'SUPPORTED',reasoning:'Model inference only',evidenceIds:['csv:2']}]};
  let calls=0;
  const fetchImpl=async (url,opts)=>{
    assert.ok(!opts.body.includes('proxy-secret-key'));
    calls++;
    const data=calls===1?model:{questions:[{claimId:'claim-1',question:'Which benchmark supports this exact statement?'}]};
    return providerResponse('groq',data);
  };
  const res=await auditRequest(body({...unknown,provider:'groq',freeTierConfirmed:true},{'x-claimledger-key':'proxy-secret-key'}),{env:{},fetchImpl});
  const data=await res.json();
  assert.equal(data.findings[0].status,'UNVERIFIED');assert.equal(data.findings[0].origin,'model');
  assert.equal(data.receipt.calls,2);assert.ok(!JSON.stringify(data).includes('proxy-secret-key'));
});

test('malicious upstream error body is not forwarded to the browser',async()=>{
  const res=await auditRequest(body({...payload,provider:'groq',freeTierConfirmed:true},{'x-claimledger-key':'proxy-secret-key'}),{env:{},fetchImpl:async()=>new Response('private provider credential and stack',{status:401})});
  const data=await res.json();
  assert.equal(data.receipt.calls,1);
  assert.ok(!JSON.stringify(data).includes('private provider credential'));
  assert.equal(res.headers.get('cache-control'),'no-store');
});

test('free instance quota rejects excess concurrent and window requests; resets and releases',async()=>{
  const {createLiveLimiter}=await import('../api/audit.js');
  let clock=0;
  const limit=createLiveLimiter({maxRuns:2,maxConcurrent:1,windowMs:60_000,now:()=>clock});
  const release1=limit();assert.equal(typeof release1,'function');assert.equal(limit(),null);
  release1();release1();const release2=limit();assert.equal(typeof release2,'function');
  release2();assert.equal(limit(),null);clock=60_000;
  assert.equal(typeof limit(),'function');
});

test('live quota fallback makes zero provider calls and does not stop offline audit',async()=>{
  let calls=0;let admissions=0;
  const options={env:{GROQ_API_KEY:'mock-private-key',GROQ_FREE_TIER_CONFIRMED:'true'},fetchImpl:async()=>{calls++;throw Error('must not call')},liveLimiter:()=>{admissions++;return null}};
  const result=await (await auditRequest(body(payload),options)).json();
  assert.match(result.fallbackReason,/quota protection/);assert.equal(result.receipt.calls,0);
  const offline=await (await auditRequest(body({...payload,mode:'offline'}),options)).json();
  assert.equal(offline.receipt.calls,0);assert.equal(admissions,1);assert.equal(calls,0);
});
