import { auth, body, errorResponse, redis, reply } from './_lib.js';
import { send as sendMaxMessage } from '../lib/postings.js';

const ADMIN_ID='163701646';
const INVENTORY_KEY=id=>`checkers:shop:user:${id}`;
const TOURNAMENT_TICKETS_KEY=id=>`checkers:tournament:prize-battle:tickets:${id}`;
const USER_KEY_PREFIX='checkers:user:';
const TOURNAMENT_SETTINGS_KEY='checkers:tournament:prize-battle:settings:v1';
const TOURNAMENT_SETTINGS_DEFAULTS={title:'Битва за призы',lead:'Проверь свой уровень в русских шашках и поборись за призы. Купи билет, чтобы зарегистрировать участие в турнире.',startDate:'',endDate:'',datesNote:'Дата начала и окончания будут объявлены отдельно.',tableText:'Таблица и результаты появятся после объявления формата турнира.',rulesText:'Подробные правила, порядок определения победителей и выдачи призов будут опубликованы до старта.',prizeTitle:'Призы для лидеров',prizeText:'Фонд формируется из проданных билетов. Сумма и распределение призов будут опубликованы организатором до начала турнира.'};
const CATALOG={
  board_90s:{title:'СВО',image:'assets/boards/IMG_4486.jpeg'},board_svo:{title:'90-е',image:'assets/boards/IMG_4487.jpeg'},board_max:{title:'MAX',image:'assets/boards/IMG_4586.jpeg'},board_orbita:{title:'ОРБИТА',image:'assets/boards/IMG_4587.jpeg'},board_5254:{title:'Новогодняя',image:'assets/boards/IMG_5254.jpeg'},board_original:{title:'Оригинал',image:'assets/boards/IMG_4589.jpeg'}
};
const BOARD_IDS=Object.keys(CATALOG);
function escapeHtml(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function admin(request, initData=''){const user=auth(request,initData);if(String(user.id)!==ADMIN_ID)throw Object.assign(new Error('FORBIDDEN'),{status:403});return user;}
async function getUsers(){
 const keys=await redis('KEYS',[`${USER_KEY_PREFIX}*`]),out=[];
 for(const key of(Array.isArray(keys)?keys:[])){const raw=await redis('GET',[key]);if(!raw)continue;try{const v=JSON.parse(raw);if(v?.id)out.push(v)}catch{}}
 // Recover fields from older game-stat records if a room previously overwrote the profile.
 for(const user of out){
  if(user.photo&&user.username&&user.name&&user.createdAt&&user.lastSeenAt!==undefined&&user.openCount!==undefined)continue;
  for(const mode of ['offline','online']){try{const raw=await redis('GET',[`checkers:stats:${mode}:${user.id}`]);if(!raw)continue;const stats=JSON.parse(raw);user.name=user.name&&user.name!=='Игрок'?user.name:(stats.name||user.name||'Игрок');user.username=user.username||stats.username||'';user.photo=user.photo||stats.photo||'';}catch{}}
 }
 return out.sort((a,b)=>Number(b.lastSeenAt||0)-Number(a.lastSeenAt||0));
}
async function readInventory(id,reconcilePaid=false){
 const raw=await redis('GET',[INVENTORY_KEY(id)]);let state={};try{state=raw?JSON.parse(raw):{}}catch{}
 state.owned=Array.isArray(state.owned)?state.owned.filter(x=>BOARD_IDS.includes(x)):['board_original'];if(!state.owned.includes('board_original'))state.owned.push('board_original');
 state.selectedBoard=BOARD_IDS.includes(state.selectedBoard)&&state.owned.includes(state.selectedBoard)?state.selectedBoard:'board_original';state.resetAt=Number(state.resetAt)||0;
 if(reconcilePaid){
  let ids=[];try{const result=await redis('SMEMBERS',[`checkers:shop:orders:user:${id}`]);ids=Array.isArray(result)?result:[]}catch{}
  if(!ids.length){try{const keys=await redis('KEYS',['checkers:shop:order:*']);for(const key of(Array.isArray(keys)?keys:[])){try{const item=JSON.parse(await redis('GET',[key])||'null');if(String(item?.userId)===String(id))ids.push(String(item.id||String(key).split(':').pop()))}catch{}}}catch{}}
  let changed=false;
  for(const orderId of [...new Set(ids)]){try{const order=JSON.parse(await redis('GET',[`checkers:shop:order:${orderId}`])||'null');if(!order||String(order.userId)!==String(id)||order.status!=='paid'||Number(order.paidAt||order.createdAt||0)<=state.resetAt)continue;const item=String(order.itemId||'');if(BOARD_IDS.includes(item)&&!state.owned.includes(item)){state.owned.push(item);changed=true}if(item==='starter_pack'){for(const board of ['board_90s','board_svo'])if(!state.owned.includes(board)){state.owned.push(board);changed=true}}if(item==='master'&&Number(state.ai)!==4){state.ai=4;changed=true}}catch{}}
  if(changed)await saveInventory(id,state);
 }
 return state;
}
async function saveInventory(id,state){await redis('SET',[INVENTORY_KEY(id),JSON.stringify({owned:state.owned,selectedBoard:state.selectedBoard,selectedPieces:state.selectedPieces||'default',ai:Number(state.ai)||1,hints:Number(state.hints)||0,resetAt:Number(state.resetAt)||0})]);}
async function readStats(id,mode){
 const raw=await redis('GET',[`checkers:stats:${mode}:${id}`]);
 try{
  const s=raw?JSON.parse(raw):{};
  const wins=Math.max(0,Number(s.wins)||0),losses=Math.max(0,Number(s.losses)||0),draws=Math.max(0,Number(s.draws)||0);
  // Older records may have outcomes but no explicit games counter.
  const games=Math.max(0,Number(s.games)||0,wins+losses+draws);
  return {games,wins,losses,draws,updatedAt:Number(s.updatedAt)||0};
 }catch{return {games:0,wins:0,losses:0,draws:0,updatedAt:0}}
}
export async function OPTIONS(){return reply({ok:true});}
export async function GET(request){
 try{
  admin(request);const url=new URL(request.url),userId=String(url.searchParams.get('userId')||'');
  if(userId){
   const users=await getUsers(),user=users.find(u=>String(u.id)===userId);if(!user)return reply({ok:false,error:'USER_NOT_FOUND'},404);
   const [offline,online,shop,ticketRaw]=await Promise.all([readStats(userId,'offline'),readStats(userId,'online'),readInventory(userId,true),redis('GET',[TOURNAMENT_TICKETS_KEY(userId)])]);
   const tickets=Math.max(0,Number(ticketRaw)||0);
   let orderIds=[];try{const ids=await redis('SMEMBERS',[`checkers:shop:orders:user:${userId}`]);orderIds=Array.isArray(ids)?ids:[]}catch{}
   // Backward compatibility: older orders may exist without a per-user set index.
   if(!orderIds.length){try{const keys=await redis('KEYS',[`checkers:shop:order:*`]);for(const key of(Array.isArray(keys)?keys:[])){const raw=await redis('GET',[key]);if(!raw)continue;try{const order=JSON.parse(raw);if(String(order.userId)===userId)orderIds.push(String(order.id||String(key).split(':').pop()))}catch{}}}catch{}}
   const orders=[];for(const id of [...new Set(orderIds)]){try{const raw=await redis('GET',[`checkers:shop:order:${String(id)}`]);if(!raw)continue;const o=JSON.parse(raw);if(String(o.userId)!==userId)continue;if(o.status==='pending'&&Number(o.expiresAt||0)>0&&Date.now()>Number(o.expiresAt)){o.status='expired';o.expiredAt=Date.now();await redis('SET',[`checkers:shop:order:${String(id)}`,JSON.stringify(o)]);}orders.push({id:String(o.id||id),itemId:String(o.itemId||''),price:Number(o.price)||0,currency:String(o.currency||'RUB'),status:String(o.status||'pending'),createdAt:Number(o.createdAt)||0,paidAt:Number(o.paidAt)||0,expiredAt:Number(o.expiredAt)||0,operationId:String(o.operationId||''),paidAmount:Number(o.withdrawAmount??o.paidAmount)||0});}catch{}}
   orders.sort((a,b)=>b.createdAt-a.createdAt);
   return reply({ok:true,user,shop,tickets,stats:{offline,online},orders});
  }
  const users=await getUsers(),accounts=[];for(const u of users){const [shop,ticketRaw]=await Promise.all([readInventory(u.id),redis('GET',[TOURNAMENT_TICKETS_KEY(u.id)])]);accounts.push({...u,shop,tickets:Math.max(0,Number(ticketRaw)||0)});}
  return reply({ok:true,accounts,boards:CATALOG});
 }catch(error){return errorResponse(error);}
}
export async function POST(request){
 try{
  const p=await body(request);admin(request,p?.initData||'');const action=String(p?.action||'');
  if(action==='save-tournament-settings'){
   const startDate=String(p?.startDate||'').trim(),endDate=String(p?.endDate||'').trim();
   const validDate=value=>!value||/^\d{4}-\d{2}-\d{2}$/.test(value);
   if(!validDate(startDate)||!validDate(endDate))return reply({ok:false,error:'INVALID_DATE'},400);
   if(startDate&&endDate&&endDate<startDate)return reply({ok:false,error:'END_DATE_BEFORE_START'},400);
   const limits={title:100,lead:700,datesNote:500,tableText:1200,rulesText:3000,prizeTitle:100,prizeText:2000},settings={};
   for(const [key,max] of Object.entries(limits))settings[key]=String(p?.[key]??TOURNAMENT_SETTINGS_DEFAULTS[key]).trim().slice(0,max);
   settings.startDate=startDate;settings.endDate=endDate;settings.updatedAt=Date.now();settings.updatedBy=ADMIN_ID;
   await redis('SET',[TOURNAMENT_SETTINGS_KEY,JSON.stringify(settings)]);return reply({ok:true,settings});
  }
  const id=String(p?.userId||'');if(!id)return reply({ok:false,error:'USER_ID_REQUIRED'},400);
  if(action==='grant-ticket'||action==='revoke-ticket'){
   const amount=Math.max(1,Math.min(100,Math.floor(Number(p?.amount)||1)));
   const ticketsKey=TOURNAMENT_TICKETS_KEY(id);
   const participantKey=`checkers:tournament:prize-battle:participant:${id}`;
   const participantsKey='checkers:tournament:prize-battle:participants';
   const rawTickets=await redis('GET',[ticketsKey]);
   let legacyTickets=0;
   if(rawTickets===null||rawTickets===undefined){
    try{const participantRaw=await redis('GET',[participantKey]);legacyTickets=Number(JSON.parse(participantRaw||'{}').tickets)||0}catch{}
   }
   const current=rawTickets!==null&&rawTickets!==undefined?Math.max(0,Math.floor(Number(rawTickets)||0)):Math.max(0,Math.floor(legacyTickets));
   const tickets=action==='grant-ticket'?current+amount:Math.max(0,current-amount);
   // The canonical count is authoritative. Persist it before best-effort participant-list maintenance.
   await redis('SET',[ticketsKey,String(tickets)]);
   if(tickets>0){
    try{await redis('SADD',[participantsKey,id])}catch(error){console.error('Tournament participant index update failed:',error.message)}
    try{await redis('SET',[participantKey,JSON.stringify({userId:id,tickets,updatedAt:Date.now(),source:'admin'})])}catch(error){console.error('Tournament participant metadata update failed:',error.message)}
   }else{
    try{await redis('SREM',[participantsKey,id])}catch(error){console.error('Tournament participant index removal failed:',error.message)}
    try{await redis('DEL',[participantKey])}catch(error){console.error('Tournament participant metadata removal failed:',error.message)}
   }
   return reply({ok:true,userId:id,tickets,granted:action==='grant-ticket'?amount:0,removed:action==='revoke-ticket'?Math.min(current,amount):0});
  }
  if(action==='reset-offline-stats'){
   const key=`checkers:stats:offline:${id}`;
   const raw=await redis('GET',[key]);
   if(!raw)return reply({ok:true,userId:id,reset:false,previous:{games:0,wins:0,losses:0,draws:0}});
   let stats;try{stats=JSON.parse(raw)}catch{return reply({ok:false,error:'OFFLINE_STATS_INVALID'},409)}
   const archivedAt=Date.now();
   const archiveKey=`checkers:quarantine:offline-stats:${id}:${archivedAt}`;
   await redis('SET',[archiveKey,raw]);
   const previous={games:Number(stats.games)||0,wins:Number(stats.wins)||0,losses:Number(stats.losses)||0,draws:Number(stats.draws)||0};
   stats.games=0;stats.wins=0;stats.losses=0;stats.draws=0;stats.resultIds=[];
   stats.updatedAt=archivedAt;stats.quarantinedAt=archivedAt;stats.quarantinedReason='unverified_client_submitted_results';
   await redis('SET',[key,JSON.stringify(stats)]);
   return reply({ok:true,userId:id,reset:true,previous,archivedAt});
  }
  const state=await readInventory(id);
  if(action==='contact'){
   const users=await getUsers(),target=users.find(u=>String(u.id)===id);if(!target)return reply({ok:false,error:'USER_NOT_FOUND'},404);
   const name=escapeHtml(target.name||'Пользователь');await sendMaxMessage(ADMIN_ID,'👤 <a href="max://user/'+encodeURIComponent(id)+'">'+name+'</a>',null,'html');
   return reply({ok:true,userId:id});
  }
  if(action==='reset'){state.owned=['board_original'];state.selectedBoard='board_original';state.resetAt=Date.now();}
  else if(action==='grant'){const board=String(p?.boardId||'');if(!BOARD_IDS.includes(board))return reply({ok:false,error:'BOARD_NOT_FOUND'},404);if(!state.owned.includes(board))state.owned.push(board);}
  else if(action==='revoke'){const board=String(p?.boardId||'');if(board==='board_original')return reply({ok:false,error:'ORIGINAL_CANNOT_BE_REMOVED'},400);if(!BOARD_IDS.includes(board))return reply({ok:false,error:'BOARD_NOT_FOUND'},404);state.owned=state.owned.filter(x=>x!==board);if(state.selectedBoard===board)state.selectedBoard='board_original';state.resetAt=Date.now();}
  else return reply({ok:false,error:'BAD_ACTION'},400);
  await saveInventory(id,state);return reply({ok:true,userId:id,shop:state});
 }catch(error){return errorResponse(error);}
}
export default {GET,POST,OPTIONS};
