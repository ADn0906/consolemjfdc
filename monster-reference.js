/* Global reference from the user's DD5-Monstres.pdf. */
let fdcMonsterCatalogPromise=null;
function fdcLoadMonsterCatalog(){
 if(!fdcMonsterCatalogPromise){
  const files=window.FDC_MONSTER_REFERENCE_FILES||['assets/monsters-fr.json','assets/monsters-multivers-fr.json'];
  fdcMonsterCatalogPromise=Promise.allSettled(files.map(async file=>{
   const response=await fetch(file);
   if(!response.ok)throw Error('Bestiaire indisponible');
   const data=await response.json();
   if(data.format!=='fdc-monster-reference'||!Array.isArray(data.monsters))throw Error('Bestiaire invalide');
   return data.monsters;
  })).then(results=>{const failed=results.filter(r=>r.status==='rejected').length;const monsters=results.filter(r=>r.status==='fulfilled').flatMap(r=>r.value);if(failed)fdcMonsterCatalogPromise=null;return {monsters,unavailable:failed};}).catch(error=>{fdcMonsterCatalogPromise=null;throw error;});
 }
 return fdcMonsterCatalogPromise;
}
function fdcMonsterKey(name){return fdcSpellNormalize(name).replace(/^zombie$/,'zombi').replace(/\beclispante\b/g,'eclipsante');}
function fdcCatalogProfiles(reference,local){
 const list=[],byName=new Map(),ids=new Set();
 const signature=p=>JSON.stringify([p.ca,p.hp,p.hpFormula||'',p.description||'',p.abilities||'',p.sourceImage||'',p.photo||'',p.force??null,p.adresse??null,p.esprit??null]);
 for(const p of [...reference,...local]){
  if(!p||!p.name||!p.id)continue;
  const key=fdcMonsterKey(p.name),existing=byName.get(key)||[];
  if(existing.some(e=>signature(e)===signature(p)))continue;
  let copy=p;
  if(existing.length||ids.has(p.id)){
   const n=existing.length+1, label=p.name+' (profil local'+(n>2?' '+(n-1):'')+')';
   let id='fdc-local:'+p.id;while(ids.has(id))id+=':local';
   copy={...p,id,name:label,catalogOriginalName:p.name};
  }
  list.push(copy);ids.add(copy.id);existing.push(p);byName.set(key,existing);
 }
 return list.sort((a,b)=>a.name.localeCompare(b.name,'fr'));
}
function fdcMergeMonsterProfiles(library,bestiary,profiles){
 // Only replace recognized demo text; campaign-specific rules and running HP stay intact.
 const placeholder=t=>/^CRÉATURE PERSONNALISÉE|^Attaques, pouvoirs et règles : consulter/.test(t.abilities||'')||!t.abilities;
 for(const p of profiles){
  const incompleteDragon=t=>p.id==='multi-dragon-d-amethyste-jeune'&&
   !p.abilities.includes('non OGL')&&/Le bloc de stat complet de cette créature n['’]est pas disponible \(non OGL\)\.?\s*$/.test(t.abilities||'');
  let entry=library.find(t=>t.id===p.id||fdcMonsterKey(t.name)===fdcMonsterKey(p.name));
  if(!entry)library.push({...p});
  else if(incompleteDragon(entry)||placeholder(entry)||(entry.id==='lib-b1'&&entry.abilities.includes('profil classique D&D 5e'))){Object.assign(entry,p,{id:entry.id});}
  for(const t of bestiary){if(fdcMonsterKey(t.name)!==fdcMonsterKey(p.name))continue;
   if(incompleteDragon(t)||placeholder(t)||(t.id==='b1'&&t.abilities.includes('profil classique D&D 5e')))Object.assign(t,p,{id:t.id});
  }
 }
}
async function fdcEnableMonsterCatalog(frame){
 if(!frame||fdcIsHomebrew())return;
 const install=frame.fdcInstallGlobalMonsters;
 if(typeof install!=='function')return;
 try{const data=await fdcLoadMonsterCatalog();if(fdcIsHomebrew()||frame!==document.getElementById('combatFrame')?.contentWindow||frame.fdcInstallGlobalMonsters!==install)return null;install(data.monsters);return data;}catch(e){console.warn('Bestiaire global indisponible',e.message);return null;}
}
function fdcMonsterControlsMarkup(){return `<section id="monsterReference" class="spell-reference" hidden aria-label="Bestiaire global"><div class="spell-toolbar"><div><label for="monsterSelect">Monstres</label><select id="monsterSelect" disabled><option>Chargement…</option></select></div><div><label for="monsterSearch">Rechercher un monstre ou une capacité</label><input id="monsterSearch" type="search" placeholder="Ex. gobelin, dragon, poison…" disabled></div></div><p id="monsterCount" class="muted" role="status"></p><article id="monsterRules" class="spell-rules" aria-label="Fiche du monstre"></article><div class="actions"><button id="monsterImport" class="blue" disabled>Ajouter au bestiaire de la campagne</button><span id="monsterImportStatus" role="status"></span></div><p class="spell-source muted">PDF fournis · AideDD · <a href="assets/monsters-source-notice.txt" target="_blank" rel="noopener">Source et mentions</a></p></section>`;}
function fdcSelectInfoTab(tab){const info=document.getElementById('combatInfoDialog');for(const name of ['spell','monster']){info.querySelector('#'+name+'Reference').hidden=name!==tab;info.querySelector('[data-info-tab="'+name+'"]').setAttribute('aria-selected',String(name===tab));}if(tab==='monster')fdcInitMonsterReference(info);}
async function fdcInitMonsterReference(info){
 if(fdcIsHomebrew())return;
 const select=info.querySelector('#monsterSelect'),search=info.querySelector('#monsterSearch'),count=info.querySelector('#monsterCount'),rules=info.querySelector('#monsterRules'),add=info.querySelector('#monsterImport'),status=info.querySelector('#monsterImportStatus');
 if(info.dataset.monsterLoading)return;info.dataset.monsterLoading='1';
 try{
  const frame=document.getElementById('combatFrame').contentWindow;const data=await fdcLoadMonsterCatalog();if(fdcIsHomebrew()||frame!==document.getElementById('combatFrame').contentWindow)return;if(frame.fdcInstallGlobalMonsters)frame.fdcInstallGlobalMonsters(data.monsters);
  const all=frame.fdcGlobalMonsterSnapshot?frame.fdcGlobalMonsterSnapshot():data.monsters;
  const monsters=fdcCatalogProfiles(data.monsters,all);
  const index=new Map(monsters.map(t=>[t.id,fdcMonsterKey(t.name+' '+t.description+' '+t.abilities)]));
  function refresh(){const p=monsters.find(t=>t.id===select.value),w=document.getElementById('combatFrame').contentWindow;add.textContent='Ajouter au bestiaire de « '+state.campaign+' »';const exists=p&&w.fdcHasMonster?.(p);add.disabled=!p||!!exists||!w.fdcAddGlobalMonster;status.textContent=exists?'Déjà dans cette campagne':p&&/non OGL/.test(p.abilities||'')?'Fiche abrégée : vérifier les capacités dans le livre source.':'';}
  function show(){const p=monsters.find(t=>t.id===select.value);rules.replaceChildren();if(!p){rules.textContent='Choisis un monstre dans la liste.';refresh();return;}
   const heading=document.createElement('h4');heading.textContent=p.name;const sub=document.createElement('p');sub.textContent=p.description+' · CA '+p.ca+' · '+(p.hpFormula?'PV selon l’invocateur':p.hp+' PV');rules.append(heading,sub);
   const stats=document.createElement('table');stats.className='spell-data-table';stats.setAttribute('aria-label','Caractéristiques');const names=['FOR','DEX','CON','INT','SAG','CHA'];const values={};for(const m of (p.abilities||'').matchAll(/\b(FOR|DEX|CON|INT|SAG|CHA)\s+(\d+)\s*(?:\(([+−-]?\d+)\))?/g)){if(!values[m[1]])values[m[1]]={score:Number(m[2]),mod:m[3]===undefined?Math.floor((Number(m[2])-10)/2):Number(m[3].replace('−','-'))};if(Object.keys(values).length===6)break;}
   stats.innerHTML='<thead><tr>'+names.map(n=>'<th scope="col">'+n+'</th>').join('')+'</tr></thead><tbody><tr>'+names.map(n=>'<td>'+(values[n]?values[n].score+' ('+(values[n].mod>=0?'+':'')+values[n].mod+')':'—')+'</td>').join('')+'</tr></tbody>';rules.append(stats);
   const text=(p.abilities||'').replace(/^(?:(?:FOR|DEX|CON|INT|SAG|CHA)\s+\d+(?:\s*\([+−-]?\d+\))?[,;]?\s*)+\.\s*/,'');for(const para of text.split(/\n+/)){if(!para.trim())continue;const el=document.createElement('p');el.innerHTML=fdcSpellLinkMarkup(para);rules.append(el);}
   if(p.sourcePages){const source=document.createElement('p');source.className='muted';source.textContent='Source : '+(p.sourceTitle||'DD5-Monstres.pdf')+' · '+(p.sourcePages.length===1?'page ':'pages ')+p.sourcePages.join(', ');rules.append(source);}rules.scrollTop=0;refresh();
  }
  function filter(){const q=fdcMonsterKey(search.value),words=q.split(' ').filter(Boolean),previous=select.value;const matches=monsters.filter(p=>words.every(w=>index.get(p.id).includes(w)));if(q)matches.sort((a,b)=>Number(fdcMonsterKey(b.name)===q)-Number(fdcMonsterKey(a.name)===q));select.replaceChildren(new Option(matches.length?'Choisir un monstre…':'Aucun résultat',''));for(const p of matches)select.append(new Option(p.name,p.id));select.value=q?(matches[0]?.id||''):(matches.some(p=>p.id===previous)?previous:'');count.textContent=matches.length+' créatures sur '+monsters.length+' · dont '+data.monsters.length+' fiches des PDF'+(data.unavailable?' · Catalogue partiel (hors ligne)':'');show();}
  search.oninput=filter;select.onchange=show;add.onclick=()=>{const p=monsters.find(t=>t.id===select.value),w=document.getElementById('combatFrame').contentWindow;if(fdcIsHomebrew()||!p||!w.fdcAddGlobalMonster)return;const added=w.fdcAddGlobalMonster(p);refresh();if(added)status.textContent=p.name+' ajouté à '+state.campaign;else if(p.hpFormula&&!w.fdcHasMonster?.(p))status.textContent='Import annulé : PV à renseigner.';};select.disabled=false;search.disabled=false;info.fdcMonsterRefresh=refresh;filter();
 }catch(e){count.textContent='Impossible de charger le bestiaire. Ouvre la console en ligne puis réessaie.';const retry=document.createElement('button');retry.textContent='Réessayer';retry.onclick=()=>fdcInitMonsterReference(info);rules.replaceChildren(retry);}finally{delete info.dataset.monsterLoading;}
}
fdcEnableMonsterCatalog(document.getElementById('combatFrame')?.contentWindow);

