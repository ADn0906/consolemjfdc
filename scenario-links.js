/* Names in scenario notes link only to visuals in the active campaign. */
function fdcScenarioFold(text){return String(text).replace(/[Œœ]/g,'oe').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[’‘]/g,"'");}
function fdcScenarioTargets(){
 const candidates=new Map();
 const aliases={'varn de valcour':['Varn'],'malkor veyr':['Malkor'],'beladone':['Belladone'],'coeur de ronces':['Cœur de Ronces','Cœur de Ronce','Syndal Val-Boisé'],'sylvania':['Sylvana'],'bourse rituelle et pieces d’or':['bourse','100 Pièces du Passage'],'bourse rituelle et pieces d\'or':['bourse','100 Pièces du Passage']};
 for(const v of state.visuals){if((v.campaign||'La Nuit des Morts-Vivants')!==state.campaign||!(v.url||v.fileName||v.bundledFile))continue;
  const names=[v.name,...(Array.isArray(v.aliases)?v.aliases:[]),...(aliases[fdcScenarioFold(v.name)]||[])];
  for(const name of names){const k=fdcScenarioFold(name).trim();if(k.length<3)continue;if(!candidates.has(k))candidates.set(k,new Map());candidates.get(k).set(v.id,v);}
 }
 return new Map([...candidates].filter(([,v])=>v.size===1).map(([k,v])=>[k,[...v.values()][0]]));
}
function fdcRenderScenarioLinks(){
 const el=document.getElementById('scenarioContent');if(!el)return;const text=state.notes[state.campaign]||'Aucun mémo',targets=fdcScenarioTargets();el.replaceChildren();if(!targets.size){el.textContent=text;return;}
 let folded='',starts=[],ends=[],offset=0;for(const char of text){const part=fdcScenarioFold(char);for(let i=0;i<part.length;i++){starts.push(offset);ends.push(offset+char.length);}folded+=part;offset+=char.length;}
 const pattern=[...targets.keys()].sort((a,b)=>b.length-a.length).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));const regex=new RegExp('(^|[^a-z0-9])('+pattern.join('|')+')(?![a-z0-9])','g');let match,last=0;
 while((match=regex.exec(folded))){const from=match.index+match[1].length,start=starts[from],end=ends[from+match[2].length-1],visual=targets.get(match[2]);el.append(document.createTextNode(text.slice(last,start)));const button=document.createElement('button');button.type='button';button.className='scenario-visual-link';button.textContent=text.slice(start,end);button.title='Voir '+visual.name;button.dataset.visualId=visual.id;button.onclick=()=>fdcOpenScenarioVisual(visual.id);el.append(button);last=end;}
 el.append(document.createTextNode(text.slice(last)));
}
let fdcScenarioPreviewRequest=0;
async function fdcOpenScenarioVisual(vid){
 const request=++fdcScenarioPreviewRequest,campaign=state.campaign,v=state.visuals.find(v=>v.id===vid&&(v.campaign||'La Nuit des Morts-Vivants')===campaign);if(!v)return;
 let preview=document.getElementById('scenarioVisualDialog');if(!preview){preview=document.createElement('dialog');preview.id='scenarioVisualDialog';preview.className='scenario-visual-dialog';preview.setAttribute('aria-labelledby','scenarioVisualTitle');preview.innerHTML='<div class="scenario-preview-head"><h3 id="scenarioVisualTitle"></h3><button type="button" aria-label="Fermer le visuel">✕ Fermer</button></div><div class="scenario-preview-content"></div>';preview.querySelector('button').onclick=()=>preview.close();preview.addEventListener('close',()=>{fdcScenarioPreviewRequest++;if(preview.objectUrl){URL.revokeObjectURL(preview.objectUrl);preview.objectUrl=null;}preview.querySelector('.scenario-preview-content').replaceChildren();});document.body.append(preview);}
 preview.querySelector('h3').textContent=v.name;const content=preview.querySelector('.scenario-preview-content');content.textContent='Chargement du visuel…';if(!preview.open)preview.showModal();
 try{const file=await getFile(vid);if(request!==fdcScenarioPreviewRequest||state.campaign!==campaign)return;const url=file?URL.createObjectURL(file):v.url||(typeof FDC_IMAGES!=='undefined'?FDC_IMAGES[v.bundledFile]:null);if(!url)throw Error('Aucune image associée');if(preview.objectUrl)URL.revokeObjectURL(preview.objectUrl);preview.objectUrl=file?url:null;
 const pdf=file?.type==='application/pdf'||v.mime==='application/pdf'||/\.pdf(?:\?|$)/i.test(v.fileName||url);const media=document.createElement(pdf?'iframe':'img');media.src=url;if(pdf)media.title=v.name;else{media.alt=v.name;media.onerror=()=>{content.textContent='Ce visuel ne peut pas être chargé. Vérifie son fichier dans le module Visuels.';};}content.replaceChildren(media);
 }catch(e){if(request===fdcScenarioPreviewRequest)content.textContent='Visuel indisponible. Vérifie le fichier associé dans le module Visuels.';}
}
const fdcRenderVisualsBeforeScenarioLinks=renderVisuals;
renderVisuals=function(){fdcRenderVisualsBeforeScenarioLinks();fdcRenderScenarioLinks();};
fdcRenderScenarioLinks();

/* Aide MJ : données de campagne chargées exclusivement depuis la sauvegarde privée. */
(()=>{
'use strict';
const KEY='fdc-verdict-maze-local-v1', STEP_KEY='fdc-verdict-maze-step-v1', REPO='ADn0906/consolemjfdc-sauvegardes';
const d=document, $m=id=>d.getElementById(id);
const rot=(v,n=1)=>{for(let i=0;i<n;i++)v=((v<<1)&15)|(v>>3);return v;};
const toMJ=i=>(i%7)*7+6-Math.floor(i/7);
const coord=i=>String.fromCharCode(65+i%7)+(Math.floor(i/7)+1);
const valid=p=>p&&p.schema==='fdc-verdict-maze-v1'&&Array.isArray(p.initial)&&p.initial.length===50&&p.initial.every(v=>Number.isInteger(v)&&v>0&&v<16)&&Array.isArray(p.moves)&&p.moves.length===15&&p.moves.every(m=>Array.isArray(m)&&m.length===4&&[0,1].includes(m[0])&&Number.isInteger(m[1])&&m[1]>=0&&m[1]<7&&[-1,1].includes(m[2])&&Number.isInteger(m[3])&&m[3]>=0&&m[3]<4)&&Array.isArray(p.entries)&&p.entries.length===3&&p.entries.every(i=>Number.isInteger(i)&&i>=0&&i<49)&&Number.isInteger(p.exit)&&p.exit>=0&&p.exit<49;
function getMoves(p){
 const grid=p.initial.slice(), byStep=[grid.slice()], rows=[];
 for(const [a,k,dir,r] of p.moves){
  let ids=Array.from({length:7},(_,i)=>a===0?k*7+i:i*7+k);if(dir<0)ids.reverse();
  const ins=rot(grid[49],r),out=grid[ids[6]];
  const from=toMJ(ids[0]),to=toMJ(ids[6]);
  rows.push({from,to,ins:rot(ins),out:rot(out),r,original:rot(grid[49]),line:a===0?'Colonne '+String.fromCharCode(65+from%7):'Ligne '+(Math.floor(from/7)+1),arrow:a===0?(dir===1?'↓':'↑'):(dir===1?'←':'→')});
  for(let j=6;j>0;j--)grid[ids[j]]=grid[ids[j-1]];grid[ids[0]]=ins;grid[49]=out;byStep.push(grid.slice());
 }
 return {byStep,rows};
}
function tile(value,cls=''){
 const e=d.createElement('span');e.className='vm-tile '+cls;e.setAttribute('aria-label','Ouvertures '+[[1,'haut'],[2,'droite'],[4,'bas'],[8,'gauche']].filter(([b])=>value&b).map(x=>x[1]).join(', '));
 ['top','right','bottom','left'].forEach((side,i)=>{if(!(value&(1<<i)))e.style['border'+side[0].toUpperCase()+side.slice(1)+'Color']='#d5b786';});return e;
}
const isVerdict=()=>String(state.campaign||'').trim().toUpperCase().startsWith('VERDICT');
function syncButton(){
 const bar=d.querySelector('#scenario > .head .actions');if(!bar)return;
 let b=$m('fdcVerdictMazeButton');if(!b){b=d.createElement('button');b.type='button';b.id='fdcVerdictMazeButton';b.className='small';b.textContent='Labyrinthe';b.onclick=open;bar.prepend(b);}
 b.hidden=!isVerdict();b.style.display=isVerdict()?'':'none';
}
async function loadPlan(){
 let local;try{local=JSON.parse(localStorage.getItem(KEY)||'null');}catch{}
 if(valid(local))return local;
 let cfg;try{cfg=JSON.parse(localStorage.getItem('fdc-sync-private-v1')||'null');}catch{}
 if(!cfg?.token)return null;
 try{
  const headers={Authorization:'Bearer '+cfg.token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
  const url='https://api.github.com/repos/'+REPO;
  const meta=await fetch(url,{headers,cache:'no-store',redirect:'error'});if(!meta.ok)return null;
  const m=await meta.json();if(m.private!==true||m.visibility!=='private'||String(m.full_name).toLowerCase()!==REPO.toLowerCase())return null;
  const response=await fetch(url+'/contents/fdc/verdict-labyrinthe.json',{headers,cache:'no-store',redirect:'error'});if(!response.ok)return null;
  const f=await response.json();if(f.encoding!=='base64')return null;
  const p=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0))));
  if(valid(p)){try{localStorage.setItem(KEY,JSON.stringify(p));}catch{}return p;}
 }catch{}return null;
}
function ensureDialog(){
 let dialog=$m('fdcVerdictMazeDialog');if(dialog)return dialog;
 dialog=d.createElement('dialog');dialog.id='fdcVerdictMazeDialog';dialog.setAttribute('aria-labelledby','vm-title');
 dialog.innerHTML='<header class="vm-head"><h3 id="vm-title">Labyrinthe — vue MJ</h3><button type="button" class="vm-close">Fermer</button></header><div class="vm-body"></div>';
 dialog.querySelector('.vm-close').onclick=()=>dialog.close();d.body.append(dialog);
 const css=d.createElement('style');css.textContent=`
 #fdcVerdictMazeDialog{width:min(980px,96vw);max-height:92dvh;background:#171a20;color:#eaeef4;padding:0;border:1px solid #49515c;border-radius:12px;overflow:auto}
 #fdcVerdictMazeDialog::backdrop{background:#000b}
 #fdcVerdictMazeDialog .vm-head{position:sticky;top:0;z-index:2;min-height:0;height:auto;padding:12px 16px;background:#20242c;display:flex;align-items:center;justify-content:space-between}
 #fdcVerdictMazeDialog .vm-head h3{margin:0;font-size:17px}
 .vm-body{padding:14px}.vm-layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}
 .vm-map{display:grid;grid-template-columns:26px repeat(7,minmax(0,1fr));gap:2px;max-width:480px;margin:auto}
 .vm-axis{display:grid;place-items:center;font-size:12px;font-weight:650;color:#b9c3cf}.vm-side{text-align:center;font-size:12px;color:#d5b786;margin:8px 0}
 .vm-tile{box-sizing:border-box;display:inline-grid;place-items:center;aspect-ratio:1;border:3px solid transparent;background:#363b44;border-radius:2px;color:#eaeef4;min-width:0;position:relative}
 .vm-tile.vm-highlight{background:#51483b}.vm-tile.vm-entry{outline:2px solid #65b490;outline-offset:-2px}.vm-tile.vm-exit{outline:2px solid #be90e9;outline-offset:-2px}
 .vm-table{border-collapse:collapse;width:100%;font-size:12px}.vm-table th,.vm-table td{border-bottom:1px solid #343943;padding:5px;text-align:left;white-space:nowrap}.vm-table th{color:#b9c3cf}
 .vm-table button{padding:5px 8px;min-width:40px}.vm-table tr.vm-active{background:#52353c}.vm-table .vm-tile{width:24px;vertical-align:middle;border-width:2px}
 .vm-nav,.vm-spare{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;margin:12px 0}.vm-spare .vm-tile{width:36px}.vm-info{border:1px solid #424852;border-radius:8px;padding:10px;font-size:13px;line-height:1.55}.vm-note{font-size:12px;color:#adb7c5}
 @media(max-width:680px){.vm-layout{grid-template-columns:1fr}.vm-body{padding:10px}.vm-table{font-size:11px}}
 `;d.head.append(css);return dialog;
}
function renderPlan(dialog,p){
 const {byStep,rows}=getMoves(p);
 let step=0;
 try{const saved=Number(localStorage.getItem(STEP_KEY));if(Number.isInteger(saved)&&saved>=0&&saved<=rows.length)step=saved;}catch{}
 const body=dialog.querySelector('.vm-body');body.innerHTML='<div class="vm-layout"><section><div class="vm-side">CÔTÉ JOUEURS · ENTRÉES</div><div class="vm-map"></div><div class="vm-side">SORTIE · CÔTÉ MJ (TOI)</div><div class="vm-spare">Pièce libre : <span class="vm-spare-tile"></span></div><div class="vm-nav"><button type="button" class="vm-prev">←</button><strong class="vm-step"></strong><button type="button" class="vm-next">→</button><button type="button" class="vm-reset">Réinitialiser</button></div><div class="vm-info" aria-live="polite"></div></section><section><table class="vm-table"><thead><tr><th>Étape</th><th>Mouvement</th><th>Insérer à</th><th>Rotation</th><th>Pièce</th></tr></thead><tbody></tbody></table><p class="vm-note">Rotation horaire de la pièce libre, vue de dessus. Les trois entrées restent reliées à la sortie après chaque mouvement.</p></section></div>';
 const map=body.querySelector('.vm-map'),tb=body.querySelector('tbody'),entry=p.entries.map(toMJ),exit=toMJ(p.exit);
 function draw(){
  try{localStorage.setItem(STEP_KEY,String(step));}catch{}
  map.replaceChildren();
  const axis=v=>{let e=d.createElement('span');e.className='vm-axis';e.textContent=v;return e;};
  map.append(axis(''));for(let i=0;i<7;i++)map.append(axis(String.fromCharCode(65+i)));
  const g=byStep[step],turn=rows[step],display=[];for(let i=0;i<49;i++)display[toMJ(i)]=rot(g[i]);
  for(let y=0;y<7;y++){map.append(axis(y+1));for(let x=0;x<7;x++){
   const i=y*7+x;let active=turn&&(turn.from%7===turn.to%7?x===turn.from%7:y===Math.floor(turn.from/7));
   const e=tile(display[i],(active?'vm-highlight ':'')+(entry.includes(i)?'vm-entry':i===exit?'vm-exit':''));
   e.title=coord(i);if(entry.includes(i))e.textContent='E';if(i===exit)e.textContent='S';map.append(e);
  }}
  body.querySelector('.vm-spare-tile').replaceChildren(tile(rot(g[49])));
  body.querySelector('.vm-step').textContent=step===0?'Départ · 0/15':'Après mouvement '+step+' / 15';
  body.querySelector('.vm-prev').disabled=step===0;body.querySelector('.vm-next').disabled=step===rows.length;
  body.querySelector('.vm-info').textContent=turn?'Prochain mouvement '+(step+1)+' : '+turn.line+' '+turn.arrow+' — insérer en '+coord(turn.from)+', rotation '+turn.r*90+'° horaire ; récupérer la pièce en '+coord(turn.to)+'.':'Séquence terminée.';
  [...tb.rows].forEach((r,i)=>r.classList.toggle('vm-active',i===step));
 }
 for(let i=0;i<rows.length;i++){
  const r=rows[i],tr=d.createElement('tr');const td=v=>{let e=d.createElement('td');e.textContent=v;return e;};const b=d.createElement('button');b.type='button';b.textContent=i+1;b.title='Voir avant le mouvement '+(i+1);b.onclick=()=>{step=i;draw();};const n=td('');n.append(b);const last=td('');last.append(tile(r.ins));
  tr.append(n,td(r.line+' '+r.arrow),td(coord(r.from)),td(r.r*90+'°'),last);tb.append(tr);
 }
 body.querySelector('.vm-prev').onclick=()=>{if(step>0)step--;draw();};
 body.querySelector('.vm-next').onclick=()=>{if(step<rows.length)step++;draw();};
 body.querySelector('.vm-reset').onclick=()=>{step=0;draw();};draw();
}
async function open(){
 if(!isVerdict())return;
 const dialog=ensureDialog(),body=dialog.querySelector('.vm-body');
 body.textContent='Chargement du plan MJ…';if(!dialog.open)dialog.showModal();
 const p=await loadPlan();if(!dialog.open||!isVerdict())return;
 if(p){renderPlan(dialog,p);return;}
 body.innerHTML='<p>Le plan privé est indisponible sur cet appareil. Importe le fichier VERDICT_Labyrinthe_MJ.json ou connecte la synchronisation privée.</p><input type="file" accept=".json,application/json"><p class="vm-note" role="status"></p>';
 body.querySelector('input').onchange=async e=>{try{const p=JSON.parse(await e.target.files[0].text());if(!valid(p))throw Error();try{localStorage.setItem(KEY,JSON.stringify(p));}catch{}renderPlan(dialog,p);}catch{body.querySelector('[role=status]').textContent='Fichier de plan invalide.';}};
}
const old=renderVisuals;renderVisuals=function(){old.apply(this,arguments);syncButton();};syncButton();
})();


/* Complément confidentiel du procès, indépendant du mémo existant. */
(()=>{
'use strict';
const REPO='ADn0906/consolemjfdc-sauvegardes', KEY='fdc-verdict-proces-local-v1';
const isVerdict=()=>String(state.campaign||'').trim().toUpperCase().startsWith('VERDICT');
let pending=null, loaded=null;
const valid=p=>p&&p.schema==='fdc-verdict-proces-v1'&&typeof p.title==='string'&&Array.isArray(p.sections)&&p.sections.length>0&&p.sections.every(s=>typeof s.title==='string'&&typeof s.text==='string');
function cached(){try{const p=JSON.parse(localStorage.getItem(KEY)||'null');return valid(p)?p:null;}catch{return null;}}
async function fromPrivate(){
 try{
  const c=JSON.parse(localStorage.getItem('fdc-sync-private-v1')||'null');if(!c?.token)return null;
  const headers={Authorization:'Bearer '+c.token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
  const url='https://api.github.com/repos/'+REPO;
  const meta=await fetch(url,{headers,cache:'no-store',redirect:'error'});if(!meta.ok)return null;
  const m=await meta.json();if(m.private!==true||m.visibility!=='private'||String(m.full_name).toLowerCase()!==REPO.toLowerCase())return null;
  const res=await fetch(url+'/contents/fdc/verdict-proces.json',{headers,cache:'no-store',redirect:'error'});if(!res.ok)return null;
  const f=await res.json();if(f.encoding!=='base64')return null;
  const p=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g,'')),c=>c.charCodeAt(0))));
  if(valid(p)){try{localStorage.setItem(KEY,JSON.stringify(p));}catch{}return p;}
 }catch{}return null;
}
function makePanel(){
 let box=document.getElementById('fdcVerdictProcesNotes');
 if(!box){
  const scenario=document.getElementById('scenarioContent');if(!scenario)return null;
  box=document.createElement('details');box.id='fdcVerdictProcesNotes';box.open=true;
  box.style.cssText='margin:0 0 16px;padding:12px;border:1px solid #665260;border-radius:9px;background:#282128;line-height:1.55';
  const summary=document.createElement('summary');summary.textContent='Procès — notes confidentielles';summary.style.cssText='cursor:pointer;font-weight:700;color:#eac8dc';
  const body=document.createElement('div');body.className='fdc-verdict-proces-content';body.style.cssText='font-size:14px;padding-top:8px;color:#e8e1e6';
  box.append(summary,body);scenario.before(box);
 }
 return box;
}
function fill(box,p){
 const body=box.querySelector('.fdc-verdict-proces-content');body.replaceChildren();
 if(!p){
  const msg=document.createElement('p');msg.textContent='Notes privées indisponibles. Vérifie que la synchronisation privée est connectée.';body.append(msg);return;
 }
 for(const s of p.sections){const h=document.createElement('strong');h.style.display='block';h.textContent=s.title;const t=document.createElement('p');t.style.margin='4px 0 12px';t.textContent=s.text;body.append(h,t);}
}
function sync(){
 const old=document.getElementById('fdcVerdictProcesNotes');
 if(!isVerdict()){if(old){old.hidden=true;old.style.display='none';}return;}
 const box=makePanel();if(!box)return;box.hidden=false;box.style.display='';
 const p=loaded||cached();if(p){loaded=p;if(!box.dataset.ready){fill(box,p);box.dataset.ready='1';}return;}
 if(pending)return;
 box.querySelector('.fdc-verdict-proces-content').textContent='Chargement des notes privées…';
 pending=fromPrivate().then(p=>{loaded=p;pending=null;if(isVerdict()){fill(box,p);if(p)box.dataset.ready='1';}});
}
const old=renderVisuals;renderVisuals=function(){old.apply(this,arguments);sync();};sync();
})();
