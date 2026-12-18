/**
 * Claim AI: pure JS, no network and no model tokens.
 * Missing inputs produce null, never an invented zero.
 */
export const STATUSES = Object.freeze(['SUPPORTED', 'CONTRADICTED', 'CHERRY_PICKED', 'UNVERIFIED']);
export const MAX_CLAIMS = 30;
export const MAX_ROWS = 60;
export const RULE_COUNT = 20;

const C = {
  month: 'Month', signups: 'Gross_Signups', teams: 'Active_Paying_Teams',
  mrr: 'MRR_USD', churn: 'Churned_Teams', expansion: 'Expansion_USD',
  contraction: 'Contraction_USD', burn: 'Net_Burn_USD', cash: 'Cash_Balance_USD',
  churnMrr: 'Churned_MRR_USD',
};
const numericColumns = Object.values(C).filter(x => x !== C.month);
const amount = x => typeof x === 'number' && Number.isFinite(x);
const ratio = (n, d) => amount(n) && amount(d) && d > 0 ? n / d : null;
const pct = x => amount(x) ? x * 100 : null;
const approx = (a, b, tolerance = 0.15) => amount(a) && amount(b) && Math.abs(a - b) <= tolerance;
const round = (v, digits = 4) => amount(v) ? Number(v.toFixed(digits)) : null;
const numberText = (v, digits = 2) => amount(v) ? Number(v.toFixed(digits)).toLocaleString('en-US') : 'unavailable';

export function parseCSV(input) {
  if (typeof input !== 'string') throw new Error('Metrics CSV must be text.');
  const text = input.replace(/^\uFEFF/, '');
  if (text.length > 50_000) throw new Error('Metrics CSV exceeds 50,000 characters.');
  const records = [];
  let cells = [], field = '', quoted = false, closed = false, line = 1, startLine = 1;
  function pushField() {
    cells.push(field.trim());
    field = '';
    closed = false;
  }
  function pushRow() {
    pushField();
    if (cells.some(x => x !== '')) records.push({ line: startLine, cells });
    cells = [];
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else {
        if (c === '\r' && text[i + 1] === '\n') { field += '\n'; i++; line++; }
        else { field += c; if (c === '\n' || c === '\r') line++; }
      }
    } else if (c === ',') pushField();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      pushRow(); line++; startLine = line;
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (c === '"' || (closed && c.trim())) throw new Error(`Invalid CSV quoting at line ${line}.`);
    else if (!closed) field += c;
  }
  if (quoted) throw new Error('CSV contains an unclosed quote.');
  if (field.length || cells.length || closed) pushRow();
  if (!records.length) return { headers: [], rows: [], warnings: ['No metrics CSV supplied.'] };

  const [head, ...body] = records;
  const headers = head.cells;
  if (new Set(headers).size !== headers.length) throw new Error('CSV has duplicate column names.');
  if (!headers.includes(C.month)) throw new Error('CSV requires a Month column (YYYY-MM).');
  if (body.length > MAX_ROWS) throw new Error(`Maximum ${MAX_ROWS} monthly rows per audit.`);
  const warnings = numericColumns.filter(x => !headers.includes(x)).map(x => `Missing column: ${x}`);
  if(headers.some(x=>!Object.values(C).includes(x)))warnings.push('Extra CSV columns are excluded from evidence and live provider requests.');
  const rows = body.map(({ line, cells }) => {
    if (cells.length !== headers.length) throw new Error(`CSV line ${line} has ${cells.length} columns; expected ${headers.length}.`);
    const value = Object.fromEntries(headers.map((h, i) => [h, cells[i]]));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value.Month)) {
      throw new Error(`CSV line ${line}: Month must be YYYY-MM.`);
    }
    for (const h of numericColumns) {
      if (!headers.includes(h) || value[h] === '') { value[h] = null; continue; }
      if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value[h]) || !Number.isFinite(Number(value[h]))) {
        throw new Error(`CSV line ${line}: ${h} must be numeric (no currency symbols).`);
      }
      value[h] = Number(value[h]);
      if (h !== C.burn && value[h] < 0) throw new Error(`CSV line ${line}: ${h} cannot be negative.`);
      if ([C.signups, C.teams, C.churn].includes(h) && !Number.isInteger(value[h])) {
        throw new Error(`CSV line ${line}: ${h} must be an integer.`);
      }
    }
    return { id: `csv:${line}`, line, month: value.Month, values: value };
  }).sort((a, b) => a.month.localeCompare(b.month));
  if (new Set(rows.map(r => r.month)).size !== rows.length) throw new Error('CSV has duplicate months.');
  for (let i = 1; i < rows.length; i++) {
    if (monthDistance(rows[i - 1].month, rows[i].month) !== 1) {
      warnings.push(`Missing month(s) between ${rows[i - 1].month} and ${rows[i].month}; MoM is withheld across the gap.`);
    }
  }
  return { headers, rows, warnings };
}

export function monthDistance(a, b) {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by - ay) * 12 + bm - am;
}

export function calculateCMGR(start, end, intervals) {
  if (!amount(end) || !amount(start) || start <= 0 || end < 0 || intervals <= 0) return null;
  return pct((end / start) ** (1 / intervals) - 1);
}

export function computeMetrics(rows) {
  const values = row => row?.values ?? {};
  const monthly = rows.map((row, index) => {
    const prior = rows[index - 1];
    const contiguous = prior && monthDistance(prior.month, row.month) === 1;
    const v = values(row), p = contiguous ? values(prior) : {};
    const growth = ratio(v[C.mrr], p[C.mrr]);
    const churnRate = ratio(v[C.churn], p[C.teams]);
    const retention = churnRate !== null && churnRate <= 1 ? 1 - churnRate : null;
    const revenueInputs = [p[C.mrr], v[C.expansion], v[C.contraction], v[C.churnMrr]];
    const nrrBase = revenueInputs.every(amount)
      ? p[C.mrr] + v[C.expansion] - v[C.contraction] - v[C.churnMrr] : null;
    const nrr = nrrBase !== null && nrrBase >= 0 ? pct(ratio(nrrBase, p[C.mrr])) : null;
    const newARR = amount(v[C.mrr]) && amount(p[C.mrr]) ? (v[C.mrr] - p[C.mrr]) * 12 : null;
    return {
      month: row.month, rowId: row.id, previousRowId: contiguous ? prior.id : null,
      mrr: v[C.mrr], teams: v[C.teams], netBurn: v[C.burn], cash: v[C.cash],
      arpa: ratio(v[C.mrr], v[C.teams]),
      momGrowthPct: growth === null ? null : pct(growth - 1),
      runwayMonths: ratio(v[C.cash], v[C.burn]),
      monthlyLogoChurnPct: retention === null ? null : pct(churnRate),
      monthlyLogoRetentionPct: pct(retention),
      annualizedLogoRetentionPct: retention === null ? null : pct(retention ** 12),
      monthlyNRRPct: nrr,
      // Same-period net burn / annualized net new recurring revenue.
      burnMultiple: amount(v[C.burn]) && v[C.burn] >= 0 ? ratio(v[C.burn], newARR) : null,
    };
  });
  const latest = monthly.at(-1) ?? null;
  const first = rows[0], last = rows.at(-1);
  const period = first && last ? monthDistance(first.month, last.month) : 0;
  const cmgr = first && last ? calculateCMGR(first.values[C.mrr], last.values[C.mrr], period) : null;
  const previousSix = last && rows.find(r => monthDistance(r.month, last.month) === 6);
  const h2Start = last && rows.find(r => r.month === `${last.month.slice(0, 4)}-06`);
  const h2 = last && Number(last.month.slice(-2)) >= 7 && h2Start
    ? calculateCMGR(h2Start.values[C.mrr], last.values[C.mrr], monthDistance(h2Start.month, last.month)) : null;
  return {
    monthly, latest, fullPeriodCMGR: cmgr,
    sixMonthCMGR: previousSix ? calculateCMGR(previousSix.values[C.mrr], last.values[C.mrr], 6) : null,
    h2ToDateCMGR: h2, h2Baseline: h2 === null ? null : h2Start.id,
    sixMonthBaseline: previousSix?.id ?? null, firstRowId: first?.id ?? null,
    lastRowId: last?.id ?? null, periods: period,
  };
}

const claimPattern = /\d|\b(?:only|fastest|cheapest|best|largest|leading|first|most|lowest|highest|unique|unmatched|growth|growing|double[ds]?|triple[ds]?|increased|decreased|guarantee[ds]?)\b/i;
export function extractClaims(draft) {
  if (typeof draft !== 'string') throw new Error('Draft must be text.');
  if (draft.length > 30_000) throw new Error('Draft exceeds 30,000 characters.');
  const claims = [];
  // Markdown headings are treated as content too if they assert a claim.
  // Decimal points are not sentence boundaries. Preserve original offsets.
  const segments = draft.matchAll(/[^\r\n]+/g);
  for (const line of segments) {
    const text = line[0];
    let start = 0;
    const boundaries = [...text.matchAll(/[.!?](?=\s+|$)/g)].map(m => m.index + 1);
    boundaries.push(text.length);
    for (const end of [...new Set(boundaries)]) {
      const raw = text.slice(start, end);
      const trimmed = raw.trim();
      const offset = line.index + start + raw.indexOf(trimmed);
      start = end;
      if (!trimmed || !claimPattern.test(trimmed)) continue;
      const plain = trimmed.replace(/^\s*(?:#{1,6}\s+|[-*]\s+|\d+\.\s+)/, '');
      if (!claimPattern.test(plain)) continue;
      if (/^#{1,6}\s+/.test(trimmed) && !/\d/.test(plain) && plain.split(/\s+/).length <= 3) continue;
      // A standalone list number/section label is not a factual claim.
      if (/^(?:section|slide|chapter)\s+\d+$/i.test(plain)) continue;
      claims.push({ id: `claim-${claims.length + 1}`, text: trimmed, start: offset, end: offset + trimmed.length });
      if (claims.length > MAX_CLAIMS) throw new Error(`Maximum ${MAX_CLAIMS} claims per run; split your draft.`);
    }
  }
  return claims;
}

export function buildEvidence(parsed, metrics, notes) {
  if (typeof notes !== 'string') throw new Error('Competitor notes must be text.');
  if (notes.length > 12_000) throw new Error('Competitor notes exceed 12,000 characters.');
  const evidence = parsed.rows.map(row => ({
    id: row.id, type: 'csv', location: `CSV line ${row.line}: ${row.month}`,
    text: Object.entries(row.values).filter(([key, v]) => Object.values(C).includes(key) && v !== null).map(([k, v]) => `${k}=${v}`).join('; '),
  }));
  for (const [i, line] of notes.split(/\r?\n/).entries()) {
    if (line.trim()) evidence.push({ id: `note:${i + 1}`, type: 'note', location: `Competitor notes line ${i + 1}`, text: line.trim() });
  }
  const add = (id, location, text, value, sourceIds) => {
    if (amount(value)) evidence.push({ id, type: 'calculation', location, text, value: round(value), sourceIds: sourceIds.filter(Boolean) });
  };
  for (const m of metrics.monthly) {
    const row = parsed.rows.find(x => x.id === m.rowId);
    const p = parsed.rows.find(x => x.id === m.previousRowId);
    const v = row.values, prior = p?.values ?? {};
    const id = `math:${m.month}:`;
    const loc = `CSV line ${row.line}` + (p ? `, prior line ${p.line}` : '');
    const refs = [m.rowId, m.previousRowId];
    add(id + 'arpa', loc, `MRR_USD / Active_Paying_Teams = ${v[C.mrr]} / ${v[C.teams]} = $${numberText(m.arpa)} per paying team`, m.arpa, [m.rowId]);
    add(id + 'mom', loc, `(MRR_USD / prior MRR_USD - 1) × 100 = (${v[C.mrr]} / ${prior[C.mrr]} - 1) × 100 = ${numberText(m.momGrowthPct)}%`, m.momGrowthPct, refs);
    add(id + 'runway', loc, `Cash_Balance_USD / Net_Burn_USD = ${v[C.cash]} / ${v[C.burn]} = ${numberText(m.runwayMonths)} months (constant net burn)`, m.runwayMonths, [m.rowId]);
    add(id + 'churn', loc, `Churned_Teams / prior Active_Paying_Teams × 100 = ${v[C.churn]} / ${prior[C.teams]} × 100 = ${numberText(m.monthlyLogoChurnPct)}%`, m.monthlyLogoChurnPct, refs);
    add(id + 'retention', loc, `(1 - Churned_Teams / prior Active_Paying_Teams) × 100 = (1 - ${v[C.churn]} / ${prior[C.teams]}) × 100 = ${numberText(m.monthlyLogoRetentionPct)}% monthly logo retention`, m.monthlyLogoRetentionPct, refs);
    add(id + 'annualized-retention', loc, `(monthly logo retention / 100)^12 × 100 = (${numberText(m.monthlyLogoRetentionPct)} / 100)^12 × 100 = ${numberText(m.annualizedLogoRetentionPct)}%; illustrative constant-rate projection, not observed annual cohort retention`, m.annualizedLogoRetentionPct, refs);
    add(id + 'nrr', loc, `(prior MRR_USD + Expansion_USD - Contraction_USD - Churned_MRR_USD) / prior MRR_USD × 100 = (${prior[C.mrr]} + ${v[C.expansion]} - ${v[C.contraction]} - ${v[C.churnMrr]}) / ${prior[C.mrr]} × 100 = ${numberText(m.monthlyNRRPct)}% monthly NRR`, m.monthlyNRRPct, refs);
    add(id + 'burn-multiple', loc, `Net_Burn_USD / (12 × (MRR_USD - prior MRR_USD)) = ${v[C.burn]} / (12 × (${v[C.mrr]} - ${prior[C.mrr]})) = ${numberText(m.burnMultiple)}x; monthly burn versus annualized net new ARR`, m.burnMultiple, refs);
  }
  for (const [id, baseline, value] of [
    ['full', metrics.firstRowId, metrics.fullPeriodCMGR],
    ['six-month', metrics.sixMonthBaseline, metrics.sixMonthCMGR],
    ['h2-to-date', metrics.h2Baseline, metrics.h2ToDateCMGR],
  ]) {
    const a = parsed.rows.find(r => r.id === baseline);
    const b = parsed.rows.at(-1);
    if (!a || !b || !amount(value)) continue;
    const n = monthDistance(a.month, b.month);
    add(`math:cmgr:${id}`, `CSV lines ${a.line} and ${b.line}`,
      `((end MRR_USD / start MRR_USD)^(1 / ${n}) - 1) × 100 = ((${b.values[C.mrr]} / ${a.values[C.mrr]})^(1 / ${n}) - 1) × 100 = ${numberText(value)}% (${a.month} to ${b.month}; ${n} monthly intervals)`, value, [a.id, b.id]);
  }
  return evidence;
}

const dollar = '\\$\\s*([\\d,]+(?:\\.\\d+)?)';
const usdNumber = s => Number(s.replace(/,/g, ''));
const percentMatch = t => t.match(/(\d+(?:\.\d+)?)\s*%/);
const amountAfter = (t, before) => {
  const match = t.match(new RegExp(before + '\\s*' + dollar, 'i'));
  return match ? usdNumber(match[1]) : null;
};
const monthNames = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function mentionedMonth(text) {
  const iso = text.match(/\b\d{4}-(?:0[1-9]|1[0-2])\b/);
  if (iso) return iso[0];
  for (let i = 0; i < monthNames.length; i++) {
    const match = text.match(new RegExp(`\\b${monthNames[i]}\\s+(\\d{4})\\b`, 'i'));
    if (match) return `${match[1]}-${String(i + 1).padStart(2,'0')}`;
  }
  return null;
}
function defaultQuestion(status) {
  return status === 'UNVERIFIED'
    ? 'What primary-source evidence, sample size, and methodology would independently establish this claim?'
    : 'Which precise definition, comparison period, and source would you use to defend this claim in diligence?';
}
function ruleFinding(claim, status, reasoning, evidenceIds = [], question = '') {
  return { claimId: claim.id, status, reasoning, evidenceIds, question: status === 'SUPPORTED' ? null : question || defaultQuestion(status), origin: 'deterministic' };
}

export function deterministicFinding(claim, parsed, metrics, evidence) {
  const t = claim.text, latest = metrics.latest;
  const chosenMonth = mentionedMonth(t);
  const m = chosenMonth ? metrics.monthly.find(x => x.month === chosenMonth) : latest;
  const refs = (...parts) => parts.map(x => `math:${m?.month}:${x}`).filter(id => evidence.some(e => e.id === id));
  // Narrow deterministic matches are intentional. Other claims remain unverified.
  if (m && !/\b(?:growth|grow|increased|decreased|only|best|fastest|cheapest|retention|churn)\b|%/i.test(t)) {
    const match = t.match(new RegExp(dollar + '\\s+MRR\\b', 'i'));
    const teams = t.match(/([\d,]+)\s+paying\s+teams\b/i);
    const arpa = t.match(new RegExp(dollar + '\\s+ARPA\\b', 'i'));
    if (match && amount(m.mrr) && (teams || arpa)) {
      const values = [[usdNumber(match[1]),m.mrr,0.01],
        ...(teams?[[usdNumber(teams[1]),m.teams,0]]:[]),
        ...(arpa?[[usdNumber(arpa[1]),m.arpa,0.01]]:[])];
      const contradiction = values.some(([stated,actual,tolerance]) => amount(actual) && !approx(stated,actual,tolerance));
      const complete = values.every(([,actual]) => amount(actual));
      const good = complete && !contradiction;
      // Only certify the explicit MRR + paying teams + ARPA claim form.
      const skeleton = /^\s*\$[\d,.]+\s+MRR\s+(?:as of\s+(?:[A-Za-z]+\s+\d{4}|\d{4}-\d{2})\s+)?across\s+[\d,]+\s+paying\s+teams\s*\(\$[\d,.]+\s+ARPA\)[.!]?\s*$/i;
      if (contradiction || good && skeleton.test(t)) return ruleFinding(claim, good ? 'SUPPORTED' : 'CONTRADICTED',
        `For ${m.month}: MRR $${numberText(m.mrr)}, ${numberText(m.teams)} paying teams, ARPA $${numberText(m.arpa)}. Compared all available stated values. Unavailable fields are not treated as contradictions.`,
        [m.rowId, ...refs('arpa')]);
    }
    const runway = t.match(/(\d+(?:\.\d+)?)\s+months?\s+of\s+cash\s+runway/i);
    const burn = amountAfter(t, 'net burn of');
    const runwayShape = /^\s*\d+(?:\.\d+)?\s+months?\s+of\s+cash\s+runway\s+at\s+current\s+net\s+burn\s+of\s+\$[\d,.]+\/month[.!]?\s*$/i;
    if (runway && amount(m.runwayMonths) && amount(burn) && amount(m.netBurn)) {
      const good = approx(Number(runway[1]), m.runwayMonths, 0.05) && approx(burn, m.netBurn, 0.01);
      if (!good || runwayShape.test(t)) return ruleFinding(claim, good ? 'SUPPORTED' : 'CONTRADICTED',
        `Cash $${numberText(m.cash)} divided by current net burn $${numberText(m.netBurn)} per month gives ${numberText(m.runwayMonths)} months, assuming unchanged burn.`,
        [m.rowId, ...refs('runway')]);
    }
  }
  // Standalone metric claims with explicit definitions. Complex prose is left for
  // semantic review instead of certifying a sentence from a partial numeric match.
  if (m) {
    const plain = t.replace(/^\s*(?:[-*]\s+|#{1,6}\s+)/, '').trim();
    const dateSuffix = '(?:\\s+(?:as of|in|for)\\s+(?:[A-Za-z]+\\s+\\d{4}|\\d{4}-\\d{2}))?[.!]?$';
    const checks = [
      ['MRR', 'mrr', null, '$', 0.01],
      ['cash balance', 'cash', null, '$', 0.01],
      ['(?:monthly )?net burn', 'netBurn', null, '$', 0.01],
      ['(?:active )?paying teams', 'teams', null, 'count', 0],
      ['ARPA', 'arpa', 'arpa', '$', 0.01],
      ['MoM growth|MRR month.over.month growth', 'momGrowthPct', 'mom', '%', 0.15],
      ['monthly logo churn', 'monthlyLogoChurnPct', 'churn', '%', 0.15],
      ['monthly logo retention', 'monthlyLogoRetentionPct', 'retention', '%', 0.15],
      ['monthly NRR|monthly net revenue retention', 'monthlyNRRPct', 'nrr', '%', 0.15],
      ['cash runway|runway', 'runwayMonths', 'runway', 'months', 0.05],
      ['monthly burn multiple', 'burnMultiple', 'burn-multiple', 'x', 0.05],
    ];
    for (const [label, key, formula, unit, tolerance] of checks) {
      const numeric = '([\\d,]+(?:\\.\\d+)?)';
      const expression = unit === '$' ? '\\$\\s*' + numeric : unit==='count'?numeric : numeric + '\\s*' + unit;
      const a = plain.match(new RegExp('^(?:' + label + ')\\s*(?::|is|=|was)\\s*' + expression + dateSuffix, 'i'));
      const b = plain.match(new RegExp('^' + expression + '\\s+(?:' + label + ')' + dateSuffix, 'i'));
      const match = a || b;
      if (!match || !amount(m[key])) continue;
      const good = approx(usdNumber(match[1]), m[key], tolerance);
      const id = formula ? refs(formula) : [m.rowId];
      if (!id.length) continue;
      return ruleFinding(claim, good ? 'SUPPORTED' : 'CONTRADICTED',
        `For ${m.month}, uploaded evidence gives  ${numberText(m[key])} ${unit==='count'?'paying teams':unit}. The stated value is ${match[1]} ${unit==='count'?'paying teams':unit}; absolute tolerance is ${tolerance}.`, id);
    }
  }
  // Explicit CMGR horizons only. A growth rate without a stated period is not certified.
  const cmgrText = t.replace(/^\s*(?:[-*]\s+|#{1,6}\s+)/,'').trim();
  const cmgrShapes = [
    {label:'(?:6[- ]month|six[- ]month)\\s+CMGR',id:'math:cmgr:six-month'},
    {label:'H2(?:[- ]to[- ]date)?\\s+CMGR',id:'math:cmgr:h2-to-date'},
    {label:'(?:full[- ]period|full[- ]series)\\s+CMGR',id:'math:cmgr:full'},
  ];
  for (const {label,id} of cmgrShapes) {
    const match = cmgrText.match(new RegExp('^(?:'+label+')\\s*(?:is|was|:|=)\\s*(\\d+(?:\\.\\d+)?)\\s*%[.!]?$', 'i'))
      || cmgrText.match(new RegExp('^(\\d+(?:\\.\\d+)?)\\s*%\\s+(?:'+label+')[.!]?$', 'i'));
    const e = evidence.find(x=>x.id===id);
    if(match && e && amount(e.value)) {
      const good=approx(Number(match[1]),e.value,0.15);
      return ruleFinding(claim,good?'SUPPORTED':'CONTRADICTED',
        `The stated rate is ${match[1]}%. The source calculation is ${numberText(e.value)}% over the specified period. ${e.text}`,[id],
        'Can you reconcile the opening and ending MRR and the number of monthly intervals used for this growth claim?');
    }
  }
  const p = percentMatch(t);
  if (p && /\b(?:month.over.month|MoM)\b/i.test(t) && /\b(?:consistently|every month)\b/i.test(t) && /\bH2\s+\d{4}\b/i.test(t)) {
    const year = t.match(/\bH2\s+(\d{4})\b/i)[1];
    const relevant = metrics.monthly.filter(x => x.month.startsWith(year + '-') && Number(x.month.slice(-2)) >= 7 && amount(x.momGrowthPct));
    const different = relevant.filter(x => !approx(Number(p[1]), x.momGrowthPct, 0.15));
    if (different.length) {
      const isLatestYear = latest?.month.startsWith(year + '-');
      const cmgrRefs = isLatestYear ? ['math:cmgr:h2-to-date', 'math:cmgr:six-month'].filter(id => evidence.some(e => e.id === id)) : [];
      return ruleFinding(claim, 'CONTRADICTED',
        `Observed monthly growth: ${relevant.map(x => `${x.month} ${numberText(x.momGrowthPct)}%`).join(', ')}. At least one observed month contradicts the consistency claim.${isLatestYear && amount(metrics.h2ToDateCMGR) ? ` H2-to-date CMGR is ${numberText(metrics.h2ToDateCMGR)}%.` : ''}`,
        [...relevant.map(x => `math:${x.month}:mom`), ...cmgrRefs], 'Which monthly growth series will you present to justify consistency rather than a single unusually strong month?');
    }
  }
  if (p && m && /\b(?:customer|logo) retention\b/i.test(t) && !/\bmonthly\b/i.test(t) &&
      approx(Number(p[1]), m.monthlyLogoRetentionPct)) {
    return ruleFinding(claim, 'CHERRY_PICKED',
      `${numberText(m.monthlyLogoRetentionPct)}% is one month of logo survival, not a period-neutral or annual retention measure.${amount(m.annualizedLogoRetentionPct) ? ` Constant-rate annualized projection is ${numberText(m.annualizedLogoRetentionPct)}% (not observed annual retention).` : ''}${amount(m.monthlyNRRPct) ? ` Monthly NRR is ${numberText(m.monthlyNRRPct)}%.` : ''}`,
      refs('retention', 'annualized-retention', 'nrr'),
      'Is this a monthly logo metric, a measured annual cohort rate, or revenue retention? Which cohort would you show a VC?');
  }
  const price = t.match(/\bunder\s*€\s*(\d+(?:\.\d+)?)\s*\/\s*seat/i);
  if (price && /\bonly\b/i.test(t) && /\bEU.hosted\b/i.test(t) && /workflow automation/i.test(t)) {
    const counter = evidence.filter(e => e.type === 'note' && /\b(?:EU.hosted|Frankfurt.hosted)\b/i.test(e.text) && /workflow automation/i.test(e.text) && !/\b(?:not|rumou?r|proposed|planned|unconfirmed|expired|discontinued|hypothetical)\b/i.test(e.text))
      .find(e => { const a = e.text.match(/€\s*(\d+(?:\.\d+)?)\s*\/\s*seat/i); return a && Number(a[1]) < Number(price[1]); });
    if (counter) return ruleFinding(claim, 'CONTRADICTED',
      `Uploaded competitor snapshot contains a counterexample below the threshold: ${counter.text} This is based on supplied notes, not independent live-market verification.`,
      [counter.id], 'How will you substantiate exclusivity given this lower-priced EU-hosted competitor tier?');
  }
  const exclusive=t.match(/^\s*(?:the\s+)?only\s+([a-z][a-z0-9 -]{4,80}?)\s+under\s*([$€£])\s*(\d+(?:\.\d+)?)\s*\/\s*(seat|user|month|year)[.!]?\s*$/i);
  if (exclusive) {
    const [,category,currency,threshold,unit]=exclusive;
    // Do not infer that a vague "only tool" claim describes the same product.
    const normalize=x=>x.toLowerCase().replace(/[-\s]+/g,' ').trim();
    const phrase=normalize(category);
    if(phrase.split(' ').length>=2 && !/^(?:software|best|online|ai) tool$/.test(phrase)){
      const counter=evidence.find(e=>{
        if(e.type!=='note'||!e.text.split(/[|;]/).some(part=>normalize(part)===phrase)||/\b(?:not|rumou?r|proposed|planned|unconfirmed|expired|discontinued|hypothetical|previously|trial|discount|annual billing|billed annually)\b/i.test(e.text))return false;
        return [...e.text.matchAll(/([$€£])\s*(\d+(?:\.\d+)?)\s*\/\s*(seat|user|month|year)\b/gi)]
          .some(x=>x[1]===currency&&x[3].toLowerCase()===unit.toLowerCase()&&Number(x[2])<Number(threshold));
      });
      if(counter)return ruleFinding(claim,'CONTRADICTED',
        `The uploaded competitor note lists the same stated category, currency and billing unit below the claim threshold: ${counter.text}. Source authenticity and market coverage are not independently verified.`,
        [counter.id], 'What market boundary, pricing date and billing methodology would you use to defend this exclusivity claim?');
    }
  }
  return ruleFinding(claim, 'UNVERIFIED',
    'The deterministic rules found no complete, directly applicable evidence for this exact claim. A semantic evidence review or additional primary source is required.');
}

export function runDeterministicAudit({ draft, csv = '', notes = '' }) {
  const claims = extractClaims(draft);
  const parsed = parseCSV(csv);
  const metrics = computeMetrics(parsed.rows);
  const evidence = buildEvidence(parsed, metrics, notes);
  const findings = claims.map(c => deterministicFinding(c, parsed, metrics, evidence));
  return {
    claims, metrics, evidence, findings, warnings: parsed.warnings,
    receipt: {
      mode: 'deterministic', provider: null, model: null, calls: 0, promptTokens: 0,
      completionTokens: 0, estimated: false, runtimeCostUSD: 0, freeTier: 'not_used',
      deterministicRules: RULE_COUNT,
    },
  };
}

export function estimateTokens(text) {
  return Math.ceil(new TextEncoder().encode(typeof text === 'string' ? text : JSON.stringify(text)).length / 4);
}

export function isValidFinding(finding, claimIds, evidenceIds, requireQuestion = false) {
  if (!finding || typeof finding !== 'object' || Array.isArray(finding)) return false;
  const expected = ['claimId','status','reasoning','evidenceIds', ...(requireQuestion ? ['question'] : [])].sort();
  if (Object.keys(finding).sort().join('|') !== expected.join('|')) return false;
  return claimIds.has(finding.claimId) && STATUSES.includes(finding.status)
    && typeof finding.reasoning === 'string' && finding.reasoning.trim().length > 0 && finding.reasoning.length <= 1200
    && Array.isArray(finding.evidenceIds) && finding.evidenceIds.length <= 12
    && new Set(finding.evidenceIds).size === finding.evidenceIds.length
    && finding.evidenceIds.every(id => evidenceIds.has(id))
    && (finding.status === 'UNVERIFIED' || finding.evidenceIds.length > 0)
    && (!requireQuestion || (typeof finding.question === 'string' && finding.question.trim().length > 0 && finding.question.length <= 500));
}
