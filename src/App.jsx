import React,{useState,useEffect,useRef,useCallback} from 'react';
import {Home,LayoutDashboard,History,Settings as SettingsIcon,FileCheck2,ArrowRight,Database,Zap,ShieldCheck,Workflow,Clock,Menu,X,FileText,ScanSearch,MessageSquareWarning,CheckCircle2,Trash2,AlertCircle,LockKeyhole,ChevronRight,ExternalLink} from 'lucide-react';
import Workspace from './components/Workspace.jsx';
import Landing from './components/Landing.jsx';
import AuditResults from './components/AuditResults.jsx';
import {Settings,ExportDialog,PROVIDER_LABELS} from './components/Dialogs.jsx';
import {sampleStartup,getSampleReplay} from './data/sampleStartup.js';
import {runDeterministicAudit,RULE_COUNT} from './utils/deterministicAudit.js';
import {containsLikelyCredential} from './utils/security.js';
import {reviewProgress,usageText} from './utils/review.js';

const HISTORY_KEY='claimledger:history:v1',PREF_KEY='claimledger:preferences:v1',KEY_KEY='claimledger:session-key:v1';
const emptyInput={draft:'',csv:'',notes:'',synthetic:false};
const getPage=()=>location.hash==='#workspace'?'workspace':location.hash==='#history'?'history':'home';
const sampleInput=()=>({draft:sampleStartup.draft,csv:sampleStartup.csv,notes:sampleStartup.notes,synthetic:true});
function getStorage(storage,key,fallback){try{return JSON.parse(storage.getItem(key))??fallback}catch{return fallback}}
function put(storage,key,value){try{storage.setItem(key,JSON.stringify(value));return true}catch{return false}}
function remove(storage,key){try{storage.removeItem(key)}catch{}}
function initialHistory(){const h=getStorage(localStorage,HISTORY_KEY,[]);return Array.isArray(h)?h.filter(x=>x?.id&&x?.input&&x?.audit?.claims&&x?.audit?.findings):[];}
const initialSettings=()=>({mode:'offline',provider:'auto',confirmed:false,...getStorage(sessionStorage,PREF_KEY,{})});
function secondsText(n){return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')}
const stages=[['Extract','Zero-token parsing',FileText],['Map evidence','Calculate & cite',ScanSearch],['Stress test','Challenge risk',MessageSquareWarning],['Decide','Founder checkpoint',ShieldCheck]];
function Pipeline({running,audit,progress}){return <div className="pipeline" aria-label="Audit pipeline">{stages.map(([title,sub,Icon],i)=><React.Fragment key={title}>{i>0&&<ChevronRight size={18} className="step-arrow"/>}<div className={'pipeline-step '+(audit&&(i<3||progress.ready)?'done':'')}><span className="pipeline-icon">{audit&&(i<3||progress.ready)?<CheckCircle2 size={20}/>:<Icon size={20}/>}</span><div><b>{title}</b><small>{running&&i===0?'Processing sources':sub}</small></div></div></React.Fragment>)}</div>}
function HUD({audit,mode,settings,running,seconds}){
  const r=audit?.receipt,t=r?usageText(r):null;
  const active=r?(r.model||'Local JS'):(mode==='live'?(settings.provider==='auto'?'Auto provider':PROVIDER_LABELS[settings.provider]?.split(' · ')[0]):'Local JS');
  const cost=r ? r.runtimeCostUSD : 0;
  return <div className="hud" aria-label="Frugality and equal access">
    <div><Database size={19}/><span><small>Deterministic JS checks</small><strong>{r?.deterministicRules??RULE_COUNT} rules · 0 tokens</strong></span></div>
    <div><Zap size={19}/><span><small>Runtime model</small><strong title={active}>{active}</strong></span></div>
    <div><Workflow size={19}/><span><small>LLM calls this run</small><strong>{running?'In progress…':r ? (r.calls===null?'Unknown':r.calls) : 0} {r?'':' / 2 max'}</strong></span></div>
    <div><FileText size={19}/><span><small>Prompt / completion tokens</small><strong title={t?t.prompt+' / '+t.completion:''}>{t?t.prompt+' / '+t.completion:'0 / 0'}</strong></span></div>
    <div><ShieldCheck size={19}/><span><small>{r&&r.calls!==0?'Configured runtime cost':'Runtime AI cost'}</small><strong className={cost===null?'muted':cost>0?'error-text':'yes'}>{cost===null?'Unknown':'$'+Number(cost).toFixed(2)} <span className="cost-note">{r&&r.calls!==0?(r.freeTier==='unknown'?'Usage unknown':r.freeTier==='nonzero_cost_reported'?'Nonzero reported':'Free-only policy'):'No model calls'}</span></strong></span></div>
    <div className="hud-timer"><Clock size={18}/><span><small>Session</small><strong>{secondsText(seconds)}</strong></span></div>
  </div>
}
export default function App(){
  const [input,setInput]=useState(()=>({...emptyInput})),[tab,setTab]=useState('draft'),[audit,setAudit]=useState(null),[decisions,setDecisions]=useState({}),[selectedId,setSelectedId]=useState(null),[settings,setSettings]=useState(initialSettings),[apiKey,setApiKey]=useState(()=>getStorage(sessionStorage,KEY_KEY,'')),[historyEnabled,setHistoryEnabled]=useState(()=>getStorage(localStorage,'claimledger:history-enabled',false)),[history,setHistory]=useState(initialHistory),[runId,setRunId]=useState(null),[startedAt,setStartedAt]=useState(null),[completedAt,setCompletedAt]=useState(null),[seconds,setSeconds]=useState(0),[running,setRunning]=useState(false),[consent,setConsent]=useState(false),[error,setError]=useState(''),[modal,setModal]=useState(null),[page,setPage]=useState(getPage),[mobileNav,setMobileNav]=useState(false),[storageError,setStorageError]=useState(false);
  const generation=useRef(0),controller=useRef(null),clockAnchor=useRef(0);
  const progress=reviewProgress(audit,decisions);
  const clearRun=()=>{generation.current++;controller.current?.abort();setAudit(null);setDecisions({});setSelectedId(null);setRunId(null);setStartedAt(null);setCompletedAt(null);setSeconds(0);setRunning(false);setConsent(false);setError('')};
  function changeInput(key,value){clearRun();setInput(prev=>({...prev,[key]:value,synthetic:false}))}
  function loadSample(){clearRun();setInput(sampleInput());setTab('draft');setPage('workspace')}
  function clearInputs(){clearRun();setInput({...emptyInput});setTab('draft')}
  function showPage(p){setPage(p);setMobileNav(false);if(location.hash!=='#'+p)location.hash=p;window.scrollTo({top:0,behavior:'instant'})}
  useEffect(()=>{const change=()=>{setPage(getPage());setMobileNav(false)};window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[]);
  useEffect(()=>{if(!startedAt||completedAt)return; const update=()=>setSeconds(Math.max(0,Math.floor((Date.now()-clockAnchor.current)/1000)));update();const id=setInterval(update,1000);return()=>clearInterval(id)},[startedAt,completedAt]);
  useEffect(()=>{
    if(!audit||!runId||!startedAt||!historyEnabled)return;
    const snapshot={id:runId,input,audit,decisions,startedAt,completedAt,seconds,selectedId};
    // Persist at transitions plus every ten seconds in an in-progress session.
    setHistory(prev=>{const next=[snapshot,...prev.filter(x=>x.id!==runId)].slice(0,8);if(!put(localStorage,HISTORY_KEY,next))setStorageError(true);return next});
  },[audit,decisions,runId,startedAt,completedAt,historyEnabled,selectedId,Math.floor(seconds/10)]);
  function installAudit(result,source,stamp,id){setInput(source);setAudit(result);setDecisions({});setSelectedId(result.findings.find(f=>f.status!=='SUPPORTED')?.claimId??result.claims[0]?.id??null);setRunId(id);if(reviewProgress(result,{}).ready){setCompletedAt(new Date().toISOString());setSeconds(Math.max(1,Math.round((Date.now()-clockAnchor.current)/1000)));}setTimeout(()=>document.getElementById('audit-results')?.scrollIntoView({behavior:'smooth',block:'start'}),120);}
  async function run({replay=false}={}){
    if(running)return;
    const source=replay?sampleInput():{...input};
    if(!source.draft.trim()){setError('Enter your pitch or GTM draft first.');return;}
    if(!replay&&settings.mode==='live'&&!consent){setError('Confirm evidence transmission before a live audit.');return;}
    if(!replay&&settings.mode==='live'&&containsLikelyCredential(source)){setError('Possible credential found in your evidence. Remove secrets before a live audit, or use local mode.');return;}
    clearRun(); const version=generation.current;const stamp=new Date().toISOString(),id=crypto.randomUUID?.()??String(Date.now());clockAnchor.current=Date.parse(stamp);setStartedAt(stamp);setRunning(true);showPage('workspace');
    if(replay){setInput(source);setTab('draft')}
    try{
      let result;const local=replay?getSampleReplay():runDeterministicAudit(source);
      if(replay||settings.mode==='offline')result=local;
      else{
        const abort=new AbortController();controller.current=abort;const timeout=setTimeout(()=>abort.abort(),55000);
        try{
          const headers={'Content-Type':'application/json'};if(apiKey)headers['x-claimledger-key']=apiKey;
          const response=await fetch('/api/audit',{method:'POST',headers,body:JSON.stringify({draft:source.draft,csv:source.csv,notes:source.notes,mode:'live',consent:true,provider:settings.provider,freeTierConfirmed:settings.confirmed}),signal:abort.signal});
          const remote=await response.json();if(!response.ok)throw new Error(remote.error||'Live audit request failed.');
          if(!Array.isArray(remote.findings)||remote.findings.length!==local.claims.length||!Array.isArray(remote.evidence)||!remote.receipt)throw new Error('Unexpected server response.');
          result=remote;
        }catch(err){
          result={...local,receipt:{...local.receipt,mode:'client_fallback',calls:null,promptTokens:null,completionTokens:null,runtimeCostUSD:null,freeTier:'unknown',costBasis:'Response unavailable; remote attempts and costs are unknown.'},fallbackReason:'Live API response unavailable. Local findings shown; remote call count, usage and cost are unknown. '+(err.name==='AbortError'?'Request timed out.':err.message)};
        }finally{clearTimeout(timeout);controller.current=null}
      }
      if(version!==generation.current)return;
      installAudit(result,source,stamp,id);
    }catch(err){if(version!==generation.current)return;setError(err.message||'Audit failed. Check your inputs.');setStartedAt(null);setSeconds(0);}
    finally{if(version===generation.current)setRunning(false);}
  }
  function saveDecision(id,d){const next={...decisions,[id]:d};setDecisions(next);if(reviewProgress(audit,next).ready){setCompletedAt(new Date().toISOString());setSeconds(Math.max(1,Math.floor((Date.now()-clockAnchor.current)/1000)));}}
  function removeDecision(id){if(completedAt)clockAnchor.current=Date.now()-seconds*1000;setDecisions(prev=>{const next={...prev};delete next[id];return next});setCompletedAt(null)}
  function saveSettings(next){const {key,historyEnabled:enabled,...rest}=next;setSettings(rest);setApiKey(key);setHistoryEnabled(enabled);setConsent(false);put(sessionStorage,PREF_KEY,rest);if(key)put(sessionStorage,KEY_KEY,key);else remove(sessionStorage,KEY_KEY);put(localStorage,'claimledger:history-enabled',enabled);}
  function clearData(){clearRun();setInput({...emptyInput});setTab('draft');setHistory([]);setSettings({mode:'offline',provider:'auto',confirmed:false});setApiKey('');setHistoryEnabled(false);setStorageError(false);[HISTORY_KEY,'claimledger:history-enabled'].forEach(k=>remove(localStorage,k));[KEY_KEY,PREF_KEY].forEach(k=>remove(sessionStorage,k))}
  function restore(entry){clearRun();setInput(entry.input);setAudit(entry.audit);setDecisions(entry.decisions||{});setRunId(entry.id);clockAnchor.current=Date.now()-(entry.seconds||0)*1000;setStartedAt(entry.startedAt);setCompletedAt(entry.completedAt||null);setSeconds(entry.seconds||0);setSelectedId(entry.selectedId||entry.audit.findings[0]?.claimId);showPage('workspace')}
  function deleteHistory(id){setHistory(prev=>{const next=prev.filter(x=>x.id!==id);put(localStorage,HISTORY_KEY,next);return next});if(id===runId){setRunId(null)}}
  function openSettings(){if(!running)setModal('settings')}
  return <>{page==='home'?<Landing onStart={()=>showPage('workspace')} onReplay={()=>run({replay:true})} onHistory={()=>showPage('history')} onSettings={openSettings}/>:<div className="app-shell">
    <aside className={'sidebar '+(mobileNav?'mobile-open':'')}><button className="brand" onClick={()=>showPage('home')}><img src="/favicon.svg" alt=""/><span>Claim<span className="brand-ai"> AI</span></span></button><p className="sidebar-note">A paper trail for every founder claim.</p>
    <nav aria-label="Main navigation"><button onClick={()=>showPage('home')} className="nav-item"><Home size={20}/> Home</button><button onClick={()=>showPage('workspace')} className={'nav-item '+(page==='workspace'?'active':'')}><LayoutDashboard size={20}/> Workspace</button><button onClick={()=>showPage('history')} className={'nav-item '+(page==='history'?'active':'')}><History size={20}/> History <span className="nav-count">{history.length||''}</span></button><div className="nav-divider"/><button onClick={openSettings} disabled={running} className="nav-item"><SettingsIcon size={20}/> Settings</button></nav>
    <div className="sidebar-bottom"><div className="privacy-card"><ShieldCheck size={21}/><strong>{settings.mode==='offline'?'Local-first audit':'Free-model mode'}</strong><p>{settings.mode==='offline'?'Your evidence stays in this browser.':'Review before sending evidence.'}</p><button onClick={openSettings}>Privacy settings <ArrowRight size={13}/></button></div><span>Founder judgment always in charge.</span></div>
    </aside>
    {mobileNav&&<button className="nav-overlay" aria-label="Close navigation" onClick={()=>setMobileNav(false)}/>}
    <main className="main"><header className="topbar"><div><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={()=>setMobileNav(!mobileNav)}><Menu size={22}/></button><span>Claim AI</span><ChevronRight size={15}/><b>{page==='workspace'?'Workspace':'History'}</b></div><div><span className="mode-indicator"><i/>{settings.mode==='offline'?'Local mode':'Free-tier mode'}</span><button className="icon-button" title="Settings" aria-label="Settings" onClick={openSettings} disabled={running}><SettingsIcon size={20}/></button></div></header>
    {page==='workspace'?<><section className="hero"><div><h1>Audit your <span>claims.</span></h1><p>Add your draft and source evidence. Run the audit, review the findings, then export your founder-approved document.</p></div><img className="mascot" src="/ledger-mascot.webp" alt="Friendly audit robot holding a magnifying glass and ledger"/></section>
    <HUD audit={audit} mode={settings.mode} settings={settings} running={running} seconds={seconds}/>
    {storageError&&<div role="alert" className="notice amber">Local storage is full or unavailable. Current audit works, but history may not persist.</div>}
    <Workspace input={input} onInput={changeInput} activeTab={tab} setActiveTab={setTab} onSample={loadSample} onReplay={()=>run({replay:true})} onRun={()=>run()} onClear={clearInputs} running={running} mode={settings.mode} consent={consent} setConsent={setConsent} error={error} setError={setError} settings={settings} onSettings={openSettings}/>
    <Pipeline running={running} audit={audit} progress={progress}/>
    {audit?<AuditResults key={runId} audit={audit} decisions={decisions} selectedId={selectedId} setSelectedId={setSelectedId} onSave={saveDecision} onRemove={removeDecision} onExport={()=>{if(progress.ready)setModal('export')}} startedAt={startedAt}/>:<div className="review-empty"><div className="empty-icon"><FileCheck2 size={28}/></div><div><h3>Your claim ledger appears here</h3><p>Run the audit to see sources, calculations and the required human checkpoints.</p></div><LockKeyhole size={20}/></div>}
    </>:<section className="paper history-page"><div className="section-header"><div><h2>Audit history</h2><p>Reopen previous audits saved in this browser.</p></div><button className="button primary compact" onClick={()=>showPage('workspace')}><ArrowRight size={18}/> Workspace</button></div>{!history.length?<div className="empty"><History size={45}/><h3>No saved audits</h3><p>Run an audit in the workspace to create your first record.</p></div>:<div className="history-list">{history.map(entry=>{const p=reviewProgress(entry.audit,entry.decisions);return <div className="history-row" key={entry.id}><span className="claim-icon violet"><FileCheck2 size={22}/></span><div><b>{entry.input.synthetic?'FlowPulse sample':entry.input.draft.split('\n').find(x=>x.trim())?.replace(/^#+\s*/,'').slice(0,90)||'Founder audit'}</b><p>{new Date(entry.startedAt).toLocaleString()} · {entry.audit.claims.length} claims · {p.resolved}/{p.total} reviewed</p></div><span className={'status '+(p.ready?'green':'amber')}>{p.ready?'Complete':'In review'}</span><button className="button secondary compact" onClick={()=>restore(entry)}>Open</button><button className="icon-button" aria-label="Delete history item" onClick={()=>deleteHistory(entry.id)}><Trash2 size={18}/></button></div>})}</div>}</section>}
    <footer className="main-footer"><span>Claim AI · Evidence, then judgment.</span><span>Based on uploaded sources. Not independent financial assurance.</span></footer>
    </main>
    </div>}
    {modal==='settings'&&<Settings settings={settings} apiKey={apiKey} historyEnabled={historyEnabled} onSave={saveSettings} onClose={()=>setModal(null)} onClearData={clearData}/>}
    {modal==='export'&&audit&&<ExportDialog input={input} audit={audit} decisions={decisions} seconds={seconds} startedAt={startedAt} completedAt={completedAt} onClose={()=>setModal(null)}/>}
  </>
}
