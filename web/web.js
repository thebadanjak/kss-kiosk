/* KSS · javni web jelovnik s narudžbom za preuzimanje.
 * Radi bez prijave: čita meni preko web_menu() i šalje narudžbu preko web_place_order().
 * Cijene, vrijeme preuzimanja i dostupnost još jednom provjerava baza.
 * Bez Supabase podataka u config.js radi u demo načinu (sve u ovom pregledniku). */
(function(){
'use strict';
const CFG=window.KSS_CONFIG||{};
const RID=(CFG.restaurantId||'').trim();
const CLOUD=!!(CFG.supabaseUrl&&CFG.supabaseAnonKey&&RID&&window.supabase&&window.supabase.createClient);
const sb=CLOUD?window.supabase.createClient(CFG.supabaseUrl,CFG.supabaseAnonKey,{auth:{persistSession:false,autoRefreshToken:false}}):null;
const TZ='Europe/Zagreb';

/* ---------- helpers ---------- */
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const eur=n=>(+n||0).toFixed(2).replace('.',',')+' €';
function lsGet(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d;}catch(e){return d;}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
function uuid(){return (crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2));}
function toast(t,bad){const el=$('#toast');el.textContent=t;el.className='toast'+(bad?' bad':'');el.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>el.hidden=true,bad?4200:1800);}
function normPhone(p){
  let d=String(p||'').replace(/[^0-9+]/g,'');
  if(d.startsWith('+'))d='+'+d.slice(1).replace(/\D/g,'');
  else if(d.startsWith('00'))d='+'+d.slice(2);
  else if(d.startsWith('385'))d='+'+d;
  else if(d.startsWith('0'))d='+385'+d.slice(1);
  else d='+385'+d;
  return d.length>=10&&d.length<=16?d:null;
}
function prettyPhone(p){const n=normPhone(p);if(!n)return p;if(n.startsWith('+385')){const r=n.slice(4);return '0'+r.slice(0,2)+' '+r.slice(2,5)+' '+r.slice(5);}return n;}

/* ---------- vrijeme u Zagrebu ---------- */
const fmtParts=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'short',hourCycle:'h23'});
const DOW={Mon:1,Tue:2,Wed:3,Thu:4,Fri:5,Sat:6,Sun:7};
function zp(ms){const o={};fmtParts.formatToParts(new Date(ms)).forEach(p=>o[p.type]=p.value);return {y:+o.year,m:+o.month,d:+o.day,h:+o.hour,mi:+o.minute,dow:DOW[o.weekday]};}
function zUtc(y,m,d,h,mi){let g=Date.UTC(y,m-1,d,h,mi);for(let i=0;i<2;i++){const p=zp(g);g=Date.UTC(y,m-1,d,h,mi)-(Date.UTC(p.y,p.m-1,p.d,p.h,p.mi)-g);}return g;}
const hm=t=>{const [h,m]=String(t||'').split(':').map(Number);return (h||0)*60+(m||0);};
const pad=n=>String(n).padStart(2,'0');
const DAYN=['','ponedjeljak','utorak','srijeda','četvrtak','petak','subota','nedjelja'];
let OFFSET=0;                       // razlika sata servera i uređaja
const now=()=>Date.now()+OFFSET;

/* ---------- stanje ---------- */
let M=null, WEB={}, cart=lsGet('kss-web-cart',[]), me=lsGet('kss-web-me',{}), pending=null;
const grp=id=>M.groups.find(g=>g.id===id);
const item=id=>M.items.find(i=>i.id===id);
const inCat=(i,c)=>i.cat===c||(i.cats2||[]).includes(c);
const itemGroups=it=>M.groups.filter(g=>(it.groups||[]).includes(g.id));
const canOrder=()=>!!WEB.enabled;

async function loadMenu(){
  if(CLOUD){
    const {data,error}=await sb.rpc('web_menu',{p_restaurant:RID});
    if(error||!data)throw new Error(error?error.message:'Jelovnik nije pronađen');
    if(data.now)OFFSET=Date.parse(data.now)-Date.now();
    return data;
  }
  // demo: isti meni kao kiosk na ovom pregledniku, inače primjer iz tablice jela
  let c=lsGet('kss-kiosk-config-v2',null);
  if(!c||!Array.isArray(c.items)){try{c=await (await fetch('data/kss-jela.json')).json();c.items.forEach(i=>i.hidden=false);c.settings={};}catch(e){c={cats:[],groups:[],items:[],settings:{}};}}
  return {restaurant:'KSS Street Food (demo)',settings:Object.assign({},c.settings,{web:Object.assign({enabled:true,open:'10:00',close:'21:00',days:[1,2,3,4,5,6,7],lead:15},(c.settings||{}).web)}),cats:c.cats,groups:c.groups,items:c.items.filter(i=>!i.hidden)};
}

/* ---------- radno vrijeme i termini preuzimanja ---------- */
function hours(){return {open:hm(WEB.open||'10:00'),close:hm(WEB.close||'21:00'),days:WEB.days||[1,2,3,4,5,6,7],lead:Math.max(15,+WEB.lead||15)};}
function openNow(){const H=hours(),p=zp(now()),t=p.h*60+p.mi;return H.days.includes(p.dow)&&t>=H.open&&t<H.close;}
function slots(){
  const H=hours(), out=[], earliest=now()+H.lead*60000;
  for(let k=0;k<3&&out.length<80;k++){
    const base=zp(now()+k*864e5); if(!H.days.includes(base.dow))continue;
    const label=k===0?'Danas':k===1?'Sutra':DAYN[base.dow][0].toUpperCase()+DAYN[base.dow].slice(1);
    let first=true;
    for(let t=H.open;t<=H.close;t+=5){
      const ms=zUtc(base.y,base.m,base.d,Math.floor(t/60),t%60);
      if(ms<earliest)continue;
      const isFirst=out.length===0;
      if(!isFirst&&!first&&t%15!==0)continue;     // prvi termin što prije, dalje svakih 15 min
      out.push({ms,label:`${label} ${pad(Math.floor(t/60))}:${pad(t%60)}`+(isFirst?' (što prije)':'')});
      first=false;
    }
    if(out.length)break;   // nudimo samo prvi dan u kojem ima termina
  }
  return out;
}
function whenText(ms){const p=zp(ms),t=zp(now());const same=p.y===t.y&&p.m===t.m&&p.d===t.d;const tm=zp(now()+864e5);const tom=p.y===tm.y&&p.m===tm.m&&p.d===tm.d;
  return `${same?'danas':tom?'sutra':DAYN[p.dow]} u ${pad(p.h)}:${pad(p.mi)}`;}

/* ---------- prikaz ---------- */
function renderTop(){
  const H=hours(), on=openNow();
  let next='';
  if(!on){for(let k=0;k<8;k++){const p=zp(now()+k*864e5),t=zp(now());const cur=t.h*60+t.mi;if(H.days.includes(p.dow)&&(k>0||cur<H.open)){next=`otvaramo ${k===0?'danas':k===1?'sutra':DAYN[p.dow]} u ${WEB.open||'10:00'}`;break;}}}
  $('#topInfo').innerHTML=`<div><span class="dot ${on?'on':''}"></span><b>${on?'Otvoreno':'Zatvoreno'}</b></div><div>${on?`danas ${esc(WEB.open||'10:00')}–${esc(WEB.close||'21:00')}`:esc(next)}</div>`;
  const b=$('#banner');
  if(!canOrder()){b.hidden=false;b.innerHTML='<b>Narudžbe preko weba trenutno nisu dostupne.</b> Jelovnik možete pregledati, a naručiti u lokalu.';}
  else if(!on){b.hidden=false;b.innerHTML=`<b>Sada ne radimo.</b> Možete naručiti unaprijed, a prvi termin preuzimanja je ${esc((slots()[0]||{label:'uskoro'}).label.toLowerCase())}.`;}
  else if(M.settings.promo){b.hidden=false;b.textContent=M.settings.promo;}
  else b.hidden=true;
}
function cats(){return M.cats.filter(c=>M.items.some(i=>inCat(i,c.id)));}
function phHtml(i,cls){return `<div class="${cls}">${esc(i.e||'🍽️')}${i.img?`<img src="${esc(i.img)}" alt="" loading="lazy" onerror="this.remove()">`:''}</div>`;}
function renderMenu(){
  const cs=cats();
  $('#catsIn').innerHTML=cs.map((c,k)=>`<button class="cat ${k===0?'on':''}" data-c="${esc(c.id)}">${esc(c.name)}</button>`).join('');
  $('#menu').innerHTML=cs.map(c=>`<section class="sec" id="c-${esc(c.id)}" data-c="${esc(c.id)}"><h2>${esc(c.name)}</h2>${c.sub?`<p class="sub">${esc(c.sub)}</p>`:''}
    <div class="list">${M.items.filter(i=>inCat(i,c.id)).map(i=>`<button class="item ${i.on===false?'off':''}" data-i="${esc(i.id)}">
      ${phHtml(i,'ph')}<div class="info">${i.on===false?'<span class="badge grey">Trenutno nema</span>':i.badge?`<span class="badge">${esc(i.badge)}</span>`:''}
      <span class="nm">${esc(i.name)}</span>${i.desc?`<span class="ds">${esc(i.desc)}</span>`:''}
      <span class="row"><span class="pr money">${eur(i.price)}</span>${canOrder()&&i.on!==false?'<span class="plus" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg></span>':''}</span></div></button>`).join('')}</div></section>`).join('')||'<p class="muted loading">Jelovnik je trenutno prazan.</p>';
  $('#catsIn').querySelectorAll('.cat').forEach(b=>b.onclick=()=>{document.getElementById('c-'+b.dataset.c).scrollIntoView({behavior:'smooth'});});
  $('#menu').querySelectorAll('.item').forEach(b=>b.onclick=()=>openItem(b.dataset.i));
  // aktivna kategorija dok se lista pomiče
  if('IntersectionObserver' in window){
    const io=new IntersectionObserver(es=>{es.forEach(e=>{if(e.isIntersecting){const id=e.target.dataset.c;$('#catsIn').querySelectorAll('.cat').forEach(b=>{const on=b.dataset.c===id;b.classList.toggle('on',on);if(on){const w=$('#catsIn'),x=b.offsetLeft-(w.clientWidth-b.offsetWidth)/2;if(Math.abs(w.scrollLeft-x)>4)w.scrollTo({left:Math.max(0,x),behavior:'smooth'});}});}});},{rootMargin:'-160px 0px -60% 0px'});
    document.querySelectorAll('.sec').forEach(s=>io.observe(s));
  }
  const W=WEB;
  $('#foot').innerHTML=`<b>${esc(M.restaurant||'KSS Street Food')}</b>${W.address?`<span>${esc(W.address)}</span>`:''}${W.phone?`<span>Telefon: <a href="tel:${esc(normPhone(W.phone)||W.phone)}">${esc(W.phone)}</a></span>`:''}
    <span>Preuzimanje u lokalu. Plaćanje pri preuzimanju, gotovinom ili karticom.</span><span>Cijene su s PDV-om. Fotografije su simbolične.</span>`;
}

/* ---------- košarica ---------- */
const total=()=>cart.reduce((a,l)=>a+l.unit*l.qty,0);
function saveCart(){lsSet('kss-web-cart',cart);paintBar();}
function paintBar(){const n=cart.reduce((a,l)=>a+l.qty,0);$('#cartbar').hidden=!n||!canOrder();$('#cbCount').textContent=n;$('#cbTotal').textContent=eur(total());}
function validateCart(){ // nakon promjene menija: makni što više ne postoji i preračunaj cijene
  cart=cart.filter(l=>{const it=item(l.id);if(!it||it.on===false)return false;
    const gs=itemGroups(it);let u=+it.price;const tx=[];
    for(const g of gs)for(const k of (l.sel&&l.sel[g.id])||[]){const o=g.opts[k];if(!o)return false;u+=+o.p||0;tx.push(o.n);}
    l.unit=Math.round(u*100)/100;l.text=tx.join(' · ');l.name=it.name;return true;});
  saveCart();
}

/* ---------- donji list ---------- */
function openSheet(html){$('#toast').hidden=true;$('#sheetBody').innerHTML=html;$('#sheet').hidden=false;document.body.classList.add('locked');const f=$('#sheetBody').querySelector('.x');f&&f.focus();}
function closeSheet(){$('#sheet').hidden=true;document.body.classList.remove('locked');}
document.addEventListener('click',e=>{if(e.target.closest('[data-close]'))closeSheet();});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#sheet').hidden)closeSheet();});

function openItem(id){
  const it=item(id); if(!it)return; const gs=itemGroups(it), sel={}; let qty=1;
  gs.forEach(g=>sel[g.id]=g.req&&g.opts.length?[0]:[]);
  const can=canOrder()&&it.on!==false;
  openSheet(`<div class="sh-head"><div style="flex:1"><h3 id="sheetTitle">${esc(it.name)}</h3>${it.desc?`<p>${esc(it.desc)}</p>`:''}</div><button class="x" data-close aria-label="Zatvori">✕</button></div>
    <div class="sh-body">${it.img?phHtml(it,'hero-ph'):''}
    ${can?gs.map(g=>`<div class="og" data-g="${esc(g.id)}"><h4>${esc(g.name)}${g.hint?`<small>${esc(g.hint)}</small>`:''}</h4><div class="opts">${g.opts.map((o,k)=>`<button class="opt" data-k="${k}"><span>${esc(o.n)}</span><small>${+o.p?'+'+eur(o.p):''}</small></button>`).join('')}</div></div>`).join(''):''}
    ${it.on===false?'<p class="muted">Ovaj artikl trenutno nije dostupan.</p>':''}</div>
    ${can?`<div class="sh-foot"><div class="qty"><button data-q="-1" aria-label="Manje">−</button><b id="sq">1</b><button data-q="1" aria-label="Više">+</button></div><button class="btn grow" id="addBtn"><span>Dodaj</span><span class="money" id="sp"></span></button></div>`:''}`);
  if(!can)return;
  const box=$('#sheetBody');
  const unit=()=>+it.price+gs.reduce((a,g)=>a+sel[g.id].reduce((b,k)=>b+(+g.opts[k].p||0),0),0);
  const paint=()=>{box.querySelectorAll('.og').forEach(og=>og.querySelectorAll('.opt').forEach(o=>o.classList.toggle('on',sel[og.dataset.g].includes(+o.dataset.k))));box.querySelector('#sq').textContent=qty;box.querySelector('#sp').textContent=eur(unit()*qty);};
  box.querySelectorAll('.og').forEach(og=>og.addEventListener('click',e=>{const o=e.target.closest('.opt');if(!o)return;const g=grp(og.dataset.g),k=+o.dataset.k,cur=sel[g.id];
    if(g.type==='single')sel[g.id]=(!g.req&&cur[0]===k)?[]:[k];else sel[g.id]=cur.includes(k)?cur.filter(x=>x!==k):[...cur,k];paint();}));
  box.querySelectorAll('[data-q]').forEach(b=>b.onclick=()=>{qty=Math.max(1,Math.min(20,qty+ +b.dataset.q));paint();});
  box.querySelector('#addBtn').onclick=()=>{
    const text=gs.flatMap(g=>sel[g.id].map(k=>g.opts[k].n)).join(' · ');
    const same=cart.find(l=>l.id===it.id&&JSON.stringify(l.sel)===JSON.stringify(sel));
    if(same)same.qty=Math.min(20,same.qty+qty);else cart.push({id:it.id,name:it.name,sel:JSON.parse(JSON.stringify(sel)),qty,unit:Math.round(unit()*100)/100,text});
    saveCart();closeSheet();toast(`${it.name} je u košarici`);
  };
  paint();
}

function openCart(){
  if(!cart.length){closeSheet();return;}
  openSheet(`<div class="sh-head"><h3 id="sheetTitle">Vaša narudžba</h3><button class="x" data-close aria-label="Zatvori">✕</button></div>
    <div class="sh-body"><div>${cart.map((l,k)=>`<div class="line"><div class="mid"><b>${esc(l.name)}</b>${l.text?`<small>${esc(l.text)}</small>`:''}</div>
      <div class="qty"><button data-k="${k}" data-d="-1" aria-label="Manje">${l.qty===1?'✕':'−'}</button><b>${l.qty}</b><button data-k="${k}" data-d="1" aria-label="Više">+</button></div>
      <span class="lp money">${eur(l.unit*l.qty)}</span></div>`).join('')}</div>
      <div class="sum grand"><span>Ukupno</span><span class="money">${eur(total())}</span></div>
      <p class="hint">Plaćanje pri preuzimanju u lokalu, gotovinom ili karticom.</p></div>
    <div class="sh-foot"><button class="btn ghost" data-close>Dodaj još</button><button class="btn grow" id="toCheckout"><span>Nastavi</span><span>→</span></button></div>`);
  $('#sheetBody').querySelectorAll('[data-d]').forEach(b=>b.onclick=()=>{const l=cart[+b.dataset.k];l.qty+=+b.dataset.d;if(l.qty<1)cart.splice(+b.dataset.k,1);saveCart();openCart();});
  $('#toCheckout').onclick=openCheckout;
}
$('#cartbar').onclick=openCart;

function openCheckout(){
  const sl=slots();
  if(!sl.length){toast('Trenutno nema slobodnih termina za preuzimanje.',true);return;}
  const known=!!(me.phone&&normPhone(me.phone));
  openSheet(`<div class="sh-head"><div style="flex:1"><h3 id="sheetTitle">Podaci za preuzimanje</h3><p>Nazvat ćemo vas radi potvrde narudžbe.</p></div><button class="x" data-close aria-label="Zatvori">✕</button></div>
    <form class="sh-body" id="coForm" novalidate>
      ${known?`<div class="welcome"><span>Dobro došli natrag${me.name?', <b>'+esc(me.name.split(' ')[0])+'</b>':''}!</span><button type="button" id="notMe">Nisam ja</button></div>`:''}
      <label class="f"><span>Broj mobitela</span><input class="inp" id="coPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="091 234 5678" value="${esc(known?prettyPhone(me.phone):'')}" required>
        <small class="hint">Na ovaj broj zovemo radi potvrde. Po njemu vas prepoznajemo kad ponovno naručite.</small></label>
      <label class="f"><span>Ime i prezime <i>(nije obavezno)</i></span><input class="inp" id="coName" autocomplete="name" maxlength="80" value="${esc(me.name||'')}"></label>
      <label class="f"><span>Vrijeme preuzimanja</span><select class="inp" id="coTime">${sl.map((s,k)=>`<option value="${s.ms}" ${k===0?'selected':''}>${esc(s.label)}</option>`).join('')}</select>
        <small class="hint">Najranije ${hours().lead} minuta od narudžbe.</small></label>
      <div class="f"><span>Jedete li kod nas?</span><div class="seg" id="coDine"><button type="button" class="on" data-v="Za van">Za van</button><button type="button" data-v="Jedem ovdje">Jedem u lokalu</button></div></div>
      <label class="f"><span>Napomena <i>(nije obavezno)</i></span><textarea class="inp" id="coNote" rows="2" maxlength="300" placeholder="npr. bez luka"></textarea></label>
      <label class="chk"><input type="checkbox" id="coConsent" ${me.consent?'checked':''}><span>Želim primati obavijesti o akcijama i novostima KSS Street Fooda (SMS ili poziv). Privolu možete povući u bilo kojem trenutku.</span></label>
      <p class="legal">Broj telefona i ime koristimo samo za ovu i buduće narudžbe i za kontakt u vezi s njima. Podatke ne dijelimo s trećima. Za brisanje podataka javite nam se u lokalu ili telefonom.</p>
      <p class="err-msg" id="coErr" role="alert" hidden></p>
    </form>
    <div class="sh-foot"><button class="btn ghost" id="backCart">← Natrag</button><button class="btn grow" id="coSend"><span>Naruči</span><span class="money">${eur(total())}</span></button></div>`);
  const nm=$('#notMe'); if(nm)nm.onclick=()=>{me={};lsSet('kss-web-me',me);openCheckout();};
  $('#coDine').querySelectorAll('button').forEach(b=>b.onclick=()=>$('#coDine').querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b)));
  $('#backCart').onclick=openCart;
  $('#coForm').onsubmit=e=>{e.preventDefault();send();};
  $('#coPhone').oninput=()=>{$('#coPhone').classList.remove('err');$('#coErr').hidden=true;};
  $('#coSend').onclick=send;
}

async function send(){
  const err=m=>{const el=$('#coErr');el.textContent=m;el.hidden=false;};
  const phone=normPhone($('#coPhone').value);
  $('#coPhone').classList.toggle('err',!phone);
  if(!phone){err('Upišite ispravan broj mobitela, npr. 091 234 5678.');$('#coPhone').focus();return;}
  const ms=+$('#coTime').value;
  if(!ms||ms<now()+(hours().lead-1)*60000){err('Taj termin je prošao. Odaberite novi.');openCheckout();return;}
  const name=$('#coName').value.trim(), note=$('#coNote').value.trim(), consent=$('#coConsent').checked;
  const dine=($('#coDine .on')||{}).dataset?.v||'Za van';
  const btn=$('#coSend'); btn.disabled=true; $('#coErr').hidden=true;
  pending=pending||uuid();                       // isti id kod ponovnog pokušaja = nema duple narudžbe
  const lines=cart.map(l=>({id:l.id,qty:l.qty,sel:l.sel||{}}));
  let res;
  try{
    if(CLOUD){
      const {data,error}=await sb.rpc('web_place_order',{p_restaurant:RID,p_client_id:pending,p_phone:phone,p_name:name||null,p_pickup:new Date(ms).toISOString(),p_lines:lines,p_note:note||null,p_consent:consent,p_dine:dine});
      if(error)throw new Error(error.message);
      res=data;
    }else res=demoOrder({phone,name,ms,note,consent,dine});
  }catch(e){
    btn.disabled=false;
    const m=String(e.message||'');
    err(/fetch|network|Failed/i.test(m)?'Narudžba nije poslana. Provjerite internetsku vezu i pokušajte ponovno.':m||'Narudžba nije poslana. Pokušajte ponovno.');
    if(/više nije dostupan/i.test(m)){try{M=await loadMenu();WEB=M.settings.web||{};validateCart();}catch(_){}}
    return;
  }
  me={phone,name:name||me.name||'',consent:consent||!!me.consent}; lsSet('kss-web-me',me);
  pending=null; const sum=total(); cart=[]; saveCart();
  openSheet(`<div class="sh-head"><span style="flex:1"></span><button class="x" data-close aria-label="Zatvori">✕</button></div>
    <div class="sh-body done"><div class="ticket"><small>Broj narudžbe</small><div class="num money">${esc(res.number)}</div></div>
      <h3 id="sheetTitle">Hvala, narudžba je zaprimljena!</h3>
      <p class="when">Preuzimanje ${esc(whenText(Date.parse(res.pickup_at)||ms))}</p>
      <p>Uskoro vas zovemo na <b>${esc(prettyPhone(phone))}</b> radi potvrde. Za plaćanje ${eur(res.total??sum)} pri preuzimanju recite broj narudžbe.</p></div>
    <div class="sh-foot"><button class="btn grow" data-close><span>U redu</span><span></span></button></div>`);
}

/* demo: narudžba ide u isti preglednik, gdje je vidi demo blagajna */
function demoOrder(o){
  const d=new Date().toLocaleDateString('sv');let s=lsGet('kss-kiosk-orderno-v1',{d,n:0});if(s.d!==d)s={d,n:0};s={d,n:s.n+1};lsSet('kss-kiosk-orderno-v1',s);
  const list=lsGet('kss-kiosk-orders-v1',[]), no=99+s.n, t=Math.round(total()*100)/100;
  const custs=lsGet('kss-demo-customers',[]);let c=custs.find(x=>x.phone===o.phone);
  if(!c){c={id:uuid(),phone:o.phone,name:o.name||'',orders_count:0,total_spent:0,marketing_consent:false,first_order_at:new Date().toISOString()};custs.push(c);}
  c.orders_count++;c.total_spent=Math.round((c.total_spent+t)*100)/100;c.last_order_at=new Date().toISOString();if(o.name)c.name=o.name;if(o.consent&&!c.marketing_consent){c.marketing_consent=true;c.consent_at=c.last_order_at;}
  lsSet('kss-demo-customers',custs);
  list.unshift({id:pending,no,ts:Date.now(),dine:o.dine,total:t,status:'open',seenAt:null,source:'web',phone:o.phone,name:o.name||'',customerId:c.id,custOrders:c.orders_count,pickupAt:o.ms,note:o.note||'',
    lines:cart.map(l=>({name:l.name,text:l.text,qty:l.qty,unit:l.unit}))});
  lsSet('kss-kiosk-orders-v1',list.slice(0,300));
  return {number:no,total:t,pickup_at:new Date(o.ms).toISOString()};
}

/* ---------- start ---------- */
(async()=>{
  try{M=await loadMenu();}
  catch(e){$('#menu').innerHTML='<p class="muted loading">Jelovnik se trenutno ne može učitati. Pokušajte ponovno za nekoliko minuta.</p>';return;}
  WEB=(M.settings&&M.settings.web)||{};
  validateCart(); renderTop(); renderMenu(); paintBar();
  setInterval(renderTop,60000);
})();
})();
