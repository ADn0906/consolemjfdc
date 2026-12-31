/* Console MJ : le combat en cours et le pliage du bestiaire sont locaux à cet appareil. */
(function(root){
'use strict';
const PREFIX='fdc-encounter-local-v1:',FOLD='fdc-bestiary-fold-v1:';
const ACTIVE=['mobs','done','current','round','initiativeScores','initiativeMode','encounterLocked'];
const combatKey=k=>typeof k==='string'&&k.startsWith('fdc-combat-');
const parse=raw=>{const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v))throw Error('État de combat invalide');return v;};
const familiarRow=p=>!!p?.fdcEncounterFamiliar;
function familiarRows(value){return Array.isArray(value.familiars)?value.familiars.filter(familiarRow):(value.pj||[]).filter(familiarRow);}
function durable(value){const out={...value};for(const k of ACTIVE)delete out[k];delete out.familiars;if(Array.isArray(out.pj))out.pj=out.pj.filter(p=>!familiarRow(p));return out;}
function active(value){const out=Object.fromEntries(ACTIVE.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));const rows=familiarRows(value);if(rows.length)out.familiars=rows;return out;}
function replaceActive(target,source){const d=durable(target),{familiars=[],...a}=active(source);return {...d,...a,pj:[...(d.pj||[]),...familiars.filter(p=>!(d.pj||[]).some(x=>x.id===p.id))]};}
const empty=()=>({mobs:[],done:[],current:null,round:1});
function compatible(target,session){
 const types=new Set((target.bestiary||[]).map(t=>t.id)),mobs=Array.isArray(session.mobs)?session.mobs.filter(m=>m&&types.has(m.type)):[];
 const ids=new Set([...(target.pj||[]).map(p=>p.id),...familiarRows(session).map(p=>p.id),...mobs.map(m=>m.id)]);
 const out={...empty(),...active(session),mobs,done:Array.isArray(session.done)?session.done.filter(x=>ids.has(x)):[],current:ids.has(session.current)?session.current:null};
 if(Array.isArray(out.initiativeScores))out.initiativeScores=out.initiativeScores.filter(s=>s&&ids.has(s.id));
 return out;
}
function durableRaw(raw){return JSON.stringify(durable(parse(raw)));}
function withRemoteEncounter(ls,remote){const out={...ls};for(const [k,v] of Object.entries(out))if(combatKey(k)){
 const old=Object.hasOwn(remote||{},k)?parse(remote[k]):empty();const now=parse(v);if(JSON.stringify(active(now))!==JSON.stringify(active(old)))out[k]=JSON.stringify(replaceActive(now,old));
 }return out;}
function readLocal(storage){const out={};for(let i=0;i<storage.length;i++){const k=storage.key(i);if(k.startsWith(PREFIX))out[k]=storage.getItem(k);}return out;}
function replaceLocal(storage,next){for(const k of Object.keys(readLocal(storage)))if(!Object.hasOwn(next,k))storage.removeItem(k);for(const [k,v] of Object.entries(next))if(k.startsWith(PREFIX)&&typeof v==='string')storage.setItem(k,v);}
// Executed in the combat iframe, after campaign defaults, migrations, and overlays have loaded.
function runtime(){
 const api=window.parent.FdcCombatLocal,localKey=api.PREFIX+KEY,foldKey=api.FOLD+KEY;
 let lastDurable=JSON.stringify(api.durable(state)),raw=localStorage.getItem(localKey);
 // No write on opening a campaign. Older full backups remain readable, and the original encounter is inherited once.
 try{const saved=raw&&JSON.parse(raw);if(saved?.version===1&&saved.data&&typeof saved.data==='object'&&!Array.isArray(saved.data))state=api.replaceActive(state,api.compatible(state,saved.data));}catch(e){console.warn('Combat local illisible',e);}
 function persist(next){
  const nextDurable=JSON.stringify(api.durable(next)),nextActive=JSON.stringify({version:1,data:api.active(next)});
  const old=localStorage.getItem(localKey);let wrote=false;
  try{
   if(nextActive!==old){localStorage.setItem(localKey,nextActive);wrote=true;}
   if(nextDurable!==lastDurable){
    const stored=localStorage.getItem(KEY),keep=stored?api.parse(stored):api.empty();localStorage.setItem(KEY,JSON.stringify(api.replaceActive(next,keep)));lastDurable=nextDurable;
   }
  }catch(e){if(wrote){try{if(old===null)localStorage.removeItem(localKey);else localStorage.setItem(localKey,old);}catch{}}throw e;}
 }
 window.fdcPersistCombatState=persist;
 window.fdcAddEncounterFamiliar=function(profile){
  if(!rosterAllowed()||!profile||!profile.fdcEncounterFamiliar||!profile.id||!profile.name||!Number.isInteger(profile.ca)||profile.ca<1||!Number.isInteger(profile.sheet?.hpMax)||profile.sheet.hpMax<1||!Number.isInteger(profile.sheet?.hpCurrent)||profile.sheet.hpCurrent<0)return false;
  if(state.pj.some(p=>p.id===profile.id||p.fdcEncounterFamiliar?.ownerId===profile.fdcEncounterFamiliar.ownerId&&p.fdcEncounterFamiliar?.id===profile.fdcEncounterFamiliar.id))return false;
  const next={...state,pj:[...state.pj,structuredClone(profile)]};persist(next);state=next;render();notify(profile.name+' ajouté au combat');return true;
 };
 window.fdcRemoveEncounterFamiliar=function(pid){
  if(!rosterAllowed()||!state.pj.some(p=>p.id===pid&&p.fdcEncounterFamiliar))return false;
  const next={...state,pj:state.pj.filter(p=>p.id!==pid),done:state.done.filter(id=>id!==pid)};persist(next);state=next;render();return true;
 };
 save=function(){persist(state);render();};
 // The fold state belongs to this UI, not to the world or encounter snapshot.
 const list=document.getElementById('bestiaryPanel'),panel=list?.closest('.panel'),heading=panel?.querySelector('.heading'),title=heading?.querySelector('h3'),actions=heading?.querySelector('.actions');
 if(list&&title){let open=localStorage.getItem(foldKey)!=='1';const toggle=document.createElement('button');toggle.type='button';toggle.id='fdcBestiaryFold';toggle.className='small';toggle.style.cssText='padding:3px 8px;min-height:28px;margin-right:6px;vertical-align:middle';toggle.setAttribute('aria-controls','bestiaryPanel');title.prepend(toggle);
  function show(next,persistChoice=false){open=next;list.hidden=!open;list.style.display=open?'':'none';if(actions){actions.hidden=!open;actions.style.display=open?'':'none';}toggle.textContent=open?'▾':'▸';toggle.setAttribute('aria-expanded',String(open));toggle.setAttribute('aria-label',open?'Replier le bestiaire de la campagne':'Déplier le bestiaire de la campagne');toggle.title=toggle.getAttribute('aria-label');if(persistChoice)try{localStorage.setItem(foldKey,open?'0':'1');}catch{}}
  toggle.onclick=()=>show(!open,true);show(open);const add=document.querySelector('button[onclick*="bestiaryPanel"]');if(add)add.onclick=()=>{show(true,true);list.scrollIntoView({behavior:'smooth'});};
 }
 render();
}
const api={PREFIX,FOLD,combatKey,parse,durable,active,replaceActive,empty,compatible,durableRaw,withRemoteEncounter,readLocal,replaceLocal,runtime};
root.FdcCombatLocal=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
