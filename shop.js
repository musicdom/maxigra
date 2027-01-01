/* Магазин Русских шашек. Владение предметами хранится на сервере. */
(()=>{
'use strict';
const KEY='russian-checkers-account-v2';
const DEFAULT_BOARD='board_original';
const catalog={
  board_90s:{title:'СВО',price:299,image:'assets/boards/IMG_4486.jpeg',tag:'ДОСКА',desc:'Оформление в стилистике СВО.'},
  board_svo:{title:'90-е',price:299,image:'assets/boards/IMG_4487.jpeg',tag:'ДОСКА',desc:'Ретро-стиль с атмосферой классических 90-х.'},
  board_max:{title:'MAX',price:299,image:'assets/boards/IMG_4586.jpeg',tag:'ДОСКА',desc:'Фирменное оформление в стиле MAX.'},
  board_orbita:{title:'ОРБИТА',price:299,image:'assets/boards/IMG_4587.jpeg',tag:'ДОСКА',desc:'Космическое оформление в стиле ОРБИТА.'},
  board_5254:{title:'Новогодняя',price:1500,image:'assets/boards/IMG_5254.jpeg',tag:'ЭКСКЛЮЗИВ',desc:'Зимняя праздничная доска со снежным оформлением.'},
  board_original:{title:'Оригинал',price:0,image:'assets/boards/IMG_4589.jpeg',tag:'ДОСКА',desc:'Оригинальное оформление игры.'},
  master:{title:'Гроссмейстер',price:149,icon:'🏆',tag:'ИИ',desc:'Открывает максимальный уровень компьютера.'},
  hints:{title:'50 подсказок',price:99,icon:'💡',tag:'ПАКЕТ',desc:'50 подсказок для сложных позиций.'},
  starter_pack:{title:'Набор новичка',price:599,icon:'🎁',tag:'СТАРТ',desc:'25 подсказок + доски 90-е и СВО.'},
  tournament_ticket:{title:'Призовой турнир',price:199,icon:'🏆',tag:'БИЛЕТ',desc:'Билет на турнир «Битва за призы». Продажа скоро откроется.'}
};
const boardIds=['board_90s','board_svo','board_max','board_orbita','board_5254','board_original'];
// В MAX используем DeviceStorage для сохранения уже загруженных изображений между запусками.
if(window.MaxAssetCache?.ready){window.MaxAssetCache.ready.then(()=>{
 const cache=window.MaxAssetCache;
 Object.entries(catalog).forEach(([id,item])=>{const cached=cache.get(id);if(cached)item.image=cached});
 window.dispatchEvent(new CustomEvent('max-assets-applied'));
}).catch(()=>{})}
// Загружаем изображения досок заранее, чтобы при открытии магазина/игры они не появлялись с задержкой.
const PRELOAD_IMAGES=Object.values(catalog).map(item=>item.image).filter(Boolean);
function preloadImages(){
 PRELOAD_IMAGES.forEach(src=>{
  const img=new Image();
  img.decoding='async';
  img.loading='eager';
  img.src=src;
  if(img.decode)img.decode().catch(()=>{});
 });
}
preloadImages();
let local={};try{local=JSON.parse(localStorage.getItem(KEY)||'null')||{}}catch(e){}
const state=local;
state.owned=Array.isArray(state.owned)?state.owned:[];
state.selectedBoard=state.selectedBoard||DEFAULT_BOARD;
state.selectedPieces=state.selectedPieces||'default';
state.ai=Math.max(1,Math.min(4,Number(state.ai)||1));state.hints=Math.max(0,Number(state.hints)||0);state.games=Number(state.games)||0;state.wins=Number(state.wins)||0;state.losses=Number(state.losses)||0;state.draws=Number(state.draws)||0;state.coins=Math.max(0,Number(state.coins)||0);
const save=()=>{try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}};
function readParam(container,name){try{return new URLSearchParams(String(container||'').replace(/^#/,'')).get(name)||''}catch(e){return ''}}
function getInitData(){
 const direct=String(window.WebApp?.initData||'').trim();if(direct)return direct;
 const globals=[window.WebAppData,window.webAppData,window.MAX?.WebAppData,window.MAX?.initData];
 for(const value of globals){const data=String(value||'').trim();if(data)return data}
 try{const hashData=readParam(location.hash,'WebAppData');if(hashData)return hashData;const queryData=readParam(location.search,'WebAppData');if(queryData)return queryData}catch(e){}
 return '';
}
async function waitForInitData(timeout=5000){const started=Date.now();while(Date.now()-started<timeout){const data=getInitData();if(data)return data;await new Promise(r=>setTimeout(r,100))}return ''}
async function apiFetch(path,options={}){return window.maxigraFetch?window.maxigraFetch(path,options):fetch(window.maxigraApiUrl(path),options)}
let readyPromise=null;
function mergeServerState(serverState){
 const previousPieces=state.selectedPieces;
 Object.assign(state,serverState||{});
 state.owned=Array.isArray(state.owned)?state.owned:[];
 state.selectedBoard=state.selectedBoard&&state.owned.includes(state.selectedBoard)?state.selectedBoard:DEFAULT_BOARD;
 state.selectedPieces=serverState?.selectedPieces||previousPieces||'default';
 save();
 window.dispatchEvent(new CustomEvent('shop-state-ready',{detail:state}));
 return state;
}
async function sync(){
 if(readyPromise)return readyPromise;
 readyPromise=(async()=>{
  const init=await waitForInitData();if(!init)throw new Error('MAX_INIT_DATA_REQUIRED');
  try{await apiFetch('/api/shop/status',{method:'POST',headers:{'x-max-init-data':init},cache:'no-store'})}catch{}
  const r=await apiFetch('/api/shop',{headers:{'x-max-init-data':init},cache:'no-store'});
  const d=await r.json().catch(()=>({ok:false,error:'BAD_RESPONSE'}));if(!r.ok||!d.ok)throw new Error(d.error||`HTTP_${r.status}`);
  return mergeServerState(d.state||{});
 })().finally(()=>{readyPromise=null});return readyPromise;
}
const owned=id=>id==='default'||id===DEFAULT_BOARD||id==='board_original'||state.owned.includes(id)||id==='premium'&&state.owned.includes('premium');
async function request(action,id){
 const init=await waitForInitData();if(!init)throw new Error('MAX_INIT_DATA_REQUIRED');
 const r=await apiFetch('/api/shop',{method:'POST',headers:{'content-type':'application/json','x-max-init-data':init},body:JSON.stringify({action,id}),cache:'no-store'});
 const d=await r.json().catch(()=>({ok:false,error:'BAD_RESPONSE'}));if(!r.ok||!d.ok)throw new Error(d.error||`HTTP_${r.status}`);mergeServerState(d.state||{});return true;
}
async function createOrder(id){
 const init=await waitForInitData();if(!init)throw new Error('MAX_INIT_DATA_REQUIRED');
 const r=await apiFetch('/api/shop/order',{method:'POST',headers:{'content-type':'application/json','x-max-init-data':init},body:JSON.stringify({id}),cache:'no-store'});
 const d=await r.json().catch(()=>({ok:false,error:'BAD_RESPONSE'}));if(!r.ok||!d.ok)throw new Error(d.error||`HTTP_${r.status}`);return d.order;
}
async function buy(id){if(!catalog[id]||id===DEFAULT_BOARD)return false;if(id==='hints')return createOrder(id);if(owned(id))return false;if(catalog[id].price===0)return request('purchase',id);return createOrder(id)}
async function selectBoard(id){if(id===DEFAULT_BOARD||id==='board_original'){state.selectedBoard=DEFAULT_BOARD;save();try{await request('select',DEFAULT_BOARD)}catch{}return true}if(!owned(id))return false;return request('select',id)}
async function resetForTest(){
 const result=await request('reset-test','');
 state.owned=['board_original'];
 state.selectedBoard=DEFAULT_BOARD;
 state.resetAt=Number(result?.resetAt)||Date.now();
 save();
 window.dispatchEvent(new CustomEvent('shop-state-ready',{detail:state}));
 return true;
}
async function selectPieces(id){if(!owned(id))return false;return request('select',id)}
function setAI(n){return owned('master')&&((state.ai=Math.max(1,Math.min(4,Number(n)||1))),save(),true)}
function getProfile(){return {...state,owned:[...state.owned]}}
window.CheckersShop={catalog,state,boardIds,save,owned,buy,createOrder,selectBoard,selectPieces,setAI,getProfile,sync,getInitData,resetForTest,DEFAULT_BOARD};
save();sync().catch(()=>{});
})();
