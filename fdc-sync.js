/* Console MJ FDC - synchronisation privée. Aucun accès au dépôt public pour les données. */
(() => {
'use strict';
const REPO='ADn0906/consolemjfdc-sauvegardes';
const CONFIG='fdc-sync-private-v1', STATE='fdc-console-nuit-v12-restauree-v1', LINKS='fdc-mj-link-associations-v1';
const MANIFEST='fdc/latest.json', CHUNK=4*1024*1024;
const KEYS=new Set([STATE,LINKS,'fdc-scenario-12-etapes-v1','fdc-global-monster-library-v1','fdc-homebrew-monster-library-v1','fdc-homebrew-spell-library-v1','fdc-homebrew-spell-library-schema','fdc-oneshot-dismissed-v1']);
const eligible=k=>KEYS.has(k)||/^fdc-combat-(?:v12-demo-3|racines-v1|emeraude-v1|heritage-v1|spies-v1|custom-.+)$/.test(k);
const utf8=new TextEncoder(), decoder=new TextDecoder();
const hex=u=>Array.from(new Uint8Array(u),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async b=>hex(await crypto.subtle.digest('SHA-256',b));
const from64=s=>{const raw=atob(s.replace(/\s/g,'')),out=new Uint8Array(raw.length);for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);return out;};
function to64(a){let s='';for(let i=0;i<a.length;i+=32768)s+=String.fromCharCode(...a.subarray(i,i+32768));return btoa(s);}
function cleanKeys(storage){const o=Object.create(null);for(let i=0;i<storage.length;i++){let k=storage.key(i);if(eligible(k))o[k]=storage.getItem(k);}return Object.fromEntries(Object.entries(o).sort(([a],[b])=>a.localeCompare(b)));}
function txDone(tx){return new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=tx.onerror=()=>no(tx.error||Error('Stockage local indisponible'));});}
async function filesRead(){const database=await db(), tx=database.transaction('files','readonly'), taken=txDone(tx), st=tx.objectStore('files');let rows=[];await new Promise((ok,no)=>{let r=st.openCursor();r.onerror=()=>no(r.error);r.onsuccess=()=>{let c=r.result;if(!c)return ok();if(typeof c.key!=='string'||!(c.value instanceof Blob)){no(Error('Fichier local non reconnu'));return;}rows.push([c.key,c.value]);c.continue();};});await taken;return rows.sort(([a],[b])=>a.localeCompare(b));}
async function filesWrite(rows){const database=await db(),tx=database.transaction('files','readwrite'),done=txDone(tx),st=tx.objectStore('files');st.clear();for(const [k,v] of rows)st.put(v,k);await done;}
function logicalState(ls){const out=Object.fromEntries(Object.entries(ls).sort(([a],[b])=>a.localeCompare(b)));if(Object.hasOwn(out,STATE)){const root=JSON.parse(out[STATE]);delete root.campaign;delete root.table;delete root.visualTab;out[STATE]=JSON.stringify(root);}return out;}
// Associations are only explicit campaign/local actor/remote owner/remote sheet identifiers.
// Tokens, login sessions and any extra fields are never allowed into the backup.
function canonicalLinks(raw){
 let a;try{a=raw==null?[]:JSON.parse(raw);}catch{throw Error('Rattachements locaux illisibles.');}
 const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(v),keys=['campaignKey','pjId','ownerId','id'],seen=new Set();
 if(!Array.isArray(a)||a.length>25000)throw Error('Rattachements invalides.');
 const clean=a.map(x=>{if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).length!==4||!keys.every(k=>Object.hasOwn(x,k))||typeof x.campaignKey!=='string'||x.campaignKey.length>2048||!/^fdc-combat-(?:v12-demo-3|racines-v1|emeraude-v1|heritage-v1|spies-v1|custom-.+)$/.test(x.campaignKey)||![x.pjId,x.ownerId,x.id].every(id))throw Error('Rattachement invalide : vérifie la liaison dans Fiches PJ et PNJ.');
 const key=JSON.stringify([x.campaignKey,x.pjId]);if(seen.has(key))throw Error('Deux liaisons existent pour le même personnage. Vérifie les rattachements.');seen.add(key);return {campaignKey:x.campaignKey,pjId:x.pjId,ownerId:x.ownerId,id:x.id};});
 clean.sort((a,b)=>{const x=JSON.stringify([a.campaignKey,a.pjId,a.ownerId,a.id]),y=JSON.stringify([b.campaignKey,b.pjId,b.ownerId,b.id]);return x<y?-1:x>y?1:0;});return {json:JSON.stringify(clean),count:clean.length};
}
async function pack(ls,rows,{keepPieces=true,progress=null}={}){
 ls=logicalState(Object.fromEntries(Object.entries(ls).filter(([k])=>eligible(k))));const link=canonicalLinks(ls[LINKS]),legacy=Object.fromEntries(Object.entries(ls).filter(([k])=>k!==LINKS));ls=Object.fromEntries(Object.entries({...ls,[LINKS]:link.json}).sort(([a],[b])=>a.localeCompare(b)));const pieces=new Map(),dataBlob=new Blob([JSON.stringify(ls)]),legacyBlob=new Blob([JSON.stringify(legacy)]);let n=0;const total=Math.ceil(dataBlob.size/CHUNK)+rows.reduce((sum,[,b])=>sum+Math.ceil(b.size/CHUNK),0);
 async function chunks(blob,retain=keepPieces,report=true){let list=[];for(let i=0;i<blob.size;i+=CHUNK){let a=new Uint8Array(await blob.slice(i,i+CHUNK).arrayBuffer()),h=await hash(a);list.push(h);if(retain&&!pieces.has(h))pieces.set(h,a);if(report)progress?.(++n,total);}return list;}
 const data=await chunks(dataBlob);
 const files=[];for(const [id,b] of rows)files.push({id,name:typeof b.name==='string'?b.name:null,mime:b.type||'',lastModified:b.lastModified||0,size:b.size,chunks:await chunks(b)});
 const associationDigest=await hash(utf8.encode(link.json)),manifest={format:'fdc-private-sync',version:1,data,files,associations:1,associationDigest};const legacyManifest={format:'fdc-private-sync',version:1,data:await chunks(legacyBlob,false,false),files};
 return {manifest,pieces,digest:await hash(utf8.encode(JSON.stringify(manifest))),legacyDigest:await hash(utf8.encode(JSON.stringify(legacyManifest))),associationDigest,linkCount:link.count,stateValues:ls};
}
async function capture(progress=null,keepPieces=true){const values=cleanKeys(localStorage);if(!Object.hasOwn(values,STATE))values[STATE]=JSON.stringify(state);const rows=await filesRead(),p=await pack(Object.fromEntries(Object.entries(values).sort(([a],[b])=>a.localeCompare(b))),rows,{keepPieces,progress});if(keepPieces)p.localRows=new Map(rows);return p;}
function manifestCheck(m){const valid=h=>typeof h==='string'&&/^[a-f0-9]{64}$/.test(h);if(!m||m.format!=='fdc-private-sync'||m.version!==1||(m.associations!==undefined&&(m.associations!==1||!valid(m.associationDigest)))||(m.associations===undefined&&m.associationDigest!==undefined)||!Array.isArray(m.data)||!m.data.length||!m.data.every(valid)||!Array.isArray(m.files)||m.files.length>25000||new Set(m.files.map(f=>f.id)).size!==m.files.length||m.files.some(f=>!f||typeof f.id!=='string'||!Number.isSafeInteger(f.size)||f.size<0||typeof f.mime!=='string'||!Array.isArray(f.chunks)||!f.chunks.every(valid)||f.chunks.length!==Math.ceil(f.size/CHUNK)))throw Error('Sauvegarde distante invalide');return m;}
async function unpack(m,get,localPack=null){
 manifestCheck(m);const verified=new Map(),localMeta=new Map((localPack?.manifest?.files||[]).map(f=>[f.id,f]));
 async function parts(ids){let out=[];for(let h of ids){let a=verified.get(h);if(!a){a=await get(h);if(!(a instanceof Uint8Array)||a.length>CHUNK||await hash(a)!==h)throw Error('Fichier de sauvegarde incomplet ou altéré');verified.set(h,a);}out.push(a);}return out;}
 const ls=JSON.parse(await new Blob(await parts(m.data)).text());
 if(!ls||!Object.hasOwn(ls,STATE)||Object.entries(ls).some(([k,v])=>!eligible(k)||typeof v!=='string'))throw Error('Données de console invalides');
 let main=JSON.parse(ls[STATE]);if(!main||typeof main.notes!=='object'||!Array.isArray(main.visuals)||!Array.isArray(main.tables))throw Error('Données de console incomplètes');
 if(m.associations===1){if(!Object.hasOwn(ls,LINKS))throw Error('Rattachements absents de la sauvegarde.');const links=canonicalLinks(ls[LINKS]);if(await hash(utf8.encode(links.json))!==m.associationDigest)throw Error('Rattachements de sauvegarde altérés.');ls[LINKS]=links.json;}else if(Object.hasOwn(ls,LINKS))throw Error('Format de rattachements inconnu.');
 const files=[];for(let f of m.files){const p=await parts(f.chunks),old=localMeta.get(f.id),local=localPack?.localRows?.get(f.id);const reuse=local instanceof Blob&&old&&old.name===f.name&&old.mime===f.mime&&old.lastModified===f.lastModified&&old.size===f.size&&old.chunks.length===f.chunks.length&&old.chunks.every((h,i)=>h===f.chunks[i])&&local.size===f.size;
 const b=reuse?local:(f.name===null?new Blob(p,{type:f.mime}):new File(p,f.name,{type:f.mime,lastModified:f.lastModified}));if(b.size!==f.size)throw Error('Taille de fichier incorrecte');files.push([f.id,b]);}
 return {ls,files};
}
// Local diagnostic, read-only. Report only fixed categories/field labels and counts.
function stableValue(v){if(v===null||typeof v!=='object')return v;if(Array.isArray(v))return v.map(stableValue);return Object.fromEntries(Object.keys(v).sort().map(k=>[k,stableValue(v[k])]));}
function equivalent(a,b){return JSON.stringify(stableValue(a))===JSON.stringify(stableValue(b));}
const safeRootFields={notes:'Mémos',visuals:'Documents',tables:'Ambiances',master:'Volume',loop:'Boucle audio',campaignPreferences:'Campagnes',transferCampaigns:'Campagnes importées',racinesImportedV1:'Initialisation',racinesAudioImportedV1:'Initialisation',emeraudeStoryRevisionV2:'Initialisation',emeraudeResumeRevisionV3:'Initialisation',emeraudeImportedV1:'Initialisation',heritageImportedV1:'Initialisation',heritagePart2RouteV1:'Initialisation',spiesImportedV1:'Initialisation'};
const safeCombatFields={pj:'Fiches PJ/PNJ',bestiary:'Bestiaire',mobs:'Monstres',done:'Initiative',current:'Initiative',round:'Initiative',history:'Historique',initiativeMode:'Initiative',initiativeScores:'Initiative'};
const safePJFields={id:'Identifiants',name:'Nom du personnage',nickname:'Surnom',identityVersion:'Marqueur technique d’identité',photo:'Portrait',crop:'Recadrage',sheet:'Fiche détaillée',isPNJ:'Type PJ/PNJ',outOfCombat:'Participation',ca:'CA',hp:'PV',maxHp:'PV',force:'Caractéristiques',adresse:'Caractéristiques',esprit:'Caractéristiques',description:'Description',abilities:'Capacités'};
const safeSheetFields={race:'Espèce/origine',className:'Classe/rôle',level:'Niveau',hpMax:'PV',hpCurrent:'PV',passive:'Perception',stats:'Caractéristiques',notes:'Notes de fiche',controller:'Joué par'};
function pjDiffLabels(x,y){const labels=new Set();if(!Array.isArray(x)||!Array.isArray(y)||x.some(p=>!p||typeof p.id!=='string')||y.some(p=>!p||typeof p.id!=='string')||new Set(x.map(p=>p.id)).size!==x.length||new Set(y.map(p=>p.id)).size!==y.length)return ['Structure des fiches'];const a=new Map(x.map(p=>[p.id,p])),b=new Map(y.map(p=>[p.id,p]));if(!equivalent(x.map(p=>p.id),y.map(p=>p.id)))labels.add([...a.keys()].every(id=>b.has(id))&&a.size===b.size?'Ordre des personnages':'Personnages ajoutés/retirés');for(const id of a.keys()){if(!b.has(id))continue;const l=a.get(id),r=b.get(id);for(const field of new Set([...Object.keys(l),...Object.keys(r)])){if(equivalent(l[field],r[field]))continue;if(field==='sheet'){const m=l.sheet||{},n=r.sheet||{};if(typeof m!=='object'||typeof n!=='object'||Array.isArray(m)||Array.isArray(n)){labels.add('Fiche détaillée');continue;}for(const f of new Set([...Object.keys(m),...Object.keys(n)]))if(!equivalent(m[f],n[f]))labels.add(safeSheetFields[f]||'Autre champ de fiche');if(equivalent(m,n))labels.add('Structure de fiche détaillée');}else labels.add(safePJFields[field]||'Autre champ PJ/PNJ');}}return [...labels].sort((a,b)=>a.localeCompare(b,'fr'));}
function fixedSection(k){if(k===STATE)return 'Informations de campagne';if(k===LINKS)return 'Rattachements';if(k.startsWith('fdc-combat-'))return 'Combat';if(k.includes('spell-library'))return 'Sorts maison';if(k.includes('monster-library'))return 'Bestiaire';return 'Indicateurs internes';}
function diagnoseState(local,remote,localFiles,remoteFiles){const a=logicalState(local),b=logicalState(remote),out=new Map();const add=(label)=>out.set(label,(out.get(label)||0)+1);const parse=x=>x===undefined?undefined:JSON.parse(x);
 for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
  if(k===LINKS){if(canonicalLinks(a[k]).json!==canonicalLinks(b[k]).json)add('Rattachements');continue;}
  if(a[k]===b[k])continue;let x,y;try{x=parse(a[k]);y=parse(b[k]);}catch{add(fixedSection(k));continue;}
  if(equivalent(x,y)){add('Ordre technique des données');continue;}
  if((k===STATE||k.startsWith('fdc-combat-'))&&x&&y&&typeof x==='object'&&typeof y==='object'){
   const fields=k===STATE?safeRootFields:safeCombatFields,changed=new Set();for(const f of new Set([...Object.keys(x),...Object.keys(y)]))if(!equivalent(x[f],y[f])){let label=fields[f]||fixedSection(k);if(k.startsWith('fdc-combat-')&&f==='pj'){for(const name of pjDiffLabels(x[f],y[f]))changed.add('Fiches PJ/PNJ : '+name);continue;}if(k.startsWith('fdc-combat-')&&f==='mobs'&&Array.isArray(x[f])&&Array.isArray(y[f])){const withoutDetails=arr=>arr.map(({details,...m})=>m);if(equivalent(withoutDetails(x[f]),withoutDetails(y[f])))label='Affichage des capacités';}changed.add(label);}for(const label of changed)add(label);
  }else add(fixedSection(k));
 }
 const left=new Map(localFiles.map(f=>[f.id,f])),right=new Map(remoteFiles.map(f=>[f.id,f]));for(const id of new Set([...left.keys(),...right.keys()])){const x=left.get(id),y=right.get(id);if(!x||!y)add('Fichiers présents sur un seul appareil');else if(!equivalent(x.chunks,y.chunks)||x.size!==y.size)add('Contenu de fichiers');else if(!equivalent(x,y))add('Métadonnées de fichiers');}
 if(out.size===0&&(!equivalent(localFiles,remoteFiles)))add('Ordre technique des fichiers');return [...out].sort(([x],[y])=>x.localeCompare(y,'fr')).map(([label,count])=>({label,count}));}
// Strict cosmetic equivalence, separate from the durable manifest format.
// This ignores only explicitly boolean monster panel visibility. All other fields, including file metadata,
// array order, missing combat keys, linkage and exact JSON values, must match.
// Only recognize blank generated fields with the exact legacy fallback. Never discard unknown fields.
function normalizePJDefaults(p,k){if(!p||typeof p!=='object'||Array.isArray(p))return;
 const isNpc=!!p.isPNJ;const alias=String(p.name||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[œŒ]/g,'oe').toLowerCase().replace(/[^a-z]/g,'');const mayRename=k==='fdc-combat-racines-v1'&&['coeurderonces','coeurderonce','syndalvalboise'].includes(alias)&&!p.nickname;
 if(p.identityVersion===1&&!mayRename)delete p.identityVersion;
 if(p.nickname==='')delete p.nickname;if(p.photo==='')delete p.photo;
 if(typeof p.photo==='string'&&/^assets\/racines\/[A-Za-z0-9._-]+\?media=15$/.test(p.photo))p.photo=p.photo.slice(0,-9);
 if(typeof p.outOfCombat==='boolean'&&p.outOfCombat===isNpc)delete p.outOfCombat;if(p.isPNJ===false)delete p.isPNJ;
 const c=p.crop;if(!p.photo&&!['Nova','Diablo','Hydra','Borin','Varnok'].includes(String(p.name||'').trim())&&c&&typeof c==='object'&&!Array.isArray(c)&&Object.keys(c).length===5&&c.version===2&&c.x===50&&c.y===50&&c.z===1&&c.aspect===1)delete p.crop;
 const a=p.sheet;if(a&&typeof a==='object'&&!Array.isArray(a)){
  for(const name of ['race','className','notes','controller'])if(a[name]==='')delete a[name];
  for(const name of ['level','passive'])if(a[name]===null)delete a[name];
  if(a.hpMax===null&&p.maxHp==null)delete a.hpMax;if(a.hpCurrent===null&&p.hp==null)delete a.hpCurrent;
  if(a.stats&&typeof a.stats==='object'&&!Array.isArray(a.stats)){const fallback={FOR:'force',ADR:'adresse',ESP:'esprit'};for(const name of ['FOR','DEX','CON','INT','SAG','CHA','ADR','ESP'])if(a.stats[name]===null&&(!fallback[name]||p[fallback[name]]==null))delete a.stats[name];if(!Object.keys(a.stats).length)delete a.stats;}
  if(!Object.keys(a).length)delete p.sheet;
 }
}
async function cosmeticFingerprint(ls,files,version=2){const copy=logicalState(ls);for(const k of Object.keys(copy))if(k.startsWith('fdc-combat-')){const v=JSON.parse(copy[k]);if(v&&Array.isArray(v.mobs)){for(const mob of v.mobs)if(mob&&typeof mob==='object'&&typeof mob.details==='boolean')delete mob.details;}if(version===2&&v&&Array.isArray(v.pj))for(const p of v.pj)normalizePJDefaults(p,k);if(v&&(Array.isArray(v.mobs)||(version===2&&Array.isArray(v.pj))))copy[k]=JSON.stringify(v);}return hash(utf8.encode(JSON.stringify({version,ls:copy,files})));}
function cosmeticBaseValid(c){return [1,2].includes(c.cosmeticBase?.version)&&c.cosmeticBase.remoteDigest===c.base&&/^[a-f0-9]{64}$/.test(c.cosmeticBase.digest);}
function loadConfig(){try{return JSON.parse(localStorage.getItem(CONFIG)||'null');}catch{return null;}}
function setConfig(c){localStorage.setItem(CONFIG,JSON.stringify(c));}
function API(token,fetcher=fetch){
 let base='https://api.github.com/repos/'+REPO;
 const req=async(method,path,body)=>{
  const r=await fetcher(base+path,{method,signal:typeof AbortSignal?.timeout==='function'?AbortSignal.timeout(method==='GET'?25000:90000):undefined,headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json'},cache:'no-store',redirect:'error',...(body===undefined?{}:{body:JSON.stringify(body)})});
  if(!r.ok){const e=Error(r.status===401?'Connexion GitHub expirée':r.status===403?'Accès GitHub refusé':r.status===409||r.status===422?'Une autre sauvegarde a été faite. Réessaie après vérification.':'GitHub : erreur '+r.status);e.status=r.status;throw e;}return r.json();
 };
 async function privateRepo(){const meta=await req('GET','');if(meta.private!==true||meta.visibility!=='private'||typeof meta.full_name!=='string'||meta.full_name.toLowerCase()!==REPO.toLowerCase()||meta.archived)throw Error('Le dépôt doit être privé et réservé aux sauvegardes');return meta;}
 async function head(){const meta=await privateRepo(),branch=meta.default_branch;const ref=await req('GET','/git/ref/heads/'+encodeURIComponent(branch));const commit=await req('GET','/git/commits/'+ref.object.sha);const tree=await req('GET','/git/trees/'+commit.tree.sha+'?recursive=1');if(tree.truncated)throw Error('Dépôt trop volumineux');const map=new Map(tree.tree.filter(x=>x.type==='blob').map(x=>[x.path,x.sha]));let manifest=null,digest=null;
  if(map.has(MANIFEST)){const bytes=await readBlob(map.get(MANIFEST));manifest=manifestCheck(JSON.parse(decoder.decode(bytes)));digest=await hash(utf8.encode(JSON.stringify(manifest)));}
  return {branch,commit:ref.object.sha,tree:commit.tree.sha,map,manifest,digest,committedAt:commit.committer?.date||commit.author?.date||null};}
 async function readBlob(sha){const b=await req('GET','/git/blobs/'+sha);if(b.encoding!=='base64')throw Error('Fichier GitHub illisible');return from64(b.content);}
 const putBlob=async a=>(await req('POST','/git/blobs',{content:to64(a),encoding:'base64'})).sha;
 const path=h=>'fdc/blobs/'+h;
 async function push(h,p,status){
  await privateRepo();if(h.digest===p.digest)return h;
  const entries=[];let n=0;
  for(let [digest,a] of p.pieces){if(!h.map.has(path(digest))){entries.push({path:path(digest),mode:'100644',type:'blob',sha:await putBlob(a)});}status?.(++n,p.pieces.size);}
  const keep=new Set(p.pieces.keys());for(let old of h.map.keys())if(old.startsWith('fdc/blobs/')&&!keep.has(old.slice(10)))entries.push({path:old,mode:'100644',type:'blob',sha:null});
  const ms=await putBlob(utf8.encode(JSON.stringify(p.manifest)));entries.push({path:MANIFEST,mode:'100644',type:'blob',sha:ms});
  const tree=await req('POST','/git/trees',{base_tree:h.tree,tree:entries});const c=await req('POST','/git/commits',{message:'Sauvegarde Console MJ',tree:tree.sha,parents:[h.commit]});
  await privateRepo();await req('PATCH','/git/refs/heads/'+encodeURIComponent(h.branch),{sha:c.sha,force:false});
  const verified=await head();if(verified.digest!==p.digest)throw Error('La sauvegarde n’a pas pu être confirmée');return verified;
 }
 async function pull(h,localPack=null,progress){if(!h.manifest)throw Error('Aucune sauvegarde disponible');manifestCheck(h.manifest);
  const wanted=new Set(h.manifest.data);for(const f of h.manifest.files)for(const digest of f.chunks)wanted.add(digest);for(const digest of wanted)if(!h.map.has(path(digest)))throw Error('Fichier absent de la sauvegarde');
  const local=localPack?.pieces||new Map(),missing=[...wanted].filter(digest=>!local.has(digest)),downloaded=new Map(),total=missing.length,reused=wanted.size-total;let n=0,next=0,failed=false;
  progress?.(0,total,reused,'download');
  async function worker(){try{while(!failed&&next<total){const digest=missing[next++],sha=h.map.get(path(digest));if(!sha)throw Error('Fichier absent de la sauvegarde');const blob=await readBlob(sha);if(!(blob instanceof Uint8Array)||blob.length>CHUNK)throw Error('Fichier de sauvegarde incomplet ou altéré');downloaded.set(digest,blob);if(!failed)progress?.(++n,total,reused,'download');}}catch(e){failed=true;throw e;}}
  await Promise.all(Array.from({length:Math.min(3,total)},()=>worker()));
  progress?.(n,total,reused,'verify');
  return unpack(h.manifest,async digest=>local.get(digest)||downloaded.get(digest),localPack);
 }
 const stateCache=new WeakMap();async function readState(h){if(!h.manifest)throw Error('Aucune sauvegarde disponible');manifestCheck(h.manifest);if(!stateCache.has(h))stateCache.set(h,(async()=>{const onlyState={...h.manifest,files:[]};const {ls}=await unpack(onlyState,async digest=>{const sha=h.map.get(path(digest));if(!sha)throw Error('Données absentes');return readBlob(sha)});return ls;})());return stateCache.get(h);}
 return {head,push,pull,readState};
}
function decision(local,remote,base){if(!remote)return 'first';if(local===remote)return 'same';if(!base)return 'initial';if(local===base&&remote!==base)return 'pull';if(remote===base)return 'push';return 'conflict';}
function syncDecision(p,h,c,mode){
 if(!h.manifest)return 'first';
 if(h.manifest.associations===1){const d=decision(p.digest,h.digest,c.base); // Legacy baseline: local campaign data was unchanged, and no existing local link is lost.
  if(d==='conflict'&&c.base&&p.legacyDigest===c.base&&(p.linkCount===0||p.associationDigest===h.manifest.associationDigest))return 'pull';return d;}
 const d=decision(p.legacyDigest,h.digest,c.base);if(d==='same'){if(mode==='save')return 'push';return p.linkCount?'links-pending':'same-legacy';}return d;
}
async function safetySave(ls,rows){
 const d=await new Promise((ok,no)=>{let r=indexedDB.open('fdc-sync-recovery-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('snapshots');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});
 try{const t=d.transaction('snapshots','readwrite'),done=txDone(t);t.objectStore('snapshots').put({ls,rows,createdAt:new Date().toISOString()},'before-restore');await done;}finally{d.close();}
}
async function safetyLoad(){const d=await new Promise((ok,no)=>{const r=indexedDB.open('fdc-sync-recovery-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('snapshots');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});try{return await new Promise((ok,no)=>{const r=d.transaction('snapshots','readonly').objectStore('snapshots').get('before-restore');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});}finally{d.close();}}
function replaceKeys(next){for(let k of Object.keys(cleanKeys(localStorage)))if(!Object.hasOwn(next,k))localStorage.removeItem(k);for(let [k,v] of Object.entries(next))localStorage.setItem(k,v);}
async function apply(next,expected){const before=cleanKeys(localStorage),rows=await filesRead();if((await capture(null,false)).digest!==expected)throw Error('La console a changé pendant le chargement. Rien n’a été remplacé.');
 await safetySave(before,rows);
 // A legacy backup has no association field: preserve local links, never interpret absence as deletion.
 if(!Object.hasOwn(next.ls,LINKS)&&Object.hasOwn(before,LINKS))next.ls[LINKS]=before[LINKS];
 try{const root=JSON.parse(next.ls[STATE]),previous=JSON.parse(before[STATE]||'{}');const visible=Object.keys(root.notes).filter(n=>!(root.campaignPreferences||[]).some(p=>p.name===n&&p.deleted));root.campaign=visible.includes(previous.campaign)?previous.campaign:(visible[0]||Object.keys(root.notes)[0]||'La Nuit des Morts-Vivants');root.table=root.tables.find(t=>t.name===root.campaign)?.id||root.tables[0]?.id||'';root.visualTab=['PJ','PNJ','Lieux','Indices'].includes(previous.visualTab)?previous.visualTab:'PJ';next.ls[STATE]=JSON.stringify(root);await filesWrite(next.files);replaceKeys(next.ls);}
 catch(e){await filesWrite(rows);replaceKeys(before);throw e;}
}
let busy=false,reloadPending=false,activeAbort=null,continueLocal=false,skipEnteredRead=false,verifiedTick=0;let diagnostic=null,diagnosticKey='',diagnosticGeneration=0;let die,txt,button,gear,status,indicator,homeIndicator,homeDetail,homeCheck,queuePanel,modeNow='unknown',messageNow='',changes=0;
const QUEUE='fdc-sync-open-v1',RETURN_MENU='fdc-sync-return-menu-v1';
function getQueue(){try{const q=JSON.parse(sessionStorage.getItem(QUEUE)||'null');return q&&typeof q.name==='string'&&q.name.length<=150&&['existing','seed'].includes(q.kind)&&Date.now()-q.at<30*60*1000?q:null;}catch{return null;}}
function setQueue(q){try{if(q)sessionStorage.setItem(QUEUE,JSON.stringify(q));else sessionStorage.removeItem(QUEUE);}catch{}renderQueue();}
const UI_STATUS='fdc-sync-ui-v1';
function savedStatus(){try{return JSON.parse(localStorage.getItem(UI_STATUS)||'{}')||{};}catch{return {};}}
function saveStatus(fields){try{localStorage.setItem(UI_STATUS,JSON.stringify({...savedStatus(),...fields}));}catch{}}
function stamp(date,full=false){const d=new Date(date);if(!date||isNaN(d.getTime()))return '';return new Intl.DateTimeFormat('fr-FR',full?{dateStyle:'short',timeStyle:'short'}:d.toDateString()===new Date().toDateString()?{hour:'2-digit',minute:'2-digit'}:{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(d);}
function recordRemote(h){if(h?.digest)saveStatus({remoteDigest:h.digest,remoteAt:h.committedAt||null});}
function recordConfirmed(h){if(h?.digest)saveStatus({confirmedDigest:h.digest,confirmedAt:new Date().toISOString(),remoteDigest:h.digest,remoteAt:h.committedAt||null});}
function show(mode,message){
 if(!button)return;modeNow=mode;messageNow=message||'';button.dataset.sync=mode;button.setAttribute('aria-busy',String(mode==='busy'||mode==='recovering'));die.classList.toggle('rolling',mode==='busy'||mode==='recovering');die.querySelector('text').textContent=mode==='ok'?'20':['error','conflict'].includes(mode)?'!':'';txt.textContent=mode==='busy'||mode==='recovering'?'Synchronisation…':'Sauvegarder';status.textContent=messageNow;button.title=messageNow||'Sauvegarder sur GitHub';
 const m=savedStatus(),at=stamp(m.confirmedAt),remote=stamp(m.remoteAt), labels={busy:'Vérification en cours',recovering:'Récupération en cours',ok:'À jour avec la dernière sauvegarde GitHub'+(at?', vérifiée à '+at:''),dirty:'À synchroniser',deferred:'Mise à jour à récupérer',conflict:'Conflit de versions',error:'Vérification impossible',offline:'Hors ligne',unknown:'À vérifier',first:'Première sauvegarde',initial:'Récupération à confirmer',unconfigured:'Non configuré'};
 const label=labels[mode]||labels.unknown,diag=['dirty','conflict','deferred'].includes(mode)&&diagnostic?.length?'Écart vérifié : '+diagnostic.map(x=>x.label+(x.count>1?' ('+x.count+')':'')).join(', '):'',detail=[messageNow,diag,m.confirmedAt?'Dernière synchronisation confirmée : '+stamp(m.confirmedAt,true):'',m.remoteAt?'Sauvegarde GitHub : '+stamp(m.remoteAt,true):''].filter(Boolean).join(' · ');
 for(const target of [indicator,homeIndicator])if(target){target.dataset.state=mode;target.title=[label,detail].filter(Boolean).join(' · ');target.setAttribute('aria-label',target.title);if(target._syncTip){target._syncTip.querySelector('strong').textContent=label;target._syncTip.querySelector('p').textContent=detail;target._syncPosition?.();}}
 renderQueue();
}
function finish(msg){verifiedTick=Date.now();show('ok',msg);}
async function confirmBase(c,h,p){const next={...c,base:h.digest};delete next.cosmeticBase;if(h.manifest?.associations===1&&p?.stateValues){next.cosmeticBase={version:2,remoteDigest:h.digest,digest:await cosmeticFingerprint(p.stateValues,p.manifest.files)};}setConfig(next);recordConfirmed(h);}
async function classifyCosmetic(c,api,h,p,d){if(h.manifest?.associations!==1||!['push','conflict'].includes(d))return d;let local;try{local=await cosmeticFingerprint(p.stateValues,p.manifest.files);if(cosmeticBaseValid(c)&&(c.cosmeticBase.version===2?local:await cosmeticFingerprint(p.stateValues,p.manifest.files,1))===c.cosmeticBase.digest){return h.digest===c.base?'same-cosmetic':'pull';}const remote=await api.readState(h),remoteDigest=await cosmeticFingerprint(remote,h.manifest.files);if(local===remoteDigest)return 'same-cosmetic';}catch{}return d;}
function stateEquals(k,a,b){if(a===b)return true;if(k===LINKS){try{return canonicalLinks(a).json===canonicalLinks(b).json;}catch{return false;}}if(k!==STATE||!a||!b)return false;try{return logicalState({[STATE]:a})[STATE]===logicalState({[STATE]:b})[STATE];}catch{return false;}}
function noteChange(){changes++;diagnostic=null;diagnosticKey='';diagnosticGeneration++;if(busy)return;if(!loadConfig()?.token)return;if(['conflict','deferred'].includes(modeNow)){show('conflict','Des modifications locales sont présentes ; retourne au menu pour vérifier les deux versions.');return;}show(navigator.onLine?'dirty':'offline','Des modifications locales ne sont pas encore confirmées sur GitHub.');}
function observeLocalChanges(){
 const proto=Storage.prototype,set=proto.setItem,remove=proto.removeItem;
 proto.setItem=function(k,v){const watch=this===localStorage&&eligible(String(k)),before=watch?this.getItem(k):null;const result=set.call(this,k,v);if(watch&&!stateEquals(String(k),before,String(v)))noteChange();return result;};
 proto.removeItem=function(k){const watch=this===localStorage&&eligible(String(k))&&this.getItem(k)!==null;const result=remove.call(this,k);if(watch)noteChange();return result;};
 window.addEventListener('storage',e=>{if(e.storageArea===localStorage&&eligible(e.key||'')&&!stateEquals(e.key,e.oldValue,e.newValue))noteChange();});
 for(const name of ['putFile','removeFile']){const fn=window[name];if(typeof fn==='function')window[name]=async function(...args){const result=await fn.apply(this,args);noteChange();return result;};}
}
async function diagnoseMismatch(api,h,p,d){if(!h.manifest||!['pull','conflict','push','links-pending'].includes(d))return;const key=p.digest+'|'+h.digest;if(diagnosticKey===key)return;diagnosticKey=key;const generation=++diagnosticGeneration;try{const remote=await api.readState(h),report=diagnoseState(p.stateValues,remote,p.manifest.files,h.manifest.files);if(generation!==diagnosticGeneration)return;diagnostic=report;if(['dirty','conflict','deferred'].includes(modeNow))show(modeNow,messageNow);}catch{if(generation===diagnosticGeneration)diagnosticKey='';}}
function setup(){dialog('Synchronisation privée', '<p>Connexion unique sur chaque appareil. Dépôt privé : <strong>'+REPO+'</strong>.</p><p>Le jeton GitHub doit être limité à ce dépôt (Contents : lecture et écriture). Il reste sur cet appareil, jamais dans la sauvegarde.</p><label for="fdcSyncToken">Jeton GitHub à permissions fines</label><input id="fdcSyncToken" type="password" autocomplete="off" placeholder="github_pat_…"><p><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">Créer un jeton GitHub</a></p><p>Une sauvegarde initiale doit être faite depuis la tablette, qui contient les dernières modifications.</p><button type="button" onclick="fdcTransferDialog()">Transfert manuel de secours</button><button type="button" onclick="window.fdcSyncRecover()">Récupérer la copie locale de secours</button>',async()=>{
  let t=document.getElementById('fdcSyncToken').value.trim();if(!/^github_pat_[A-Za-z0-9_]+$/.test(t)){alert('Utilise un jeton à permissions fines.');return;}
  try{const r=await API(t).head();setConfig({token:t,base:loadConfig()?.base||null});closeDialog();if(r.manifest)await run('startup');else show('first','Connecté : sauvegarde d’abord la tablette.');}catch(e){alert(e.message);}
 },'Connecter');}
function conflictDialog(){dialog('Deux versions ont été modifiées','<p>Le PC et la tablette ont tous les deux des modifications non synchronisées. Choisis laquelle doit devenir la version principale. Une copie de secours sera conservée.</p><div class="actions"><button type="button" onclick="window.fdcSyncResolve(\'remote\')">Récupérer GitHub</button><button type="button" onclick="window.fdcSyncResolve(\'local\')">Envoyer cet appareil</button></div>',closeDialog,'Fermer');}
function askInitial(c,api,h,p){if(!confirm('Une sauvegarde existe sur GitHub. Récupérer cette version sur cet appareil ? Une copie de secours de tes données actuelles sera conservée.'))throw Error('Récupération annulée : données locales conservées');return restore(c,api,h,p);}
// Une récupération automatique ne doit pas interrompre une campagne ou une saisie.
// Autorisée uniquement avant que le MJ quitte le menu principal des campagnes.
function startupSafe(){const menu=document.getElementById('fdcCampaignStart'),home=document.getElementById('fdcCampaignChoices'),browse=document.getElementById('fdcCampaignBrowse');return !!menu&&!menu.hidden&&((!!home&&!home.hidden)||(!!browse&&!browse.hidden))&&!document.querySelector('#overlay.show,dialog[open]');}
function campaignVisible(name){return Array.from(document.getElementById('campaign')?.options||[]).some(o=>!o.hidden&&o.value===name);}
function openQueued(q){if(!q)return;setQueue(null);if(!document.getElementById('fdcCampaignStart')||document.getElementById('fdcCampaignStart').hidden)return;
 if(campaignVisible(q.name)){window.fdcEnterCampaign(q.name,true);return;}
 if(q.kind==='seed'&&q.name==='VERDICT'&&!window.fdcHasVerdict?.()){window.fdcShowCampaignStart('list');const b=Array.from(document.querySelectorAll('#fdcCampaignList button')).find(el=>el.textContent.trim()==='VERDICT');if(b){window.fdcStartVerdict(b,true);return;}}
 window.fdcShowCampaignStart('list');renderQueue('La campagne sélectionnée n’est plus disponible après la mise à jour. Choisis une autre campagne.');
}
function settleQueue(){if(busy||reloadPending||!startupSafe())return;const q=getQueue();if(!q)return;if(['ok','dirty','first','unconfigured'].includes(modeNow))openQueued(q);else renderQueue();}
function requestCampaign(name,kind='existing'){
 if(!startupSafe()||!loadConfig()?.token)return false;
 // Offline is always usable; never start a restore or block local access.
 if(!navigator.onLine){if(activeAbort)activeAbort.abort();setQueue(null);show('offline','Hors ligne : les données restent sur cet appareil.');return false;}
 if(!busy&&modeNow==='ok'&&Date.now()-verifiedTick<30000)return false;
 setQueue({name:String(name),kind,at:Date.now()});
 if(!busy)run('startup');return true;
}
function renderQueue(notice=''){if(!queuePanel)return;const q=getQueue();queuePanel.hidden=!q&&!notice;queuePanel.replaceChildren();if(!q){if(notice){const p=document.createElement('p');p.textContent=notice;queuePanel.append(p);}return;}
 const label=document.createElement('strong');label.textContent='Ouverture de '+q.name;const info=document.createElement('p');const active=busy||['busy','recovering'].includes(modeNow);info.textContent=active?`${messageNow||'Synchronisation en cours.'} La campagne s’ouvrira automatiquement.`:modeNow==='conflict'?(messageNow||'Deux versions ont changé. Aucune donnée n’a été remplacée.'):modeNow==='initial'?'Une sauvegarde existe sur GitHub. Tu dois confirmer sa récupération.':messageNow||'La synchronisation doit être vérifiée.';queuePanel.append(label,info);
 const actions=document.createElement('div');actions.className='fdc-sync-queue-actions';const action=(text,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;actions.append(b);};
 action('Annuler',()=>setQueue(null));action('Ouvrir en local',()=>{continueLocal=true;skipEnteredRead=true;if(activeAbort)activeAbort.abort();const pending=getQueue();setQueue(null);if(!busy)show(navigator.onLine?'unknown':'offline','Ouverture locale sans synchronisation confirmée.');openQueued(pending);});
 if(!active&&modeNow==='conflict')action('Résoudre le conflit',()=>conflictDialog());
 else if(!active&&modeNow==='initial')action('Récupérer GitHub',()=>window.fdcSyncResolve('remote'));
 else if(!active&&!['ok','dirty','first','unconfigured'].includes(modeNow)&&navigator.onLine)action('Réessayer',()=>run('startup'));
 queuePanel.append(actions);
}
function deferredRestore(){show('deferred','Nouvelle sauvegarde disponible. Retourne au menu des campagnes avant de modifier.');}
async function restore(c,api,h,p,automatic=false,lock=()=>{}){
 if(automatic&&!startupSafe()){deferredRestore();return;}
 show('recovering','Recherche des fichiers à récupérer…');const data=await api.pull(h,p,(n,total,reused,phase)=>show('recovering',phase==='verify'?'Vérification et application des fichiers…':total?'Récupération · '+n+'/'+total+' nouveaux morceaux · '+reused+' déjà présents':'Aucun nouveau morceau à télécharger · '+reused+' déjà présents')); 
 // Le MJ a pu ouvrir une campagne pendant le téléchargement. Ne rien appliquer.
 if(automatic&&!startupSafe()){deferredRestore();return;}
 lock();
 await apply(data,p.digest);setConfig({...c,base:h.digest});recordConfirmed(h);sessionStorage.setItem('fdc-sync-restored-v1','1');if(!getQueue()&&!document.getElementById('fdcCampaignBrowse')?.hidden)sessionStorage.setItem(RETURN_MENU,'list');reloadPending=true;location.reload();
}
async function run(mode='save'){
 if(busy)return;if(mode==='startup'&&!startupSafe())mode='read';continueLocal=false;
 const c=loadConfig();if(!c?.token){show('unconfigured','Connecte la synchronisation privée sur cet appareil.');if(mode==='save')setup();else settleQueue();return;}
 if(!navigator.onLine){show('offline','Aucune connexion : les données restent sur cet appareil.');return;}
 busy=true;activeAbort=mode==='startup'||mode==='read'?new AbortController():null;button.disabled=true;gear.disabled=true;show('busy',mode==='startup'||mode==='read'?'Vérification de la synchronisation…':'Préparation des modifications…');
 let captureLocked=false, locked=[];
 // A short capture/restore guard stays in place to protect campaign data; no visual overlay.
 function lock(){if(captureLocked)return;captureLocked=true;for(const el of document.body.children){if(!['SCRIPT','STYLE'].includes(el.tagName)&&!el.inert){el.inert=true;locked.push(el);}}}
 function unlock(){if(!captureLocked)return;captureLocked=false;for(const el of locked)el.inert=false;locked=[];}
 const progress=(n,total)=>show('busy','Sauvegarde en cours · '+n+'/'+total);
 async function pushSnapshot(api,h,p){unlock();const verified=await api.push(h,p,progress);await confirmBase(c,verified,p);lock();if((await capture(null,false)).digest===verified.digest)finish('Sauvegarde confirmée sur GitHub');else show('dirty','Sauvegarde effectuée ; de nouvelles modifications restent à sauvegarder.');}
 try{
  const abort=activeAbort;const fetcher=abort?(url,options)=>{const signals=[abort.signal,options.signal].filter(Boolean);if(typeof AbortSignal.any==='function')return fetch(url,{...options,signal:AbortSignal.any(signals)});const local=new AbortController(),stop=()=>local.abort();for(const signal of signals){if(signal.aborted)local.abort();else signal.addEventListener('abort',stop,{once:true});}return fetch(url,{...options,signal:local.signal});}:fetch;const api=API(c.token,fetcher), h=await api.head();recordRemote(h);if(mode==='startup'&&!startupSafe())mode='read';const before=changes;if(mode!=='read')lock();let lastProgress=0;const p=await capture((n,total)=>{const now=Date.now();if(n===1||n===total||now-lastProgress>=180){lastProgress=now;show('busy','Vérification des fichiers locaux · '+n+'/'+total);}},mode!=='read');let d=syncDecision(p,h,c,mode);if(!['force-remote','force-local'].includes(mode)){const original=d;d=await classifyCosmetic(c,api,h,p,d);if(original!==d&&before!==changes){show('unknown','Des données ont changé pendant la vérification : retourne au menu pour vérifier.');return;}}const conflictMessage=h.manifest?.associations===1&&c.base&&p.legacyDigest===c.base&&p.linkCount>0&&p.associationDigest!==h.manifest.associationDigest?'Rattachements différents sur les deux appareils : aucun lien n’a été remplacé.':'Modifications locales et distantes : aucune donnée écrasée.';
  if(h.manifest&&p.digest!==h.digest&&!['force-remote','force-local'].includes(mode)){if(before===changes)void diagnoseMismatch(api,h,p,d);}
  if(mode==='read'){if(before!==changes){show('unknown','Des données ont changé pendant la vérification : retourne au menu pour vérifier.');return;}if(d==='same'||d==='same-legacy'||d==='same-cosmetic'){await confirmBase(c,h,p);finish(d==='same-cosmetic'?'La version locale correspond à GitHub (seuls des détails techniques sans effet diffèrent).':'La version locale correspond à GitHub.');}else if(d==='links-pending'){setConfig({...c,base:h.digest});show('dirty','Rattachements locaux à sauvegarder.');}else if(d==='pull'||d==='initial')deferredRestore();else if(d==='conflict')show('conflict',conflictMessage);else if(d==='push')show('dirty','Modifications locales à sauvegarder.');else show('first','Aucune sauvegarde distante.');return;}
  if(mode==='force-remote'){await restore(c,api,h,p);return;}
  if(mode==='force-local'){await pushSnapshot(api,h,p);return;}
  if(d==='same'||d==='same-legacy'||d==='same-cosmetic'){await confirmBase(c,h,p);finish(d==='same-cosmetic'?'La version locale correspond à GitHub (seuls des détails techniques sans effet diffèrent).':'La version locale correspond à GitHub.');return;}
  if(d==='links-pending'){setConfig({...c,base:h.digest});show('dirty','Rattachements locaux à sauvegarder.');return;}
  if(mode==='startup'){
   if(d==='pull'){unlock();await restore(c,api,h,p,true,lock);}
   else if(d==='initial'){unlock();if(!getQueue()&&startupSafe()&&confirm('Une sauvegarde existe sur GitHub. Récupérer cette version sur cet appareil ? Une copie de secours de tes données actuelles sera conservée.'))await restore(c,api,h,p,true,lock);else show('initial','Une sauvegarde GitHub existe. Récupération à confirmer depuis le menu.');}
   else if(d==='conflict')show('conflict',conflictMessage);
   else if(d==='push')show('dirty','Modifications locales à sauvegarder.');
   else show('first','Aucune sauvegarde distante.');
   return;
  }
  if(d==='initial'){lock();await askInitial(c,api,h,p);return;}
  if(d==='pull'){lock();await restore(c,api,h,p);return;}
  if(d==='conflict'){unlock();show('conflict',conflictMessage);conflictDialog();return;}
  if(d==='first'&&!confirm('Première sauvegarde : cet appareil contient-il bien les modifications les plus récentes ?'))throw Error('Première sauvegarde annulée');
  await pushSnapshot(api,h,p);
 }catch(e){if(continueLocal)show(navigator.onLine?'unknown':'offline','Ouverture locale sans synchronisation confirmée.');else{show(navigator.onLine?'error':'offline',e.message);if(mode==='save')alert(e.message);}}
 finally{unlock();busy=false;activeAbort=null;button.disabled=false;gear.disabled=false;if(!reloadPending&&['busy','recovering'].includes(button.dataset.sync))show('unknown','Vérification non terminée.');if(!reloadPending)settleQueue();}
}
function install(){
 button=document.getElementById('headerTransferButton');if(!button)return;
 button.removeAttribute('onclick');button.innerHTML='<span class="fdc-sync-die" aria-hidden="true"><svg viewBox="0 0 24 24" width="21" height="21" fill="none"><path d="M12 1.5 22 7.25v9.5L12 22.5 2 16.75v-9.5L12 1.5Z" stroke="currentColor" stroke-width="1.5"/><path d="M12 1.5 7 8.5 2 16.75M12 1.5 17 8.5 22 16.75M7 8.5h10L12 18 7 8.5ZM2 16.75 12 18l10-1.25M12 18v4.5" stroke="currentColor" stroke-width="1.1"/><text x="12" y="14.6" text-anchor="middle" fill="currentColor" font-size="6.4" font-weight="800"></text></svg></span><span class="fdc-sync-caption">Sauvegarder</span>';button.onclick=()=>run('save');die=button.querySelector('.fdc-sync-die');txt=button.querySelector('.fdc-sync-caption');
 gear=document.createElement('button');gear.className='small fdc-sync-gear';gear.type='button';gear.textContent='⚙';gear.title='Paramètres de sauvegarde';gear.setAttribute('aria-label',gear.title);gear.onclick=setup;button.after(gear);window.fdcSyncRecover=async()=>{if(busy)return;try{const backup=await safetyLoad();if(!backup){alert('Aucune copie de secours locale pour le moment.');return;}if(!confirm('Récupérer la version locale conservée avant la dernière restauration ? Une copie de la version actuelle sera gardée.'))return;await apply({ls:backup.ls,files:backup.rows},(await capture(null,false)).digest);location.reload();}catch(e){alert(e.message);}};window.fdcSyncResolve=kind=>{if(kind!=='local'&&kind!=='remote')return;if(!confirm(kind==='local'?'Confirmer la sauvegarde de cet appareil comme version principale ?':'Confirmer la récupération GitHub ? Une copie de secours de cet appareil sera conservée.'))return;closeDialog();run(kind==='local'?'force-local':'force-remote');};
 status=document.createElement('span');status.className='fdc-sync-sr';status.setAttribute('role','status');status.setAttribute('aria-live','polite');button.after(status);
 function makeIndicator(id){const n=document.createElement('button');n.type='button';n.className='fdc-sync-indicator';n.setAttribute('aria-expanded','false');n.setAttribute('aria-controls',id);n.append('État ',Object.assign(document.createElement('i'),{className:'fdc-sync-led'}),Object.assign(document.createElement('span'),{className:'fdc-sync-progress',textContent:'Synchronisation…'}));const tip=document.createElement('div');tip.id=id;tip.className='fdc-sync-tip';tip.hidden=true;tip.setAttribute('role','status');tip.append(document.createElement('strong'),document.createElement('p'));n._syncTip=tip;const position=()=>{if(tip.hidden)return;const r=n.getBoundingClientRect(),width=tip.offsetWidth,height=tip.offsetHeight,w=innerWidth,h=innerHeight;tip.style.left=Math.max(8,Math.min(w-width-8,r.right-width))+'px';tip.style.top=Math.max(8,Math.min(h-height-8,r.bottom+6))+'px';};n._syncPosition=position;window.addEventListener('resize',position);window.addEventListener('scroll',position,{passive:true,capture:true});const close=()=>{tip.hidden=true;n.setAttribute('aria-expanded','false');};n.onclick=()=>{if(!tip.hidden){close();return;}tip.hidden=false;n.setAttribute('aria-expanded','true');position();};n.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}});document.addEventListener('pointerdown',e=>{if(!n.contains(e.target)&&!tip.contains(e.target))close();});return n;}
 const nav=document.getElementById('navigationVersion');if(nav){const wrap=document.createElement('span');wrap.className='fdc-sync-version';nav.before(wrap);wrap.append(nav);indicator=makeIndicator('fdcSyncTipHeader');wrap.append(indicator,indicator._syncTip);}
 const card=document.querySelector('#fdcCampaignStart .fdc-campaign-card');if(card){const box=document.createElement('div');box.className='fdc-sync-home';homeIndicator=makeIndicator('fdcSyncTipHome');box.append(homeIndicator,homeIndicator._syncTip);card.querySelector('h1')?.after(box);queuePanel=document.createElement('div');queuePanel.id='fdcSyncQueuePanel';queuePanel.hidden=true;queuePanel.setAttribute('role','status');box.after(queuePanel);}
 window.fdcSyncRequestCampaign=requestCampaign;
 observeLocalChanges();show(loadConfig()?.token?'unknown':'unconfigured',loadConfig()?.token?'En attente de vérification.':'Synchronisation non configurée.');
 let style=document.createElement('style');style.textContent='.fdc-sync-die{display:inline-grid;place-items:center;width:23px;height:23px;margin-right:4px;color:inherit;vertical-align:middle}.fdc-sync-die.rolling{animation:fdc-sync-roll .66s cubic-bezier(.36,.1,.62,.9) infinite}.fdc-sync-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.fdc-sync-gear{padding-inline:7px}#headerTransferButton[data-sync=busy]{opacity:1}#headerTransferButton[data-sync=busy] .fdc-sync-die{color:#e7c56e}.fdc-sync-caption{vertical-align:middle}#headerTransferButton[data-sync=ok] .fdc-sync-die{color:#8fdb9f;animation:fdc-sync-land .4s ease-out}#headerTransferButton[data-sync=error] .fdc-sync-die{color:#ff9292}@keyframes fdc-sync-land{0%{transform:translateY(-5px) rotate(-20deg)}50%{transform:translateY(1px) rotate(5deg)}100%{transform:translateY(0) rotate(0)}}@keyframes fdc-sync-roll{0%{transform:rotate(0) scale(.93)}50%{transform:rotate(180deg) scale(1.08)}100%{transform:rotate(360deg) scale(.93)}}@media(prefers-reduced-motion:reduce){.fdc-sync-die.rolling{animation-duration:1.6s}}';style.textContent+=' .fdc-sync-version{display:inline-flex;flex-direction:column;align-items:flex-end;justify-content:center;line-height:1.15;gap:3px;white-space:nowrap}.fdc-sync-indicator{font-size:10px;font-weight:650;color:#aab1bb;white-space:nowrap}.fdc-sync-indicator[data-state=ok]{color:#8fdb9f}.fdc-sync-indicator[data-state=busy],.fdc-sync-indicator[data-state=recovering],.fdc-sync-indicator[data-state=dirty],.fdc-sync-indicator[data-state=deferred],.fdc-sync-indicator[data-state=initial]{color:#e7c56e}.fdc-sync-indicator[data-state=conflict],.fdc-sync-indicator[data-state=error]{color:#ff9292}.fdc-sync-home{display:grid;grid-template-columns:1fr auto;gap:5px 10px;margin-top:18px;border-top:1px solid #554b4e;padding-top:12px;align-items:center}.fdc-sync-home .fdc-sync-indicator{font-size:12px}.fdc-sync-home small{grid-column:1;min-width:0;font-size:11px;line-height:1.4;color:#aab1bb}.fdc-sync-home-check{grid-column:2;grid-row:1/3;min-height:32px!important;width:auto!important;font-size:12px!important;background:transparent!important;border:0!important;text-decoration:underline;color:#d4c2b9!important;padding:4px 6px!important}.fdc-sync-home-check:disabled{opacity:.5}.fdc-sync-version #navigationVersion{margin:0}.fdc-sync-indicator{display:inline-flex;align-items:center;gap:4px;color:#aab1bb!important}.fdc-sync-led{display:inline-block;width:8px;height:8px;border-radius:50%;background:#e7a950;box-shadow:0 0 0 1px #ffffff18}.fdc-sync-indicator[data-state=ok] .fdc-sync-led{background:#75cb86}.fdc-sync-indicator[data-state=conflict] .fdc-sync-led,.fdc-sync-indicator[data-state=error] .fdc-sync-led,.fdc-sync-indicator[data-state=offline] .fdc-sync-led{background:#f58181}.fdc-sync-indicator[data-state=unconfigured] .fdc-sync-led{background:#f58181}.fdc-sync-progress{display:none;color:#e7c56e;font-size:10px;font-weight:600}.fdc-sync-indicator[data-state=busy] .fdc-sync-progress,.fdc-sync-indicator[data-state=recovering] .fdc-sync-progress{display:inline}.fdc-sync-indicator[data-state=busy] .fdc-sync-led,.fdc-sync-indicator[data-state=recovering] .fdc-sync-led{animation:fdc-sync-led-pulse 1.1s ease-in-out infinite}@keyframes fdc-sync-led-pulse{0%,100%{opacity:1;box-shadow:0 0 0 1px #e7a95055}50%{opacity:.35;box-shadow:0 0 0 4px #e7a95022}}@media(prefers-reduced-motion:reduce){.fdc-sync-indicator[data-state=busy] .fdc-sync-led,.fdc-sync-indicator[data-state=recovering] .fdc-sync-led{animation:none}}.fdc-sync-home{display:flex;justify-content:center;margin-top:12px;padding-top:6px;border:0}.fdc-sync-version,.fdc-sync-home{position:relative}.fdc-sync-indicator{cursor:pointer!important;background:none!important;border:0!important;padding:0!important;height:auto!important;min-height:16px!important;width:auto!important;box-shadow:none!important;line-height:1.15!important;font-size:10px!important}.fdc-sync-indicator:focus-visible{outline:2px solid #e7c56e;outline-offset:3px}.fdc-sync-tip{position:fixed;top:0;left:0;right:auto;width:min(280px,80vw);padding:11px 12px;border:1px solid #52616e;background:#202731;color:#e9edf4;border-radius:9px;z-index:60;white-space:normal;text-align:left;box-shadow:0 6px 25px #0008;font-size:12px;line-height:1.45;overflow-wrap:anywhere}.fdc-sync-tip[hidden]{display:none!important}.fdc-sync-tip strong{font-size:13px;font-weight:700}.fdc-sync-tip p{margin:5px 0 0;color:#b9c3cf}.fdc-sync-home .fdc-sync-tip{right:auto}.fdc-sync-home{margin:0 0 12px;padding:0}.fdc-sync-version .fdc-sync-indicator[data-state=busy],.fdc-sync-version .fdc-sync-indicator[data-state=recovering]{display:grid;grid-template-columns:auto auto;justify-content:end;gap:2px 4px}.fdc-sync-version .fdc-sync-progress{grid-column:1/-1;text-align:right;font-size:10px}.fdc-sync-home .fdc-sync-progress{font-size:11px}#headerTransferButton[data-sync=busy] .fdc-sync-caption,#headerTransferButton[data-sync=recovering] .fdc-sync-caption{font-size:10px}#fdcSyncQueuePanel{border:1px solid #705f49;background:#2c2522;border-radius:10px;padding:12px;margin:0 0 12px;color:#e9edf4;line-height:1.45}#fdcSyncQueuePanel[hidden]{display:none!important}#fdcSyncQueuePanel p{margin:5px 0 10px;font-size:13px;color:#d4c7b9}.fdc-sync-queue-actions{display:flex;flex-wrap:wrap;gap:5px}.fdc-sync-queue-actions button{width:auto!important;min-height:32px!important;padding:5px 8px!important;font-size:12px!important}body:has(#fdcSyncQueuePanel:not([hidden])) #overlay.show{z-index:65!important}';document.head.append(style);
 // At startup wait until the existing application has initialized its storage.
 window.addEventListener('load',()=>{if(sessionStorage.getItem('fdc-sync-restored-v1')==='1'){sessionStorage.removeItem('fdc-sync-restored-v1');finish('Version GitHub récupérée');}if(!getQueue()&&sessionStorage.getItem(RETURN_MENU)==='list'){sessionStorage.removeItem(RETURN_MENU);window.fdcShowCampaignStart('list');}run('startup');},{once:true});
 window.addEventListener('pageshow',e=>{if(e.persisted)run('startup');});
 window.addEventListener('fdc-campaign-home',()=>{if(getQueue())setQueue(null);run('startup');});
 window.addEventListener('fdc-campaign-menu-view',e=>{if(!['home','list'].includes(e.detail)&&getQueue())setQueue(null);if(e.detail==='list'&&!busy&&modeNow!=='ok')run('startup');});
 // Check for new versions only in the idle campaign menu; no repeated conflict/first-time prompts.
 setInterval(()=>{if(!busy&&navigator.onLine&&document.visibilityState==='visible'&&startupSafe()&&loadConfig()?.token&&!['conflict','initial','first'].includes(modeNow))run('startup');},30000);
 window.addEventListener('fdc-campaign-entered',()=>{if(skipEnteredRead){skipEnteredRead=false;return;}if(!busy&&modeNow!=='ok')run('read');});
 window.addEventListener('offline',()=>{if(busy&&activeAbort)activeAbort.abort();else if(!busy)show('offline','Hors ligne : les données restent sur cet appareil.');});window.addEventListener('online',()=>run(startupSafe()?'startup':'read'));
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!document.querySelector('#overlay.show')&&!document.querySelector('dialog[open]'))run(startupSafe()?'startup':'read');});
}
if(typeof module!=='undefined'&&module.exports)module.exports={eligible,cleanKeys,logicalState,pack,unpack,manifestCheck,decision,syncDecision,canonicalLinks,API,hash,REPO,STATE,LINKS,diagnoseState,cosmeticFingerprint,classifyCosmetic};
else install();
})();
