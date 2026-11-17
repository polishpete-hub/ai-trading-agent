const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp=x=>x&&Number.isFinite(Date.parse(x))?new Date(x).toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',timeZoneName:'short'}):'Unavailable';
const age=(x,unit)=>Number.isFinite(x)&&x>=0?`${x.toFixed(1)} ${unit} old`:'Unknown / invalid';
function windowMarkup(root,key,label,w){
  if(!w)return `<div class="coverage-window"><b>${label}</b><p class="small muted">No observed cash reference. Coverage is unavailable.</p></div>`;
  const hasCoverage=Number.isInteger(w.missingBars),status=!w.expectedBars?'No completed minutes expected yet':w.complete?'Complete through cutoff':hasCoverage?`${w.missingBars} minute bars absent`:'Interval detail unavailable';
  const gaps=hasCoverage?(w.missingIntervals??[]):[];
  return `<details class="coverage-window" id="coverage-${root}-${key}"><summary><b>${label}</b><span class="small ${w.expectedBars&&!w.complete?'amber':'muted'}">${w.bars} / ${w.expectedBars} observed · ${status}</span></summary>
    <dl class="coverage-times"><dt>Defined window</dt><dd>${stamp(w.start)} → ${stamp(w.end)}</dd><dt>Expected through</dt><dd>${stamp(w.expectedThrough)}</dd><dt>Last observed close</dt><dd>${stamp(w.observedThrough)}</dd></dl>
    ${gaps.length?`<p class="small">Absent minute ranges (end exclusive):</p><ul class="coverage-gaps">${gaps.map(g=>`<li>${stamp(g.start)} → ${stamp(g.end)} <b>(${g.bars} min)</b></li>`).join('')}</ul>${w.omittedIntervals?`<p class="small muted">First ${gaps.length} of ${w.missingIntervalCount} ranges shown; ${w.omittedIntervals} more ranges omitted.</p>`:''}`:`<p class="small muted">${!hasCoverage?'Interval detail was not captured.':w.expectedBars?'No absent minute slots through this cutoff.':'Coverage has not started at this data cutoff.'}</p>`}
  </details>`;
}
export function coverageMarkup(levels={}){
  return `<p class="small muted">Counts use completed one-minute slots through each contract’s delayed market cutoff, capped at the current time. Missing slots are absent from the desk cache; they do not establish an outage or zero trading. No bars are filled in.</p>
  ${['NQ','MNQ'].map(root=>{const l=levels[root];if(!l)return `<article class="coverage-contract"><h3>${root}</h3><p>Coverage unavailable.</p></article>`;
    return `<article class="coverage-contract"><h3>${root} session coverage</h3><span class="tag ${l.fresh?'':'amber'}">${l.fresh?'ACCEPTED DELAYED FEED':'STALE / UNAVAILABLE'}</span>
    <dl class="coverage-times"><dt>Market timestamp</dt><dd>${stamp(l.marketTime)} · ${age(l.ageMinutes,'min')}</dd><dt>Collected</dt><dd>${stamp(l.receivedAt)} · ${age(l.collectorAgeSeconds,'sec')}</dd><dt>Cash reference</dt><dd>${escape(l.priorDay??'Unavailable')} · preceding weekday ${escape(l.expectedPriorDay??'unavailable')}${l.priorDay&&l.expectedPriorDay&&l.priorDay!==l.expectedPriorDay?' <span class="amber">· Older reference; holiday or missing session unverified</span>':''}</dd></dl>
    ${[['prior','Prior cash'],['overnight','Overnight'],['premarket','Premarket']].map(([key,label])=>windowMarkup(root,key,label,l[key])).join('')}</article>`;
  }).join('')}<p class="small muted">New York times include EST/EDT. Window and missing-range end times are exclusive. Expected counts follow the desk’s continuous-minute session convention; holidays, short sessions and trading halts are not verified here. Complete coverage does not mean a live quote or a finished session.</p>`;
}
