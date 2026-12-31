/* Console MJ FDC — liaison indépendante, en lecture seule. */
(() => {
'use strict';
const API='https://fdcpersonnage.axel-parra06.workers.dev/api/fdc';
const KEY='fdc-mj-link-associations-v1';
const SESSION_KEY='fdc-mj-console-session-v1';
const scopedToken=v=>typeof v==='string'&&/^mj-[a-f0-9]{64}$/.test(v);
const MAX=10*1024*1024, CHUNK=524288, INTERVAL=20000;
const MIME=new Set(['image/jpeg','image/png','image/webp','image/gif','application/pdf']);
const $=(id)=>document.getElementById(id);
const pair=(owner,id)=>JSON.stringify([String(owner),String(id)]);
const validId=v=>typeof v==='string' && /^[A-Za-z0-9_-]{1,160}$/.test(v);
const validGeneration=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const validRoleplayGeneration=v=>validGeneration(v)||(typeof v==='string'&&/^mj-link-[a-f0-9]{64}$/.test(v));
const roleplayIdentity=m=>JSON.stringify([m.ownerId,m.id,m.linkId||'']);
let token=null, owner=null, username='', expires=0, directory=[];
let live=new Map(), refreshing=false, dialog=null, uploading=false, showAll=false, view='links', shareOnly=false, backToLoot=false, errorText='', requestSeq=0;
let badgeObserver=null, observedFrame=null, badgeQueued=false, sheetView=null;
let deliveryFile=null,deliverySource='';
const el=(tag,attrs={},content='')=>{
 const n=document.createElement(tag);
 for(const [k,v] of Object.entries(attrs)){if(k==='class')n.className=v;else if(k==='text')n.textContent=v;else if(v!==false&&v!=null)n.setAttribute(k,v===true?'':String(v));}
 if(content)n.textContent=content;
 return n;
};
const button=(txt,fn,cls='small')=>{const b=el('button',{type:'button',class:cls},txt);b.addEventListener('click',fn);return b;};
function allMappings(){
 try{
  const a=JSON.parse(localStorage.getItem(KEY)||'[]');
  return Array.isArray(a)?a.filter(x=>x&&typeof x.campaignKey==='string'&&validId(x.pjId)&&validId(x.ownerId)&&validId(x.id)&&(!Object.hasOwn(x,'linkId')||validGeneration(x.linkId))):[]; 
 }catch{return [];}
}
function current(){
 const frame=$('combatFrame'), select=$('campaign');
 if(!frame||!select||frame.dataset.loaded!=='1')return null;
 try{
  const w=frame.contentWindow,key=w.fdcSnapshotStorageKey;
  if(typeof w.fdcExportSnapshot!=='function'||typeof key!=='string'||typeof window.fdcCombatKey!=='function'||key!==window.fdcCombatKey(select.value))return null;
  const snapshot=w.fdcExportSnapshot();
  if(!Array.isArray(snapshot?.pj))return null;
  const pjs=snapshot.pj.filter(p=>p&&validId(p.id)&&!p.fdcEncounterFamiliar).map(p=>({id:p.id,isPNJ:!!p.isPNJ,name:String(p.name||(p.isPNJ?'PNJ':'PJ')),nickname:String(p.nickname||'')}));
  return {key,title:select.selectedOptions[0]?.textContent?.trim()||select.value,name:select.value,pjs,frame,combat:snapshot};
 }catch{return null;}
}
function mappings(ctx){return allMappings().filter(m=>m.campaignKey===ctx.key&&ctx.pjs.some(p=>p.id===m.pjId));}
function linkFor(ctx,pjId){return mappings(ctx).find(m=>m.pjId===pjId);}
function norm(v){return String(v??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[’‘]/g,"'").trim().replace(/\s+/g,' ').toLocaleLowerCase('fr');}
function campaignMatches(ctx,r){const v=norm(r.campaign);return !!v&&(v===norm(ctx.name)||v===norm(ctx.title));}
function record(r){
 if(!r||!validId(String(r.ownerId||''))||!validId(String(r.id||'')))return null;
 const n=v=>typeof v==='number'&&Number.isFinite(v)?v:null;
 const clean={ownerId:String(r.ownerId),id:String(r.id),username:String(r.username||'').slice(0,100),name:String(r.name||'Sans nom').slice(0,150),campaign:String(r.campaign||'').slice(0,200),mode:String(r.mode||'').slice(0,80),kind:r.fdcSheetType==='familiar'||r.kind==='Familier'?'Familier':r.kind==='PNJ'?'PNJ':'PJ',fdcSheetType:r.fdcSheetType==='familiar'?'familiar':'',fdcFamiliarIds:Array.isArray(r.fdcFamiliarIds)?[...new Set(r.fdcFamiliarIds.filter(validId))].slice(0,100):[],level:n(r.level),hp:n(r.hp),maxHp:n(r.maxHp),ac:n(r.ac),passivePerception:n(r.passivePerception),stats:{},updatedAt:r.updatedAt};
 for(const k of ['species','speciesVariant','background','className','subclass'])clean[k]=typeof r[k]==='string'?r[k].trim().slice(0,200):'';
 clean.derived=r.derived===true; const keys=new Set(['str','strength','force','dex','dexterity','dexterite','adresse','con','constitution','int','intelligence','wis','wisdom','sagesse','cha','charisma','charisme','esprit','for','sag']);
 if(r.stats&&typeof r.stats==='object')for(const [k,v] of Object.entries(r.stats))if(keys.has(norm(k))&&n(v)!==null)clean.stats[k]=v;
 if(clean.kind==='Familier'&&typeof r.familiarPortrait==='string'&&r.familiarPortrait.length<=350000&&/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(r.familiarPortrait))clean.familiarPortrait=r.familiarPortrait;
 return clean;
}
function saveAuth(){if(!scopedToken(token)||!validId(owner)||expires<=Date.now())return;try{localStorage.setItem(SESSION_KEY,JSON.stringify({token,owner,username,expires}));}catch{}}
function restoreAuth(){try{const a=JSON.parse(localStorage.getItem(SESSION_KEY)||'null');if(a&&scopedToken(a.token)&&validId(a.owner)&&Number.isFinite(a.expires)&&a.expires>Date.now()){token=a.token;owner=a.owner;username=String(a.username||'').slice(0,100);expires=a.expires;requestSeq++;}else localStorage.removeItem(SESSION_KEY);}catch{}}
function clearAuth(){
 try{localStorage.removeItem(SESSION_KEY);}catch{}
 requestSeq++; token=null;owner=null;username='';expires=0;directory=[];live.clear();scheduleBadges();
}
function connected(){if(token&&expires&&expires<=Date.now()){clearAuth();}return !!token;}
async function req(path,method='GET',body=null,{auth=true,binary=false}={}){
 const headers={Accept:'application/json'};const usedToken=token;
 if(auth){if(!connected())throw Error('Connecte-toi avec ton compte administrateur.');headers.Authorization='Bearer '+token;headers['X-FDC-Account']=owner;}
 if(body!==null)headers['Content-Type']=binary?'application/octet-stream':'application/json';
 let res;
 try{res=await fetch(API+path,{method,headers,body:body===null?undefined:binary?body:JSON.stringify(body),credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});}
 catch{throw Error('Connexion au service FDC indisponible.');}
 let data;try{data=await res.json();}catch{data={};}
 if(!res.ok){
  if(auth&&res.status===401&&token===usedToken){clearAuth();errorText='Session expirée. Reconnecte-toi.';if(dialog?.open&&!uploading)render();}
  const e=Error(res.status===401?'Identifiant ou mot de passe incorrect.':res.status===403?'Accès réservé à l’administrateur.':res.status===404?'Fiche ou service introuvable.':String(data.error||data.message||'Service temporairement indisponible.').slice(0,220));e.status=res.status;throw e;
 }
 return data;
}
async function proof(password,salt){
 if(typeof password!=='string'||password.length<8||password.length>128||!crypto?.subtle||!/^([0-9a-f]{2}){16}$/i.test(salt))throw Error('Connexion sécurisée indisponible ou mot de passe invalide.');
 const secret=new TextEncoder().encode(password);
 try{const base=await crypto.subtle.importKey('raw',secret,{name:'PBKDF2'},false,['deriveBits']);const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:Uint8Array.from(salt.match(/../g),b=>parseInt(b,16)),iterations:600000},base,256));try{return Array.from(bits,b=>b.toString(16).padStart(2,'0')).join('');}finally{bits.fill(0);}}finally{secret.fill(0);}
}
async function signIn(e){
 e.preventDefault();const f=e.currentTarget,submit=f.querySelector('button[type=submit]');submit.disabled=true;
 const pseudo=f.elements.username.value.trim();
 let password=f.elements.password.value;
 f.elements.password.value='';
 errorText='';setMessage('Connexion sécurisée…');
 try{
  const k=await req('/auth/kdf','POST',{username:pseudo},{auth:false});
  if(k.scheme!=='client-pbkdf2-hmac-v1'||k.iterations!==600000)throw Error('Version de connexion incompatible.');
  const derived=await proof(password,k.salt);password='';
  const a=await req('/auth/login','POST',{username:pseudo,proof:derived,remember:true,mjConsole:true},{auth:false});
  if(!scopedToken(a.token)||!validId(a.user?.id)||a.user.role!=='admin')throw Error('Réponse de connexion invalide.');
  token=a.token;owner=a.user.id;username=String(a.user.username||pseudo);expires=Number(a.expiresAt)||0;requestSeq++;
  saveAuth();
  await fetchDirectory();
 }catch(e){errorText=e.message;password='';}
 finally{if(dialog?.open)render();scheduleBadges();}
}
async function signOut(){
 try{if(connected())await req('/admin/mj/logout','POST',{});}catch{}
 clearAuth();errorText='';render();
}
function updateLive(r,seq){
 if(seq!==requestSeq||!r)return;live.set(pair(r.ownerId,r.id),{data:r,checked:Date.now(),offline:false});
}
async function renewSession(){const seq=requestSeq,session=await req('/admin/mj/session');if(seq!==requestSeq)return;if(session.user?.id!==owner||session.user?.role!=='admin'||!Number.isFinite(session.expiresAt)){clearAuth();throw Error('Session non valide.');}expires=session.expiresAt;username=String(session.user.username||username);saveAuth();}
async function fetchDirectory(){
 const seq=requestSeq;
 await renewSession();if(seq!==requestSeq)return;
 const a=await req('/admin/mj/characters'); 
 if(seq!==requestSeq)return;
 directory=Array.isArray(a.characters)?a.characters.map(record).filter(Boolean):[];
 directory.forEach(r=>updateLive(r,seq));
}
function setMessage(s){const n=dialog?.querySelector('#fdcMjLinkStatus');if(n)n.textContent=s||'';}
function putLink(ctx,p,remote){
 if(current()?.key!==ctx.key||!current()?.pjs.some(x=>x.id===p.id))throw Error('La campagne a changé. Rouvre la liaison.');
 if(!connected())throw Error('Session expirée.');
 if(remote.kind==='Familier')throw Error('Ajoute un familier depuis la rubrique Familiers.');
 if(!p.isPNJ&&remote.kind==='PNJ')throw Error('Choisis une fiche joueur pour ce PJ.');
 const rows=allMappings(), already=rows.find(x=>x.campaignKey===ctx.key&&x.pjId!==p.id&&pair(x.ownerId,x.id)===pair(remote.ownerId,remote.id)&&ctx.pjs.some(p=>p.id===x.pjId));
 if(already)throw Error('Cette fiche est déjà rattachée à un autre PJ de cette campagne.');
 if(!campaignMatches(ctx,remote)&&!confirm('La fiche « '+remote.name+' » ('+(remote.campaign||'sans campagne')+') ne porte pas le nom de la campagne « '+ctx.title+' ». Confirmer le rattachement manuel ?'))return false;
 const old=rows.find(x=>x.campaignKey===ctx.key&&x.pjId===p.id);
 if(old&&pair(old.ownerId,old.id)!==pair(remote.ownerId,remote.id)&&!confirm('Remplacer uniquement la liaison de « '+p.name+' » ? Les fiches et les données de campagne restent intactes.'))return false;
 const same=old&&pair(old.ownerId,old.id)===pair(remote.ownerId,remote.id);if(same)return true;
 rows.splice(0,rows.length,...rows.filter(x=>!(x.campaignKey===ctx.key&&x.pjId===p.id)),{campaignKey:ctx.key,pjId:p.id,ownerId:remote.ownerId,id:remote.id,linkId:crypto.randomUUID()});
 localStorage.setItem(KEY,JSON.stringify(rows));if(old&&pair(old.ownerId,old.id)!==pair(remote.ownerId,remote.id))void queueRoleplayRevocation(ctx,old);return true;
}
function unlink(ctx,p){
 if(current()?.key!==ctx.key)return;
 if(!confirm('Retirer la liaison de « '+p.name+' », sans supprimer aucune fiche ?'))return;
 const old=linkFor(ctx,p.id);localStorage.setItem(KEY,JSON.stringify(allMappings().filter(x=>!(x.campaignKey===ctx.key&&x.pjId===p.id))));if(old)void queueRoleplayRevocation(ctx,old);
}
function fmt(v){return typeof v==='number'&&Number.isFinite(v)?String(v):'—';}
function time(v){const d=new Date(v);return Number.isFinite(+d)?d.toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):'—';}
function stamp(v){if(v===null||v===undefined||v==='')return '—';const d=new Date(typeof v==='string'&&/^\d+$/.test(v)?Number(v):v);return Number.isFinite(+d)?d.toLocaleString('fr-FR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'—';}
function statName(k){return ({str:'FOR',strength:'FOR',force:'Force',for:'FOR',dex:'DEX',dexterity:'DEX',dexterite:'DEX',adresse:'Adresse',con:'CON',constitution:'CON',int:'INT',intelligence:'INT',wis:'SAG',wisdom:'SAG',sagesse:'SAG',sag:'SAG',cha:'CHA',charisma:'CHA',charisme:'CHA',esprit:'Esprit'})[norm(k)]||k;}
function statNode(link,{compact=false,override=null}={}){
 const n=el('div',{class:'fdc-mj-live'+(compact?' compact':'')});
 if(!link){n.textContent='Non rattaché';n.dataset.state='unlinked';return n;}
 const cache=live.get(pair(link.ownerId,link.id));
 if(!connected()&&!override){n.textContent=(compact?'':'FDC · ')+'Connexion admin requise';n.dataset.state='offline';return n;}
 if(!cache?.data&&!override){n.textContent=(compact?'':'FDC · ')+'Fiche indisponible';n.dataset.state='offline';return n;}
 const d=override?{...cache?.data,...override}:cache.data, stale=!cache||cache.offline||Date.now()-cache.checked>INTERVAL*3;
 n.dataset.state=!cache&&override?'local':stale?'offline':'live';
 if(!compact)n.append(el('strong',{},d.name+' · '+d.username),el('span',{class:'fdc-mj-dim'},(d.campaign||'Sans campagne')+(d.mode?' · '+(({nt:'Nolrag Tales',nrt:'Nolrag Tales',dnd:'D&D',dnd2014:'D&D 2014',dnd2024:'D&D 2024'})[d.mode]||d.mode):'')+' · Niv. '+fmt(d.level)));
 const line=el('span',{class:'fdc-mj-live-line'},(compact?'':'FDC · ')+'PV '+fmt(d.hp)+'/'+fmt(d.maxHp)+' · CA '+fmt(d.ac));
 n.append(line);
 if(compact){const v=el('span',{class:'fdc-mj-preview-vitals'});for(const [label,val,title] of [['🛡',fmt(d.ac),'Classe d’armure'],['♥',fmt(d.hp)+'/'+fmt(d.maxHp),'Points de vie']]){const cell=el('span',{title,'aria-label':title+' : '+val});cell.append(el('b',{},label),el('strong',{},val));v.append(cell);}n.append(v);}
 if(d.maxHp>0&&typeof d.hp==='number'){
  const bar=el('div',{class:'fdc-mj-bar',role:'progressbar','aria-label':'PV synchronisés','aria-valuemin':'0','aria-valuemax':d.maxHp,'aria-valuenow':Math.max(0,Math.min(d.maxHp,d.hp))});
  const fill=el('span');const pct=Math.max(0,Math.min(100,d.hp/d.maxHp*100));fill.style.width=pct+'%';fill.style.background=pct<30?'#de7075':pct<65?'#e7ac65':'#65cbb1';bar.append(fill);n.append(bar);
 }else if(compact){n.append(el('div',{class:'fdc-mj-bar','aria-label':'Points de vie non renseignés'}));}
 if(compact&&['nolrag tales','nt','nrt'].includes(norm(d.mode))){const small=[['FOR','Force'],['ADR','Adresse'],['ESP','Esprit']].map(([short,label])=>{const val=remoteStat(d,label);return val===null?'':short+' '+fmt(val)}).filter(Boolean);if(small.length){n.append(el('span',{class:'fdc-mj-mini-stats'},small.join(' · ')));const preview=el('span',{class:'fdc-mj-preview-stats'});for(const [short,label] of [['F','Force'],['A','Adresse'],['E','Esprit']]){const val=remoteStat(d,label),display=val===null?'—':fmt(val),cell=el('span',{title:label+' : '+display,'aria-label':label+' : '+display});cell.append(el('b',{},short),el('strong',{},display));preview.append(cell);}n.append(preview);}}else if(!compact){const stats=Object.entries(d.stats).map(([k,v])=>statName(k)+' '+fmt(v));if(stats.length)n.append(el('span',{class:'fdc-mj-live-stats'},stats.join(' · ')));}
 const status=cache?stale?'Hors ligne · dernière lecture '+time(cache.checked):'Lecture '+time(cache.checked):'Lecture —';
 n.append(el('small',{class:'fdc-mj-dim'},status+(compact||d.derived?'':' · valeurs de base, en attente de synchro')));if(!compact)n.append(el('small',{class:'fdc-mj-dim'},'Dernière sauvegarde joueur : '+stamp(d.updatedAt)));n.title='Fiche joueur en lecture seule. Ne remplace pas les données locales du MJ.';
 return n;
}
function updateDialogStats(){
 if(!dialog?.open)return;
 const ctx=current();if(!ctx)return;
 dialog.querySelectorAll('[data-fdc-mj-pj-live]').forEach(n=>{n.replaceChildren(statNode(linkFor(ctx,n.dataset.fdcMjPjLive)));});
}
/* Populate the original, read-only PJ modal, never the editable campaign object. */
const STAT_ALIASES={force:['force','for','str','strength'],adresse:['adresse'],esprit:['esprit'],dexterite:['dexterite','dex','dexterity'],constitution:['constitution','con'],intelligence:['intelligence','int'],sagesse:['sagesse','sag','wis','wisdom'],charisme:['charisme','cha','charisma']};
function remoteStat(d,label){const aliases=STAT_ALIASES[norm(label)]||[norm(label)];for(const [k,v] of Object.entries(d.stats||{}))if(aliases.includes(norm(k))&&typeof v==='number'&&Number.isFinite(v))return v;return null;}
function identityParts(a,b,c,word){const primary=[a,b].filter(Boolean).join(' · ');return [primary,c?(word+' : '+c):''].filter(Boolean).join(' · ');}
// Roleplay projection of an explicitly linked character only; no private notes or local persistence.
const ROLEPLAY_REVOCATIONS='fdc-mj-roleplay-revocations-v1';
const ROLEPLAY_FIELDS=[['traits','Traits du personnage'],['ideals','Idéaux'],['bonds','Liens'],['flaws','Défauts'],['fears','Peurs'],['backstory','Histoire / biographie']];
const ROLEPLAY_STATES=new Set(['not_requested','not_registered','pending','approved','linked','declined','revoked','unlinked','campaign_mismatch']);
async function roleplayCampaignId(key){if(typeof key!=='string'||!crypto?.subtle)throw Error('Identifiant de campagne indisponible.');const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));return 'mj-'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');}
async function roleplayGeneration(ctx,link){if(validGeneration(link.linkId))return link.linkId;const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([ctx.key,link.pjId,link.ownerId,link.id])));return 'mj-link-'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');}
function roleplayPath(link){return '/admin/mj/characters/'+encodeURIComponent(link.ownerId)+'/'+encodeURIComponent(link.id)+'/roleplay';}
function roleplayData(raw){const status=ROLEPLAY_STATES.has(raw?.status)?raw.status:'not_requested',shared=status==='linked'&&raw?.roleplayShared===true,fields={};if(shared&&raw.roleplay&&typeof raw.roleplay==='object'&&!Array.isArray(raw.roleplay)){for(const [key] of ROLEPLAY_FIELDS){if(key==='backstory'&&raw.backstoryShared!==true)continue;if(typeof raw.roleplay[key]==='string')fields[key]=raw.roleplay[key].trim().slice(0,key==='backstory'?12000:2000);}}return {status,shared,backstoryShared:shared&&raw?.backstoryShared===true,fields};}
function roleplayNode(doc,tag,cls,value){const n=doc.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=value;return n;}
function clearRoleplay(v,remove=false){const rp=v?.roleplay;if(!rp)return;rp.seq++;rp.inFlight=false;rp.lastCheck=0;rp.panel.replaceChildren();if(remove){rp.root.remove();v.roleplay=null;}}
function roleplayMessage(v,message){const rp=v.roleplay;if(!rp)return;rp.panel.replaceChildren(roleplayNode(v.doc,'p','fdc-mj-roleplay-message',message));}
function roleplayButton(v,label,action){const b=roleplayNode(v.doc,'button','small fdc-mj-roleplay-action',label);b.type='button';b.onclick=action;return b;}
function renderRoleplay(v,data){const rp=v.roleplay;if(!rp||!rp.open)return;rp.panel.replaceChildren();const doc=v.doc;
 const heading=roleplayNode(doc,'p','fdc-mj-roleplay-note','Informations de jeu de la fiche raccordée · lecture seule');rp.panel.append(heading);
 if(data.shared){const cards=roleplayNode(doc,'div','fdc-mj-roleplay-grid');let any=false;for(const [key,label] of ROLEPLAY_FIELDS){if(key==='backstory'&&!data.backstoryShared)continue;const value=data.fields[key]||'';if(value)any=true;const item=roleplayNode(doc,'section','fdc-mj-roleplay-field'+(key==='backstory'?' fdc-mj-roleplay-wide':''));item.append(roleplayNode(doc,'h4','',label),roleplayNode(doc,'p',value?'':'fdc-mj-roleplay-empty',value||'Non renseigné'));cards.append(item);}if(!any)rp.panel.append(roleplayNode(doc,'p','fdc-mj-roleplay-message','Aucun trait renseigné par le joueur.'));else rp.panel.append(cards);if(!data.backstoryShared)rp.panel.append(roleplayNode(doc,'p','fdc-mj-roleplay-note','Histoire / biographie non partagée.'));}
 else {const messages={not_requested:'La liaison des traits n’est pas encore enregistrée.',not_registered:'La liaison des traits n’est pas encore enregistrée.',pending:'La liaison des traits est indisponible.',declined:'Le joueur avait refusé de partager ces informations.',revoked:'Le joueur avait retiré son autorisation.',unlinked:'La liaison des traits a été retirée. Rétablis le rattachement dans Fiches PJ et PNJ.',campaign_mismatch:'Cette fiche ne correspond pas à la campagne en cours. Aucun trait n’est accessible.',approved:'Aucun trait disponible pour cette liaison.',linked:'Aucun trait disponible pour cette liaison.'};rp.panel.append(roleplayNode(doc,'p','fdc-mj-roleplay-message',messages[data.status]||messages.not_requested));}
 rp.panel.append(roleplayButton(v,'Actualiser',()=>loadRoleplay(v,'GET')));
}
async function loadRoleplay(v,method='GET'){const rp=v?.roleplay;if(!rp?.open||rp.inFlight||document.hidden)return;const ctx=current(),link=ctx&&ctx.key===v.key&&linkFor(ctx,v.pid);if(!navigator.onLine){roleplayMessage(v,'Connexion indisponible : les traits ne sont pas affichés hors ligne.');return;}if(!link||!connected()){roleplayMessage(v,'Connexion administrateur requise pour consulter les traits.');return;}const identity=roleplayIdentity(link),session=requestSeq,admin=owner,gen=++rp.seq;rp.inFlight=true;rp.lastCheck=Date.now();roleplayMessage(v,'Lecture des traits…');
 const still=()=>sheetView===v&&v.roleplay===rp&&rp.open&&rp.seq===gen&&v.modal.open&&v.modal.classList.contains('pj-sheet-reading')&&v.body.firstElementChild===v.anchor&&!document.hidden&&session===requestSeq&&admin===owner&&(()=>{const c=current(),m=c&&c.key===v.key&&linkFor(c,v.pid);return !!m&&roleplayIdentity(m)===identity;})();
 try{const campaignId=await roleplayCampaignId(ctx.key);if(!still())return;const path=roleplayPath(link),linkId=await roleplayGeneration(ctx,link);if(!still())return;const query='?'+new URLSearchParams({campaignId,campaignName:ctx.title,linkId});let data=await req(path+query);if(!still())return;
 if(data?.status==='not_registered'){await req(path+'-link','POST',{campaignId,campaignName:ctx.title,linkId});if(!allMappings().some(m=>m.campaignKey===ctx.key&&m.pjId===link.pjId&&roleplayIdentity(m)===identity)){if(owner===admin)void queueRoleplayRevocation(ctx,link);return;}if(!still())return;data=await req(path+query);}
 if(!still())return;renderRoleplay(v,roleplayData(data));}catch(e){if(still()){roleplayMessage(v,e.status===403?'Accès aux traits non autorisé.':'Traits indisponibles pour le moment.');rp.panel.append(roleplayButton(v,'Réessayer',()=>loadRoleplay(v,'GET')));}}finally{if(rp.seq===gen){rp.inFlight=false;rp.lastCheck=Date.now();}}
}
function ensureRoleplay(v,ctx,link,online){if(!link){clearRoleplay(v,true);return;}const id=roleplayIdentity(link);if(v.roleplay&&v.roleplay.identity!==id)clearRoleplay(v,true);if(!v.roleplay){const doc=v.doc,root=roleplayNode(doc,'div','fdc-mj-roleplay'),toggle=roleplayNode(doc,'button','small fdc-mj-roleplay-toggle','Traits du personnage'),panel=roleplayNode(doc,'section','fdc-mj-roleplay-panel');toggle.type='button';toggle.id='fdcRoleplayToggle-'+v.pid;panel.id='fdcRoleplayPanel-'+v.pid;toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-controls',panel.id);panel.setAttribute('role','region');panel.setAttribute('aria-labelledby',toggle.id);panel.hidden=true;root.append(toggle,panel);const stats=v.body.querySelector('.pj-ability-grid')||v.body.querySelector('.pj-sheet-grid');if(!stats)return;stats.after(root);const rp=v.roleplay={root,toggle,panel,identity:id,open:false,seq:0,inFlight:false,lastCheck:0};toggle.onclick=()=>{rp.open=!rp.open;toggle.setAttribute('aria-expanded',String(rp.open));panel.hidden=!rp.open;if(rp.open)void loadRoleplay(v);else clearRoleplay(v);};v.modal.addEventListener('close',()=>{if(v.roleplay===rp)clearRoleplay(v,true);},{once:true});}
 const rp=v.roleplay;if(!rp?.open)return;if(!online||!navigator.onLine||document.hidden){clearRoleplay(v);roleplayMessage(v,!navigator.onLine?'Connexion indisponible : les traits ne sont pas affichés hors ligne.':'Connexion administrateur requise pour consulter les traits.');return;}if(!rp.inFlight&&Date.now()-rp.lastCheck>=INTERVAL)void loadRoleplay(v);
}
// Revocation is a protective consequence of an explicit local unlink/replacement. Persist IDs only, never traits.
let flushingRoleplayRevocations=false,volatileRoleplayRevocations=[];
function pendingRoleplayRevocations(){let rows=[];try{const parsed=JSON.parse(localStorage.getItem(ROLEPLAY_REVOCATIONS)||'[]');if(Array.isArray(parsed))rows=parsed;}catch{}const unique=new Map();for(const r of [...rows,...volatileRoleplayRevocations])if(r&&validId(r.adminId)&&validId(r.ownerId)&&validId(r.id)&&/^mj-[a-f0-9]{64}$/.test(r.campaignId)&&(!Object.hasOwn(r,'linkId')||validRoleplayGeneration(r.linkId)))unique.set([r.adminId,r.ownerId,r.id,r.campaignId,r.linkId||''].join('|'),r);return [...unique.values()];}
function writeRoleplayRevocations(rows){volatileRoleplayRevocations=rows;try{if(rows.length)localStorage.setItem(ROLEPLAY_REVOCATIONS,JSON.stringify(rows));else localStorage.removeItem(ROLEPLAY_REVOCATIONS);}catch{}}
async function queueRoleplayRevocation(ctx,link){const adminId=owner;if(!validId(adminId)||!link)return;try{const campaignId=await roleplayCampaignId(ctx.key),entry={adminId,ownerId:link.ownerId,id:link.id,campaignId,linkId:await roleplayGeneration(ctx,link)},rows=pendingRoleplayRevocations();if(!rows.some(r=>JSON.stringify(r)===JSON.stringify(entry))){rows.push(entry);writeRoleplayRevocations(rows);}void flushRoleplayRevocations();}catch{}}
async function flushRoleplayRevocations(){if(flushingRoleplayRevocations||!connected()||!navigator.onLine)return;flushingRoleplayRevocations=true;const admin=owner;try{for(const r of pendingRoleplayRevocations().filter(r=>r.adminId===admin)){if(owner!==admin||!connected())break;try{await req(roleplayPath(r)+(validRoleplayGeneration(r.linkId)?'-link':'')+'?'+new URLSearchParams({campaignId:r.campaignId,...(validRoleplayGeneration(r.linkId)?{linkId:r.linkId}:{})}),'DELETE');const rows=pendingRoleplayRevocations().filter(x=>!(x.adminId===r.adminId&&x.ownerId===r.ownerId&&x.id===r.id&&x.campaignId===r.campaignId&&(x.linkId||'')===(r.linkId||'')));writeRoleplayRevocations(rows);}catch{break;}}}finally{flushingRoleplayRevocations=false;}}
function installSheetHook(frame){
 const w=frame.contentWindow,doc=frame.contentDocument;
 if(typeof w.fdcPJSheet!=='function'||w.fdcPJSheet.fdcLinkedReadOnly)return;
 const original=w.fdcPJSheet;
 function linkedSheet(pid){
  // The existing UI builds its normal sheet and handlers first.
  const result=original.apply(this,arguments),ctx=current();
  const modal=doc.getElementById('modal'),body=doc.getElementById('modalBody');
  if(sheetView)clearRoleplay(sheetView,true);sheetView=null;
  if(!ctx||ctx.frame!==frame||!ctx.pjs.some(p=>p.id===pid)||!modal?.open||!modal.classList.contains('pj-sheet-reading')||!body?.firstElementChild)return result;
  const fields=new Map(),attrs=[];
  body.querySelectorAll('.pj-sheet-grid .pj-read-stat').forEach(row=>{const label=row.querySelector('span')?.textContent,node=row.querySelector('strong');if(label&&node)fields.set(norm(label),{node,base:node.textContent});});
  body.querySelectorAll('.pj-ability-grid .pj-ability').forEach(row=>{const label=[...row.childNodes].filter(x=>x.nodeType===3).map(x=>x.textContent).join('').trim(),score=row.querySelector('strong'),modifier=row.querySelector('small');if(label&&score&&modifier)attrs.push({label,score,modifier,scoreBase:score.textContent,modifierBase:modifier.textContent});});
  const edit=body.querySelector('#fdcEditReadPJ');
  sheetView={frame,doc,modal,body,anchor:body.firstElementChild,pid,key:ctx.key,fields,attrs,edit,editBase:edit?.textContent||'',status:null,roleplay:null};
  updateSheetView();
  if(linkFor(ctx,pid)&&connected())refreshLinked({force:true});
  return result;
 }
 linkedSheet.fdcLinkedReadOnly=true;w.fdcPJSheet=linkedSheet;
}
function updateSheetView(){
 const v=sheetView;if(!v)return;
 const ctx=current();
 if(!ctx||ctx.key!==v.key||ctx.frame!==v.frame||v.frame.contentDocument!==v.doc||!v.modal.open||!v.modal.classList.contains('pj-sheet-reading')||v.body.firstElementChild!==v.anchor){clearRoleplay(v,true);sheetView=null;return;}
 const link=linkFor(ctx,v.pid),cache=link&&live.get(pair(link.ownerId,link.id)),online=connected(),d=online&&cache?.data;ensureRoleplay(v,ctx,link,online);
 // Always restore original read-only local labels before applying the live projection;
 // a missing player field must never retain an old linked value.
 for(const f of v.fields.values()){f.node.textContent=f.base;f.node.classList.remove('fdc-mj-sheet-value');}
 for(const a of v.attrs){a.score.textContent=a.scoreBase;a.modifier.textContent=a.modifierBase;a.score.classList.remove('fdc-mj-sheet-value');}
 if(v.edit)v.edit.textContent=v.editBase;
 if(!link){v.status?.remove();v.status=null;return;}
 if(!v.status){v.status=v.doc.createElement('small');v.status.className='fdc-mj-sheet-status';v.status.setAttribute('role','status');v.body.querySelector('.pj-sheet-identity > div:last-child')?.append(v.status);}
 if(v.edit)v.edit.textContent='✎ Modifier la fiche MJ locale';
 if(!d){v.status.textContent=online?'Fiche liée · indisponible · valeurs locales':'Fiche liée · connexion admin requise · valeurs locales';v.status.dataset.state='offline';return;}
 const set=(label,value)=>{const f=v.fields.get(norm(label));if(f&&(typeof value==='number'&&Number.isFinite(value)||typeof value==='string'&&value.trim())){f.node.textContent=String(value);f.node.classList.add('fdc-mj-sheet-value');}};
 set('CA',d.ac);set('PV actuels',d.hp);set('PV maximum',d.maxHp);set('Niveau',d.level);
 set('Espèce / origine',identityParts(d.species,d.speciesVariant,d.background,'Origine'));
 set('Classe / rôle',identityParts(d.className,'',d.subclass,'Sous-classe'));
 const mode=norm(d.mode),home=v.attrs.length===3,isNrt=['nolrag tales','nt','nrt'].includes(mode),isDnd=['2014','2024','dnd','dnd2014','dnd2024','d&d','d&d 2014','d&d 2024'].includes(mode),same=home?isNrt:isDnd;
 // D&D passive perception is a live read-only projection, not a local sheet edit.
 if(same&&!home)set('Perception passive',d.passivePerception);
 if(same)for(const a of v.attrs){const n=remoteStat(d,a.label);if(n===null)continue;const mod=home?n:Math.floor((n-10)/2);a.score.textContent=String(n);a.score.classList.add('fdc-mj-sheet-value');a.modifier.textContent=typeof v.frame.contentWindow.fdcStatModifier==='function'?v.frame.contentWindow.fdcStatModifier(mod):(mod>=0?'+'+mod:String(mod));}
 const stale=cache.offline||Date.now()-cache.checked>INTERVAL*3;
 v.status.dataset.state=stale?'offline':'live';v.status.textContent=(stale?'Fiche liée · hors ligne · dernière lecture ':'Fiche liée · lecture ')+time(cache.checked)+(d.derived?'':' · valeurs de base')+(!same?' · système différent : caractéristiques locales':'');
 v.status.title='Les valeurs du joueur sont en lecture seule. La modification de la fiche concerne uniquement les données locales du MJ.';
}
function setCardLocalCA(info,hide){
 const ca=info.querySelector(':scope > .ca');if(!ca)return;
 const badges=ca.querySelector('.pj-npc-badge');
 if(badges&&hide){
  // Keep the existing status badge, even when the duplicated CA disappears.
  const doc=ca.ownerDocument;
  for(const node of [...ca.childNodes])if(node.nodeType===3&&node.textContent.trim()){const span=doc.createElement('span');span.className='fdc-mj-local-ca-text';node.replaceWith(span);span.append(node);}
  ca.classList.remove('fdc-mj-ca-hidden');ca.classList.toggle('fdc-mj-ca-text-hidden',hide);
 }else{ca.classList.remove('fdc-mj-ca-text-hidden');for(const span of ca.querySelectorAll(':scope > .fdc-mj-local-ca-text'))span.replaceWith(...span.childNodes);ca.classList.toggle('fdc-mj-ca-hidden',hide);}
}
function attachBadgeObserver(frame){
 if(observedFrame===frame.contentDocument&&badgeObserver)return;
 badgeObserver?.disconnect();badgeObserver=null;observedFrame=frame.contentDocument;
 try{
  const doc=frame.contentDocument, target=doc.querySelector('#pjCards');if(!target)return;
  installSheetHook(frame);
  if(!doc.getElementById('fdc-mj-link-badge-style')){
   const style=doc.createElement('style');style.id='fdc-mj-link-badge-style';
   style.textContent='.pj-strip .pj.fdc-mj-linked-card{border-color:#498b7e;display:grid!important;grid-template-columns:minmax(44px,min(40%,104px)) minmax(0,1fr)!important;grid-template-rows:auto 1fr;column-gap:7px;row-gap:2px;align-items:start;justify-items:stretch;text-align:left;padding:7px 6px;min-height:0}.pj.fdc-mj-linked-card[data-fdc-mj-state=offline]{border-color:#85704d}.pj-strip .pj.fdc-mj-linked-card>.pj-edit-photo{grid-column:1;grid-row:1/3;align-self:center;justify-self:center;width:100%!important;height:auto!important;min-width:0!important;min-height:0!important;max-width:104px;max-height:104px;aspect-ratio:1/1;flex-shrink:0;border-radius:10px}.pj.fdc-mj-linked-card>.pj-info{grid-column:2;grid-row:1;min-width:0;text-align:left;align-self:start;width:100%}.pj.fdc-mj-linked-card .pj-card-name{justify-content:flex-start;gap:3px}.pj.fdc-mj-linked-card .pj-pencil{width:24px;height:24px;min-width:24px;padding:1px}.pj.fdc-mj-linked-card>.fdc-mj-live.compact{grid-column:2;grid-row:2;align-self:start;font-size:11px;display:grid;gap:3px;margin:0;padding:0 1px 1px;background:none;border:0;border-radius:0;white-space:normal;overflow-wrap:anywhere;line-height:1.18;color:#dbf9ef;width:100%;box-sizing:border-box;text-align:left}.pj.fdc-mj-linked-card>.fdc-mj-live.compact[data-state=offline]{background:none;border:0;color:#f6dfa7}.fdc-mj-live.compact .fdc-mj-live-line{font-weight:750}.fdc-mj-mini-stats{font-size:9px;font-weight:650;color:#d4ede6;line-height:1.2}.fdc-mj-live.compact .fdc-mj-bar{height:5px;background:#17242b;border-radius:5px;overflow:hidden}.fdc-mj-live.compact .fdc-mj-bar span{display:block;height:100%}.fdc-mj-live.compact small{font-size:9px;color:#b1c3ba}.fdc-mj-ca-hidden{display:none!important}.fdc-mj-ca-text-hidden .fdc-mj-local-ca-text{display:none!important}.fdc-mj-sheet-status{display:block;margin-top:5px;font-size:12px;color:#90d2bd;overflow-wrap:anywhere}.fdc-mj-sheet-status[data-state=offline]{color:#e7c68c}.fdc-mj-sheet-value{color:#d8f6e8}.fdc-mj-roleplay{margin:8px 0}.fdc-mj-roleplay-toggle{width:auto;min-height:36px;border-color:#58758b;background:#283c4c;color:#f1f5fa;font-weight:700}.fdc-mj-roleplay-toggle[aria-expanded=true]{background:#365265}.fdc-mj-roleplay-panel{margin-top:8px;padding:10px;border:1px solid #536576;border-radius:10px;background:#1a2530;color:#e9edf4;overflow-wrap:anywhere}.fdc-mj-roleplay-panel[hidden]{display:none!important}.fdc-mj-roleplay-note{font-size:11px;color:#aab7c8;margin:3px 0 8px;line-height:1.35}.fdc-mj-roleplay-message{font-size:13px;color:#e5e9ef;margin:5px 0 10px}.fdc-mj-roleplay-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.fdc-mj-roleplay-field{min-width:0;background:#263543;border:1px solid #445768;border-radius:8px;padding:9px}.fdc-mj-roleplay-field h4{margin:0 0 5px;color:#d0e2f1;font-size:13px}.fdc-mj-roleplay-field p{margin:0;font-size:13px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}.fdc-mj-roleplay-field .fdc-mj-roleplay-empty{font-size:12px;color:#9daab8}.fdc-mj-roleplay-wide{grid-column:1/-1}.fdc-mj-roleplay-action{margin:7px 7px 0 0;min-height:34px}@media(max-width:500px){.fdc-mj-roleplay-grid{grid-template-columns:minmax(0,1fr)}}';
   doc.head.append(style);
  }
  badgeObserver=new MutationObserver(records=>{if(records.some(r=>r.target===target))scheduleBadges();});
  badgeObserver.observe(target,{childList:true});
 }catch{}
}
// Factual rule tables: https://www.dndbeyond.com/sources/dnd/basic-rules-2014/building-combat-encounters
// and https://www.dndbeyond.com/sources/dnd/br-2024/dms-toolbox (XP budgets, not thresholds).
const encounter2014=[[25,50,75,100],[50,100,150,200],[75,150,225,400],[125,250,375,500],[250,500,750,1100],[300,600,900,1400],[350,750,1100,1700],[450,900,1400,2100],[550,1100,1600,2400],[600,1200,1900,2800],[800,1600,2400,3600],[1000,2000,3000,4500],[1100,2200,3400,5100],[1250,2500,3800,5700],[1400,2800,4300,6400],[1600,3200,4800,7200],[2000,3900,5900,8800],[2100,4200,6300,9500],[2400,4900,7300,10900],[2800,5700,8500,12700]];
const encounter2024=[[50,75,100],[100,150,200],[150,225,400],[250,375,500],[500,750,1100],[600,1000,1400],[750,1300,1700],[1000,1700,2100],[1300,2000,2600],[1600,2300,3100],[1900,2900,4100],[2200,3700,4700],[2600,4200,5400],[2900,4900,6200],[3300,5400,7800],[3800,6100,9800],[4500,7200,11700],[5000,8700,14200],[5500,10700,17200],[6400,13200,22000]];
const xpByCR={'1/8':25,'1/4':50,'1/2':100,...Object.fromEntries([200,450,700,1100,1800,2300,2900,3900,5000,5900,7200,8400,10000,11500,13000,15000,18000,20000,22000,25000,33000,41000,50000,62000,75000,90000,105000,120000,135000,155000].map((x,i)=>[String(i+1),x]))};
function encounterNum(v){if(typeof v==='number'&&Number.isFinite(v))return v;if(typeof v==='string'&&/^\d+(?:[.,]\d+)?$/.test(v.trim()))return Number(v.trim().replace(',','.'));return null;}
function firstEncounterNum(...values){for(const v of values){const n=encounterNum(v);if(n!==null&&n>0)return n;}return null;}
let encounterCatalog=[],encounterCatalogPending=false,encounterCatalogChecked=0;
function refreshEncounterCatalog(){if(encounterCatalogPending||Date.now()-encounterCatalogChecked<60000||typeof fdcLoadMonsterCatalog!=='function')return;encounterCatalogPending=true;encounterCatalogChecked=Date.now();fdcLoadMonsterCatalog().then(r=>{if(Array.isArray(r.monsters)&&r.monsters.length){encounterCatalog=r.monsters;scheduleBadges();}}).catch(()=>{}).finally(()=>{encounterCatalogPending=false;});}
function encounterProfile(t){if(!t||encounterXP(t)!==null)return t;const key=typeof fdcMonsterKey==='function'?fdcMonsterKey(t.catalogOriginalName||t.name):norm(t.catalogOriginalName||t.name);
 const byId=encounterCatalog.filter(x=>x.id===t.id||x.id===t.sourceId||x.id===t.catalogId);const matches=byId.length?byId:encounterCatalog.filter(x=>(typeof fdcMonsterKey==='function'?fdcMonsterKey(x.name):norm(x.name))===key&&firstEncounterNum(x.hp)===firstEncounterNum(t.hp)&&firstEncounterNum(x.ca)===firstEncounterNum(t.ca));const known=matches.filter(x=>encounterXP(x)!==null);const values=new Set(known.map(encounterXP));return values.size===1?{...t,xp:[...values][0]}:t;}
function encounterXP(t){if(!t)return null;const explicit=encounterNum(t.xp??t.XP??t.px??t.PX);if(Number.isInteger(explicit)&&explicit>=0)return explicit;const text=String(t.description||'')+' '+String(t.abilities||'');const px=text.match(/(?:^|[^\d])([\d][\d \u00a0\u202f,]*)\s*(?:PX|XP)\b/i);if(px){const n=Number(px[1].replace(/[ ,\u00a0\u202f]/g,''));if(Number.isInteger(n)&&n>=0)return n;}let cr=t.cr??t.fp??text.match(/\b(?:FP|CR|Puissance|Facteur de puissance|Facteur de difficulté)\s*[:=]?\s*(\d+(?:\s*\/\s*\d+)?)/i)?.[1];if(cr==null)return null;cr=String(cr).replace(/\s/g,'');if(cr==='0')return null; // CR 0 may award 0 or 10; do not guess.
return xpByCR[({'0.125':'1/8','0.25':'1/4','0.5':'1/2'})[cr]||cr]??null;}
function encounterRating(players,monsters,edition,home){const n=players.length,k=monsters.length,none={label:'Aucun monstre',score:0,detail:'Ajoute des monstres pour évaluer la rencontre.'};if(!k)return none;if(!n)return {label:'Aucun participant',score:null,detail:'Sélectionne les participants au combat.'};
 const health=players.every(p=>Number.isFinite(p.hpMax)&&p.hpMax>0)&&monsters.every(m=>Number.isFinite(m.hpMax)&&m.hpMax>0);
 const levels=players.every(p=>Number.isInteger(p.level)&&p.level>=1&&p.level<=20),xp=monsters.map(m=>encounterXP(m.type));
 if(!home&&levels&&xp.every(v=>v!==null)){const table=edition==='2024'?encounter2024:encounter2014;const budget=table[0].map((_,i)=>players.reduce((sum,p)=>sum+table[p.level-1][i],0));let mult=1;if(edition==='2014'){let idx=k===1?1:k===2?2:k<=6?3:k<=10?4:k<=14?5:6;idx+=n<3?1:n>=6?-1:0;mult=[.5,1,1.5,2,2.5,3,4,5][idx];}const amount=xp.reduce((a,b)=>a+b,0)*mult,top=budget.at(-1),ratio=amount/top;let label=edition==='2014'?(amount<budget[1]?'Facile':amount<budget[2]?'Équilibré':amount<top?'Difficile':amount>2*top?'Très au-delà':'Mortel'):(amount<=budget[0]?'Facile':amount<=budget[1]?'Équilibré':amount<=top?'Difficile':amount>2*top?'Très au-delà':'Mortel (estim.)');return {label,score:ratio,detail:'D&D '+edition+' · '+Math.round(amount).toLocaleString('fr-FR')+' XP'+(edition==='2014'?' ajustés (×'+mult+')':'')+' / '+top.toLocaleString('fr-FR')+' XP '+(edition==='2014'?'seuil mortel':'budget élevé')+' · '+n+' participants, '+k+' monstres. Calcul sur la composition, pas les PV perdus. Les monstres sont tous comptés ; tactique, capacités et ressources peuvent changer le risque. '+(edition==='2024'?'Au-delà du budget élevé : estimation, pas une catégorie officielle.':'')};}
 if(!health)return {label:'Données manquantes',score:null,detail:'Renseigne '+(home?'les PV maximum des participants et monstres.':'les niveaux et FP/XP ; sinon les PV maximum pour une estimation.')};
 const playerHP=players.reduce((a,p)=>a+p.hpMax,0),monsterHP=monsters.reduce((a,m)=>a+m.hpMax,0),ratio=monsterHP/playerHP*Math.sqrt(k/n),label=ratio<.5?'Facile':ratio<1.1?'Équilibré':ratio<1.7?'Difficile':ratio<3?'Mortel':'Très au-delà';return {label:label+' (estim.)',score:ratio,detail:(home?'Nolrag Tales':'D&D · niveaux/FP ou XP manquants')+' · estimation indicative : rapport PV maximum × √(monstres/participants). '+monsterHP+' PV ennemis contre '+playerHP+' PV alliés ; '+k+' monstres / '+n+' participants. Dégâts, CA, sorts, capacités et ressources non quantifiés.'};}
// Nolrag Tales encounter balance is left to the MJ. Remove stale D&D UI when switching campaigns.
function clearHomebrewEncounterGauge(){if(!window.fdcIsHomebrew())return false;document.getElementById('fdcCombatDifficulty')?.remove();document.getElementById('fdcDifficultyInfo')?.remove();return true;}
function updateEncounterGauge(ctx){if(clearHomebrewEncounterGauge())return;const host=document.querySelector('#combat > .head .actions');if(!host||!ctx)return;let gauge=host.querySelector('#fdcCombatDifficulty');if(!gauge){gauge=el('button',{id:'fdcCombatDifficulty',type:'button',class:'small',style:'display:inline-flex;align-items:center;gap:6px;max-width:225px;padding:4px 7px;min-height:28px;white-space:normal;text-align:left;line-height:1.15'});const track=el('span',{style:'display:block;position:relative;width:65px;height:7px;flex-shrink:0;border-radius:4px;background:linear-gradient(90deg,#4cbe88 0 25%,#dbb85c 25% 50%,#e37f4c 50% 75%,#d64c63 75% 100%)','aria-hidden':'true'});track.append(el('span',{class:'fdc-difficulty-marker',style:'position:absolute;width:3px;height:11px;top:-2px;background:#fff;border-radius:2px;box-shadow:0 0 2px #111'}));gauge.append(track,el('span',{class:'fdc-difficulty-label',style:'font-size:11px;font-weight:750'}));gauge.onclick=()=>{const old=document.getElementById('fdcDifficultyInfo');old?.remove();const d=el('dialog',{id:'fdcDifficultyInfo',style:'max-width:min(90vw,480px);color:#e9edf4;background:#1a2530;border:1px solid #536576;border-radius:12px;padding:15px'});const h=el('h3',{},'Difficulté du combat');d.append(h,el('p',{},gauge.title),button('Fermer',()=>d.close()));d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();};host.prepend(gauge);}
 const snap=ctx.combat,home=window.fdcIsHomebrew();if(!home)refreshEncounterCatalog();const pjs=(snap.pj||[]).filter(p=>!p.fdcEncounterFamiliar&&!(p.outOfCombat??!!p.isPNJ)),players=pjs.map(p=>{const link=linkFor(ctx,p.id),d=link&&connected()&&(live.get(pair(link.ownerId,link.id))?.data||directory.find(x=>pair(x.ownerId,x.id)===pair(link.ownerId,link.id)));return {name:p.nickname||p.name,level:firstEncounterNum(d?.level,p.sheet?.level,p.level,p.niveau),hpMax:firstEncounterNum(d?.maxHp,p.sheet?.hpMax,p.sheet?.maxHp,p.maxHp,p.hpMax,p.pvMax),edition:dndSheetEdition(d)||dndSheetEdition(p.sheet)||dndSheetEdition(p)};});const monsters=(snap.mobs||[]).map(m=>{const t=snap.bestiary?.find(t=>t.id===m.type);return {name:m.name||t?.name,type:home?t:encounterProfile(t),hpMax:firstEncounterNum(t?.hp,t?.hpMax,t?.maxHp,t?.pvMax)};});const edition=initialDndLootEdition(ctx,players.map(p=>({remote:{mode:p.edition}})));const modes=new Set(players.map(p=>p.edition).filter(Boolean));const r=encounterRating(players,monsters,edition,home),marker=gauge.querySelector('.fdc-difficulty-marker');marker.hidden=r.score===null;marker.style.left=(r.label.startsWith('Facile')?12:r.label.startsWith('Équilibré')?37:r.label.startsWith('Difficile')?62:r.label.startsWith('Mortel')?84:r.label.startsWith('Très au-delà')?96:0)+'%';gauge.querySelector('.fdc-difficulty-label').textContent=r.label;const missingLevels=players.filter(p=>!Number.isInteger(p.level)||p.level<1||p.level>20),missingXP=monsters.filter(m=>encounterXP(m.type)===null),missingHP=players.filter(p=>!p.hpMax).concat(monsters.filter(m=>!m.hpMax));gauge.title=r.detail+(!home&&missingLevels.length?' Niveaux absents : '+missingLevels.map(x=>x.name).join(', ')+'.':'')+(!home&&missingXP.length?' FP/XP absents : '+missingXP.map(x=>x.name).join(', ')+'.':'')+(missingHP.length?' PV max absents : '+missingHP.map(x=>x.name).join(', ')+'.':'')+(!home&&modes.size>1?' Éditions mixtes : référence 2014 par défaut.':!home&&!modes.size?' Édition de référence 2014 sauf préférence de campagne.':'');gauge.setAttribute('aria-label','Difficulté : '+r.label+'. '+r.detail);
}

// Campaign familiar cards are a read-only projection, not encounter actors or saved PJ records.
let familiarDirectoryAt=0,familiarDirectoryPending=false;
async function refreshFamiliarDirectory(){
 if(familiarDirectoryPending||!connected()||Date.now()-familiarDirectoryAt<60000)return;
 familiarDirectoryPending=true;try{await fetchDirectory();familiarDirectoryAt=Date.now();scheduleBadges();}catch{}finally{familiarDirectoryPending=false;}
}
function familiarDetail(ctx,r,parent){
 const w=ctx.frame.contentWindow,d=ctx.frame.contentDocument,now=current();
 if(!now||now.key!==ctx.key||!connected()||!campaignFamiliars(now).some(x=>pair(x.r.ownerId,x.r.id)===pair(r.ownerId,r.id)))return;
 const root=d.createElement('div'),heading=d.createElement('h3');heading.textContent=r.name;root.append(heading);
 const sub=d.createElement('p');sub.textContent='Familier'+(parent?' · '+parent:'');root.append(sub);
 const grid=d.createElement('div');grid.className='pj-sheet-grid';
 for(const [label,value] of [['PV actuels',r.hp],['PV maximum',r.maxHp],['CA',r.ac],['Espèce',r.species||'—'],['Perception passive',r.passivePerception]]){
  const cell=d.createElement('div');cell.className='pj-read-stat';const span=d.createElement('span'),b=d.createElement('strong');span.textContent=label;b.textContent=typeof value==='number'?fmt(value):value||'—';cell.append(span,b);grid.append(cell);
 }root.append(grid);
 const stats=d.createElement('div');stats.className='pj-ability-grid';
 for(const [label,key] of [['FOR','Force'],['DEX','Dextérité'],['CON','Constitution'],['INT','Intelligence'],['SAG','Sagesse'],['CHA','Charisme']]){
  const cell=d.createElement('div');cell.className='pj-ability';cell.textContent=label;const b=d.createElement('strong');b.textContent=fmt(remoteStat(r,key));cell.append(b);stats.append(cell);
 }root.append(stats);
 w.openModal('Fiche MJ · '+r.name,root.innerHTML,w.closeModal);d.getElementById('modalSave').textContent='Fermer';
}
// One shared, fixed-row identity / portrait / vitals layout. No data writes.
function sharedCardLayout(card,p,type,mini,linked){
 const d=card.ownerDocument;
 let layout=card.querySelector('.fdc-card-layout');
 if(!layout){
  const photo=card.querySelector('.pj-edit-photo'),name=card.querySelector('.pj-open-sheet'),pencil=card.querySelector('.pj-pencil');
  if(!photo||!name)return;
  layout=d.createElement('div');layout.className='fdc-card-layout';
  const identity=d.createElement('div');identity.className='fdc-card-identity';
  const names=d.createElement('div');names.className='fdc-card-names';
  name.classList.add('fdc-card-legal');const alias=d.createElement('span');alias.className='fdc-card-alias';names.append(name,alias);identity.append(names);
  const edit=d.createElement('div');edit.className='fdc-card-edit';if(pencil)edit.append(pencil);identity.append(edit);
  const media=d.createElement('div');media.className='fdc-card-media';const badge=d.createElement('span');badge.className='pj-npc-badge';badge.dataset.fdcActorType=type;media.append(photo,badge);
  const stats=d.createElement('div');stats.className='fdc-card-stats';layout.append(identity,media,stats);card.replaceChildren(layout);
 }
 card.classList.remove('fdc-mj-linked-card','fdc-shared-compact-card');card.classList.add('fdc-unified-mini-card');
 const name=layout.querySelector('.fdc-card-legal'),alias=layout.querySelector('.fdc-card-alias');
 const legal=String(p.name||'').trim(),nick=String(p.nickname||'').trim(),distinct=nick&&nick!==legal;
 name.textContent=legal||(!distinct?'Sans nom':'');name.title=legal||nick||'Consulter la fiche';name.setAttribute('aria-label','Consulter '+(legal||nick||'la fiche'));
 alias.textContent=distinct?nick:'';alias.title=distinct?nick:'';
 const badge=layout.querySelector('[data-fdc-actor-type]');badge.textContent=type;badge.dataset.fdcActorType=type;
 const stats=layout.querySelector('.fdc-card-stats');stats.replaceChildren();
 const data=mini.querySelector('.fdc-mj-preview-vitals'),values=data?Array.from(data.children):[];
 const slot=(cls,node)=>{const box=d.createElement('div');box.className=cls;if(node)box.append(node);stats.append(box);return box;};
 slot('fdc-card-ca',values[0]);
 slot('fdc-card-pv',linked?values[1]:null);
 slot('fdc-card-gauge',linked?mini.querySelector('.fdc-mj-bar'):null);
 slot('fdc-card-time',linked?mini.querySelector('small'):null);
 const nrt=mini.querySelector('.fdc-mj-preview-stats');if(nrt&&linked){let row=layout.querySelector('.fdc-card-extra');if(!row){row=d.createElement('div');row.className='fdc-card-extra';layout.append(row);}row.replaceChildren(...nrt.children);}else layout.querySelector('.fdc-card-extra')?.remove();
 card.dataset.fdcMjState=linked?mini.dataset.state:'local';
}
function sharedCardStyle(doc){
 if(doc.getElementById('fdc-shared-compact-style'))return;
 const style=doc.createElement('style');style.id='fdc-shared-compact-style';
 style.textContent=`
#pjCards>.pj.fdc-unified-mini-card{container-type:inline-size;display:block!important;width:100%!important;box-sizing:border-box;min-width:0!important;height:114px!important;min-height:114px!important;padding:4px 5px!important;border-color:#498b7e;text-align:left!important;align-content:stretch!important;overflow:hidden!important}
#pjCards>.pj.fdc-unified-mini-card[data-fdc-mj-state=offline]{border-color:#85704d}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-layout{display:grid;width:100%!important;box-sizing:border-box;justify-self:stretch!important;align-self:stretch!important;grid-template-columns:minmax(40px,43%) minmax(0,1fr);grid-template-rows:28px 72px;gap:2px 6px;min-width:0;height:100%;align-content:center}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-identity{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) 24px;min-width:0;height:28px;align-items:start;gap:3px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-names{display:grid;grid-template-rows:15px 13px;min-width:0;align-items:center;text-align:left;padding-inline-start:5px;box-sizing:border-box}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-legal,#pjCards>.pj.fdc-unified-mini-card .fdc-card-alias{display:block!important;min-width:0;max-width:100%;width:100%;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;text-align:left!important;line-height:15px!important;padding:0!important;margin:0!important;border:0!important;background:none!important}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-legal{font-size:clamp(10px,8cqi,13px)!important;font-weight:800;color:#fff;height:15px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-alias{font-size:clamp(9px,7cqi,11px)!important;font-weight:500;color:#9ba8b7;line-height:13px!important;height:13px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-edit{width:24px;height:28px;display:grid;place-items:start center;min-width:0}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-edit .pj-pencil{display:grid!important;place-items:center;position:static!important;width:24px!important;height:24px!important;min-width:24px!important;min-height:24px!important;padding:1px!important;margin:0!important}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-media{display:grid;grid-template-rows:56px 14px;align-items:center;justify-items:center;min-width:0;gap:2px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-media .pj-edit-photo{position:relative;width:min(100%,56px)!important;height:auto!important;max-width:56px!important;max-height:56px!important;min-height:0!important;min-width:0!important;aspect-ratio:1;border-radius:10px;margin:0!important;padding:0!important;align-self:center}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-media .pj-npc-badge{font-size:9px!important;line-height:10px!important;padding:2px 4px!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;box-sizing:border-box}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-stats{display:grid;grid-template-rows:14px 14px 6px 12px;gap:2px;align-content:center;min-width:0;height:72px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-ca,#pjCards>.pj.fdc-unified-mini-card .fdc-card-pv{display:flex;align-items:center;min-width:0;overflow:hidden;height:14px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-ca>span,#pjCards>.pj.fdc-unified-mini-card .fdc-card-pv>span{display:flex;align-items:baseline;gap:4px;white-space:nowrap;min-width:0;max-width:100%;font-size:clamp(10px,7cqi,13px);line-height:14px;font-weight:700;color:#e5f7f0}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-ca b{font-size:11px;color:#adcbc1}#pjCards>.pj.fdc-unified-mini-card .fdc-card-pv b{font-size:11px;color:#e5797f}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-gauge{height:6px;min-width:0;display:flex;align-items:center}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-gauge .fdc-mj-bar{width:100%;height:5px;background:#17242b;border-radius:5px;overflow:hidden;margin:0!important}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-gauge .fdc-mj-bar span{display:block;height:100%}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-time{height:12px;min-width:0;display:flex;align-items:center}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-time small{font-size:8px;line-height:10px;color:#b1c3ba;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
#pjCards>.pj.fdc-unified-mini-card:has(.fdc-card-extra){height:132px!important;min-height:132px!important}#pjCards>.pj.fdc-unified-mini-card .fdc-card-extra{grid-column:1/-1;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:3px}
#pjCards>.pj.fdc-unified-mini-card .fdc-card-extra>span{display:flex;justify-content:center;gap:3px;font-size:10px;color:#edf9f1;background:#1a3033;border-radius:4px;padding:2px}
body:not(.fdc-combat-preview) #pjCards>.pj.fdc-unified-mini-card.fdc-participation-inactive:not([data-fdc-campaign-familiar]){display:none!important}
`;
 doc.head.append(style);
}
function renderFamiliarCards(ctx){
 const doc=ctx.frame.contentDocument,host=doc.querySelector('#pjCards'),w=ctx.frame.contentWindow;if(!host)return;
 const eligible=connected()&&!window.fdcIsHomebrew()?campaignFamiliars(ctx):[];
 const existing=new Map([...host.querySelectorAll(':scope > [data-fdc-campaign-familiar]')].map(e=>[e.dataset.fdcCampaignFamiliar,e]));
 for(const {r,parent} of eligible){
  const assoc=familiarAssociation(ctx,r),name=assoc?.p.name||parent;
  if(!name||familiarInCombat(ctx,r))continue;
  const key=pair(r.ownerId,r.id),sig=JSON.stringify([r.name,r.hp,r.maxHp,r.ac,r.stats,r.species,r.passivePerception,name,r.familiarPortrait||'',time(live.get(key)?.checked)]);
  let card=existing.get(key);existing.delete(key);
  if(card?.dataset.fdcSignature===sig)continue;
  if(card)card.remove();
  const fake=familiarProfile(r,name);fake.id='fdc-preview-familiar';fake.outOfCombat=true;fake.photo=r.familiarPortrait||'';
  const wrap=doc.createElement('div');wrap.innerHTML=w.fdcPJCard(fake);card=wrap.firstElementChild;
  card.dataset.fdcCampaignFamiliar=key;card.dataset.fdcSignature=sig;card.classList.remove('fdc-participation-inactive');card.classList.add('fdc-mj-linked-card','fdc-familiar-card');
  card.querySelector('.pj-pencil')?.remove();
  for(const b of card.querySelectorAll('button')){b.removeAttribute('onclick');b.onclick=()=>familiarDetail(ctx,r,name);}
  const mini=statNode(r,{compact:true});sharedCardLayout(card,fake,'Familier',mini,true);
  if(r.familiarPortrait){const portrait=card.querySelector('.pj-edit-photo');portrait.replaceChildren();const img=doc.createElement('img');img.src=r.familiarPortrait;img.alt='Portrait de '+r.name;portrait.append(img);}
  host.append(card);
 }
 for(const card of existing.values())card.remove();
 // Combat actors use the exact same card and live value block, with local encounter HP.
 for(const p of ctx.combat.pj.filter(p=>p.fdcEncounterFamiliar)){
  const card=[...host.querySelectorAll('.pj')].find(x=>x.querySelector('.pj-open-sheet')?.getAttribute('onclick')==="fdcPJSheet('"+p.id+"')");
  if(!card)continue;
  card.dataset.fdcFamiliarEnhanced='1';card.classList.add('fdc-mj-linked-card','fdc-familiar-card');
  const current=p.sheet?.hpCurrent,max=p.sheet?.hpMax;
  const mini=statNode(p.fdcEncounterFamiliar,{compact:true,override:{hp:current,maxHp:max,ac:p.ca}});sharedCardLayout(card,p,'Familier',mini,true);
 }
 sharedCardStyle(doc);
}
function renderBadges(){
 const ctx=current();if(!ctx)return;
 void refreshFamiliarDirectory();
 try{
  attachBadgeObserver(ctx.frame);
  updateEncounterGauge(ctx);
  const doc=ctx.frame.contentDocument, rows=mappings(ctx);
  doc.querySelectorAll('#pjCards .pj').forEach(card=>{
   const match=card.querySelector('.pj-open-sheet[onclick]')?.getAttribute('onclick')?.match(/^fdcPJSheet\('([A-Za-z0-9_-]+)'\)$/);
   const id=match?.[1];if(!id)return;
   const link=id&&rows.find(x=>x.pjId===id);
   if(card.dataset.fdcCampaignFamiliar||ctx.combat.pj.some(p=>p.id===id&&p.fdcEncounterFamiliar))return;
   const p=ctx.combat.pj.find(p=>p.id===id);if(!p)return;
   const cached=link&&connected()&&live.get(pair(link.ownerId,link.id))?.data;
   const a=ctx.frame.contentWindow.fdcPJViewData(p),local={hp:a.hpCurrent,maxHp:a.hpMax,ac:p.ca,stats:a.stats||{},mode:window.fdcIsHomebrew()?'Nolrag Tales':'D&D'};
   const mini=statNode(link||{ownerId:'',id:''},{compact:true,override:cached?null:local});
   sharedCardLayout(card,p,p.isPNJ?'PNJ':'PJ',mini,!!link);
  });
  renderFamiliarCards(ctx);
 }catch{}
}
function scheduleBadges(){if(badgeQueued)return;badgeQueued=true;requestAnimationFrame(()=>{badgeQueued=false;renderBadges();updateSheetView();});}
async function refreshLinked({force=false}={}){
 if(refreshing||!connected()||(!force&&document.hidden))return;
 const ctx=current();if(!ctx)return;
 const list=mappings(ctx);if(!list.length){scheduleBadges();return;}
 refreshing=true;const seq=requestSeq;
 try{
  if(expires-Date.now()<29*86400000){try{await renewSession();}catch{}if(seq!==requestSeq)return;}
  await Promise.all(list.map(async l=>{
   try{
    const data=await req('/admin/mj/characters/'+encodeURIComponent(l.ownerId)+'/'+encodeURIComponent(l.id));
    if(seq!==requestSeq)return;
    const r=record(data.character);
    if(!r||pair(r.ownerId,r.id)!==pair(l.ownerId,l.id))throw Error('Fiche inattendue.');
    updateLive(r,seq);
   }catch(e){
    if(seq!==requestSeq)return;const key=pair(l.ownerId,l.id),old=live.get(key);
    if(e.status===404)live.delete(key);else if(old)live.set(key,{...old,offline:true});
   }
  }));
 }finally{refreshing=false;scheduleBadges();updateDialogStats();updateSheetView();}
}
function showAuth(body){
 body.append(el('p',{class:'fdc-mj-dim'},'Connecte ton compte administrateur Mes personnages FDC une seule fois sur cet appareil. La connexion est mémorisée (pas ton mot de passe).'));
 const form=el('form',{class:'fdc-mj-auth'});
 const u=el('input',{name:'username',autocomplete:'username',placeholder:'Identifiant administrateur',required:true,autocapitalize:'none'});
 const pw=el('input',{name:'password',type:'password',autocomplete:'current-password',placeholder:'Mot de passe',required:true});
 const lab1=el('label',{},'Identifiant');lab1.append(u);
 const lab2=el('label',{},'Mot de passe');const wrap=el('div',{class:'fdc-mj-secret-row'});wrap.append(pw,button('Afficher',e=>{pw.type=pw.type==='password'?'text':'password';e.currentTarget.textContent=pw.type==='password'?'Afficher':'Masquer';}));lab2.append(wrap);
 const submit=el('button',{type:'submit',class:'blue'},'Se connecter');
 form.append(lab1,lab2,submit);form.addEventListener('submit',signIn);body.append(form);
}
function campaignFamiliars(ctx){
 if(window.fdcIsHomebrew())return [];
 const parents=new Map();
 for(const l of mappings(ctx)){
  const r=directory.find(d=>pair(d.ownerId,d.id)===pair(l.ownerId,l.id));
  if(!r||r.kind==='Familier')continue;
  for(const id of r.fdcFamiliarIds)parents.set(pair(r.ownerId,id),r.name);
 }
 return directory.filter(r=>r.kind==='Familier'&&r.fdcSheetType==='familiar'&&dndSheetEdition(r)&&(campaignMatches(ctx,r)||parents.has(pair(r.ownerId,r.id))))
 .map(r=>({r,parent:parents.get(pair(r.ownerId,r.id))||''}));
}
// Explicit campaign-only association. Never edit the online player sheet or encounter roster.
function familiarAssociationRows(){
 const a=state.fdcMjFamiliarAssociations;
 if(!Array.isArray(a))return [];
 return a.filter(x=>x&&typeof x.campaignKey==='string'&&validId(x.ownerId)&&validId(x.id)&&validId(x.pjId)&&validId(x.characterId)&&(!x.linkId||validGeneration(x.linkId)));
}
function familiarTargets(ctx,r){
 return mappings(ctx).filter(l=>l.ownerId===r.ownerId).flatMap(l=>{
  const p=ctx.pjs.find(x=>x.id===l.pjId);
  const remote=directory.find(d=>d.ownerId===l.ownerId&&d.id===l.id);
  if(!p||!remote||remote.kind==='Familier'||dndSheetEdition(remote)!==dndSheetEdition(r)||!dndSheetEdition(remote))return [];
  return [{p,l,remote}];
 });
}
function familiarAssociation(ctx,r){
 const row=familiarAssociationRows().find(x=>x.campaignKey===ctx.key&&x.ownerId===r.ownerId&&x.id===r.id);
 return row&&familiarTargets(ctx,r).find(t=>t.p.id===row.pjId&&t.l.id===row.characterId&&(t.l.linkId||'')===(row.linkId||''))||null;
}
function setFamiliarAssociation(ctx,r,pjId){
 if(current()?.key!==ctx.key||!connected())throw Error('La campagne ou la connexion a changé.');
 const rows=familiarAssociationRows(),previous=rows.find(x=>x.campaignKey===ctx.key&&x.ownerId===r.ownerId&&x.id===r.id);
 const next=rows.filter(x=>!(x.campaignKey===ctx.key&&x.ownerId===r.ownerId&&x.id===r.id));
 if(pjId){
  const t=familiarTargets(ctx,r).find(x=>x.p.id===pjId);
  if(!t)throw Error('Ce personnage ne peut plus recevoir ce familier.');
  const row={campaignKey:ctx.key,ownerId:r.ownerId,id:r.id,pjId:t.p.id,characterId:t.l.id,...(t.l.linkId?{linkId:t.l.linkId}:{})};
  if(previous&&JSON.stringify(previous)===JSON.stringify(row))return false;
  next.push(row);
 }else if(!previous)return false;
 const old=state.fdcMjFamiliarAssociations;
 if(next.length)state.fdcMjFamiliarAssociations=next;else delete state.fdcMjFamiliarAssociations;
 save();
 try{
  const stored=JSON.parse(localStorage.getItem('fdc-console-nuit-v12-restauree-v1')||'{}');
  if(JSON.stringify(stored.fdcMjFamiliarAssociations||[])!==JSON.stringify(next))throw Error('Rattachement non sauvegardé.');
 }catch(e){if(old===undefined)delete state.fdcMjFamiliarAssociations;else state.fdcMjFamiliarAssociations=old;throw e;}
 return true;
}
function familiarAssociationControls(ctx,r,parent){
 const target=familiarAssociation(ctx,r),targets=familiarTargets(ctx,r);
 const wrap=el('div',{class:'fdc-mj-actions','data-fdc-familiar-association':r.id});
 const label=el('label',{class:'fdc-mj-dim'},'Personnage associé (MJ)');
 const select=el('select',{'aria-label':'Personnage associé à '+r.name});
 select.append(el('option',{value:''},'Non associé par le MJ'));
 for(const t of targets)select.append(el('option',{value:t.p.id},(t.p.nickname||t.p.name)+(t.p.isPNJ?' · PNJ':' · PJ')));
 select.value=target?.p.id||'';label.append(select);wrap.append(label);
 const saveLink=button('Valider le lien',async()=>{
  saveLink.disabled=true;const selected=select.value,admin=owner;
  try{
   if(!connected()||!navigator.onLine)throw Error('Connexion requise pour vérifier les fiches.');
   await fetchDirectory();
   const now=current();if(!now||now.key!==ctx.key||!connected()||owner!==admin)throw Error('La campagne ou la connexion a changé.');
   const choice=campaignFamiliars(now).find(x=>pair(x.r.ownerId,x.r.id)===pair(r.ownerId,r.id));
   if(!choice)throw Error('Ce familier ne figure plus dans cette campagne.');
   if(setFamiliarAssociation(now,choice.r,selected))errorText=selected?'Lien MJ enregistré. Sauvegarde la console.':'Lien MJ retiré. Sauvegarde la console.';
   render();scheduleBadges();
  }catch(e){setMessage(e.message);saveLink.disabled=false;}
 },'small');
 saveLink.disabled=!targets.length&&!target;
 wrap.append(saveLink);
 if(parent)wrap.append(el('small',{class:'fdc-mj-dim'},'Lien sur la fiche du joueur : '+parent+' (inchangé).'));
 if(target)wrap.append(el('small',{class:'fdc-mj-dim'},'Lien MJ : '+(target.p.nickname||target.p.name)));
 return wrap;
}
function familiarInCombat(ctx,r){return (ctx.combat.pj||[]).find(p=>p.fdcEncounterFamiliar?.ownerId===r.ownerId&&p.fdcEncounterFamiliar?.id===r.id);}
function familiarReady(r){return Number.isInteger(r.hp)&&r.hp>=0&&Number.isInteger(r.maxHp)&&r.maxHp>=1&&r.hp<=r.maxHp&&Number.isInteger(r.ac)&&r.ac>=1;}
function combatLocked(ctx){return !!(ctx.combat.encounterLocked||ctx.combat.current||ctx.combat.done?.length||ctx.combat.round>1||Array.isArray(ctx.combat.initiativeScores));}
function familiarProfile(r,parent){
 const stats={};for(const k of ['FOR','DEX','CON','INT','SAG','CHA']){const labels={FOR:'Force',DEX:'Dextérité',CON:'Constitution',INT:'Intelligence',SAG:'Sagesse',CHA:'Charisme'};const n=remoteStat(r,labels[k]);if(n!==null)stats[k]=n;}
 return {id:crypto.randomUUID(),fdcEncounterFamiliar:{ownerId:r.ownerId,id:r.id},identityVersion:1,name:r.name,nickname:'',photo:r.familiarPortrait||'',crop:{},ca:r.ac,isPNJ:true,outOfCombat:false,sheet:{race:r.species||'',className:'Familier',hpMax:r.maxHp,hpCurrent:r.hp,stats,passive:r.passivePerception,controller:parent}};
}
function familiarArea(ctx){
 const box=el('section',{class:'fdc-mj-pj-row','aria-label':'Familiers'});
 box.append(el('strong',{},'Familiers'),el('small',{class:'fdc-mj-dim'},'Seuls les familiers rattachés ou inscrits dans cette campagne. Le lien MJ est indépendant du combat et de la fiche du joueur.'));
 const choices=campaignFamiliars(ctx);if(!choices.length)box.append(el('p',{class:'fdc-mj-dim'},'Aucun familier disponible.'));
 for(const {r,parent} of choices){
  const row=el('div',{class:'fdc-mj-actions'}),added=familiarInCombat(ctx,r);row.append(el('span',{},r.name+(parent?' · '+parent:'')+' · PV '+fmt(r.hp)+'/'+fmt(r.maxHp)+' · CA '+fmt(r.ac)));
  const action=button(added?'Retirer du combat':'Ajouter au combat',async()=>{
   action.disabled=true;
   try{
    if(!connected()||!navigator.onLine)throw Error('Connexion requise pour actualiser les familiers.');
    const admin=owner;
    await fetchDirectory();
    const now=current();if(!connected()||owner!==admin||!now||now.key!==ctx.key||combatLocked(now))throw Error('Le combat est en cours ou la campagne a changé.');
    const choice=campaignFamiliars(now).find(x=>pair(x.r.ownerId,x.r.id)===pair(r.ownerId,r.id));
    if(!choice)throw Error('Ce familier ne figure plus dans cette campagne.');
    const existing=familiarInCombat(now,choice.r),w=now.frame.contentWindow;
    if(added){if(existing&&!w.fdcRemoveEncounterFamiliar?.(existing.id))throw Error('Retrait impossible.');}
    else if(!existing){if(!familiarReady(choice.r)||!w.fdcAddEncounterFamiliar?.(familiarProfile(choice.r,familiarAssociation(now,choice.r)?.p.name||choice.parent)))throw Error('PV ou CA manquants, ou ajout impossible.');}
    errorText=added?'Familier retiré du combat.':'Familier ajouté au combat.';
    render();scheduleBadges();
   }catch(e){setMessage(e.message);action.disabled=false;}
  },'small');
  action.disabled=combatLocked(ctx)||(!added&&!familiarReady(r));row.append(action);box.append(row,familiarAssociationControls(ctx,r,parent));
 }
 if(combatLocked(ctx))box.append(el('small',{class:'fdc-mj-dim'},'Termine le combat avant de modifier les participants.'));
 return box;
}
function rowFor(ctx,p){
 const row=el('section',{class:'fdc-mj-pj-row'});
 const title=el('div',{class:'fdc-mj-pj-title'}),alias=p.nickname.trim()&&p.nickname.trim()!==p.name.trim()?p.nickname.trim():'';title.append(el('strong',{},alias||p.name),el('small',{class:'fdc-mj-dim'},(alias?p.name+' · ':'')+(p.isPNJ?'PNJ':'PJ')));row.append(title);
 const linked=linkFor(ctx,p.id), info=el('div',{'data-fdc-mj-pj-live':p.id});info.append(statNode(linked));row.append(info);
 const options=directory.filter(d=>d.kind!=='Familier'&&(p.isPNJ||d.kind!=='PNJ')&&(showAll||campaignMatches(ctx,d)));
 const choose=el('select',{'aria-label':'Choisir la fiche de '+p.name});
 choose.append(el('option',{value:''},linked?'Changer la fiche…':'Choisir la fiche…'));
 options.forEach((d,i)=>choose.append(el('option',{value:String(i)},d.name+' — '+d.username+' · '+(d.campaign||'Sans campagne'))));
 const actions=el('div',{class:'fdc-mj-actions'});
 const attach=button('Rattacher',()=>{try{const selected=choose.value;if(selected==='')return;const r=options[Number(selected)];if(!r)return;if(putLink(ctx,p,r)){errorText='Liaison enregistrée pour '+p.name+'.';render();scheduleBadges();}}catch(e){setMessage(e.message);}},'green small');
 attach.disabled=!options.length;actions.append(choose,attach);
 if(linked)actions.append(button('Délier',()=>{try{unlink(ctx,p);render();scheduleBadges();}catch(e){setMessage(e.message);}},'small'));
 if(p.isPNJ&&linked){actions.append(button('Partager l’aperçu PNJ',async()=>{try{const remote=live.get(pair(linked.ownerId,linked.id))?.data;if(!remote)throw Error('Actualise d’abord la fiche PNJ.');const admin=owner;const f=await pnjPreview(remote);const now=current(),still=now&&linkFor(now,p.id);if(now?.key!==ctx.key||!connected()||owner!==admin||!still||pair(still.ownerId,still.id)!==pair(linked.ownerId,linked.id)||!now.pjs.some(x=>x.id===p.id&&x.isPNJ))throw Error('La campagne, le compte ou la liaison a changé.');deliveryFile=f;deliverySource=remote.name+' — fiche PNJ (aperçu)';view='delivery';render();}catch(e){setMessage(e.message);}},'small'));}
 row.append(actions);return row;
}
async function pnjPreview(d){
 const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1200;const c=canvas.getContext('2d');if(!c)throw Error('Aperçu indisponible.');
 c.fillStyle='#18191e';c.fillRect(0,0,1080,1200);c.strokeStyle='#b68754';c.lineWidth=5;c.strokeRect(26,26,1028,1148);
 c.textBaseline='top';c.fillStyle='#cfae7c';c.font='bold 34px serif';c.fillText('FUMBLE DICE CLUB • PNJ',66,65);
 let y=135;function line(text,size=36,bold=false){c.fillStyle='#f4ecde';c.font=(bold?'bold ':'')+size+'px system-ui';let textLine='';for(const word of String(text).split(/\s+/)){const next=textLine?textLine+' '+word:word;if(c.measureText(next).width>948&&textLine){c.fillText(textLine,66,y,948);y+=size+12;textLine=word;}else textLine=next;}if(textLine){c.fillText(textLine,66,y,948);y+=size+12;}}
 line(d.name,54,true);line([d.campaign,d.mode].filter(Boolean).join(' • '),31);
 line([d.species,d.speciesVariant,d.background].filter(Boolean).join(' · '),34);
 line([d.className,d.subclass].filter(Boolean).join(' · '),34);
 y+=24;line('Niveau '+fmt(d.level),36,true);line('PV '+fmt(d.hp)+' / '+fmt(d.maxHp)+'     CA '+fmt(d.ac),43,true);
 y+=22;for(const [k,v] of Object.entries(d.stats||{}))line(statName(k)+' : '+fmt(v),35);
 c.fillStyle='#cfae7c';c.font='26px system-ui';c.fillText('Aperçu partagé par le MJ • Lecture seule',66,1114,948);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw Error('Création de l’aperçu impossible.');
 return mediaFile(blob,d.name+' — PNJ.png','image/png');
}
const MEDIA_EXT={'image/jpeg':'.jpg','image/png':'.png','image/webp':'.webp','image/gif':'.gif','application/pdf':'.pdf'};
function typeFromName(name){return ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',gif:'image/gif',pdf:'application/pdf'})[String(name||'').split('.').pop().toLowerCase()]||'';}
function mediaType(raw,name,hint=''){const type=String(raw||'').split(';',1)[0].toLowerCase().trim();if(MIME.has(type))return type;if(type&&type!=='application/octet-stream')return '';return MIME.has(hint)?hint:typeFromName(name);}
function mediaFile(blob,name,hint=''){
 const label=String(name||blob?.name||'Document').trim().replace(/[\x00-\x1f/\\]/g,'_')||'Document',type=mediaType(blob?.type,label,hint);
 if(!blob||!type)throw Error('Choisis une image JPEG, PNG, WebP, GIF ou un PDF.');
 if(blob.size<8||blob.size>MAX)throw Error('Le fichier doit faire entre 8 octets et 10 Mo.');
 const ext=MEDIA_EXT[type],base=typeFromName(label)?label.replace(/\.[^.]+$/,''):label;
 const safeName=base.slice(0,180-ext.length)+ext;
 return new File([blob],safeName,{type});
}
function fileSize(bytes){return bytes>=1024*1024?(bytes/(1024*1024)).toFixed(1).replace('.',',')+' Mo':Math.max(1,Math.round(bytes/1024))+' Ko';}
function confirmStyled(title,summary,recipients){
 return new Promise(resolve=>{
  const box=el('dialog',{class:'fdc-mj-link-dialog fdc-mj-confirm','aria-labelledby':'fdcMjConfirmTitle'}),head=el('header',{class:'fdc-mj-link-head'}),h=el('h2',{id:'fdcMjConfirmTitle'},title);
  head.append(h);const body=el('div',{class:'fdc-mj-link-body'});body.append(el('strong',{},summary));
  const list=el('ul',{class:'fdc-mj-confirm-list'});recipients.forEach(x=>list.append(el('li',{},x)));body.append(list);
  const footer=el('div',{class:'fdc-mj-confirm-actions'});let accepted=false;footer.append(button('Annuler',()=>box.close()),button('Envoyer',()=>{accepted=true;box.close();},'blue'));
  box.append(head,body,footer);document.body.append(box);box.addEventListener('close',()=>{box.remove();resolve(accepted);},{once:true});box.showModal();
 });
}
function validateRecipients(ctx,chosen,admin,loot=false){
 const now=current();if(now?.key!==ctx.key||!connected()||owner!==admin)throw Error('La campagne ou le compte a changé. Rouvre la liaison.');
 if(loot===true&&!isNolragCampaign()||loot==='dnd'&&isNolragCampaign())throw Error('Le système de campagne a changé.');
 const still=mappings(now);for(const x of chosen){
  if(!still.some(m=>m.pjId===x.p.id&&pair(m.ownerId,m.id)===pair(x.m.ownerId,x.m.id))||!now.pjs.some(p=>p.id===x.p.id&&p.isPNJ===x.p.isPNJ))throw Error('Une liaison a changé. Actualise les destinataires.');
  const latest=directory.find(d=>pair(d.ownerId,d.id)===pair(x.m.ownerId,x.m.id));if(!latest||loot===true&&!isNolragSheet(latest)||loot==='dnd'&&(!dndSheetEdition(latest)||dndSheetEdition(latest)!==dndSheetEdition(x.remote)))throw Error('Une fiche est indisponible ou incompatible.');
 }
}
const isNolragCampaign=()=>typeof window.fdcIsHomebrew==='function'&&window.fdcIsHomebrew();
const isNolragSheet=r=>['nolrag tales','nt','nrt'].includes(norm(r.mode));
function deliveryArea(ctx){
 const section=el('section',{class:'fdc-mj-delivery'});
 
 // Use the entire campaign roster, never the active combat roster. Unlinked actors remain visible but cannot receive a document.
 const links=mappings(ctx),rows=ctx.pjs.map(p=>({p,m:links.find(x=>x.pjId===p.id)||null})).sort((a,b)=>Number(a.p.isPNJ)-Number(b.p.isPNJ));
 if(!rows.length){section.append(el('p',{class:'fdc-mj-dim'},'Aucun PJ ni PNJ dans cette campagne.'));return section;}
 const checks=el('div',{class:'fdc-mj-recipients'}), selections=[];
 rows.forEach(({p,m})=>{
  // The current directory confirms availability. A cached or similarly named character alone never authorizes delivery.
  const remote=m?directory.find(d=>pair(d.ownerId,d.id)===pair(m.ownerId,m.id)):null,reason=!m?'Non rattaché sur cet appareil':!remote?'Fiche indisponible':'';
  const cb=el('input',{type:'checkbox','aria-label':p.name+(p.isPNJ?' · PNJ':'')+(reason?' · '+reason:'')}),label=el('label',{'data-fdc-recipient':p.id,'data-state':!m?'unlinked':!remote?'unavailable':'linked'}),name=el('span',{class:'fdc-mj-recipient-name'});
  name.append(el('strong',{},p.name+(p.isPNJ?' · PNJ':'')));if(reason)name.append(el('small',{class:'fdc-mj-dim'},reason));label.append(cb,name);
  cb.disabled=!m||!remote;checks.append(label);selections.push({cb,m,p,remote});
 });
 const available=selections.filter(x=>x.m&&x.remote),groupPlayers=available.filter(x=>!x.p.isPNJ),missing=selections.filter(x=>!x.m),unavailable=selections.filter(x=>x.m&&!x.remote);
 const group=el('input',{type:'checkbox'}),groupLabel=el('label',{class:'fdc-mj-group-choice'});groupLabel.append(group,el('strong',{},'Tout le groupe (PJ)'));group.disabled=!groupPlayers.length;groupLabel.hidden=!groupPlayers.length;
 const notice=el('div',{class:'fdc-mj-dim fdc-mj-recipient-notice','aria-live':'polite'});if(missing.length){notice.append(el('p',{},'Rattache une fiche pour envoyer un document à ce personnage. Sauvegarde ensuite la console pour retrouver ce lien sur tes autres appareils.'),button('Rattacher un personnage',()=>{view='links';shareOnly=false;render();},'small'));}if(unavailable.length){notice.append(el('p',{},'Une fiche liée est indisponible. Actualise les fiches avant l’envoi.'),button('Actualiser les fiches',async()=>{errorText='';setMessage('Actualisation…');try{await fetchDirectory();await refreshLinked({force:true});}catch(e){errorText=e.message;}render();},'small'));}
 const selectedFile=el('div',{class:'fdc-mj-file-choice','aria-live':'polite'});
 const file=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp,image/gif,application/pdf','aria-label':'Image ou PDF à envoyer'});
 const fileLabel=el('label',{class:'fdc-mj-file-picker'},'Choisir une image ou un PDF (10 Mo max.)');fileLabel.append(file);
 function targets(){return available.filter(x=>x.cb.checked);}
 function update(){
  const n=targets().length,playerCount=groupPlayers.filter(x=>x.cb.checked).length;group.checked=!!groupPlayers.length&&playerCount===groupPlayers.length;group.indeterminate=playerCount>0&&playerCount<groupPlayers.length;
  selectedFile.replaceChildren();
  if(deliveryFile){selectedFile.append(el('strong',{},deliverySource||deliveryFile.name));if(!deliverySource)selectedFile.append(button('Retirer',()=>{deliveryFile=null;deliverySource='';file.value='';update();},'small'));}
  selectedFile.hidden=!deliveryFile;fileLabel.hidden=!!deliveryFile;
  send.disabled=!deliveryFile||!n||n>30||uploading;
 }
 group.addEventListener('change',()=>{groupPlayers.forEach(x=>{x.cb.checked=group.checked;});update();});
 selections.forEach(x=>x.cb.addEventListener('change',update));
 file.addEventListener('change',()=>{if(!file.files[0])return;try{deliveryFile=mediaFile(file.files[0],file.files[0].name);deliverySource='';setMessage('');}catch(e){deliveryFile=null;deliverySource='';file.value='';setMessage(e.message);}update();});
 const send=button('Envoyer au carnet',async()=>{
  let started=false;
  try{
   if(uploading)return;
   const chosen=targets(),f=deliveryFile;
   if(!chosen.length||chosen.length>30)throw Error('Sélectionne 1 à 30 destinataires.');
   if(!f)throw Error('Choisis d’abord un document.');
   const now=current();if(now?.key!==ctx.key)throw Error('La campagne a changé ; rouvre la liaison.');
   const still=mappings(now);if(chosen.some(x=>!still.some(m=>m.pjId===x.p.id&&pair(m.ownerId,m.id)===pair(x.m.ownerId,x.m.id))))throw Error('Une liaison a changé. Actualise les destinataires.');
   const admin=owner;send.disabled=true;
   if(!await confirmStyled('Confirmer l’envoi',deliverySource||f.name,chosen.map(x=>x.p.name+' ('+x.remote.username+')'))){update();return;}
   if(!section.isConnected||deliveryFile!==f)throw Error('Le document a changé.');
   validateRecipients(ctx,chosen,admin);
   uploading=true;started=true;send.disabled=true;const controls=dialog.querySelectorAll('button,input,select');controls.forEach(n=>n.disabled=true);
   await upload(f,chosen.map(x=>({ownerId:x.m.ownerId,id:x.m.id})));
   deliveryFile=null;deliverySource='';
   errorText='Envoi terminé vers '+chosen.length+' carnet'+(chosen.length>1?'s':'')+'.';
  }catch(e){errorText=e.message;}
  finally{if(started){uploading=false;const close=dialog?.querySelector('.fdc-mj-link-head button');if(close)close.disabled=false;render();}else{update();setMessage(errorText);}}
 },'blue');
 section.append(selectedFile,fileLabel,groupLabel,checks);if(missing.length||unavailable.length)section.append(notice);section.append(send);update();return section;
}
/* Sharing an existing campaign visual uses the already-associated file, read only. */
function visualTransferName(title,type){const name=String(title||'Document').trim()||'Document';return (typeFromName(name)===type?name.replace(/\.[^.]+$/,''):name)+(MEDIA_EXT[type]||'');}
async function resolveVisualMedia(v){
 const local=typeof window.getFile==='function'?await window.getFile(v.id):null;
 if(local){const type=mediaType(local.type,local.name||v.fileName,v.mime);return mediaFile(local,visualTransferName(v.name,type),type);}
 let source=v.url||(typeof FDC_IMAGES!=='undefined'&&FDC_IMAGES[v.bundledFile]);
 if(!source)throw Error('Aucun fichier associé à ce visuel.');
 let url;try{url=new URL(source,location.href);}catch{throw Error('Adresse du document invalide.');}
 if(url.protocol!=='https:'||url.username||url.password)throw Error('Seuls les documents HTTPS téléchargeables peuvent être partagés.');
 const pathName=decodeURIComponent(url.pathname.split('/').pop()||'Document');
 const name=v.fileName||pathName||v.name;
 let res;try{res=await fetch(url.href,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});}catch{throw Error('Ce document externe n’est pas téléchargeable directement. Importe le fichier dans la console puis partage-le.');}
 if(!res.ok)throw Error('Impossible de télécharger ce document. Importe le fichier localement.');
 const contentType=mediaType(res.headers.get('Content-Type'),name,v.mime);
 if(!contentType)throw Error('Cette adresse ne renvoie pas une image ou un PDF téléchargeable.');
 const size=Number(res.headers.get('Content-Length')||0);if(size>MAX)throw Error('Document trop volumineux (10 Mo maximum).');
 const reader=res.body?.getReader();if(!reader)throw Error('Document indisponible.');
 let total=0,parts=[];while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX){await reader.cancel();throw Error('Document trop volumineux (10 Mo maximum).');}parts.push(value);}
 return mediaFile(new Blob(parts,{type:contentType}),visualTransferName(v.name,contentType),contentType);
}
function installVisualSharing(){
 if(typeof window.showVisual!=='function'||window.showVisual.fdcMjShare)return;
 const original=window.showVisual;
 for(const name of ['dialog','closeDialog']){const fn=window[name];if(typeof fn==='function')window[name]=function(){ $('overlay')?.querySelector('.fdc-mj-visual-share')?.remove();return fn.apply(this,arguments);};}
 async function shareVisual(vid){
  const before=current();let v;
  try{const item=typeof state!=='undefined'&&Array.isArray(state.visuals)?state.visuals.find(x=>x.id===vid):null;if(item&&before&&(item.campaign||'La Nuit des Morts-Vivants')===before.name)v={id:item.id,name:String(item.name||'Document'),fileName:String(item.fileName||''),mime:String(item.mime||''),url:String(item.url||''),bundledFile:item.bundledFile,campaign:before.key};}catch{}
  const result=await original.apply(this,arguments);
  if(!v||current()?.key!==v.campaign)return result;
  const viewer=$('fdc-image-viewer'),overlay=$('overlay');
  const bar=viewer?.firstElementChild, pdfBody=overlay?.classList.contains('show')&&$('dialogTitle')?.textContent===v.name&&$('dialogBody')?.querySelector('iframe')?$('dialogBody'):null;
  const close=bar?.lastElementChild|| (pdfBody?$('dialogOk'):null),target=close?.parentElement;if(!target)return result;
  target.querySelector('.fdc-mj-visual-share')?.remove();
  const share=button('Partager',async()=>{
   if(share.disabled)return;
   if(current()?.key!==v.campaign)return alert('La campagne a changé. Rouvre le document.');
   share.disabled=true;share.textContent='Préparation…';
   try{const f=await resolveVisualMedia(v);if(current()?.key!==v.campaign)throw Error('La campagne a changé. Rouvre le document.');await open({initialView:'delivery',file:f,source:v.name});}
   catch(e){alert(e.message);}
   finally{share.disabled=false;share.textContent='Partager';}
  },'small fdc-mj-visual-share');
  if(bar&&bar.firstElementChild)bar.firstElementChild.style.marginRight='auto';target.insertBefore(share,close);
  return result;
 }
 shareVisual.fdcMjShare=true;window.showVisual=shareVisual;
}
let pendingDocument=null;
async function upload(file,targets){
 let uploadId=null;
 const key=JSON.stringify({owner,targets});if(pendingDocument?.file!==file||pendingDocument.key!==key)pendingDocument={file,key,requestId:crypto.randomUUID()};
 try{
  setMessage('Préparation de l’envoi…');
  const args={targets,name:file.name,mime:file.type,bytes:file.size,requestId:pendingDocument.requestId}; let a; try{a=await req('/admin/mj/deliveries/init','POST',args);}catch(e){if(e.status&&e.status<500)throw e;a=await req('/admin/mj/deliveries/init','POST',args);}
  if(!validId(a.uploadId)||a.chunkSize!==CHUNK||a.chunks!==Math.ceil(file.size/CHUNK))throw Error('Paramètres d’envoi invalides.');
  uploadId=a.uploadId;const path='/admin/mj/deliveries/'+encodeURIComponent(uploadId);
  for(let i=0;a.status!=='complete'&&i<a.chunks;i++){
   const blob=file.slice(i*CHUNK,Math.min(file.size,(i+1)*CHUNK));
   setMessage('Envoi : '+Math.round(i/a.chunks*100)+' %');
   try{await req(path+'/chunks/'+i,'PUT',blob,{binary:true});}
   catch(e){if(e.status&&e.status<500)throw e;await req(path+'/chunks/'+i,'PUT',blob,{binary:true});}
  }
  let done;try{done=await req(path+'/complete','POST',{});}catch(e){if(e.status&&e.status<500)throw e;done=await req(path+'/complete','POST',{});}
  if(done.ok!==true||done.recipientCount!==targets.length)throw Error('Envoi non confirmé.');
  uploadId=null;pendingDocument=null;
 }catch(e){throw e;}
}
const POTIONS=[
 ['mineure','Potion de soins mineure','1D4+2 PV',20],['majeure','Potion de soins majeure','2D4+2 PV',50],['superieure','Potion de soins supérieure','3D4+4 PV',100],
 ['heroisme','Potion d’héroïsme','+10 PV',200],['invisibilite','Potion d’invisibilité','1 h, jusqu’à une attaque ou un sort',250],['verite','Potion de vérité','1 h : personne ou bête ne dit que la vérité',250],
 ['peau-de-pierre','Potion de peau de pierre','+2 CA pendant 1 h ; désavantage en discrétion',280],['vitesse','Potion de vitesse','Déplacement doublé pendant 10 min',200],['vol-stationnaire','Potion de vol stationnaire','Hauteur égale au déplacement, 30 min ; chute à l’expiration',400],['invulnerabilite','Potion d’invulnérabilité','Immunité pendant 3 tours',1500]
];
const SCROLL_PRICES=[50,200,500,1500,3000];
let pendingLoot=null;try{pendingLoot=JSON.parse(sessionStorage.getItem('fdc-mj-pending-loot-v1')||'null');}catch{}
/* D&D — catalogue officiel et choix d’édition indépendant de la campagne. */
const dndSheetEdition=r=>{const v=norm(r?.mode);return ['2014','dnd2014','dnd 2014','d&d2014','d&d 2014','dnd 5e 2014','d&d 5e 2014'].includes(v)?'2014':['2024','dnd2024','dnd 2024','d&d2024','d&d 2024','dnd 5e 2024','d&d 5e 2024'].includes(v)?'2024':null;};
let dndLootData=null,dndLootPromise=null,dndLootEdition=null;
function loadDndLoot(){
 if(dndLootData)return Promise.resolve(dndLootData);
 if(!dndLootPromise)dndLootPromise=Promise.all(['assets/dnd-loot-catalog.json','assets/dnd-loot-spells.json'].map(url=>fetch(url).then(r=>{if(!r.ok)throw Error('Catalogue D&D temporairement indisponible.');return r.json();}))).then(([catalog,spells])=>{
  if(!['2014','2024'].every(e=>Array.isArray(catalog.editions?.[e])&&Array.isArray(spells[e])))throw Error('Catalogue D&D invalide.');
  return dndLootData={catalog,spells};
 }).catch(e=>{dndLootPromise=null;throw e;});
 return dndLootPromise;
}
function initialDndLootEdition(ctx,linked){
 try{const p=state.campaignPreferences?.find(x=>x.name===ctx.name);const explicit=String(p?.edition||p?.version||'');if(['2014','2024'].includes(explicit))return explicit;}catch{}
 const modes=new Set(linked.map(x=>dndSheetEdition(x.remote)).filter(Boolean));return modes.size===1?[...modes][0]:'2014';
}
function lootRecipientRoster(ctx,compatible){const links=mappings(ctx);return ctx.pjs.map(p=>{const m=links.find(x=>x.pjId===p.id)||null,remote=m?directory.find(d=>pair(d.ownerId,d.id)===pair(m.ownerId,m.id)):null;return {p,m,remote,reason:!m?'Non rattaché sur cet appareil':!remote?'Fiche indisponible':!compatible(remote)?'Fiche incompatible avec le système de jeu':''};}).sort((a,b)=>Number(a.p.isPNJ)-Number(b.p.isPNJ));}
function renderLootRecipientRows(rows,roster){for(const x of roster){const label=el('label',{class:'fdc-mj-loot-row','data-state':x.reason?'unavailable':'linked'}),name=el('span',{class:'fdc-mj-recipient-name'});name.append(el('strong',{},x.p.name+(x.p.isPNJ?' · PNJ':'')+(x.remote?' ('+x.remote.username+')':'')));if(x.reason)name.append(el('small',{class:'fdc-mj-dim'},x.reason));x.qty=el('input',{type:'number',min:0,max:999,step:1,placeholder:'0',inputmode:'numeric','aria-label':'Quantité pour '+x.p.name,disabled:!!x.reason});label.append(name,x.qty);rows.append(label);}
 if(!roster.length)rows.append(el('p',{class:'fdc-mj-dim'},'Aucun PJ ni PNJ dans cette campagne.'));
 if(roster.some(x=>x.reason)){const notice=el('div',{class:'fdc-mj-dim fdc-mj-recipient-notice'});notice.append(el('p',{},'Seules les fiches liées et compatibles peuvent recevoir du butin.'),button('Rattacher un personnage',()=>{backToLoot=true;view='links';shareOnly=false;dialog.classList.remove('fdc-mj-loot-dialog');dialog.querySelector('.fdc-mj-edition-switch')?.remove();render();},'small'));rows.append(notice);}}
// Paquetages canoniques D&D, mêmes données que Mes personnages FDC ; source et contenus par édition.
const DND_LOOT_PACKS={"2014":{"Paquetage d’explorateur":{"pricePo":10,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Sac de couchage","qty":1,"type":"item","properties":"Couchage individuel de voyage.","consumable":false},{"name":"Gamelle","qty":1,"type":"item","properties":"Vaisselle compacte de camping et cuisson.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumer une torche ou combustible exposé : action ; autre feu : 1 min.","consumable":false},{"name":"Torche","qty":10,"type":"item","properties":"Éclaire 1 h : lumière vive 6 m, faible jusqu'à 12 m ; coup de torche allumée : 1 dégât de feu.","consumable":true},{"name":"Rations (1 jour)","qty":10,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false},{"name":"Corde (15 m)","qty":1,"type":"item","properties":"Corde de chanvre, 15 m ; 2 PV, rupture Force DD 17.","consumable":false}]},"Paquetage d’exploration souterraine":{"pricePo":12,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Pied-de-biche","qty":1,"type":"item","properties":"Avantage aux tests de Force lorsque le levier aide.","consumable":false},{"name":"Marteau","qty":1,"type":"item","properties":"Outillage de frappe ; notamment pour les pitons.","consumable":false},{"name":"Piton","qty":10,"type":"item","properties":"Point d'ancrage dans le support ; utiliser avec un marteau.","consumable":false},{"name":"Torche","qty":10,"type":"item","properties":"Éclaire 1 h : lumière vive 6 m, faible jusqu'à 12 m ; coup de torche allumée : 1 dégât de feu.","consumable":true},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumer une torche ou combustible exposé : action ; autre feu : 1 min.","consumable":false},{"name":"Rations (1 jour)","qty":10,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false},{"name":"Corde (15 m)","qty":1,"type":"item","properties":"Corde de chanvre, 15 m ; 2 PV, rupture Force DD 17.","consumable":false}]},"Paquetage d’érudit":{"pricePo":40,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Livre (savoir)","qty":1,"type":"item","properties":"Ouvrage de référence ; ne contient pas automatiquement de sorts.","consumable":false},{"name":"Fiole d’encre","qty":1,"type":"item","properties":"Encre pour écrire.","consumable":false},{"name":"Plume","qty":1,"type":"item","properties":"Pour écrire ou dessiner avec de l'encre.","consumable":false},{"name":"Feuille de parchemin","qty":10,"type":"item","properties":"Support d'écriture.","consumable":false},{"name":"Petit sachet de sable","qty":1,"type":"item","properties":"Sable pour sécher l'encre.","consumable":false},{"name":"Petit couteau","qty":1,"type":"item","properties":"Outil de découpe ; pas une arme cataloguée.","consumable":false}]},"Paquetage d’ecclésiastique":{"pricePo":19,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Couverture","qty":1,"type":"item","properties":"Protection et couchage.","consumable":false},{"name":"Chandelle","qty":10,"type":"item","properties":"1 h de lumière vive à 1,50 m, faible jusqu'à 3 m.","consumable":true},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumer une torche ou combustible exposé : action ; autre feu : 1 min.","consumable":false},{"name":"Boîte à aumônes","qty":1,"type":"item","properties":"Contenant pour recueillir les offrandes.","consumable":false},{"name":"Bloc d’encens","qty":2,"type":"item","properties":"Encens de cérémonie.","consumable":false},{"name":"Encensoir","qty":1,"type":"item","properties":"Brûle de l'encens.","consumable":false},{"name":"Vêtements sacerdotaux","qty":1,"type":"item","properties":"Tenue de cérémonie religieuse.","consumable":false},{"name":"Rations (1 jour)","qty":2,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false}]},"Paquetage d’artiste":{"pricePo":40,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Sac de couchage","qty":1,"type":"item","properties":"Couchage individuel de voyage.","consumable":false},{"name":"Costume","qty":2,"type":"item","properties":"Vêtement de scène ou de déguisement.","consumable":false},{"name":"Chandelle","qty":5,"type":"item","properties":"1 h de lumière vive à 1,50 m, faible jusqu'à 3 m.","consumable":true},{"name":"Rations (1 jour)","qty":5,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false},{"name":"Kit de déguisement","qty":1,"type":"tool","properties":"Matériel de transformation d'apparence ; ne confère pas la maîtrise.","consumable":false}]},"Paquetage de cambrioleur":{"pricePo":16,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Sachet de billes (1 000)","qty":1,"type":"item","properties":"Déversées sur un carré de 3 m ; sauvegarde DEX DD 10 ou à terre. À demi-vitesse, pas de jet.","consumable":false},{"name":"Ficelle (3 m)","qty":1,"type":"item","properties":"Ficelle de 3 m, pour liens et petits montages.","consumable":false},{"name":"Cloche","qty":1,"type":"item","properties":"Signal sonore.","consumable":false},{"name":"Chandelle","qty":5,"type":"item","properties":"1 h de lumière vive à 1,50 m, faible jusqu'à 3 m.","consumable":true},{"name":"Pied-de-biche","qty":1,"type":"item","properties":"Avantage aux tests de Force lorsque le levier aide.","consumable":false},{"name":"Marteau","qty":1,"type":"item","properties":"Outillage de frappe ; notamment pour les pitons.","consumable":false},{"name":"Piton","qty":10,"type":"item","properties":"Point d'ancrage dans le support ; utiliser avec un marteau.","consumable":false},{"name":"Lanterne à capote","qty":1,"type":"item","properties":"À huile : vive 9 m, faible jusqu'à 18 m. Baisser le volet : action ; faible 1,50 m.","consumable":false},{"name":"Flasque d’huile","qty":2,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Rations (1 jour)","qty":5,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumer une torche ou combustible exposé : action ; autre feu : 1 min.","consumable":false},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false},{"name":"Corde (15 m)","qty":1,"type":"item","properties":"Corde de chanvre, 15 m ; 2 PV, rupture Force DD 17.","consumable":false}]},"Paquetage de diplomate":{"pricePo":39,"source":"https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1_FR.pdf","items":[{"name":"Coffre","qty":1,"type":"item","properties":"Contenant rigide ; 12 pieds cubes.","consumable":false},{"name":"Étui à cartes ou parchemins","qty":2,"type":"item","properties":"Contient 10 feuilles de papier ou 5 de parchemin roulées.","consumable":false},{"name":"Tenue de qualité","qty":1,"type":"item","properties":"Tenue soignée pour les occasions formelles.","consumable":false},{"name":"Fiole d’encre","qty":1,"type":"item","properties":"Encre pour écrire.","consumable":false},{"name":"Plume","qty":1,"type":"item","properties":"Pour écrire ou dessiner avec de l'encre.","consumable":false},{"name":"Lampe","qty":1,"type":"item","properties":"À huile : lumière vive 4,50 m, faible jusqu'à 13,50 m.","consumable":false},{"name":"Flasque d’huile","qty":2,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Feuille de papier","qty":5,"type":"item","properties":"Support d'écriture.","consumable":false},{"name":"Fiole de parfum","qty":1,"type":"item","properties":"Parfum personnel.","consumable":false},{"name":"Cire à cacheter","qty":1,"type":"item","properties":"Pour sceller un courrier.","consumable":false},{"name":"Savon","qty":1,"type":"item","properties":"Pour se laver.","consumable":false}]}},"2024":{"Paquetage d’explorateur":{"pricePo":10,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Sac de couchage","qty":1,"type":"item","properties":"Couchage individuel P/M ; réussite automatique des JS contre froid extrême.","consumable":false},{"name":"Flasque d’huile","qty":2,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Rations (1 jour)","qty":10,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Corde","qty":1,"type":"item","properties":"Pour attacher ou grimper ; nœud DEX (Escamotage) DD 10, rupture FOR (Athlétisme) DD 20.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false},{"name":"Torche","qty":10,"type":"item","properties":"Éclaire 1 h : lumière vive 6 m, faible jusqu'à 12 m ; coup de torche allumée : 1 dégât de feu.","consumable":true},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false}]},"Paquetage d’exploration souterraine":{"pricePo":12,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Chausse-trappes (sachet)","qty":1,"type":"item","properties":"Déverser sur 1,50 m × 1,50 m ; première entrée au tour : sauvegarde DEX DD 15 ou 1 dégât perforant et vitesse nulle jusqu'au prochain tour. Récupération : 10 min.","consumable":false},{"name":"Pied-de-biche","qty":1,"type":"item","properties":"Avantage aux tests de Force lorsque le levier aide.","consumable":false},{"name":"Flasque d’huile","qty":2,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Rations (1 jour)","qty":10,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Corde","qty":1,"type":"item","properties":"Pour attacher ou grimper ; nœud DEX (Escamotage) DD 10, rupture FOR (Athlétisme) DD 20.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false},{"name":"Torche","qty":10,"type":"item","properties":"Éclaire 1 h : lumière vive 6 m, faible jusqu'à 12 m ; coup de torche allumée : 1 dégât de feu.","consumable":true},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false}]},"Paquetage d’érudit":{"pricePo":40,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Livre","qty":1,"type":"item","properties":"Ouvrage de fiction ou de savoir ; en 2024, +5 au test INT lié à son sujet si l'ouvrage documentaire consulté est fiable.","consumable":false},{"name":"Fiole d’encre","qty":1,"type":"item","properties":"Encre pour écrire.","consumable":false},{"name":"Plume","qty":1,"type":"item","properties":"Pour écrire ou dessiner avec de l'encre.","consumable":false},{"name":"Lampe","qty":1,"type":"item","properties":"À huile : lumière vive 4,50 m, faible jusqu'à 13,50 m.","consumable":false},{"name":"Flasque d’huile","qty":10,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Feuille de parchemin","qty":10,"type":"item","properties":"Support d'écriture.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false}]},"Paquetage d’ecclésiastique":{"pricePo":33,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Couverture","qty":1,"type":"item","properties":"Enroulé dedans : avantage aux JS contre froid extrême.","consumable":false},{"name":"Eau bénite (flasque)","qty":1,"type":"item","properties":"2024 : cible à 6 m ; remplace une attaque, JS DEX DD = 8 + DEX + BM ; échec : 2d8 radiants aux morts-vivants et fiélons.","consumable":true},{"name":"Lampe","qty":1,"type":"item","properties":"À huile : lumière vive 4,50 m, faible jusqu'à 13,50 m.","consumable":false},{"name":"Rations (1 jour)","qty":7,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Robe","qty":1,"type":"item","properties":"Tenue professionnelle ou cérémonielle.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false}]},"Paquetage d’artiste":{"pricePo":40,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Sac de couchage","qty":1,"type":"item","properties":"Couchage individuel P/M ; réussite automatique des JS contre froid extrême.","consumable":false},{"name":"Cloche","qty":1,"type":"item","properties":"Signal audible à 18 m (action Utilisation).","consumable":false},{"name":"Lanterne sourde","qty":1,"type":"item","properties":"Lumière à huile, faisceau de 18 m vif puis 18 m faible.","consumable":false},{"name":"Costume","qty":3,"type":"item","properties":"Avantage aux tests pour imiter le personnage représenté.","consumable":false},{"name":"Miroir","qty":1,"type":"item","properties":"Pour observer ou se regarder.","consumable":false},{"name":"Flasque d’huile","qty":8,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Rations (1 jour)","qty":9,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false}]},"Paquetage de cambrioleur":{"pricePo":16,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Sac à dos","qty":1,"type":"item","properties":"Pour transporter le matériel ; capacité 15 kg environ.","consumable":false},{"name":"Billes (sachet)","qty":1,"type":"item","properties":"Déverser sur 3 m × 3 m ; première entrée au tour : sauvegarde DEX DD 10 ou à terre. Récupération : 10 min.","consumable":false},{"name":"Cloche","qty":1,"type":"item","properties":"Signal audible à 18 m (action Utilisation).","consumable":false},{"name":"Chandelle","qty":10,"type":"item","properties":"1 h de lumière vive à 1,50 m, faible jusqu'à 3 m.","consumable":true},{"name":"Pied-de-biche","qty":1,"type":"item","properties":"Avantage aux tests de Force lorsque le levier aide.","consumable":false},{"name":"Lanterne à capote","qty":1,"type":"item","properties":"À huile : vive 9 m, faible jusqu'à 18 m. Action bonus pour baisser/remonter le volet ; baissé : faible 1,50 m.","consumable":false},{"name":"Flasque d’huile","qty":7,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Rations (1 jour)","qty":5,"type":"item","properties":"Nourriture de voyage pour une journée. Aucun PV rendu.","consumable":true},{"name":"Corde","qty":1,"type":"item","properties":"Pour attacher ou grimper ; nœud DEX (Escamotage) DD 10, rupture FOR (Athlétisme) DD 20.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false},{"name":"Gourde","qty":1,"type":"item","properties":"Récipient d'eau ; jusqu'à 2 litres environ.","consumable":false}]},"Paquetage de diplomate":{"pricePo":39,"source":"https://media.dndbeyond.com/compendium-images/srd/5.2/FR_SRD_CC_v5.2.1.pdf","items":[{"name":"Coffre","qty":1,"type":"item","properties":"Contenant rigide ; 12 pieds cubes.","consumable":false},{"name":"Tenue de qualité","qty":1,"type":"item","properties":"Tenue soignée pour les occasions formelles.","consumable":false},{"name":"Fiole d’encre","qty":1,"type":"item","properties":"Encre pour écrire.","consumable":false},{"name":"Plume","qty":5,"type":"item","properties":"Pour écrire ou dessiner avec de l'encre.","consumable":false},{"name":"Lampe","qty":1,"type":"item","properties":"À huile : lumière vive 4,50 m, faible jusqu'à 13,50 m.","consumable":false},{"name":"Étui à cartes ou parchemins","qty":2,"type":"item","properties":"Contient 10 feuilles de papier ou 5 de parchemin roulées.","consumable":false},{"name":"Flasque d’huile","qty":4,"type":"item","properties":"Carburant de lampe ou lanterne : 6 h par flasque.","consumable":true},{"name":"Feuille de papier","qty":5,"type":"item","properties":"Support d'écriture.","consumable":false},{"name":"Feuille de parchemin","qty":5,"type":"item","properties":"Support d'écriture.","consumable":false},{"name":"Fiole de parfum","qty":1,"type":"item","properties":"Pendant 1 h : avantage à Persuasion pour influencer un humanoïde Indifférent à 1,50 m.","consumable":false},{"name":"Boîte à amadou","qty":1,"type":"item","properties":"Allumage d'une chandelle, lampe ou torche : action bonus ; autre feu : 1 min.","consumable":false}]}}};
function lootDndArea(ctx){
 const section=el('section',{class:'fdc-mj-delivery fdc-mj-loot fdc-mj-dnd-loot'});
 const roster=lootRecipientRoster(ctx,dndSheetEdition),linked=roster.filter(x=>!x.reason);
 dndLootEdition=dndLootEdition||initialDndLootEdition(ctx,linked);
 const head=dialog.querySelector('.fdc-mj-link-head'),toggle=el('div',{class:'fdc-mj-edition-switch',role:'group','aria-label':'Édition du catalogue D&D'});
 head.querySelector('.fdc-mj-edition-switch')?.remove();head.insertBefore(toggle,head.lastElementChild);
 const categories=el('div',{class:'fdc-mj-tabs fdc-mj-loot-tabs fdc-mj-dnd-tabs'}),fields=el('div',{class:'fdc-mj-loot-fields'}),rows=el('div',{class:'fdc-mj-loot-rows'});
 const choices=[['potion','Potions'],['scroll','Parchemins'],['gold','Or'],['weapon','Armes'],['armor','Armures'],['equipment','Équipement'],['pack','Paquetages'],['magic','Objets magiques'],['custom','Objet personnalisé']];
 let category='potion',selection=null,description=null,spellSelect=null,customName=null,properties=null,value=null,currency=null,catalog=null,spells=null;
 const group=el('input',{type:'number',min:0,max:999,step:1,placeholder:'0',inputmode:'numeric','aria-label':'Quantité pour tout le groupe PJ'});
 const groupLabel=el('label',{class:'fdc-mj-loot-row'},'Tout le groupe (PJ)');groupLabel.append(group);rows.append(groupLabel);
 renderLootRecipientRows(rows,roster);
 group.addEventListener('input',()=>{linked.filter(x=>!x.p.isPNJ).forEach(x=>x.qty.value=group.value);});groupLabel.hidden=!linked.some(x=>!x.p.isPNJ);
 
 function input(label,type='text',attrs={}){const field=el('label',{},label),node=el('input',{type,'aria-label':label,...attrs});field.append(node);fields.append(field);return node;}
 function select(label,opts=[]){const field=el('label',{},label),node=el('select',{'aria-label':label});opts.forEach(([val,name])=>node.append(el('option',{value:val},name)));field.append(node);fields.append(field);return node;}
 function updateToggle(){toggle.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.edition===dndLootEdition)));}
 for(const edition of ['2014','2024']){const b=button(edition,()=>{if(uploading||dndLootEdition===edition)return;dndLootEdition=edition;updateToggle();showCategory(category);});b.dataset.edition=edition;toggle.append(b);}updateToggle();
 for(const [kind,label] of choices){const b=button(label,()=>showCategory(kind));b.dataset.category=kind;categories.append(b);}
 function options(list,node,selected=''){node.replaceChildren();for(const [v,n] of list)node.append(el('option',{value:v},n));if(list.some(([v])=>v===selected))node.value=selected;node.disabled=!list.length;}
 function catalogueRows(){return (catalog?.editions?.[dndLootEdition]||[]).filter(x=>!x.deprecated);}
 function packRows(){return Object.entries(DND_LOOT_PACKS[dndLootEdition]||{}).map(([name,v])=>({key:name,name,...v}));}
 function selectedItem(){return (category==='pack'?packRows():catalogueRows()).find(x=>x.key===selection?.value);}
 function labelFor(x){return x.name;}
 function catalogDetails(item,container,link){
  container.replaceChildren();link.hidden=!item?.sourceUrl;
  if(!item){container.textContent='Aucun résultat.';return;}
  if(item.sourceUrl)link.href=item.sourceUrl;
  const val=item.value?(item.valueKind==='reference'?'≈ '+item.value+' (référence indicative)':item.value):item.referenceValue?'Non fixée · base indicative : '+item.referenceValue:'Non précisée';
  const line=(label,content)=>{const row=el('p');row.append(el('b',{},label+' : '),document.createTextNode(content));container.append(row);};
  line('Valeur',val);line('Effets',item.effectSummary||item.properties||'Voir la référence.');if(item.effectConditions)line('Conditions',item.effectConditions);
 }
 function showCategory(kind){
  category=kind;categories.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.category===kind)));fields.replaceChildren();
  selection=description=spellSelect=customName=properties=value=currency=null;
  group.max=kind==='gold'?'1000000':kind==='pack'?'99':'999';linked.forEach(x=>{x.qty.max=group.max;});
  if(kind==='gold'){currency=select('Monnaie',[['PO','Pièces d’or (PO)'],['PA','Pièces d’argent (PA)'],['PC','Pièces de cuivre (PC)']]);return;}
  if(kind==='custom'){customName=input('Nom de l’objet','text',{maxlength:100,placeholder:'Nom de l’objet'});properties=input('Effets / propriétés (facultatif)','text',{maxlength:500});value=input('Valeur indicative (facultatif)','text',{maxlength:40,placeholder:'20 PO'});return;}
  if(kind==='pack'){
   selection=select('Paquetage',packRows().map(x=>[x.key,x.name]));description=el('div',{class:'fdc-mj-pack-details'});const reference=el('a',{class:'fdc-mj-catalog-reference',target:'_blank',rel:'noopener noreferrer'},'Référence');fields.append(description,reference);
   const showPack=()=>{const item=selectedItem();description.replaceChildren();if(!item){reference.hidden=true;return;}const val=el('p');val.append(el('b',{},'Valeur : '),document.createTextNode(item.pricePo+' PO'));description.append(val);const contents=el('div',{class:'fdc-mj-pack-contents'});contents.append(el('b',{},'Contenu du paquetage'));const list=el('ul',{'aria-label':'Contenu du paquetage'});for(const component of item.items){const row=el('li',{title:component.properties||''});row.append(el('strong',{},'×'+component.qty),el('span',{},component.name));list.append(row);}contents.append(list);description.append(contents);reference.hidden=!item.source;if(item.source)reference.href=item.source;};selection.addEventListener('change',showPack);showPack();return;
  }
  if(!catalog){fields.append(el('p',{class:'fdc-mj-dim'},'Chargement du catalogue D&D…'));return;}
  if(kind==='scroll'){
   const levels=catalogueRows().filter(x=>x.category==='scroll').sort((a,b)=>a.level-b.level);
   selection=select('Niveau du parchemin',levels.map(x=>[x.key,(x.level===0?'Sort mineur':'Niveau '+x.level)]));
   const search=input('Rechercher un sort','search',{placeholder:'Nom du sort…'});spellSelect=select('Sort inscrit');
   description=el('div',{class:'fdc-mj-dim fdc-mj-catalog-description'});const details=el('a',{class:'fdc-mj-catalog-reference',target:'_blank',rel:'noopener noreferrer'},'Référence');fields.append(description,details);
   const update=()=>{const item=selectedItem(),query=norm(search.value),list=(spells[dndLootEdition]||[]).filter(s=>s.level===item?.level&&norm(s.name).includes(query)).sort((a,b)=>a.name.localeCompare(b.name,'fr'));options(list.map(x=>[x.id,x.name]),spellSelect,spellSelect.value);catalogDetails(item,description,details);};
   selection.addEventListener('change',()=>{search.value='';update();});search.addEventListener('input',update);update();return;
  }
  const query=input('Rechercher un objet','search',{placeholder:'Nom, catégorie, rareté…'});
  let subset=null;if(kind==='equipment')subset=select('Type de matériel',[['all','Tout le matériel'],['equipment','Équipement'],['tool','Outils et instruments'],...(dndLootEdition==='2024'?[['trinket','Babioles']]:[])]);
  selection=select(choices.find(x=>x[0]===kind)?.[1]||'Objet');
  description=el('div',{class:'fdc-mj-dim fdc-mj-catalog-description'});const details=el('a',{class:'fdc-mj-catalog-reference',target:'_blank',rel:'noopener noreferrer'},'Référence');fields.append(description,details);
  function showDetails(){catalogDetails(selectedItem(),description,details);}
  const update=()=>{const q=norm(query.value);const list=catalogueRows().filter(x=>(kind==='equipment'?(subset.value==='all'?['equipment','tool','trinket'].includes(x.category):x.category===subset.value):x.category===kind)&&norm([x.name,x.magicType,x.rarity,x.properties].filter(Boolean).join(' ')).includes(q)).sort((a,b)=>a.name.localeCompare(b.name,'fr'));options(list.map(x=>[x.key,labelFor(x)]),selection,selection.value);showDetails();};
  query.addEventListener('input',update);subset?.addEventListener('change',update);selection.addEventListener('change',showDetails);update();
 }
 function amount(x){const n=Number(x.qty.value);if(!Number.isSafeInteger(n)||n<0||n>Number(x.qty.max))throw Error('Quantité invalide pour '+x.p.name+'.');return n;}
 function item(q){
  if(category==='gold'){if(!currency)throw Error('Choisis la monnaie.');return {kind:'gold',amount:q,currency:currency.value};}
  if(category==='custom'){if(!customName?.value.trim())throw Error('Indique le nom de l’objet.');return {kind:'custom',name:customName.value.trim(),properties:properties.value.trim(),value:value.value.trim(),quantity:q};}
  const picked=selectedItem();if(!picked)throw Error('Sélectionne un objet du catalogue.');if(category==='pack')return {kind:'pack',edition:dndLootEdition,key:picked.key,quantity:q};const grant={kind:'catalog',edition:dndLootEdition,key:picked.key,quantity:q};
  if(category==='scroll'){const chosen=(spells[dndLootEdition]||[]).find(x=>x.id===spellSelect?.value&&x.level===picked.level);if(!chosen)throw Error('Sélectionne le sort inscrit sur le parchemin.');grant.spellId=chosen.id;}return grant;
 }
 function payloadTargets(chosen){return chosen.map(x=>({ownerId:x.m.ownerId,id:x.m.id,mode:dndSheetEdition(x.remote),grants:[item(amount(x))]}));}
 const send=button('Envoyer le butin',async()=>{
  if(uploading||send.disabled)return;send.disabled=true;errorText='';setMessage('');let started=false,previousControls=[];
  try{
   const chosen=linked.filter(x=>amount(x)>0),admin=owner,edition=dndLootEdition;if(!chosen.length)throw Error('Choisis au moins un destinataire et une quantité.');if(chosen.length>30)throw Error('Sélectionne 30 destinataires au maximum.');
   const targets=payloadTargets(chosen),picked=selectedItem();const summary=category==='gold'?'Monnaie '+currency.value:category==='custom'?customName.value.trim():category==='scroll'?picked.name+' · '+(spells[edition]||[]).find(x=>x.id===spellSelect.value)?.name:picked.name;
   const payloadKey=JSON.stringify({admin,campaign:ctx.key,edition,targets});document.activeElement?.blur();
   if(!await confirmStyled('Confirmer le butin','D&D '+edition+' · '+summary,chosen.map(x=>x.p.name+' ('+x.remote.username+') · '+amount(x))))return;
   if(!section.isConnected||dndLootEdition!==edition||JSON.stringify({admin,campaign:ctx.key,edition,targets:payloadTargets(chosen)})!==payloadKey)throw Error('Le butin a changé.');
   validateRecipients(ctx,chosen,admin,'dnd');
   if(pendingLoot?.key!==payloadKey){pendingLoot={key:payloadKey,requestId:crypto.randomUUID()};try{sessionStorage.setItem('fdc-mj-pending-loot-v1',JSON.stringify(pendingLoot));}catch{}}
   const payload={requestId:pendingLoot.requestId,targets};uploading=true;started=true;previousControls=Array.from(dialog.querySelectorAll('button,input,select'),n=>[n,n.disabled]);previousControls.forEach(([n])=>n.disabled=true);setMessage('Envoi du butin…');
   let result;try{result=await req('/admin/mj/loot','POST',payload);}catch(e){if(e.status&&e.status<500)throw e;result=await req('/admin/mj/loot','POST',payload);}
   if(result?.ok!==true||result.recipientCount!==targets.length||!validId(result.grantId))throw Error('Envoi non confirmé. Réessaie sans modifier le butin.');
   pendingLoot=null;try{sessionStorage.removeItem('fdc-mj-pending-loot-v1');}catch{}errorText='Butin envoyé à '+targets.length+' personnage'+(targets.length>1?'s':'')+'.';uploading=false;render();
  }catch(e){errorText=e.message;setMessage(errorText);}
  finally{if(started){uploading=false;previousControls.forEach(([n,was])=>{if(n.isConnected)n.disabled=was;});}send.disabled=!linked.length;}
 },'blue');
 send.disabled=!linked.length;section.append(categories,fields,rows,send);showCategory(category);
 const notice=el('details',{class:'fdc-mj-dim fdc-mj-catalog-notice'});notice.append(el('summary',{},'Sources et licence'));const credits=el('div');for(const ed of ['2014','2024']){const source=catalog?.sources?.[ed];if(source)credits.append(el('p',{},source.attribution));}credits.append(el('p',{},'System Reference Documents 5.1 et 5.2.1 — Wizards of the Coast LLC, adaptés et résumés par Fumble Dice Club. '),el('a',{href:'https://creativecommons.org/licenses/by/4.0/',target:'_blank',rel:'noopener noreferrer'},'Licence CC BY 4.0'),document.createTextNode(' · '),el('a',{href:'https://www.dndbeyond.com/srd',target:'_blank',rel:'noopener noreferrer'},'SRD officiels'),el('p',{},'Règles et variantes complètes dans la référence de chaque objet. Les références manquantes peuvent être ajoutées comme objets personnalisés.'));notice.append(credits);section.insertBefore(notice,rows);
 loadDndLoot().then(data=>{if(!section.isConnected)return;catalog=data.catalog;spells=data.spells;for(const ed of ['2024','2014']){const source=catalog?.sources?.[ed];if(source?.attribution)credits.prepend(el('p',{},source.attribution));}showCategory(category);}).catch(e=>{if(section.isConnected){fields.replaceChildren(el('p',{},e.message),button('Réessayer',()=>render()));}});
 return section;
}
function lootArea(ctx){
 const section=el('section',{class:'fdc-mj-delivery fdc-mj-loot'});
 if(!isNolragCampaign())return lootDndArea(ctx);
 const categories=el('div',{class:'fdc-mj-tabs fdc-mj-loot-tabs'}),fields=el('div',{class:'fdc-mj-loot-fields'}),rows=el('div',{class:'fdc-mj-loot-rows'});
 let category='potion',selection=null,description=null,customName=null,properties=null,value=null,currency=null;
 const roster=lootRecipientRoster(ctx,isNolragSheet),linked=roster.filter(x=>!x.reason);
 function input(label,type='text',attrs={}){const field=el('label',{},label),node=el('input',{type,'aria-label':label,...attrs});field.append(node);fields.append(field);return node;}
 function select(label,opts){const field=el('label',{},label),node=el('select',{'aria-label':label});opts.forEach(([val,name])=>node.append(el('option',{value:val},name)));field.append(node);fields.append(field);return node;}
 function showCategory(kind){
  category=kind;categories.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.category===kind)));fields.replaceChildren();
  if(kind==='potion'){selection=select('Potion',POTIONS.map(([key,name,effect,price])=>[key,name+' · '+price+' PO']));description=el('p',{class:'fdc-mj-dim'});const update=()=>{description.textContent=POTIONS.find(p=>p[0]===selection.value)?.[2]||'';};selection.addEventListener('change',update);fields.append(description);update();}
  else if(kind==='scroll'){selection=select('Niveau du parchemin',SCROLL_PRICES.map((price,i)=>[String(i+1),'Niveau '+(i+1)+' · '+price+' PO']));fields.append(el('p',{class:'fdc-mj-dim'},'Le sort est choisi à l’utilisation, au niveau indiqué.'));}
  else if(kind==='gold'){currency=select('Monnaie',[['PO','Pièces d’or (PO)'],['PA','Pièces d’argent (PA)'],['PC','Pièces de cuivre (PC)']]);}
  else {customName=input('Nom de l’objet','text',{maxlength:100,placeholder:'Nom de l’objet'});properties=input('Effets / propriétés (facultatif)','text',{maxlength:500});value=input('Valeur indicative (facultatif)','text',{maxlength:40,placeholder:'20 PO'});}
  group.max=kind==='gold'?'1000000':'999';linked.forEach(x=>{x.qty.max=group.max;});
 }
 for(const [kind,label] of [['potion','Potions'],['scroll','Parchemins'],['gold','Or'],['custom','Objet personnalisé']]){
  const b=button(label,()=>showCategory(kind));b.dataset.category=kind;categories.append(b);
 }
 const group=el('input',{type:'number',min:0,max:999,step:1,placeholder:'0',inputmode:'numeric','aria-label':'Quantité pour tout le groupe PJ'});
 const groupLabel=el('label',{class:'fdc-mj-loot-row'},'Tout le groupe (PJ)');groupLabel.append(group);rows.append(groupLabel);
 renderLootRecipientRows(rows,roster);
 group.addEventListener('input',()=>{linked.filter(x=>!x.p.isPNJ).forEach(x=>x.qty.value=group.value);});
 groupLabel.hidden=!linked.some(x=>!x.p.isPNJ);showCategory(category);
 function amount(x){const n=Number(x.qty.value);if(!Number.isSafeInteger(n)||n<0||n>Number(x.qty.max))throw Error('Quantité invalide pour '+x.p.name+'.');return n;}
 function item(q){
  if(category==='gold')return {kind:'gold',amount:q,currency:currency.value};
  if(category==='potion')return {kind:'potion',key:selection.value,quantity:q};
  if(category==='scroll')return {kind:'scroll',level:Number(selection.value),quantity:q};
  if(!customName.value.trim())throw Error('Indique le nom de l’objet.');
  return {kind:'custom',name:customName.value.trim(),properties:properties.value.trim(),value:value.value.trim(),quantity:q};
 }
 const send=button('Envoyer le butin',async()=>{
  if(uploading||send.disabled)return;
  send.disabled=true;errorText='';setMessage('');let started=false,previousControls=[];try{
   const chosen=linked.filter(x=>amount(x)>0),admin=owner;if(!chosen.length)throw Error('Choisis au moins un destinataire et une quantité.');
   if(chosen.length>30)throw Error('Sélectionne 30 destinataires au maximum.');
   const targets=chosen.map(x=>({ownerId:x.m.ownerId,id:x.m.id,grants:[item(amount(x))]}));
   const summary=category==='potion'?POTIONS.find(x=>x[0]===selection.value)[1]:category==='scroll'?'Parchemin niveau '+selection.value:category==='gold'?'Monnaie '+currency.value:customName.value.trim();
   const payloadKey=JSON.stringify({admin,campaign:ctx.key,targets});
   document.activeElement?.blur();
   if(!await confirmStyled('Confirmer le butin',summary,chosen.map(x=>x.p.name+' ('+x.remote.username+') · '+amount(x))))return;
   if(!section.isConnected||JSON.stringify({admin,campaign:ctx.key,targets:chosen.map(x=>({ownerId:x.m.ownerId,id:x.m.id,grants:[item(amount(x))]}))})!==payloadKey)throw Error('Le butin a changé.');
   validateRecipients(ctx,chosen,admin,true);
   if(pendingLoot?.key!==payloadKey){pendingLoot={key:payloadKey,requestId:crypto.randomUUID()};try{sessionStorage.setItem('fdc-mj-pending-loot-v1',JSON.stringify(pendingLoot));}catch{}}
   const payload={requestId:pendingLoot.requestId,targets};
   uploading=true;started=true;previousControls=Array.from(dialog.querySelectorAll('button,input,select'),n=>[n,n.disabled]);previousControls.forEach(([n])=>n.disabled=true);setMessage('Envoi du butin…');
   let result;try{result=await req('/admin/mj/loot','POST',payload);}catch(e){if(e.status&&e.status<500)throw e;result=await req('/admin/mj/loot','POST',payload);}
   if(result?.ok!==true||result.recipientCount!==targets.length||!validId(result.grantId))throw Error('Envoi non confirmé. Réessaie sans modifier le butin.');
   pendingLoot=null;try{sessionStorage.removeItem('fdc-mj-pending-loot-v1');}catch{}errorText='Butin envoyé à '+targets.length+' personnage'+(targets.length>1?'s':'')+'.';uploading=false;render();
  }catch(e){errorText=e.message;setMessage(errorText);}
  finally{if(started){uploading=false;previousControls.forEach(([n,was])=>{if(n.isConnected)n.disabled=was;});}send.disabled=!linked.length;}
 },'blue');
 send.disabled=!linked.length;section.append(categories,fields,rows,send);return section;
}
function fitLootViewport(box){
 const vv=window.visualViewport;let queued=0;
 const fit=()=>{queued=0;if(!box.open)return;
  const h=vv?.height||window.innerHeight,w=vv?.width||window.innerWidth,top=vv?.offsetTop||0,left=vv?.offsetLeft||0;
  box.style.setProperty('--fdc-loot-height',h+'px');box.style.setProperty('--fdc-loot-width',w+'px');
  box.style.setProperty('--fdc-loot-top',top+'px');box.style.setProperty('--fdc-loot-left',left+'px');
  const input=document.activeElement,body=box.querySelector('.fdc-mj-link-body');
  if(!body?.contains(input)||!input.matches('input,textarea,select'))return;
  const a=input.getBoundingClientRect(),b=body.getBoundingClientRect(),send=body.querySelector('.fdc-mj-loot>button.blue'),bottom=Math.min(b.bottom,send?.getBoundingClientRect().top??b.bottom);
  if(a.bottom>bottom-6)body.scrollTop+=a.bottom-bottom+10;else if(a.top<b.top+6)body.scrollTop-=b.top-a.top+10;
 };
 const schedule=()=>{if(!queued)queued=requestAnimationFrame(fit);};
 vv?.addEventListener('resize',schedule);vv?.addEventListener('scroll',schedule);window.addEventListener('resize',schedule);box.addEventListener('focusin',schedule);schedule();
 box.addEventListener('close',()=>{cancelAnimationFrame(queued);vv?.removeEventListener('resize',schedule);vv?.removeEventListener('scroll',schedule);window.removeEventListener('resize',schedule);box.removeEventListener('focusin',schedule);},{once:true});
}
function syncLootButton(){const b=$('fdcMjLootButton');if(b)b.hidden=false;}
function render(){
 if(!dialog?.open||uploading)return;
 const body=dialog.querySelector('#fdcMjLinkBody'),ctx=current();body.replaceChildren();setMessage(errorText);
 if(!ctx){body.append(el('p',{},'Ouvre une campagne et attends le chargement des PJ.'));return;}
 dialog.querySelector('#fdcMjLinkCampaign').textContent=ctx.title;
 if(!connected()){showAuth(body);return;}
 dialog.querySelector('#fdcMjLinkTitle').textContent=view==='loot'?'Butin':shareOnly?'Partager au carnet':'Fiches PJ et PNJ';
 if(view==='loot'){body.append(lootArea(ctx));return;}
 if(shareOnly&&view==='delivery'){body.append(deliveryArea(ctx));return;}
 const top=el('div',{class:'fdc-mj-actions'});
 top.append(el('span',{class:'fdc-mj-dim'},'Administrateur : '+username),button('Actualiser',async()=>{errorText='';setMessage('Actualisation…');try{await fetchDirectory();await refreshLinked({force:true});}catch(e){errorText=e.message;}render();}),button('Déconnexion',signOut));
 if(backToLoot)top.append(button('Retour au butin',()=>{view='loot';dialog.classList.add('fdc-mj-loot-dialog');render();},'small'));const tabs=el('div',{class:'fdc-mj-tabs',role:'group','aria-label':'Liaison joueurs'});for(const [id,label] of [['links','Rattachements'],['delivery','Envoyer au carnet']]){const tab=button(label,()=>{view=id;errorText='';render();},'small');tab.setAttribute('aria-pressed',String(view===id));tabs.append(tab);}body.append(top,tabs);
 if(view==='delivery'){body.append(deliveryArea(ctx));return;}
 body.append(el('p',{class:'fdc-mj-dim'},'Rattache les fiches à tes PJ ou PNJ. Une fiche classique peut aussi être liée à un PNJ de ta campagne. Les valeurs en ligne sont affichées séparément de tes fiches MJ. Tes campagnes ne sont pas modifiées. Les liaisons sont incluses dans la sauvegarde privée. Sauvegarde la console après un rattachement.'));
 const filters=el('label',{class:'fdc-mj-filter'});const toggle=el('input',{type:'checkbox'});toggle.checked=showAll;toggle.addEventListener('change',()=>{showAll=toggle.checked;render();});filters.append(toggle,el('span',{},'Voir toutes les fiches (autres campagnes comprises)'));body.append(filters);
 if(!ctx.pjs.length)body.append(el('p',{},'Aucun PJ ni PNJ dans cette campagne.'));
 else ctx.pjs.forEach(p=>body.append(rowFor(ctx,p)));
 if(!window.fdcIsHomebrew())body.append(familiarArea(ctx));
 if(!directory.some(d=>showAll||campaignMatches(ctx,d)))body.append(el('p',{class:'fdc-mj-dim'},'Aucune fiche correspondante. Tu peux afficher toutes les fiches et choisir manuellement.'));
}
async function open({initialView='links',file=null,source=''}={}){
 if(dialog?.open)return;
 errorText='';showAll=false;backToLoot=false;dndLootEdition=null;view=initialView==='loot'?'loot':initialView==='delivery'?'delivery':'links';shareOnly=view==='delivery';deliveryFile=file;deliverySource=source;
 dialog=el('dialog',{class:'fdc-mj-link-dialog','aria-labelledby':'fdcMjLinkTitle'});
 const head=el('header',{class:'fdc-mj-link-head'}), titles=el('div');titles.append(el('h2',{id:'fdcMjLinkTitle'},view==='loot'?'Butin':shareOnly?'Partager au carnet':'Fiches PJ et PNJ'),el('p',{id:'fdcMjLinkCampaign',class:'fdc-mj-dim'}));
 const close=button('Fermer',()=>{if(!uploading)dialog.close();});head.append(titles,close);
 const body=el('div',{id:'fdcMjLinkBody',class:'fdc-mj-link-body'}), status=el('div',{id:'fdcMjLinkStatus',role:'status','aria-live':'polite',class:'fdc-mj-link-status'});
 dialog.append(head,body,status);document.body.append(dialog);dialog.addEventListener('cancel',e=>{if(uploading)e.preventDefault();});const created=dialog;dialog.addEventListener('close',()=>{created.remove();if(dialog===created){dialog=null;deliveryFile=null;deliverySource='';}});
 dialog.showModal();
 if(view==='loot'){dialog.classList.add('fdc-mj-loot-dialog');fitLootViewport(dialog);}
 if(connected()){const ctx=current();if(ctx)dialog.querySelector('#fdcMjLinkCampaign').textContent=ctx.title;setMessage('Actualisation…');try{await fetchDirectory();await refreshLinked({force:true});}catch(e){errorText=e.message;}if(dialog===created&&dialog.open)render();}else render();
}
function install(){
 restoreAuth();
 const host=document.querySelector('#combat > .head .actions');if(!host||$('fdcMjLinkButton'))return;
 const b=button('Fiches PJ et PNJ',()=>open(),'small fdc-mj-link-button');b.id='fdcMjLinkButton';b.title='Rattacher les fiches Mes personnages FDC et envoyer au carnet';host.prepend(b);
 const visualHost=document.querySelector('#visual > .head .actions');if(visualHost&&!$('fdcMjShareButton')){const share=button('Partager',()=>open({initialView:'delivery'}),'small fdc-mj-link-button');share.id='fdcMjShareButton';share.title='Envoyer une image ou un PDF au carnet des PJ et PNJ rattachés';visualHost.prepend(share);}
 installVisualSharing();
 const info=$('combatInfoButton');if(info&&!$('fdcMjLootButton')){const loot=button('',()=>{open({initialView:'loot'});},'fdc-mj-loot-button');loot.id='fdcMjLootButton';loot.title='Butin';loot.setAttribute('aria-label','Butin');loot.innerHTML='<svg viewBox="0 0 24 24" class="fdc-nav-glyph" aria-hidden="true"><path class="solid" d="M7 3h10l-2 5c4 3 6 6 6 10 0 3-4 4-9 4s-9-1-9-4c0-4 2-7 6-10Z"/><path class="negative" d="M8 9h8M12 12v7m-2-5h3l1 1-1 1h-2l-1 1 1 1h3"/></svg>';info.after(loot);}
 syncLootButton();
 const frame=$('combatFrame');frame?.addEventListener('load',()=>{syncLootButton();scheduleBadges();if(connected())refreshLinked({force:true});});
 const select=$('campaign');select?.addEventListener('change',()=>{clearHomebrewEncounterGauge();syncLootButton();if(dialog?.open&&!uploading)dialog.close();scheduleBadges();});
 window.addEventListener('fdc-campaign-entered',()=>{clearHomebrewEncounterGauge();scheduleBadges();});
 scheduleBadges();
 setInterval(()=>{if(!document.hidden){syncLootButton();scheduleBadges();refreshLinked();void flushRoleplayRevocations();}},INTERVAL);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearRoleplay(sheetView);else{refreshLinked({force:true});updateSheetView();void flushRoleplayRevocations();}});
 window.addEventListener('online',()=>{refreshLinked({force:true});updateSheetView();void flushRoleplayRevocations();});window.addEventListener('offline',()=>{clearRoleplay(sheetView);updateSheetView();});void flushRoleplayRevocations();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();
