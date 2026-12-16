import {ER_SYNC_CONFIG} from './er-sync-config.js';
import {fetchERFeed,overlayER} from './er-sync.js';
import {canonicalName} from './names.js';
import {OPD_GROUPS,OPD_LABELS,clinicsForDate,CLINIC_DOCTORS,SMC,SMC_COLUMNS,dutyHoliday,opdHoliday} from './opd.js';
import {OR_DOCTORS,orOwnerSlots} from './or.js';
import {renderOrSchedule,orWeekStart} from './or-ui.js';
import {fetchOpdHolidayOverrides} from './sheets.js';
import {fetchGoogleSheet} from './sheets.js';
import {DEPT_LABELS,DEPT_ORDER as ALL_DEPTS,INTERN_NAMES,DUTY_MAP} from './parser.js';
import {bangkokParts,nextDate,lastSyncLabel,dailyColumns,fullscreenColumns,fullscreenDutyPhase,continuousDutyNames,activeErSlot} from './schedule.js';
import {BIRTHDAY_IMAGE_PATH,birthdaySlideActive} from './birthday.js';
import {loadSnapshot,saveSnapshot,getPreference,setPreference} from './storage.js';
import {makeDemo} from './demo.js';
import {DEFAULT_CONFIG} from './config.js';
const DEPT_ORDER=ALL_DEPTS.filter(d=>d!=='TRANSPORT');
const accents=new Map(Object.entries({'กชนิภา':'#7736a5','เอื้ออังกูร':'#006858','ณภัทร':'#a74408','อักษราภัค':'#214f9b','โชษิตา':'#ab2153',
 'ศุภกาญจน์':'#6a4800','ชลธิชา':'#006680','ธิดารัตน์':'#902635','เล็ก':'#3c6118','อภิชา':'#443099'}));
let clinicGroup='MED';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parts=raw=>String(raw??'').split('/').map(canonicalName).filter(Boolean);
const first=raw=>parts(raw)[0]||'';
const isInternEntry=e=>/^(?:intern(?:\s|$)|1st call)/i.test(e.role||'');
let data=makeDemo(),config=getPreference('connection',DEFAULT_CONFIG),tab='duty',viewedDate=bangkokParts().date,selectedMonth=viewedDate.slice(0,7),auto=true,filterOpen=false;
const rolePrefsKey='consult-in-v55';
let rolePrefs=getPreference(rolePrefsKey,{})||{};
const subDepts=['MED','PED','PSY'];

let selectedDepts=getPreference('departments',DEPT_ORDER),selectedOpds=getPreference('opds-v4',[...OPD_GROUPS,'DENTAL']),monthDept=getPreference('monthDept','ER'),syncing=false;
let opdMode='in',orLayout=getPreference('orLayout','day')==='week'?'week':'day',opdOverrides=getPreference('opdHolidayOverrides',[]),holidaySyncTime=getPreference('opdHolidaySyncTime','');
if(monthDept==='TRANSPORT')monthDept='ER';
let monthMode='dept',personName=canonicalName(getPreference('monthPerson',''));
selectedOpds=[...new Set(selectedOpds.flatMap(g=>g==='SURGICAL'?['SURG','ORTHO','URO','NEURO']:g))];
let erSyncError='',erCheckedAt='';
let index=new Map(),colors=new Map(),interns=new Set(INTERN_NAMES);
function rebuild(){
 data.entries=(data.entries||[]).map(e=>({...e,names:(e.names||[]).map(n=>parts(n).join(' / '))}));
 if(data.fixedWeekdayStaff)data.fixedWeekdayStaff=Object.fromEntries(Object.entries(data.fixedWeekdayStaff).map(([d,n])=>[d,canonicalName(n)]));
 index=new Map();interns=new Set(INTERN_NAMES);
 for(const e of data.entries||[]){const k=`${e.date}|${e.dept}|${e.key}`;if(!index.has(k))index.set(k,[]);index.get(k).push(e);if(isInternEntry(e)||e.doctorRole==='Intern')for(const n of e.names||[])parts(n).forEach(p=>interns.add(p));}
 const names=[...new Set((data.entries||[]).flatMap(e=>(e.names||[]).flatMap(parts)))].concat(CLINIC_DOCTORS,Object.values(SMC).flat(2).map(r=>r[1]),['มนตรี','อักษราภัค']).map(canonicalName).filter(Boolean).sort((a,b)=>a.localeCompare(b,'th'));
 colors=departmentColors([...new Set(names)]);
 for(const [name,color] of accents)if(colors.has(name))colors.set(name,color);
 // OR-only room owners keep a stable pastel without changing existing roster colors.
 for(const name of OR_DOCTORS)if(!colors.has(name)){
  let hash=2166136261;
  for(const ch of name)hash=Math.imul(hash^ch.codePointAt(0),16777619)>>>0;
  colors.set(name,pastelHex(hash%360,.82));
 }
}
// Compare actual background colors in CIELAB, prioritising doctors in the
// same department, then departments displayed next to each other.
function colorLab(hex){
 const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
 const [r,g,b]=rgb;
 const f=v=>v>.008856?Math.cbrt(v):7.787*v+16/116;
 const x=f((.4124564*r+.3575761*g+.1804375*b)/.95047),y=f(.2126729*r+.7151522*g+.072175*b),z=f((.0193339*r+.119192*g+.9503041*b)/1.08883);
 return [116*y-16,500*(x-y),200*(y-z)];
}
function pastelHex(h,l){
 const s=.66,a=s*Math.min(l,1-l);
 const c=n=>{const k=(n+h/30)%12;return Math.round(255*(l-a*Math.max(-1,Math.min(k-3,9-k,1)))).toString(16).padStart(2,'0');};
 return '#'+c(0)+c(8)+c(4);
}
function departmentColors(names){
 const memberships=new Map(names.map(n=>[n,new Set()]));
 const add=(raw,dept)=>{for(const name of parts(raw)){if(!memberships.has(name))continue;memberships.get(name).add(dept);if(['SURG','ORTHO','URO','NEURO'].includes(dept))memberships.get(name).add('SURGICAL');}};
 for(const e of data.entries||[])for(const name of e.names||[])add(name,e.dept);
 // Include specialists who only appear in the recurring OPD/SMC schedule.
 for(let day=1;day<=35;day++){
  const date=new Date(Date.UTC(2026,0,day)).toISOString().slice(0,10);
  for(const clinic of clinicsForDate(date))for(const name of clinic.doctors)add(name,clinic.group);
 }
 for(const columns of Object.values(SMC))columns.forEach((cell,i)=>cell.forEach(([clinic,name])=>add(name,['MED','OB-GYN','SURGICAL','SURGICAL',clinic==='Eye'?'EYE':clinic==='Uro'?'URO':'PSY','DENTAL'][i])));
 for(const [dept,name] of Object.entries(data.fixedWeekdayStaff||{}))add(name,dept);
 add('มนตรี','FORENSIC');add('อักษราภัค','FORENSIC');
 const order=DEPT_ORDER.filter(d=>!['ER','TRANSPORT'].includes(d)).concat(['ER','TRANSPORT','GP','DENTAL']);
 const weight=(a,b)=>{
  const ga=memberships.get(a),gb=memberships.get(b);
  for(const group of ga)if(gb.has(group))return 1;
  let gap=Infinity;
  for(const x of ga)for(const y of gb){const i=order.indexOf(x),j=order.indexOf(y);if(i>=0&&j>=0)gap=Math.min(gap,Math.abs(i-j));}
  return gap<=1?.42:gap===2?.22:.09;
 };
 const palette=[];
 for(const l of [.70,.79,.87])for(let h=0;h<360;h+=10){const hex=pastelHex(h,l);palette.push({hex,lab:colorLab(hex)});}
 const assigned=new Map(),used=new Set(),labs=new Map();
 const put=(n,hex)=>{assigned.set(n,hex);used.add(hex);labs.set(n,colorLab(hex));};
 // Stable, clearly separated colors for the pairs highlighted by the user.
 for(const [n,hex] of [['พัทธมน','#aad8f0'],['สุจิตราภรณ์','#f8bf94'],['นาถชนก','#d1b4ef'],['เล็ก','#abe1ad']])if(memberships.has(n))put(n,hex);
 const sizes=new Map();
 for(const groups of memberships.values())for(const g of groups)sizes.set(g,(sizes.get(g)||0)+1);
 const degree=n=>[...memberships.get(n)].reduce((sum,g)=>sum+(sizes.get(g)||0),0);
 const pending=names.filter(n=>!assigned.has(n)).sort((a,b)=>degree(b)-degree(a)||a.localeCompare(b,'th'));
 for(const name of pending){
  let best=null,bestScore=-Infinity;
  for(const candidate of palette){
   if(used.has(candidate.hex))continue;
   let minimum=Infinity,total=0;
   for(const [other,lab] of labs){const distance=Math.hypot(...lab.map((v,i)=>v-candidate.lab[i]));minimum=Math.min(minimum,distance/weight(name,other));total+=distance;}
   const score=(Number.isFinite(minimum)?minimum:0)+total*.00001;
   if(score>bestScore){bestScore=score;best=candidate;}
  }
  // Extend deterministically if a larger future roster exhausts the palette.
  if(!best){let i=assigned.size,hex;do{hex=pastelHex((i++*137.507764)%360,.76);}while(used.has(hex));best={hex};}
  put(name,best.hex);
 }
 return assigned;
}
function entries(date,dept,key){return index.get(`${date}|${dept}|${key}`)||index.get(`${date.slice(0,7)}|${dept}|${key}`)||[];}
// Every source subdepartment can be selected, including new PED roles from Sheets.
const consultRoleId=e=>[e.dept,e.key,e.role].join('|');
const legacyRoles=getPreference('consultRolesExcluded',[]);
const excludedConsultRoles=Array.isArray(legacyRoles)?legacyRoles.filter(id=>!subDepts.some(d=>id.startsWith(d+'|in|'))):[];
function roleVisible(e){
 if(consultRoleId(e)==='SURG|out|Consult IPD')return rolePrefs[consultRoleId(e)]===true;
 if(e.key!=='in'||!subDepts.includes(e.dept))return !excludedConsultRoles.includes(consultRoleId(e));
 const saved=rolePrefs[consultRoleId(e)];
 if(typeof saved==='boolean')return saved;
 return ({MED:/^(ER\s*\/\s*Refer|ICU|Stroke)/i,PED:/NICU|PICU|เด็กโต/i,PSY:/เด็ก|\bER\b/i})[e.dept].test(e.role);
}
const roleFilterActive=dept=>subDepts.includes(dept)||excludedConsultRoles.some(id=>id.startsWith(dept+"|"));
const outRoleFilterActive=dept=>excludedConsultRoles.some(id=>id.startsWith(dept+'|out|'));
function consultRoles(){
 const all=new Map(DEPT_ORDER.map(dept=>[dept,new Map()]));
 for(const e of [...DUTY_MAP,...(data.entries||[])])
  if(all.has(e.dept)&&e.role&&['in','out','morning','evening','night'].includes(e.key))
   all.get(e.dept).set(consultRoleId(e),{dept:e.dept,key:e.key,role:e.role});
 return new Map([...all].map(([dept,roles])=>[dept,[...roles.values()]]));
}
function rosterTitle(dept,e,fallback){
 if(dept==='OB-GYN'&&/^(Consult )?(Gyne|GYN|OB)$/i.test(e.role))return /OB$/i.test(e.role)?'OB':'GYN';
 const r=(e.role||'').trim();
 if(dept==='SURG'&&/^(staff|consult er)$/i.test(r))return '';
 if(['MED','PED'].includes(dept)&&/^consult 1$/i.test(r))return '';
 if(dept==='PED'&&/NICU/i.test(r))return 'NICU';
 if(dept==='PED'&&/PICU|เด็กโต/i.test(r))return 'PICU';
 if(dept==='PSY')return r.startsWith('เด็ก')?'เด็ก':r.startsWith('ผู้ใหญ่')?'ผู้ใหญ่':'';
 return roleTitle(e)||(fallback?r:'');
}
function filteredOutHtml(date,dept,holiday=false){
 if(dept==='SURG'||(dept==='MED'&&(holiday||outRoleFilterActive(dept)))){
  const list=entries(date,dept,'out').filter(e=>roleVisible(e)&&!(dept==='MED'&&holiday&&/^consult\s*2$/i.test((e.role||'').trim())));
  const staff=list.filter(e=>!isInternEntry(e)).flatMap(e=>e.names.filter(Boolean).map(raw=>({raw,e})));
  const trainees=list.filter(isInternEntry).flatMap(e=>e.names.flatMap(parts)).filter(Boolean);
  if(staff.length)return staff.map(({raw,e},i)=>card(raw,{title:rosterTitle(dept,e,true),companions:i===0?trainees:[]})).join('');
  return trainees.map(n=>card(n,{intern:true})).join('')||empty();
 }
 if(!outRoleFilterActive(dept)){
  const a=overnight(date,dept);
  return a.name?card(a.name,{minor:a.minor}):empty();
 }
 const visible=entries(date,dept,'out').filter(roleVisible);
 // Holiday consult cards share one horizontal row: staff first, interns to the right.
 if(holiday)visible.sort((a,b)=>Number(isInternEntry(a))-Number(isInternEntry(b)));
 return visible.flatMap(e=>
  e.names.map(raw=>card(raw,{title:isInternEntry(e)?'':rosterTitle(dept,e,true),intern:isInternEntry(e)}))
 ).join('')||empty();
}
function empty(){return '<div class="empty-cell">—</div>';}
function personLink(name,cls='doctor'){
 const n=canonicalName(name);
 if(!n||['แพทย์ลา','วชิระภูเก็ต','emer วชิระฯ'].includes(n)||n.startsWith('โทร'))return `<span class="${cls}">${esc(n)}</span>`;
 return `<button type="button" class="person-link ${cls}" data-person="${esc(n)}">${esc(n)}</button>`;
}
function card(name,{title='',minor='',intern=false,backup=false,phone=false,companions=[],footer=""}={}){
 if(!name)return empty();const main=first(name),second=backup?parts(name).slice(1).join(' / '):'';
 const grey=intern||(interns.has(main)&&!(tab==='opd'||(tab==='month'&&monthDept==='GP')));
 const color=phone?'#edf1f5':grey?'#e9edf1':colors.get(main)||'#e7edf4';
 return `<div class="assignment${grey?' intern':''}" data-duty-person="${esc(canonicalName(main))}" style="--person:${color}">${title?`<span class="role">${esc(title)}</span>`:''}<div class="staff-line">${personLink(main)}${second?`<small class="backup">/ ${parts(second).map(n=>personLink(n,'backup')).join(' / ')}</small>`:''}${minor?`<span class="first-call">${personLink(first(minor),'intern-name')}</span>`:''}${companions.length?`<span class="first-call er-companion">${companions.map(n=>personLink(n,'intern-name')).join(' / ')}</span>`:''}</div>${footer}</div>`;
}
const roles={Stroke:'Stroke fast','ER / Refer':'ICU-ER-Refer','Consult ต่างแผนก':'ต่างแผนก','OPD / Ward':'OPD',Gyne:'GYN','ผู้ใหญ่ · Consult':'ผู้ใหญ่ · OPD/ต่างแผนก','ผู้ใหญ่ · ER / รพช.':'ผู้ใหญ่ · ER/Refer','เด็ก / วัยรุ่น':'จิตเวชเด็ก',OB:'OB'};
function roleTitle(e){const r=e.role||'';if(roles[r])return roles[r];if(/NICU/i.test(r))return 'Refer NICU';if(/เด็กโต|PICU/.test(r))return 'เด็กโต / PICU';if(/^OPD1/.test(r))return 'OPD';if(/OPD2/.test(r))return 'ICU / ต่างแผนก';if(/พิเศษชั้น/.test(r))return 'พิเศษชั้น 5–6';if(/newborn|รับเด็ก/i.test(r))return 'NB / หลังคลอด';return '';}
function morning(date,dept,filterRoles=false){
 if(dutyHoliday(date,data)){const a=overnight(date,dept);return a.name?[{name:a.name}]:[];}
 if(dept==='NEURO'){
  const source=entries(date,'NEURO','in').find(e=>!isInternEntry(e));
  return [{name:source?.names?.length?first(source.names[0]):'ชรินทร์'}];
 }
 if(dept==='FORENSIC')return [{name:data.fixedWeekdayStaff?.FORENSIC==='อักษราภัค'?'อักษราภัค':'มนตรี'}];
 if(dept==='ANES')return [{name:'โทร 3203',phone:true}];
 const weekday=new Date(date+'T12:00:00Z').getUTCDay();
 if(['FORENSIC','MAXILO'].includes(dept)&&weekday>0&&weekday<6&&!(data.holidays||[]).includes(date)&&data.fixedWeekdayStaff?.[dept])return [{name:data.fixedWeekdayStaff[dept]}];
 let es=entries(date,dept,'in').filter(e=>!isInternEntry(e)&&(!filterRoles||roleVisible(e)));
 if(!es.length&&['SURG','ORTHO','NEURO','URO','ENT','FORENSIC','MAXILO'].includes(dept))es=entries(date,dept,'out').filter(e=>!isInternEntry(e)&&(!filterRoles||roleVisible(e))).slice(0,1);
 return es.flatMap(e=>e.names.map(name=>({name:first(name),title:rosterTitle(dept,e,filterRoles&&roleFilterActive(dept))})));
}
function overnight(date,dept){
 const es=entries(date,dept,'out').filter(e=>!(dept==='MED'&&dutyHoliday(date,data)&&/^consult\s*2$/i.test((e.role||'').trim()))),staff=es.find(e=>!isInternEntry(e)),trainee=es.find(e=>isInternEntry(e));
 const raw=first(staff?.names?.[0]);return {name:dept==='FORENSIC'?(raw==='อักษราภัค'?raw:'มนตรี'):raw||(dept==='NEURO'?'วชิระภูเก็ต':dept==='MAXILO'?'emer วชิระฯ':''),minor:trainee?.names?.[0]||''};
}
function dayAssignments(date,dept){return morning(date,dept).map(a=>card(a.name,a)).join('')||empty();}
function dayColumns(){return $('app').classList.contains('fullscreen-mode')?fullscreenColumns(viewedDate,auto,dutyHoliday(viewedDate,data)):dailyColumns(viewedDate,auto).regular;}
function departmentLabel(dept){
 const labels={SURG:'Sx',NEURO:'NeuSx',MAXILO:'Max',FORENSIC:'ชันสูตร',TRANSPORT:'OPD\nนอกเวลา'};
 const label=dept==='OB-GYN'?'OB GYN':labels[dept]||DEPT_LABELS[dept]||dept;
 return `<span class="dept-label-text">${label.split('\n').map(esc).join('<br>')}</span>`;
}
function departmentRow(dept,cols){
 if(dutyHoliday(viewedDate,data))return `<div class="matrix-row" data-department="${dept}"><button class="dept-tag" data-dept="${dept}">${departmentLabel(dept)}</button><div class="dept-grid"><div class="shared-cell holiday-consult-cell${['MED','PED','OB-GYN','PSY'].includes(dept)?' monitor-large-out':''}">${filteredOutHtml(viewedDate,dept,true)}</div></div></div>`;
 const ins=cols.find(c=>c.key==='in'),outs=cols.find(c=>c.key==='out'),am=morning(ins.date,dept,true),pm=overnight(outs.date,dept);
 // Sx shares the same daily Consult ER staff and intern source across shifts. During overnight handover use the active out-of-hours date.
 if(dept==='SURG')return `<div class="matrix-row monitor-compact" data-department="${dept}"><button class="dept-tag" data-dept="${dept}">${departmentLabel(dept)}</button><div class="dept-grid"><div class="shared-cell sx-shared-cell">${filteredOutHtml(outs.date,dept)}</div></div></div>`;
 const richMonitor=$('app').classList.contains('fullscreen-mode')&&['MED','PED','OB-GYN','PSY'].includes(dept);
 const match=dept!=='SURG'&&!roleFilterActive(dept)&&!richMonitor&&ins.date===outs.date?am.findIndex(a=>a.name&&a.name===pm.name&&!a.phone):-1,remaining=am.filter((_,i)=>i!==match);
 const monitor=$('app').classList.contains('fullscreen-mode'),stackedIn=monitor&&['MED','PED'].includes(dept);
 const inHtml=stackedIn?`<div class="monitor-in-stack${dept==='MED'?' monitor-med-grid':''}" style="--in-cols:${dept==='MED'?1:Math.max(1,Math.ceil(remaining.length/3))};--in-rows:${dept==='MED'?Math.max(1,remaining.length):Math.max(1,Math.min(3,remaining.length))}">${remaining.map(a=>card(a.name,a)).join('')||empty()}</div>`:remaining.map(a=>card(a.name,a)).join('')||empty(),outHtml=filteredOutHtml(outs.date,dept);
 const shared=match>=0?`<div class="shared-cell${am[match].title?' with-shared-role':''}">${am[match].title?`<span class="shared-role" style="left:${cols[0].key==='in'?'0':'50%'}">${esc(am[match].title)}</span>`:''}${card(pm.name,{minor:pm.minor})}</div>`:'';
 const rest=match>=0?(remaining.length?`<div class="duty-cell" style="grid-column:${cols[0].key==='in'?1:2}">${inHtml}</div>`:''):cols.map(c=>`<div class="duty-cell${richMonitor&&c.key==='out'?' monitor-large-out':''}${c.preview?' upcoming-in-shift':''}" data-duty-slot="${c.key}">${c.key==='in'?inHtml:outHtml}</div>`).join('');
 return `<div class="matrix-row${am.length===1&&match>=0?' monitor-compact':''}" data-department="${dept}"><button class="dept-tag" data-dept="${dept}">${departmentLabel(dept)}</button><div class="dept-grid">${shared}${rest}</div></div>`;
}
// Keep paired interns across all roster months.
// Exclude a second EP: that remains the existing morning backup display.
const ER_EP_NAMES=new Set(['กฤษฎา','โชษิตา','กฤศญา']);
function erCompanions(raw,date){
 if(!first(raw))return [];
 return [...new Set(parts(raw).slice(1).filter(n=>!ER_EP_NAMES.has(n)))];
}
function erShiftNames(date,key){
 const names=entries(date,'ER',key).flatMap(e=>e.names);
 return names.length?names:data.erComparisons?.[date+'|'+key]?['']:[];
}
function erSyncStatus(){
 const month=tab==='month'?selectedMonth:viewedDate.slice(0,7);
 if(month!==ER_SYNC_CONFIG.month||tab==='opd')return '';
 return erSyncError?'<div class="er-sync-status">'+esc(erSyncError)+' · คงข้อมูลล่าสุดที่อ่านสำเร็จ</div>':'';
}
function markErShift(html,key,date){
 return html.replace('<div ',`<div data-er-shift="${esc(key)}" data-er-date="${esc(date)}" `);
}
function erAssignment(raw,date,key,title='',footer=''){
 const companions=erCompanions(raw,date);
 let html=card(companions.length?first(raw):(key==='morning'?raw:first(raw)),{title:"",backup:key==='morning'&&!companions.length,companions,footer});
 const comparison=data.erComparisons?.[date+'|'+key];
 if(!comparison?.different)return markErShift(html,key,date);
 const badge='<span class="er-sync-warning" aria-label="ชื่อจากสองแหล่งไม่ตรงกัน">!!</span>';
 html=raw?html.replace('<div class="staff-line">','<div class="staff-line">'+badge):'<div class="assignment er-empty-conflict">'+badge+'<span>ยังไม่ระบุแพทย์ใน ER-duty</span></div>';
 return markErShift('<div class="er-sync-cell conflict">'+html+'<details class="er-sync-details"><summary>เปรียบเทียบชื่อ</summary><div>ER-duty: '+esc(comparison.erNames.join(' / ')||'ว่าง')+'</div><div>Google Sheet: '+esc(comparison.sheetNames.join(' / ')||(comparison.sheetAvailable?'ว่าง':'ยังไม่มีข้อมูลวันที่นี้'))+'</div><small>ER รุ่น '+comparison.revision+' · Sheet '+esc(lastSyncLabel(comparison.sheetSyncedAt))+'</small></details></div>',key,date);
}
// Role filters affect today's consult display only; monthly history stays intact.
function erVisibleNames(date,key){
 if(!roleFilterActive('ER'))return erShiftNames(date,key);
 const roleOptions=consultRoles().get('ER')?.filter(e=>e.key===key)||[];
 if(roleOptions.length&&!roleOptions.some(roleVisible))return [];
 return entries(date,'ER',key).filter(roleVisible).flatMap(e=>e.names);
}
function erSlot(date,key,title=''){
 const names=title?erVisibleNames(date,key):erShiftNames(date,key);
 const period={morning:'in',evening:'out'}[key];
 const opd=period?entries(date,'TRANSPORT',period).flatMap(e=>e.names.flatMap(parts)):[];
 const line=opd.length?`<div class="er-opd">OPD ${opd.map(n=>personLink(n,'opd-pair')).join(' / ')}</div>`:'';
 const html=names.map((n,i)=>erAssignment(n,date,key,title,i===0?line:'')).join('');
 if(line&&!names[0])return `<div class="er-unassigned">${html||empty()}${line}</div>`;
 return html||empty();
}
function erRow(cols){
 const dayDate=cols.find(c=>c.key==='in')?.date||viewedDate;
 const day=erSlot(dayDate,'morning','ER เช้า');
 const nightDate=cols.find(c=>c.key==='out')?.date||viewedDate;
 const shift=(key,title,date)=>erSlot(date,key,title);
 const out=`<div class="er-split">${shift('evening','ER บ่าย',nightDate)}${shift('night','ER ดึก',nightDate)}</div>`;
 if(dutyHoliday(viewedDate,data)){const now=bangkokParts(),activeNightDate=auto&&now.date===viewedDate&&now.minutes<480?nightDate:viewedDate;return `<div class="matrix-row" data-department="ER"><button class="dept-tag" data-dept="ER">${departmentLabel('ER')}</button><div class="holiday-er">${day}${shift('evening','ER บ่าย',viewedDate)}${shift('night','ER ดึก',activeNightDate)}</div></div>`;}
 return `<div class="matrix-row" data-department="ER"><button class="dept-tag" data-dept="ER">${departmentLabel('ER')}</button><div class="dept-grid">${cols.map(c=>`<div class="duty-cell${c.preview?' upcoming-in-shift':''}" data-duty-slot="${c.key}">${c.key==='in'?day:out}</div>`).join('')}</div></div>`;
}
function renderDuty(){
 const cols=dayColumns(),order=DEPT_ORDER.filter(d=>!['ER','TRANSPORT'].includes(d)).concat(['ER']);
 const visible=order.filter(d=>selectedDepts.includes(d));
 const heading=`<div class="grid-head"><span>แผนก</span>${dutyHoliday(viewedDate,data)?'<strong class="holiday-heading">นอกเวลาวันหยุด</strong>':cols.map(c=>`<strong class="${c.preview?'upcoming-in-shift':''}">${c.label}</strong>`).join('')}</div>`;
 const rowCache=new Map();
 const rows=list=>list.map(d=>{
  if(rowCache.has(d))return rowCache.get(d);
  const html=d==='ER'?erRow(cols):departmentRow(d,cols);
  // Stripe departments by their visible order, including filtered and fullscreen layouts.
  const stripe=visible.indexOf(d)%2===0?'dept-row-white':'dept-row-gray';
  const row=html.replace('class="matrix-row', 'class="matrix-row '+stripe);
  rowCache.set(d,row);
  return row;
 }).join('');
 if($('app').classList.contains('fullscreen-mode')){
  const ins=cols.find(c=>c.key==='in'),outs=cols.find(c=>c.key==='out');
  const weight=d=>{
   if(dutyHoliday(viewedDate,data))return d==='ER'?1.08:1;
   if(['ENT','URO','EYE'].includes(d))return 1.55;
   if(d==='ER')return 1.85;

   if(['SURG','ORTHO'].includes(d))return 1.8;
   const am=morning(ins.date,d,true),pm=overnight(outs.date,d);
   if(am.length===1&&am[0].name===pm.name&&!am[0].title)return 1.3;
   if(d==='MED'&&!dutyHoliday(viewedDate,data))return Math.max(2.6,am.length);
   if(d==='PED'&&!dutyHoliday(viewedDate,data))return 3;
   return Math.max(1.25,am.length*1.1);
  };
  const sameStaff=d=>{
   if(d==='SURG'&&rolePrefs['SURG|out|Consult IPD'])return false; if(roleFilterActive(d))return false;
   const am=morning(ins.date,d,true),pm=overnight(outs.date,d);
   return ins.date===outs.date&&am.length===1&&!!pm.name&&am[0].name===pm.name;
  };
  const holiday=dutyHoliday(viewedDate,data);
  const pairs=new Map();
  function pairDepartments(left,right){
   if(!visible.includes(left)||!visible.includes(right)||pairs.has(left)||pairs.has(right))return;
   const pair=[left,right];
   pairs.set(left,pair);
   pairs.set(right,pair);
  }
  if(holiday){
   pairDepartments('NEURO','MAXILO');
   pairDepartments('ANES','RADIO');
   pairDepartments('URO','FORENSIC');
   pairDepartments('ENT','EYE');
   pairDepartments('SURG','ORTHO');
  }else{
   if(sameStaff('SURG')&&sameStaff('ORTHO'))pairDepartments('SURG','ORTHO');
   if(sameStaff('URO'))pairDepartments('ENT','URO');
   const eligible=['NEURO','MAXILO','RADIO','EYE'].filter(d=>visible.includes(d)&&sameStaff(d));
   for(const [a,b] of [['NEURO','MAXILO'],['RADIO','EYE']]){
    if(eligible.includes(a)&&eligible.includes(b))pairDepartments(a,b);
   }
   const remaining=eligible.filter(d=>!pairs.has(d));
   if(remaining.length===2)pairDepartments(...remaining);
  }
  const consumed=new Set(),units=[];
  for(const d of visible){
   if(consumed.has(d))continue;
   const depts=pairs.get(d)||[d];
   units.push({depts,small:depts.length===2});
   depts.forEach(p=>consumed.add(p));
  }
  // Keep the two duty cards on separate rows without changing any assignment.

  const hasPerson=(unit,name)=>unit.depts.some(d=>rows([d]).includes('data-person="'+name+'"'));
  const firstCard=units.find(u=>hasPerson(u,'วราลักษณ์'));
  const secondCard=units.find(u=>hasPerson(u,'อธิภัทร'));
  if(firstCard && firstCard===secondCard && firstCard.depts.length===2){
   const eye=units.find(u=>u.depts.length===1&&u.depts[0]==='EYE');
   const [left,right]=firstCard.depts;
   if(eye && sameStaff('EYE')){
    firstCard.depts=[left,'EYE'];
    eye.depts=[right];
    eye.small=false;
   }else{
    units.splice(units.indexOf(firstCard),1,{depts:[left]},{depts:[right]});
   }
  }
  const separateRows=units.filter(u=>hasPerson(u,'วราลักษณ์')||hasPerson(u,'อธิภัทร'));
  // Allocate the whole screen by relative workload, not fixed minimum pixels.
  const unitWeight=u=>Math.max(...u.depts.map(weight));
  const total=units.reduce((n,u)=>n+unitWeight(u),0);
  let split=1,best=Infinity,sum=0;
  for(let i=1;i<units.length;i++){sum+=unitWeight(units[i-1]);if(separateRows.length===2 && units.indexOf(separateRows[0])<i && units.indexOf(separateRows[1])>=i && units.length>2)continue;
   const difference=Math.abs(total-2*sum);if(difference<best){best=difference;split=i;}}
  if(units.length===2&&separateRows.length===2)split=2;
  const groups=split<units.length?[units.slice(0,split),units.slice(split)]:[units];
  const unitHtml=u=>u.small?`<div class="monitor-pair">${rows(u.depts)}</div>`:rows(u.depts);
  return `<div class="monitor-grid${dutyHoliday(viewedDate,data)?'':' weekday-monitor'}">${groups.map(group=>`<section class="monitor-column" style="grid-template-rows:${group.map(u=>`minmax(0,${unitWeight(u)}fr)`).join(' ')}">${group.map(unitHtml).join('')}</section>`).join('')}</div>`;
 }
 return heading+rows(visible);
}

function opdChoices(){return opdMode==='smc'?['MED','OB-GYN','SURG','ORTHO','URO','EYE','PSY','DENTAL']:OPD_GROUPS;}
function clinicCard(r){
 const bare=r.doctors.length&&['OB-GYN','EYE','ENT','PSY','SKIN','SURG','ORTHO','URO','NEURO'].includes(r.group)&&r.clinic!=='Chemo';
 return `<div class="clinic-card">${bare?'':`<strong>${esc(r.clinic)}</strong>`}${r.doctors.map(raw=>{const n=canonicalName(raw);return `<small style="background:${colors.get(n)||'#edf3f7'}">${personLink(n,'clinic-doctor')}</small>`;}).join('')}${r.weeks?`<span class="clinic-note">${r.weeks.join(',')}</span>`:''}${r.note?`<span class="clinic-note">${esc(r.note)}</span>`:''}</div>`;
}
function renderSmc(){
 const day=new Date(viewedDate+'T12:00:00Z').getUTCDay(),monday=nextDate(viewedDate,1-(day||7));
 const group=['MED','OB-GYN','SURG','ORTHO',null,'DENTAL'];
 const rows=[1,2,3,4].map((d,i)=>{const date=nextDate(monday,i),closed=opdHoliday(date,data,opdOverrides);
 return `<tr ${dayAttrs(date,bangkokParts().date)} class="smc-weekday-${d} ${date===viewedDate?'selected-smc':''}"><th>${['Mon','Tue','Wed','Thu'][i]}<small>${date.slice(8)}/${date.slice(5,7)}</small></th>${SMC[d].map((cell,j)=>`<td>${closed?'':cell.filter(([clinic])=>selectedOpds.includes(group[j]||(clinic==='Eye'?'EYE':clinic==='Uro'?'URO':'PSY'))).map(([clinic,n])=>clinicCard({clinic,doctors:[n]})).join('')}</td>`).join('')}</tr>`;}).join('');
 return `<div class="smc-time">SMC · 16:30–20:30 น.</div><div class="smc-scroll"><table class="smc-table"><thead><tr><th>วัน</th>${['MED','OB','Sx','Ortho','Other','Dent'].map(n=>`<th>${n}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}
function renderOpd(){
 const nav=`<div class="opd-tabs"><button data-opd-mode="in" class="${opdMode==='in'?'active':''}">ในเวลา</button><button data-opd-mode="smc" class="${opdMode==='smc'?'active':''}">SMC นอกเวลา</button><button data-opd-mode="or" class="${opdMode==='or'?'active':''}">OR</button></div>`;
 const status=`<small class="holiday-status">วันหยุด: เสาร์–อาทิตย์ + ชีตต้นทาง${holidaySyncTime?' · ตรวจล่าสุด '+esc(lastSyncLabel(holidaySyncTime)):''}</small>`;
 if(opdMode==='or')return nav+renderOrSchedule(viewedDate,orLayout,colors,personLink,date=>opdHoliday(date,data,opdOverrides));
 if(opdMode==='smc')return nav+status+renderSmc();
 if(opdHoliday(viewedDate,data,opdOverrides))return nav+status+'<div class="opd-closed">วันหยุด · ไม่มี OPD</div>'+clinicButtons();
 const gp=selectedOpds.includes('GP')?`<section class="opd-section"><h2><button class="clinic-link" data-clinic="GP">OPD GP</button></h2><div class="opd-grid">${['am','pm'].map((key,i)=>`<div class="opd-column"><h3>${i?'บ่าย':'เช้า'}</h3>${entries(viewedDate,'GP',key).flatMap(e=>e.names.map(n=>card(n,{title:e.role}))).join('')||empty()}</div>`).join('')}</div></section>`:'';
 const clinics=clinicsForDate(viewedDate);
 const rows=OPD_GROUPS.filter(g=>g!=='GP'&&selectedOpds.includes(g)&&clinics.some(c=>c.group===g)).map(g=>`<tr><th><button class="clinic-link" data-clinic="${g}">${esc(OPD_LABELS[g])}</button></th>${['am','pm'].map(key=>`<td>${clinics.filter(c=>c.group===g&&c.session===key).map(clinicCard).join('')}</td>`).join('')}</tr>`).join('');
 return nav+status+gp+`<table class="specialist-table"><thead><tr><th>OPD</th><th>เช้า</th><th>บ่าย</th></tr></thead><tbody>${rows}</tbody></table>`;
}
async function syncOpdHolidays(){
 if(!hasConnection())return;
 try{const result=await fetchOpdHolidayOverrides(config.spreadsheetId,config.apiKey);if(result.overrides)opdOverrides=result.overrides;data.opdHolidays=result.holidays;setPreference('opdHolidayDates',result.holidays);holidaySyncTime=result.syncedAt;setPreference('opdHolidayOverrides',opdOverrides);setPreference('opdHolidaySyncTime',holidaySyncTime);if(tab==='opd'||(tab==='month'&&monthMode==='clinic'))render();}catch{/* Retain the last successfully cached override list. */}
}
function monthDates(ym){const [y,m]=ym.split('-').map(Number);return Array.from({length:new Date(Date.UTC(y,m,0)).getUTCDate()},(_,i)=>`${ym}-${String(i+1).padStart(2,'0')}`);}
function monthSlot(date,key){
 if(monthDept==='ER')return erSlot(date,key);
 if(monthDept==='GP'&&opdHoliday(date,data,opdOverrides))return empty();
 if(key==='in'&&dutyHoliday(date,data)&&!['ER','GP','TRANSPORT'].includes(monthDept)){const a=overnight(date,monthDept);return a.name?card(a.name,{minor:a.minor}):empty();}
 if(monthDept==='GP')return entries(date,'GP',key).flatMap(e=>e.names.map(n=>card(n,{title:e.role}))).join('')||empty();
 if(monthDept==='TRANSPORT')return entries(date,'TRANSPORT',key).flatMap(e=>e.names).map(n=>card(n)).join('')||empty();
 if(key==='in')return dayAssignments(date,monthDept);
 const a=overnight(date,monthDept);return a.name?card(a.name,{minor:a.minor}):empty();
}
function calendar(rows){
 const start=new Date(selectedMonth+'-01T12:00:00Z').getUTCDay()+1;
 return `<div class="calendar" style="--start:${start}">${['อา.','จ.','อ.','พ.','พฤ.','ศ.','ส.'].map(d=>`<b>${d}</b>`).join('')}${rows}</div>`;
}
function dayAttrs(date,today){
 return (date===today?'aria-current="date"':'')+' data-date="'+date+'"';
}
function renderDepartmentMonth(){
 const fixed=['MED','PED'].includes(monthDept);
 const columns=monthDept==='ER'?[['morning','ER เช้า'],['evening','ER บ่าย'],['night','ER ดึก']]:monthDept==='GP'?[['am','เช้า'],['pm','บ่าย']]:fixed?[['out','นอกเวลา']]:[['in','ในเวลา'],['out','นอกเวลา']];
 const choices=[...DEPT_ORDER,'GP'],dates=monthDates(selectedMonth);
 const today=bangkokParts().date;
 const rows=dates.map(date=>{const dow=new Date(date+'T12:00:00Z').getUTCDay();return `<div class="month-row" ${dayAttrs(date,today)} style="--n:${columns.length}"><div class="month-day weekday-${dow}">${Number(date.slice(-2))}</div>${dutyHoliday(date,data)&&!['ER','GP','TRANSPORT'].includes(monthDept)&&!fixed?`<div class="month-slot month-holiday" data-label="ทั้งวัน">${monthSlot(date,'out')}</div>`:columns.map(([key,l])=>`<div class="month-slot" data-label="${l}">${monthSlot(date,key)}</div>`).join('')}</div>`;}).join('');
 const fixedDate=dates.find(d=>!dutyHoliday(d,data)&&morning(d,monthDept).length)||dates[0];
 return `<div class="dept-buttons" role="group" aria-label="แผนก">${choices.map(d=>`<button data-month-dept="${d}" aria-pressed="${d===monthDept}">${esc(DEPT_LABELS[d]||d)}</button>`).join('')}</div>${$('app').classList.contains('fullscreen-mode')?calendar(rows):`<div class="month-table"><div class="month-row" style="--n:${columns.length}"><div class="header-cell">วันที่</div>${columns.map(([,l])=>`<div class="header-cell">${l}</div>`).join('')}</div>${rows}</div>`}${fixed?`<section class="fixed-in"><h2>ในเวลา</h2><div class="fixed-grid">${dayAssignments(fixedDate,monthDept)}</div></section>`:''}`;
}

function personActivities(date,name){
 const target=canonicalName(name),found=[];
 const add=(period,label,start,end,kind)=>{const key=[period,label,start,end,kind].join('|');if(!found.some(a=>a.id===key))found.push({id:key,period,label,start,end,kind});};
 const holiday=dutyHoliday(date,data);
 for(const dept of DEPT_ORDER.filter(d=>!['ER','TRANSPORT'].includes(d))){
  const out=overnight(date,dept),label=DEPT_LABELS[dept]||dept;
  if(holiday){
   if(out.name===target)add('all',label+' · เวรวันหยุด',0,1920,'consult');
   if(first(out.minor)===target)add('all',label,0,1920,'consult');
  }else{
   for(const a of morning(date,dept))if(a.name===target)add('in',label+(a.title?' · '+a.title:''),480,960,'consult');
   if(out.name===target)add('out',label+' · เวรนอกเวลา',960,1920,'consult');
   if(first(out.minor)===target)add('out',label,960,1920,'consult');
  }
 }
 for(const [key,title,period,start,end] of [['morning','ER เช้า','in',480,960],['evening','ER บ่าย','out',960,1380],['night','ER ดึก','out',1380,1920]]){
  for(const e of entries(date,'ER',key))for(const raw of e.names){
   if(first(raw)===target)add(period,title+(data.erComparisons?.[date+'|'+key]?.different?' !!':''),start,end,'ER');
   if(erCompanions(raw,date).includes(target))add(period,title+' · คู่ EP '+first(raw),start,end,'ER');
   else if(key==='morning'&&parts(raw).slice(1).includes(target))add(period,title+' · ชื่อที่สอง',start,end,'ER');
  }
 }
 for(const [key,period,title,start,end] of [['in','in','OPD นอกเวลา เช้า',510,750],['out','out','OPD นอกเวลา บ่าย',990,1230]])for(const e of entries(date,'TRANSPORT',key))if(e.names.some(n=>first(n)===target))add(period,title,start,end,'OPD');
 if(!opdHoliday(date,data,opdOverrides)){
  for(const [key,title,start,end] of [['am','OPD GP เช้า',480,720],['pm','OPD GP บ่าย',780,960]])for(const e of entries(date,'GP',key))if(e.names.some(n=>parts(n).includes(target)))add('in',title+' · '+e.role,start,end,'GP');
  for(const r of clinicsForDate(date))if(r.doctors.some(n=>canonicalName(n)===target))add('in','OPD '+r.clinic+(r.session==='am'?' เช้า':' บ่าย'),r.session==='am'?480:780,r.session==='am'?720:960,'specialist');
  const day=new Date(date+'T12:00:00Z').getUTCDay();
  for(const [clinic,n] of (SMC[day]||[]).flat())if(canonicalName(n)===target)add('out','SMC · '+clinic,990,1230,'SMC');
 }
 if(!opdHoliday(date,data,opdOverrides))for(const slot of orOwnerSlots(date,target)){
  const place=slot.room==='M'?'Minor':'ห้อง '+slot.room,session=slot.period==='am'?'เช้า':'บ่าย';
  add('in','OR '+place+' · '+slot.department+' (เจ้าของห้อง '+session+')',slot.period==='am'?480:780,slot.period==='am'?720:960,'OR');
 }
 return found;
}
function renderPersonMonth(){
 const names=[...colors.keys()].filter(n=>n!=='แพทย์ลา'&&!n.startsWith('โทร')).sort((a,b)=>a.localeCompare(b,'th'));
 if(!names.includes(personName))personName=names[0]||'';
 const today=bangkokParts().date;
 const rows=monthDates(selectedMonth).map(date=>{
  const activities=personActivities(date,personName),all=activities.filter(a=>a.period==='all'),dow=new Date(date+'T12:00:00Z').getUTCDay();
  const cell=period=>{
   const acts=activities.filter(a=>a.period===period);
   const overlap=acts.some((a,i)=>acts.some((b,j)=>j>i&&a.start<b.end&&b.start<a.end));
   return `<div data-label="${period==='in'?'ในเวลา':'นอกเวลา'}" class="person-activities${overlap?' overlapping':''}">${acts.map(a=>`<div class="activity ${a.kind==='SMC'?'smc-activity':a.kind==='OR'?'or-activity':''}">${esc(a.label)}</div>`).join('')||'<span class="activity-empty">—</span>'}</div>`;
  };
  return `<div class="person-month-row" ${dayAttrs(date,today)}><div class="month-day weekday-${dow}">${Number(date.slice(-2))}</div>${all.length?`<div class="all-day-activities">${all.map(a=>`<div class="activity">${esc(a.label)}</div>`).join('')}</div>`:''}${cell('in')}${cell('out')}</div>`;
 }).join('');
 return `<div class="department-picker"><label for="month-person">แพทย์</label><select id="month-person">${names.map(n=>`<option value="${esc(n)}" ${n===personName?'selected':''}>${esc(n)}</option>`).join('')}</select></div>${$('app').classList.contains('fullscreen-mode')?calendar(rows):`<div class="person-month-head"><span>วัน</span><span>ในเวลา</span><span>นอกเวลา</span></div>${rows}`}<p class="person-note">งานที่เวลาทับกันแสดงขนานกัน · คลินิกที่ระบุเพียงแพทย์หมุนเวียนยังไม่ผูกกับรายคน</p>`;
}
function clinicButtons(){
 return `<div class="dept-buttons" role="group" aria-label="ปฏิทิน OPD">${OPD_GROUPS.map(g=>`<button data-clinic="${g}" aria-pressed="${tab==='month'&&clinicGroup===g}">${esc(OPD_LABELS[g])}</button>`).join('')}</div>`;
}
function clinicCalendar(){
 const today=bangkokParts().date;
 return clinicButtons()+calendar(monthDates(selectedMonth).map(date=>{
  const dow=new Date(date+'T12:00:00Z').getUTCDay();
  const clinics=clinicsForDate(date).filter(c=>c.group===clinicGroup);
  const slots=opdHoliday(date,data,opdOverrides)?'<span class="clinic-off">วันหยุด</span>':['am','pm'].map(key=>{
   const body=clinicGroup==='GP'?entries(date,'GP',key).flatMap(e=>e.names.map(n=>card(n,{title:e.role}))).join(''):clinics.filter(c=>c.session===key).map(clinicCard).join('');
   return `<div data-label="${key==='am'?'เช้า':'บ่าย'}">${body||empty()}</div>`;
  }).join('');
  return `<div ${dayAttrs(date,today)}><div class="month-day weekday-${dow}">${Number(date.slice(-2))}</div>${slots}</div>`;
 }).join(''));
}
function renderMonth(){
 const tabs=`<div class="opd-tabs"><button data-month-mode="dept" class="${monthMode==='dept'?'active':''}">รายแผนก</button><button data-month-mode="person" class="${monthMode==='person'?'active':''}">รายคน</button><button data-month-mode="clinic" class="${monthMode==='clinic'?'active':''}">OPD ในเวลา</button></div>`;
 return tabs+(monthMode==='clinic'?clinicCalendar():monthMode==='person'?renderPersonMonth():renderDepartmentMonth());
}
function renderFilter(){
 const filterScroll=$('filter-panel').querySelector('.consult-filter-list')?.scrollTop||0;
 const isOpd=tab==='opd',all=isOpd?opdChoices():DEPT_ORDER,selected=isOpd?selectedOpds:selectedDepts;
 $('filter-panel').hidden=!filterOpen||tab==='month'||(isOpd&&opdMode==='or');
 $('filter-btn').setAttribute('aria-expanded',String(filterOpen));
 const title=`<div class="filter-title">${isOpd?'เลือก OPD':'เลือกแผนก consult'}<button id="select-all">เลือกทั้งหมด</button>${isOpd?'':'<button id="filter-done">เสร็จ</button>'}</div>`;
 if(isOpd){
  $('filter-panel').innerHTML=title+`<div class="filter-options">${all.map(d=>`<label><input class="filter-check" type="checkbox" value="${d}" ${selected.includes(d)?'checked':''}>${esc(OPD_LABELS[d]||d)}</label>`).join('')}</div>`;
  return;
 }
 const groups=consultRoles();
 const subs='<section class="sub-consult"><header>แผนกย่อย <button id="sub-reset">คืนค่าเริ่มต้น</button></header>'+subDepts.map(dept=>{
 const options=groups.get(dept).filter(e=>e.key==='in');
 return '<fieldset><legend>'+(dept==='PSY'?'Psychi':dept)+'</legend>'+options.map(e=>'<label><input type="checkbox" class="sub-check" value="'+esc(consultRoleId(e))+'" '+(roleVisible(e)?'checked':'')+'>'+esc(roleTitle(e)||e.role)+'</label>').join('')+(options.length?'':'ยังไม่มีข้อมูลในเวลา')+'</fieldset>';
 }).join('')+`<fieldset><legend>Sx นอกเวลา</legend><label><input type="checkbox" class="sub-check" value="SURG|out|Consult IPD" ${rolePrefs['SURG|out|Consult IPD']?'checked':''}>Consult IPD</label></fieldset></section>`;
 $('filter-panel').innerHTML=title.replace('เลือกทั้งหมด','ทุกแผนกหลัก')+'<div class="consult-filter-list">'+all.map(dept=>
  `<label><input class="filter-check" type="checkbox" value="${dept}" ${selected.includes(dept)?'checked':''}><span>${esc(DEPT_LABELS[dept]||dept)}</span></label>`
 ).join('')+subs+'</div>';
 $('filter-panel').querySelector('.consult-filter-list').scrollTop=filterScroll;
}

let monitorFitFrame=0,lastRenderKey='';
function scheduleMonitorFit(){
 if(monitorFitFrame)cancelAnimationFrame(monitorFitFrame);
 monitorFitFrame=requestAnimationFrame(()=>{monitorFitFrame=0;fitMonitorNames();});
}
function fitMonitorNames(){
 if(!$('app').classList.contains('fullscreen-mode')||tab!=='duty' )return;
 for(const doctor of $('screen').querySelectorAll('[data-department="MED"] .monitor-large-out .staff-line>.doctor')){
  doctor.classList.toggle('med-portrait',getComputedStyle(doctor).backgroundImage!=='none');
 }
 const faces=[...$('screen').querySelectorAll('.staff-line>.doctor.daily-face')];
 for(const face of faces)face.classList.remove('named-face');
 const sizes=faces.map(face=>Math.min(face.clientWidth,face.clientHeight));
 faces.forEach((face,i)=>{
  if(sizes[i]>96)return;
  face.classList.add('named-face');
  face.style.setProperty('--face-side',Math.max(20,sizes[i])+'px');
 });
 if(window.matchMedia?.('(orientation: landscape)').matches===false)return;
 for(const cell of $('screen').querySelectorAll('.assignment')){
  const name=cell.querySelector('.staff-line>.doctor');
  if(!name)continue;
  name.style.fontSize='';
  if(name.classList.contains('daily-face')||name.classList.contains('med-portrait')){
   cell.querySelectorAll('.first-call').forEach(el=>el.style.fontSize='');
   continue;
  }
  const trainees=[...cell.querySelectorAll('.first-call')];
  trainees.forEach(n=>n.style.fontSize='');
  let size=parseFloat(getComputedStyle(name).fontSize);
  const traineeSizes=trainees.map(n=>parseFloat(getComputedStyle(n).fontSize));
  const apply=()=>{name.style.fontSize=size+'px';trainees.forEach((n,i)=>n.style.fontSize=Math.min(traineeSizes[i],size*.76)+'px');};
  apply();
  const overflows=()=>cell.scrollHeight>cell.clientHeight+1||cell.scrollWidth>cell.clientWidth+1||[name,...trainees].some(n=>n.scrollWidth>n.clientWidth+1);
  while(size>11&&overflows()){size-=.5;apply();}
 }
}
function applyFullscreenDutyShading(){
 const screen=$('screen');
 if(!$('app').classList.contains('fullscreen-mode')||tab!=='duty')return;
 const phase=fullscreenDutyPhase(viewedDate,auto,dutyHoliday(viewedDate,data));
 if(!phase.mutedKey)return;
 const cols=dayColumns();
 const sameDay=cols.find(c=>c.key==='in')?.date===cols.find(c=>c.key==='out')?.date;
 // Protect a continuous doctor only when both slots belong to the same date
 // and department. MED, OB-GYN, PED and PSY always follow column fading.
 if(sameDay)for(const row of screen.querySelectorAll('.matrix-row[data-department]')){
  if(['MED','OB-GYN','PED','PSY'].includes(row.dataset.department))continue;
  const names=key=>[...row.querySelectorAll('.duty-cell[data-duty-slot="'+key+'"] .assignment[data-duty-person]')]
   .map(a=>a.dataset.dutyPerson).filter(Boolean);
  const continuous=continuousDutyNames(names('in'),names('out'));
  for(const assignment of row.querySelectorAll('.assignment[data-duty-person]'))
   if(continuous.has(assignment.dataset.dutyPerson))assignment.classList.add('continuous-duty');
 }
 for(const cell of screen.querySelectorAll('.duty-cell[data-duty-slot]')){
  if(cell.closest('[data-department="ER"]'))continue;
  if(phase.transition){
   cell.classList.add(cell.dataset.dutySlot===phase.mutedKey?'handover-muted':'handover-colored');
  }else if(cell.dataset.dutySlot===phase.mutedKey){
   cell.classList.add('fullscreen-muted');
  }
 }
}
// ER colour follows its own three duty shifts, not the general two-column fade.
function applyErShiftShading(){
 if(tab!=='duty'||!auto)return;
 const now=bangkokParts();
 if(viewedDate!==now.date)return;
 const active=activeErSlot(now.minutes);
 const activeDate=active==='night'&&now.minutes<480?nextDate(now.date,-1):now.date;
 for(const el of $('screen').querySelectorAll('[data-department="ER"] [data-er-shift]'))
  el.classList.toggle('er-shift-inactive',el.dataset.erShift!==active||el.dataset.erDate!==activeDate);
}
// Birthday photo covers only the LIVE consult fullscreen at the scheduled Bangkok time.
// The roster continues rendering and syncing behind it, so it is immediately available again.
function updateBirthdayOverlay(){
 const overlay=$('birthday-overlay'),photo=$('birthday-image');
 if(!overlay||!photo)return;
 const {date,minutes}=bangkokParts();
 const due=auto&&tab==='duty'&&$('app').classList.contains('fullscreen-mode')&&birthdaySlideActive(date,minutes);
 if(!due){overlay.hidden=true;overlay.setAttribute('aria-hidden','true');return;}
 if(photo.dataset.loadFailed==='true')return;
 if(!photo.getAttribute('src')){
  photo.onload=updateBirthdayOverlay;
  photo.onerror=()=>{photo.dataset.loadFailed='true';overlay.hidden=true;overlay.setAttribute('aria-hidden','true');};
  photo.src=BIRTHDAY_IMAGE_PATH;
 }
 const ready=photo.complete&&photo.naturalWidth>0;
 overlay.hidden=!ready;
 overlay.setAttribute('aria-hidden',String(!ready));
}

const dutyFaces={
 'เอื้ออังกูร':['RADIO','310c-0','310c-1','310c-2'],
 'ธารางกูร':[null,'tt14-0','tt14-0','tt14-0'],
 'กชนิภา':[null,'kn14-0','kn14-0','kn14-0'],
 'ณภัทร':[null,'kn14-1','kn14-1','kn14-1'],
 'ชนิกา':['PSY','pc14-0','pc14-0','pc14-0'],
 'ยุพาพร':['ANES','yp14','pc14-1'],
 'ชลธิชา':[null,'df14-0','df14-0','df14-0'],
 'โชคชัย':[null,'df14-1','df14-1','df14-1'],
 'สุจิตราภรณ์':[null,'df14-2','df14-2','df14-2'],
 'มณฑิรา':[null,'df14-3','df14-3','df14-3'],
 'มนตรี':[null,'87c0-0','87c0-1','87c0-2'],
 'อักษราภัค':[null,'87c0-3','87c0-4','87c0-5'],
 'สุทธิเกียรติ':[null,'sk15-0','sk15-1','sk15-2'],
 'ชรินทร์':['NEURO','charin15-0','charin15-1','charin15-2','charin15-3'],
 'พีรวิชญ์':['MED','a5eb-0','a5eb-1','a5eb-2'],
 'เล็ก':['PED','lekpolo-0','lekpolo-1','lekpolo-2'],
 'ศุภกาญจน์':[null,'f24c-0','f24c-1','f24c-2'],
 'ณัฐพร':[null,'99f7-0','99f7-1','99f7-2'],
 'อธิภัทร':[null,'394c-0','394c-1','394c-2'],
 'ชัชมานันทน์':[null,'7ecc-0','7ecc-1','7ecc-2'],
 'สุพิศ':[null,'edbc-0','edbc-1','edbc-2'],
 'วชิรวิทย์':[null,'ef09-0','ef09-1','ef09-2'],
 'ฐัชญา':['MAXILO','7b56-0','7b56-1','7b56-2'],
 'วราพงษ์':[null,'33bb-0','33bb-1','33bb-2'],
 'พิชชา':[null,'8ca4-0','8ca4-1','8ca4-2','pitcha61'],
 'วราลักษณ์':[null,'863e-0','863e-1','863e-2'],
 'พฤตินาถ':['MED','5b4f-0','5b4f-1','5b4f-2'],
 'ธีวินท์':[null,'2f54-0','2f54-1','2f54-2'],
 'นิธิพร':[null,'c76a-0','c76a-1','c76a-2'],
 'ปริชญะ':[null,'481b-0','481b-1','481b-2'],
 'ทนงศักดิ์':[null,'9795-0','9795-1','9795-2'],
 'ทนงศักร':[null,'9795-0','9795-1','9795-2'],
 'เบญญา':[null,'ch380','ch381','ch382'], 'ธิดารัตน์':[null,'ch383','ch384','ch385'], 'นิรมล':[null,'ch386','ch387','ch388'],
 'ศุภฤกษ์':['SURG','sx0','1d50','1d51'], 'อภิชา':['ORTHO','62a0','62a1','62a2'], 'นาถชนก':['PED','ef60','ef61','ef62'],
 'กฤษฎา':['ER','avatar-18f-768','39c0','39c1'], 'ปรัชนันท์':['PSY','avatar-b59-768','39c2','39c3'],
 'กฤศญา':['ER','avatar-482-768','8a50','8a51'], 'โชษิตา':['ER','avatar-615-768','8a52','8a53'],
 'เดชตระการ':['MED','avatar-895-768','1d52','1d53'], 'ธญาณินท์':['MED','avatar-3d9-768','1520','1521' ], 'พัทธมน':['MED','avatar-ff1-768','1522','1523']
};
function dailyFace(name,date){
 const day=Date.parse(date+'T00:00:00Z')/86400000, block=Math.floor(day/3);
 const hash=k=>{let n=k;for(const ch of name)n=Math.imul(n^ch.charCodeAt(0),16777619);return (n^(n>>>16))>>>0};
 const first=hash(block)%3,next=hash(block+1)%3;
 const last=first===next?(first+1+(hash(~block)%2))%3:3-first-next;
 return [first,3-first-last,last][day%3];
}
function showFaces(date){

 for(const el of $('screen').querySelectorAll('[data-department] .staff-line>.doctor[data-person]')){
  const name=el.dataset.person, row=dutyFaces[name];
  if(!row||row[0]&&el.closest('[data-department]').dataset.department!==row[0])continue;
  el.classList.add('daily-face');
  if(!row[0]||name==="เอื้ออังกูร"||name==="ชนิกา"||name==="ยุพาพร"||["ชรินทร์","พีรวิชญ์","เล็ก"].includes(name)||name==="พฤตินาถ"||name==="ฐัชญา")el.classList.add('chibi-staff');
  if(name==='ธญาณินท์'){
   el.style.setProperty('--portrait','url("./assets/med-expression71.webp")');
   continue;
  }
  el.style.setProperty('--portrait','url("./assets/'+row[1+(row.length===5?Math.floor(Date.parse(date+"T00:00:00Z")/86400000)%4:row.length===3?Math.floor(Date.parse(date+'T00:00:00Z')/86400000)%2:dailyFace(name,date))]+'.webp")');
 }

}
function render(){
 if(auto)viewedDate=bangkokParts().date;
 const renderKey=[tab,viewedDate,selectedMonth,$('app').classList.contains('fullscreen-mode')].join('|');
 const keepScroll=renderKey===lastRenderKey?$('screen').scrollTop:0;
 document.querySelector('.tabbar')?.style.setProperty('--tab-index',String(['duty','opd','month'].indexOf(tab)));
 document.querySelectorAll('[data-tab]').forEach(b=>{const active=b.dataset.tab===tab;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));});
 const monthly=tab==='month';$('date-nav').hidden=monthly;$('month-nav').hidden=!monthly;$('filter-btn').hidden=monthly||(tab==='opd'&&opdMode==='or');
 $('date-nav').className='nav-control weekday-'+new Date(viewedDate+'T12:00:00Z').getUTCDay();
 $('full-date').textContent=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(viewedDate+'T12:00:00Z'));
 $('view-date').value=viewedDate;$('month-input').value=selectedMonth;$('month-label').textContent=new Intl.DateTimeFormat('en-GB',{month:$('app').classList.contains('fullscreen-mode')?'long':'short',year:'numeric',timeZone:'UTC'}).format(new Date(selectedMonth+'-01T12:00:00Z'));
 $('today-btn').textContent=monthly?'เดือนนี้':'วันนี้';$('filter-btn').textContent=tab==='opd'?'กรอง OPD':'กรองแผนก';

 $('screen').classList.toggle('monitor-layout',$('app').classList.contains('fullscreen-mode')&&tab==='duty');
 $('screen').classList.toggle('weekday-monitor-layout',$('app').classList.contains('fullscreen-mode')&&tab==='duty'&&!dutyHoliday(viewedDate,data));
 $('screen').innerHTML=erSyncStatus()+(monthly?renderMonth():tab==='opd'?renderOpd():renderDuty());

 if(tab==='duty'&&$('app').classList.contains('fullscreen-mode'))showFaces(viewedDate);
 for(const link of $('screen').querySelectorAll('.staff-line>.doctor,.clinic-doctor,.or-person')){
  if(accents.has(link.dataset.person))link.closest('.assignment:not(.intern),small,.or-owner')?.classList.add('accent-person');
 }
 const chosen=$('screen').querySelector('[data-month-dept][aria-pressed=true],[data-clinic][aria-pressed=true]');
 if(chosen)chosen.parentElement.scrollLeft=chosen.offsetLeft-(chosen.parentElement.clientWidth-chosen.offsetWidth)/2;
 applyFullscreenDutyShading();
 applyErShiftShading();
 updateBirthdayOverlay();
 $('screen').scrollTop=keepScroll;
 lastRenderKey=renderKey;
 $('demo-banner').hidden=!data.demo;$('sync-time').textContent=lastSyncLabel(data.syncedAt);$('refresh-btn').disabled=!(hasConnection()||ER_SYNC_CONFIG.feedUrl)||syncing;renderFilter();scheduleMonitorFit();
}
function hasConnection(){return !!(config.spreadsheetId&&config.apiKey);}
function banner(message=''){$('alert-banner').hidden=!message;$('alert-banner').textContent=message;}
async function sync(){
 if(syncing||(!hasConnection()&&!ER_SYNC_CONFIG.feedUrl))return;
 syncOpdHolidays();syncing=true;render();
 try{
  const [sheetResult,erResult]=await Promise.allSettled([
   hasConnection()?fetchGoogleSheet(config.spreadsheetId,config.apiKey):Promise.reject(new Error('ยังไม่ได้เชื่อม Google Sheet')),
   fetchERFeed(ER_SYNC_CONFIG)
  ]);
  const fresh=sheetResult.status==='fulfilled'?sheetResult.value:{...data,entries:data.sheetEntries||data.entries};
  let feed=data.erFeed||null;
  if(erResult.status==='fulfilled'&&erResult.value){
   if(!feed||erResult.value.revision>=feed.revision){feed=erResult.value;erSyncError='';erCheckedAt=new Date().toISOString();}
   else erSyncError='ต้นทางส่งรุ่นเก่ากว่าที่บันทึกไว้';
  }else if(erResult.status==='rejected')erSyncError=erResult.reason.message||'เชื่อม ER-duty ไม่สำเร็จ';
  const combined=overlayER(fresh,feed,ER_SYNC_CONFIG);
  combined.erCheckedAt=erCheckedAt||data.erCheckedAt||'';
  if(sheetResult.status==='fulfilled'||erResult.status==='fulfilled'&&erResult.value){
   await saveSnapshot(combined);data=combined;rebuild();
  }
  banner(sheetResult.status==='rejected'?'Google Sheet ยังใช้สำเนาล่าสุด: '+sheetResult.reason.message:'');
 }catch(e){banner('ซิงก์ไม่สำเร็จ: '+e.message);}
 finally{syncing=false;render();}
}
function moveMonth(delta){const d=new Date(selectedMonth+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+delta);selectedMonth=d.toISOString().slice(0,7);render();}
function updateFullscreenUI(active){
 $('app').classList.toggle('fullscreen-mode',active);
 $('fullscreen-btn').textContent=active?'ออกเต็มจอ':'เต็มจอ';
 $('fullscreen-btn').setAttribute('aria-label',active?'ออกจากเต็มจอ':'เปิดเต็มจอ');
 $('fullscreen-btn').title=active?'ออกจากเต็มจอ':'เปิดเต็มจอ';
 render();
}
async function toggleFullscreen(){
 const app=$('app'),active=app.classList.contains('fullscreen-mode')||document.fullscreenElement===app;
 if(active){if(document.fullscreenElement)await document.exitFullscreen();else updateFullscreenUI(false);return;}
 try{if(app.requestFullscreen){await app.requestFullscreen();updateFullscreenUI(true);}else updateFullscreenUI(true);}
 catch{updateFullscreenUI(true);}
}
function init(){
 $('fullscreen-btn').onclick=toggleFullscreen;
 window.addEventListener('resize',scheduleMonitorFit);
 if(typeof ResizeObserver!=='undefined')new ResizeObserver(scheduleMonitorFit).observe($('screen'));
 document.fonts?.ready.then(scheduleMonitorFit);
 $('exit-fullscreen-btn').onclick=toggleFullscreen;
 const tabbar=document.querySelector('.tabbar');
 let swipeStart=null,suppressTabClickUntil=0;
 tabbar.addEventListener('pointerdown',e=>{if(!e.isPrimary||e.button>0)return;swipeStart={x:e.clientX,y:e.clientY};});
 tabbar.addEventListener('pointercancel',()=>{swipeStart=null;});
 tabbar.addEventListener('pointerup',e=>{if(!swipeStart)return;const dx=e.clientX-swipeStart.x,dy=e.clientY-swipeStart.y;swipeStart=null;if(Math.abs(dx)<25||Math.abs(dx)<Math.abs(dy))return;const tabs=['duty','opd','month'];tab=tabs[Math.max(0,Math.min(2,tabs.indexOf(tab)+(dx<0?1:-1)))];filterOpen=false;suppressTabClickUntil=Date.now()+400;render();});
 tabbar.addEventListener('click',e=>{if(Date.now()<suppressTabClickUntil){e.preventDefault();e.stopImmediatePropagation();}},true);
 document.addEventListener('fullscreenchange',()=>updateFullscreenUI(document.fullscreenElement===$('app')));
 document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;filterOpen=false;render();});
 $('view-date').onchange=e=>{viewedDate=e.target.value||bangkokParts().date;auto=false;render();};
 $('prev-date').onclick=()=>{viewedDate=nextDate(viewedDate,-1);auto=false;render();};$('next-date').onclick=()=>{viewedDate=nextDate(viewedDate,1);auto=false;render();};
 $('prev-month').onclick=()=>moveMonth(-1);$('next-month').onclick=()=>moveMonth(1);$('month-input').onchange=e=>{if(e.target.value)selectedMonth=e.target.value;render();};
 $('today-btn').onclick=()=>{if(tab==='month')selectedMonth=bangkokParts().date.slice(0,7);else{auto=true;viewedDate=bangkokParts().date;}render();};
 $('refresh-btn').onclick=sync;$('filter-btn').onclick=()=>{filterOpen=!filterOpen;renderFilter();};
 $('filter-panel').onchange=e=>{
 if(e.target.matches('.sub-check')){rolePrefs[e.target.value]=e.target.checked;setPreference(rolePrefsKey,rolePrefs);render();return;}
 if(!e.target.matches('.filter-check'))return;const opd=tab==='opd';let list=opd?selectedOpds:selectedDepts;list=e.target.checked?[...new Set([...list,e.target.value])]:list.filter(x=>x!==e.target.value);if(opd)selectedOpds=list;else selectedDepts=list;setPreference(opd?'opds-v4':'departments',list);render();};
 $('filter-panel').onclick=e=>{
 if(e.target.id==='sub-reset'){rolePrefs={};setPreference(rolePrefsKey,rolePrefs);render();return;}
 if(e.target.id==='filter-done'){filterOpen=false;renderFilter();return;}
 if(e.target.id!=='select-all')return;
 if(tab==='opd')selectedOpds=[...new Set([...OPD_GROUPS,'DENTAL'])];
 else selectedDepts=[...DEPT_ORDER];
 setPreference(tab==='opd'?'opds-v4':'departments',tab==='opd'?selectedOpds:selectedDepts);render();};
 $('screen').onclick=e=>{
 const clinic=e.target.closest('[data-clinic]');
 if(clinic){if(tab!=='month')selectedMonth=viewedDate.slice(0,7);clinicGroup=clinic.dataset.clinic;monthMode='clinic';tab='month';filterOpen=false;render();return;}
 const person=e.target.closest('[data-person]');
 if(person){personName=canonicalName(person.dataset.person);monthMode='person';selectedMonth=tab==='month'?selectedMonth:viewedDate.slice(0,7);tab='month';filterOpen=false;setPreference('monthPerson',personName);render();return;}
 const dept=e.target.closest('[data-month-dept]');
 if(dept){monthDept=dept.dataset.monthDept;setPreference('monthDept',monthDept);render();return;}
 const monthly=e.target.closest('[data-month-mode]');if(monthly){monthMode=monthly.dataset.monthMode;render();return;}
const orDay=e.target.closest('[data-or-day]');
 if(orDay){const day=Number(orDay.dataset.orDay);if(day>=1&&day<=5){viewedDate=nextDate(orWeekStart(viewedDate),day-1);auto=false;orLayout='day';setPreference('orLayout',orLayout);filterOpen=false;render();}return;}
 const orToggle=e.target.closest('[data-or-layout]');
 if(orToggle){orLayout=orToggle.dataset.orLayout==='week'?'week':'day';setPreference('orLayout',orLayout);render();return;}
 const mode=e.target.closest('[data-opd-mode]');if(mode){opdMode=mode.dataset.opdMode;filterOpen=false;render();return;}const b=e.target.closest('[data-dept]');if(b){monthDept=b.dataset.dept;monthMode='dept';selectedMonth=viewedDate.slice(0,7);tab='month';filterOpen=false;setPreference('monthDept',monthDept);render();}};
 $('screen').onchange=e=>{if(e.target.id==='month-person'){personName=canonicalName(e.target.value);setPreference('monthPerson',personName);render();return;}};
 window.addEventListener('online',()=>{sync();syncOpdHolidays();});document.addEventListener('visibilitychange',()=>{if(!document.hidden){render();if(Date.now()-Date.parse(data.syncedAt||0)>300000)sync();}});
 setInterval(updateBirthdayOverlay,1000); // strict 20:15 / 20:30 and half-hour boundaries
 setInterval(()=>{render();if(document.visibilityState==='visible'&&Date.now()-Date.parse(data.syncedAt||0)>300000)sync();},30000);
}
async function boot(){try{const cached=await loadSnapshot();if(cached?.entries?.length&&cached.spreadsheetId===config.spreadsheetId)data=cached.erFeed?overlayER(cached,cached.erFeed,ER_SYNC_CONFIG):cached;}catch{}data.opdHolidays=getPreference('opdHolidayDates',null);rebuild();init();
 const tv=/smart.?tv|hbbtv|tizen|webos|android tv|googletv|appletv|bravia|aft[a-z]/i.test(navigator.userAgent);
 const mobile=navigator.userAgentData?.mobile||/mobi|iphone|ipod|ipad|android/i.test(navigator.userAgent);
 updateFullscreenUI(tv||!mobile);
 if(navigator.onLine){sync();syncOpdHolidays();}if('serviceWorker'in navigator&&(location.protocol==='https:'||location.hostname==='localhost'))navigator.serviceWorker.register('./sw.js').catch(()=>{});}
boot();
