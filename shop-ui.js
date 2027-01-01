(()=>{ 
'use strict';
function esc(v){return String(v??'').replace(/[&<>\"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[m]))}
function errorText(e){if(e?.message==='PAYMENT_NOT_CONFIGURED')return'Оплата пока не настроена.';if(e?.message==='PAYMENT_REQUIRED')return'Покупка доступна после подтверждения оплаты.';if(e?.message==='MAX_INIT_DATA_REQUIRED')return'Откройте игру внутри MAX.';if(e?.message==='MAX_BOT_TOKEN_NOT_CONFIGURED')return'На сервере не настроена авторизация MAX.';if(e?.message==='REDIS_NOT_CONFIGURED')return'Сервис магазина временно недоступен.';if(e?.message==='INVALID_INIT_DATA'||e?.message==='INIT_DATA_EXPIRED')return'Сеанс MAX устарел. Закройте и заново откройте игру.';if(e?.message==='PAYMENT_OPEN_FAILED')return'Не удалось открыть страницу оплаты. Попробуйте ещё раз.';if(e?.message==='ITEM_NOT_OWNED')return'Сначала приобретите эту доску.';const code=String(e?.message||'UNKNOWN_ERROR');return /^[A-Za-z0-9_:-]{1,80}$/.test(code)?`Не удалось выполнить действие. Код: ${code}`:'Не удалось выполнить действие. Попробуйте ещё раз.'}

function confirmPurchase(item){
 return new Promise(resolve=>{
  document.getElementById('purchase-confirm-overlay')?.remove();
  const overlay=document.createElement('div');overlay.id='purchase-confirm-overlay';overlay.className='purchase-confirm-overlay';
  const title=String(item?.title||'Покупка'),desc=String(item?.desc||'Цифровой товар для игры «Шашки».');
  const price=Number(item?.price)||0,icon=String(item?.icon||'🛍️');
  const safe=v=>v.replace(/[&<>"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m]));
  overlay.innerHTML=`<section class="purchase-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="purchase-confirm-title"><button type="button" class="purchase-confirm-close" aria-label="Закрыть" data-purchase-cancel>×</button><div class="purchase-confirm-kicker">Подтверждение покупки</div><h2 id="purchase-confirm-title">Вы покупаете: ${safe(title)}</h2><div class="purchase-confirm-summary"><div class="purchase-confirm-icon">${icon}</div><div class="purchase-confirm-product"><strong>${safe(title)}</strong><span>${safe(desc)}</span></div><div class="purchase-confirm-price">${price.toLocaleString('ru-RU')} ₽</div></div><div class="purchase-confirm-payment"><span>К оплате</span><strong>${price.toLocaleString('ru-RU')} ₽</strong></div><div class="purchase-confirm-actions"><button type="button" class="purchase-confirm-cancel" data-purchase-cancel>Отмена</button><button type="button" class="purchase-confirm-accept" id="purchase-confirm-submit">Подтвердить</button></div><p class="purchase-confirm-note">После подтверждения откроется ЮMoney. Оплата ещё не выполнена.</p></section>`;
  document.body.appendChild(overlay);
  requestAnimationFrame(()=>overlay.classList.add('is-visible'));
  let settled=false;
  const finish=value=>{if(settled)return;settled=true;overlay.remove();document.removeEventListener('keydown',onKey);resolve(value)};
  const onKey=e=>{if(e.key==='Escape')finish(false)};
  overlay.querySelectorAll('[data-purchase-cancel]').forEach(el=>el.addEventListener('click',()=>finish(false)));
  overlay.querySelector('#purchase-confirm-submit')?.addEventListener('click',()=>finish(true));
  document.addEventListener('keydown',onKey);
  overlay.querySelector('#purchase-confirm-submit')?.focus();
 });
}
window.CheckersConfirmPurchase=confirmPurchase;

function openPayment(url){if(!url)return false;try{if(window.WebApp?.openLink){window.WebApp.openLink(url);return true}}catch{}try{const opened=window.open(url,'_blank','noopener,noreferrer');if(opened)return true}catch{}try{location.href=url;return true}catch{return false}}
const pendingPurchases=new Set();
const productDescriptions={
 board_90s:'Дополнительная игровая доска в стилистике СВО.',
 board_svo:'Дополнительная игровая доска в ретро-стиле 90-х.',
 board_max:'Фирменная игровая доска в стиле MAX.',
 board_orbita:'Дополнительная игровая доска в космическом стиле ОРБИТА.',
 board_5254:'Эксклюзивная зимняя доска с праздничным снежным оформлением.',
 master:'Постоянный доступ к максимальному уровню компьютера.',
 hints:'Пакет из 50 подсказок для сложных игровых позиций.',
 starter_pack:'Набор: 25 подсказок и две дополнительные доски — 90-е и СВО.',
 tournament_ticket:'Билет на турнир «Битва за призы». Покупка пока не подключена.'
};
function render(){
 const box=document.getElementById('shop-content'),shop=window.CheckersShop;if(!box||!shop)return;
 const s=shop.state||{},c=shop.catalog||{},boards=(shop.boardIds||[]).filter(id=>c[id]&&id!=='board_original');
 const extras=Object.entries(c).filter(([id])=>!boards.includes(id)&&id!=='board_original'&&id!=='starter_pack'&&id!=='tournament_ticket');
 const ticket=c.tournament_ticket,count=Array.isArray(s.owned)?s.owned.length:0;
 const card=(id,x)=>{const owned=shop.owned(id),selected=s.selectedBoard===id;return `<article class="store-product ${owned?'is-owned':''} ${selected?'is-selected':''}"><button type="button" class="store-product-art store-preview-trigger" data-preview-id="${esc(id)}" aria-label="Подробнее о доске ${esc(x.title)}"><img src="${esc(x.image)}" alt="${esc(x.title)}" loading="eager"><span class="store-product-label">${esc(x.tag||'ДОСКА')}</span><span class="store-preview-hint">⌕ Подробнее</span>${owned?'<span class="store-owned-mark">✓ В коллекции</span>':''}</button><div class="store-product-info"><div><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></div><button class="store-buy" data-shop-id="${esc(id)}">${owned?(selected?'✓ Выбрано':'Выбрать'):('Купить <b>'+Number(x.price).toLocaleString('ru-RU')+' ₽</b>')}</button></div></article>`};
 box.innerHTML=`<div class="store-shell"><header class="store-heading"><div><span class="store-eyebrow">КОЛЛЕКЦИЯ И УЛУЧШЕНИЯ</span><h2>Магазин</h2><p>Соберите свой стиль игры.</p></div><div class="store-balance"><span>В коллекции</span><strong>${count}</strong></div></header><nav class="store-categories"><a href="#store-boards">Доски</a><a href="#store-upgrades">Улучшения</a></nav><section id="store-boards" class="store-section"><div class="store-section-head"><div><span class="store-eyebrow">ВЫБЕРИТЕ ОФОРМЛЕНИЕ</span><h3>Игровые доски</h3></div><span class="store-section-count">${boards.length} предмета</span></div><div class="store-products-grid">${boards.map(id=>card(id,c[id])).join('')}</div><div class="store-original-row"><span>Базовая доска</span><strong>Оригинал</strong><span class="store-free">Бесплатно · доступна всегда</span></div></section>${ticket?`<section class="store-section"><div class="store-section-head"><div><span class="store-eyebrow">СОБЫТИЯ</span><h3>Турниры</h3></div></div><article class="store-feature-product"><div class="store-feature-icon">🏆</div><div><h3>${esc(ticket.title)}</h3><p>${esc(ticket.desc)}</p><span>Продажа пока не подключена</span></div><button disabled>Скоро</button></article></section>`:''}<section id="store-upgrades" class="store-section"><div class="store-section-head"><div><span class="store-eyebrow">ДОПОЛНИТЕЛЬНЫЕ ВОЗМОЖНОСТИ</span><h3>Улучшения</h3></div></div><div class="store-upgrades-grid">${extras.map(([id,x])=>{const owned=shop.owned(id),selected=s.selectedPieces===id,isHints=id==='hints';return `<article class="store-upgrade"><div class="store-upgrade-icon">${esc(x.icon||'✦')}</div><div class="store-upgrade-copy"><span class="store-product-label">${esc(x.tag||'УЛУЧШЕНИЕ')}</span><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p>${isHints?`<small>Ваш запас: <b>${Number(s.hints)||0}</b></small>`:''}</div><button class="store-buy" data-shop-id="${esc(id)}">${isHints?`50 шт. · ${x.price} ₽`:owned?(selected?'✓ Активно':'Использовать'):`Купить · ${x.price} ₽`}</button></article>`}).join('')}</div></section></div>`;
 box.querySelectorAll('[data-preview-id]').forEach(btn=>btn.addEventListener('click',()=>{const id=btn.dataset.previewId,item=c[id];if(!item)return;const owned=shop.owned(id),selected=s.selectedBoard===id;document.getElementById('store-preview-modal')?.remove();const modal=document.createElement('div');modal.id='store-preview-modal';modal.className='store-preview-modal';modal.innerHTML=`<button type="button" class="store-preview-backdrop" data-preview-close aria-label="Закрыть"></button><section class="store-preview-dialog" role="dialog" aria-modal="true" aria-label="${esc(item.title)}"><button type="button" class="store-preview-close" data-preview-close aria-label="Закрыть">×</button><div class="store-preview-image"><img src="${esc(item.image)}" alt="${esc(item.title)}"></div><span class="store-eyebrow">${esc(item.tag||'ИГРОВАЯ ДОСКА')}</span><h2>${esc(item.title)}</h2><p>${esc(item.desc)}</p><div class="store-preview-meta"><span>${owned?'Уже в вашей коллекции':'Цифровой предмет для игры'}</span><strong>${owned?(selected?'Выбрано':'В коллекции'):(Number(item.price).toLocaleString('ru-RU')+' ₽')}</strong></div><button type="button" class="store-preview-action" data-preview-buy="${esc(id)}">${owned?(selected?'✓ Выбрано':'Выбрать доску'):('Купить за '+Number(item.price).toLocaleString('ru-RU')+' ₽')}</button></section>`;document.body.appendChild(modal);requestAnimationFrame(()=>modal.classList.add('is-visible'));modal.querySelectorAll('[data-preview-close]').forEach(el=>el.addEventListener('click',()=>modal.remove()));modal.querySelector('[data-preview-buy]')?.addEventListener('click',()=>{modal.remove();box.querySelector('[data-shop-id="'+CSS.escape(id)+'"]')?.click()});const onEscape=e=>{if(e.key==='Escape'){modal.remove();document.removeEventListener('keydown',onEscape)}};document.addEventListener('keydown',onEscape)}));
  box.querySelectorAll('[data-shop-id]').forEach(btn=>btn.addEventListener('click',async()=>{
  const id=btn.dataset.shopId;if(pendingPurchases.has(id))return;const item=c[id];if(!item)return;btn.disabled=true;
  try{
   if(shop.owned(id)){if(boards.includes(id))await shop.selectBoard(id);else if(id==='gold')await shop.selectPieces(id);else if(id==='master')shop.setAI(4);render();return}
   const confirmed=await confirmPurchase({title:item.title,price:item.price,desc:productDescriptions[id]||item.desc,icon:item.icon||'🛍️'});if(!confirmed){btn.disabled=false;return}
   pendingPurchases.add(id);btn.textContent='Создаём заказ…';const order=await shop.buy(id);
   if(order?.sentToBot)showNotice('Сообщение с доской и кнопкой оплаты отправлено в бот MAX. Откройте чат с ботом.');
   else{const paymentUrl=order?.paymentUrl||order?.paymentOptions?.wallet;if(!paymentUrl)throw new Error('PAYMENT_NOT_CONFIGURED');showNotice('Заказ создан. Открываем оплату ЮMoney…');if(!openPayment(paymentUrl))throw new Error('PAYMENT_OPEN_FAILED')}
   render();
  }catch(e){console.error('[MAXIGRA SHOP] purchase failed:',e);showNotice(errorText(e));btn.disabled=false}finally{pendingPurchases.delete(id)}
 }));
}
function showNotice(text){let el=document.getElementById('shop-notice');if(!el){el=document.createElement('div');el.id='shop-notice';el.className='shop-notice';document.getElementById('shop-content')?.prepend(el)}el.textContent=text;el.style.display='block';clearTimeout(el._timer);el._timer=setTimeout(()=>el.style.display='none',3500)}
async function boot(){
 try{
  if(window.MaxAssetCache?.ready)await window.MaxAssetCache.ready;

  if(location.hash==='#reset-shop'){
   await window.CheckersShop?.resetForTest?.();
   history.replaceState(null,'',location.pathname+location.search);
   render();
   showNotice('Тестовый аккаунт сброшен: СВО и 90-е удалены, доступна только «Оригинал».');
  }else{
   await window.CheckersShop?.sync?.();
  }
 }catch(e){if(location.hash==='#reset-shop')showNotice(errorText(e))}
 render();window.addEventListener('max-profile-ready',render);window.addEventListener('shop-state-ready',render);window.addEventListener('max-assets-applied',render);window.addEventListener('max-assets-cached',render);document.addEventListener('click',e=>{if(e.target.closest('#shop-btn'))setTimeout(render,0)})
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();
})();
