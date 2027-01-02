(()=>{
'use strict';
const E=window.CheckersEngine;if(!E)return;
const {W,B,K,color,isKing,copy,pieces,key,applyMove,captures,simpleMoves,hasCapture,legalFor,allMoves,minimax}=E,$=id=>document.getElementById(id);
let boardState=[],turn=W,selected=null,chain=null,gameOver=false,thinking=false,history=[],lastMove=null,halfMoves=0,repetitions=new Map(),aiTimer=null,hintTimer=null,stickerTimer=null,stickerNode=null,serverGameId='',requestBusy=false;
const board=$('board'),turnEl=$('turn-indicator'),whiteEl=$('white-score'),blackEl=$('black-score'),infoEl=$('capture-info'),thinkingEl=$('thinking');
const STICKER_BASE='assets/Стикеры/';
function showSticker(file,aiCapture=false,hold=false){
 if(window.CheckersOnline?.active)return;
 const screen=$('game-screen');if(!screen)return;
 if(!stickerNode){stickerNode=document.createElement('img');stickerNode.id='game-sticker';stickerNode.className='game-sticker';stickerNode.alt='';stickerNode.setAttribute('aria-hidden','true');screen.appendChild(stickerNode)}
 clearTimeout(stickerTimer);stickerNode.classList.remove('is-visible','is-ai-capture','is-held');if(aiCapture)stickerNode.classList.add('is-ai-capture');if(hold)stickerNode.classList.add('is-held');
 stickerNode.onload=()=>{stickerNode.classList.add('is-visible')};
 stickerNode.onerror=()=>{stickerNode.classList.remove('is-visible')};
 stickerNode.src=encodeURI(STICKER_BASE+file);
 if(!hold)stickerTimer=setTimeout(()=>stickerNode?.classList.remove('is-visible','is-held'),2800);
}
function prepareMoveAnimation(from,path,delay=0){
 const cell=board?.querySelector('.cell[data-r="'+from.r+'"][data-c="'+from.c+'"]');
 const piece=cell?.querySelector('.piece');if(!piece||!Array.isArray(path)||!path.length)return null;
 return {clone:piece.cloneNode(true),rect:piece.getBoundingClientRect(),path,delay};
}
function playMoveAnimations(items){
 (items||[]).filter(Boolean).forEach(item=>{
  const clone=item.clone,rect=item.rect;
  const final=item.path[item.path.length-1];
  const finalPiece=final?board?.querySelector('.cell[data-r="'+final.r+'"][data-c="'+final.c+'"] .piece'):null;
  (async()=>{
   let hiddenPiece=null;
   try{
    // Put the moving copy on screen and hide its final rendered counterpart immediately.
    // Delaying only the motion (not insertion) prevents the piece from blinking out.
    clone.style.cssText+=';position:fixed!important;left:'+rect.left+'px;top:'+rect.top+'px;width:'+rect.width+'px!important;height:'+rect.height+'px!important;margin:0!important;z-index:9999!important;pointer-events:none!important;will-change:transform!important';
    document.body.appendChild(clone);
    if(finalPiece){hiddenPiece=finalPiece;finalPiece.style.visibility='hidden';}
    if(item.delay)await new Promise(resolve=>setTimeout(resolve,item.delay));
    let currentLeft=rect.left,currentTop=rect.top;
    for(let i=0;i<item.path.length;i++){
     const cell=board?.querySelector('.cell[data-r="'+item.path[i].r+'"][data-c="'+item.path[i].c+'"]');if(!cell)continue;
     const target=cell.getBoundingClientRect();
     const nextLeft=target.left+(target.width-rect.width)/2,nextTop=target.top+(target.height-rect.height)/2;
     const dx=nextLeft-currentLeft,dy=nextTop-currentTop;
     const animation=clone.animate([{transform:'translate3d(0,0,0)'},{transform:'translate3d('+dx+'px,'+dy+'px,0)'}],{duration:420,easing:'cubic-bezier(.22,.61,.36,1)',fill:'forwards'});
     await animation.finished;
     currentLeft=nextLeft;currentTop=nextTop;
     clone.style.left=currentLeft+'px';clone.style.top=currentTop+'px';
     animation.cancel();
    }
   }catch(error){console.warn('Checkers move animation interrupted:',error)}
   finally{clone.remove();if(hiddenPiece)hiddenPiece.style.visibility=''}
  })();
 });
}
function applyTheme(){
 if(!board)return;
 const s=window.CheckersShop?.state||{};
 board.dataset.board=s.selectedBoard||'default';
 board.dataset.pieces=s.selectedPieces||'default';
}
function render(){
 if(!board)throw new Error('GAME_BOARD_ELEMENT_MISSING');
 applyTheme();
 board.innerHTML='';
 const possible=selected?legalFor(turn,selected.r,selected.c,boardState,!!chain):[];
 for(let r=0;r<8;r++)for(let c=0;c<8;c++){
  const cell=document.createElement('button');cell.type='button';cell.className='cell '+((r+c)%2?'cell-dark':'cell-light');cell.dataset.r=r;cell.dataset.c=c;
  if(selected&&selected.r===r&&selected.c===c)cell.classList.add('selected');
  if(possible.some(m=>m.r===r&&m.c===c))cell.classList.add('possible');
  if(lastMove&&((lastMove.from.r===r&&lastMove.from.c===c)||(lastMove.to.r===r&&lastMove.to.c===c)))cell.classList.add('last-move');
  const p=boardState[r][c];
  if(p){const piece=document.createElement('span');piece.className='piece '+(color(p)===W?'piece-white':'piece-black')+(isKing(p)?' piece-king':'');if(window.CheckersShop?.state?.selectedPieces==='gold')piece.classList.add('piece-gold');if(isKing(p))piece.textContent='♛';cell.appendChild(piece)}
  board.appendChild(cell)
 }
}
function update(){
 const boardReady=Array.isArray(boardState)&&boardState.length===8&&boardState.every(row=>Array.isArray(row)&&row.length===8);
 if(whiteEl)whiteEl.textContent=boardReady?pieces(W,boardState).length:0;if(blackEl)blackEl.textContent=boardReady?pieces(B,boardState).length:0;
 if(turnEl)turnEl.textContent=turn===W?'Белые':'Компьютер';
 const turnBox=turnEl?.closest('.turn-box');
 if(turnBox){
  const yourTurn=turn===W&&!thinking&&!gameOver;
  const isThinking=thinking&&!gameOver;
  turnBox.classList.toggle('is-your-turn',yourTurn);
  turnBox.classList.toggle('is-thinking',isThinking);
  const prev=turnBox.dataset.state||'';
  const next=yourTurn?'your':isThinking?'thinking':'idle';
  if(next!==prev){turnBox.dataset.state=next;turnBox.classList.remove('turn-arrived');void turnBox.offsetWidth;if(next!=='idle')turnBox.classList.add('turn-arrived')}
 }
 const mandatory=boardReady&&!chain&&hasCapture(turn,boardState),captureState=chain?'chain':mandatory?'mandatory':'';
 if(infoEl){infoEl.className='player-label capture-info'+(captureState?' capture-info--'+captureState:'');infoEl.textContent=chain?'Продолжайте взятие':mandatory?'Взятие обязательно':'';}
 if(thinkingEl){thinkingEl.className='player-label thinking-indicator';thinkingEl.textContent=thinking?'Компьютер думает':'';}
 const mc=$('move-count');if(mc)mc.textContent=Math.floor(halfMoves/2)+1;const h=$('shop-hints');if(h&&window.CheckersShop)h.textContent=window.CheckersShop.state.hints||0;const soundEl=$('sound-toggle');if(soundEl)soundEl.textContent=localStorage.getItem('checkers-sound')==='off'?'🔇':'🔊'
}
function snapshot(){return{b:copy(boardState),turn,last:lastMove?JSON.parse(JSON.stringify(lastMove)):null,half:halfMoves,reps:Array.from(repetitions.entries())}}
function restore(s){clearTimeout(aiTimer);boardState=copy(s.b);turn=s.turn;selected=chain=null;gameOver=false;thinking=false;lastMove=s.last;halfMoves=s.half;repetitions=new Map(s.reps||[]);render();update()}
function sound(type){if(localStorage.getItem('checkers-sound')==='off')return;try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;const ac=new AC(),o=ac.createOscillator(),g=ac.createGain();o.frequency.value={move:420,capture:650,start:260,win:850,draw:300,hint:700}[type]||400;o.connect(g);g.connect(ac.destination);g.gain.setValueAtTime(.035,ac.currentTime);g.gain.exponentialRampToValueAtTime(.001,ac.currentTime+.1);o.start();o.stop(ac.currentTime+.1);setTimeout(()=>ac.close(),150)}catch(e){}}
function record(){const k=key(boardState,turn);repetitions.set(k,(repetitions.get(k)||0)+1)}
function aiMove(){if(gameOver)return;const legal=allMoves(B,boardState);if(!legal.length){finish('Белые');return}const level=Number(window.CheckersShop?.state?.ai||1);const depth=level>=4?5:level===3?4:level===2?3:2;thinking=true;update();showSticker('Думаю.png');clearTimeout(aiTimer);aiTimer=setTimeout(()=>{if(gameOver)return;let best=legal[0],bestScore=-Infinity;for(const m of legal){const v=minimax(m.board,W,depth-1,-Infinity,Infinity);if(v>bestScore){bestScore=v;best=m}}history.push(snapshot());const sequence=best.sequence||[best.move];const isCaptureSeries=sequence.filter(x=>x.cap).length>1;let step=0,seriesStickerShown=false;const playStep=()=>{if(gameOver)return;const m=sequence[step];const from=step===0?best.from:{r:best.sequence[step-1].r,c:best.sequence[step-1].c};const wasKing=isKing(boardState[from.r][from.c]);boardState=applyMove(boardState,from,m);const becameKing=!wasKing&&isKing(boardState[m.r][m.c]);lastMove={from,to:{r:m.r,c:m.c}};halfMoves=m.cap?0:halfMoves+1;sound(m.cap?'capture':'move');if(becameKing)showSticker('Я дамка.png',true);else if(m.cap){if(isCaptureSeries){if(!seriesStickerShown){showSticker('Попался.png',true,true);seriesStickerShown=true}if(step===sequence.length-1)showSticker('Попался.png',true,false)}else showSticker('Ой.png',true)}render();update();step++;if(step<sequence.length){aiTimer=setTimeout(playStep,m.cap?1000:850);return}turn=W;record();thinking=false;render();update();checkEnd()};playStep()},level>=4?1250:level===3?1100:level===2?950:850)}
function checkEnd(){if(gameOver)return;if(!allMoves(turn,boardState).length){finish(turn===W?'Чёрные':'Белые');return}if(repetitions.get(key(boardState,turn))>=3||halfMoves>=100)finish('Ничья')}
function finish(result){if(gameOver)return;gameOver=true;thinking=false;clearTimeout(aiTimer);sound(result==='Ничья'?'draw':'win');update();setTimeout(()=>resultModal(result),120)}
function resultModal(result){let box=$('game-result');if(!box){box=document.createElement('div');box.id='game-result';box.className='game-result';document.body.appendChild(box)}const win=result==='Белые',draw=result==='Ничья',title=draw?'Ничья':win?'Победа':'Поражение',icon=draw?'🤝':win?'🏆':'♟',accent=draw?'draw':win?'win':'loss',whiteCount=pieces(W,boardState).length,blackCount=pieces(B,boardState).length;box.className='game-result show result-'+accent;box.innerHTML='<div class="result-card"><div class="result-icon">'+icon+'</div><div class="result-kicker">ПАРТИЯ ЗАВЕРШЕНА</div><div class="result-title">'+title+'</div><div class="result-sub">'+(draw?'Обе стороны сыграли вничью':win?'Вы одержали победу над компьютером':'Компьютер одержал победу')+'</div><div class="result-score"><div><b>'+whiteCount+'</b><span>ВАШИ ШАШКИ</span></div><i>:</i><div><b>'+blackCount+'</b><span>КОМПЬЮТЕР</span></div></div><div class="result-actions"><button class="btn btn--primary" id="result-new">Новая партия</button><button class="btn btn--secondary" id="result-menu">В меню</button></div></div>';$('result-new').onclick=()=>{box.classList.remove('show');startGame()};$('result-menu').onclick=()=>{box.classList.remove('show');stopGame();showScreen('menu-screen')}}
function showScreen(id){document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));$(id)?.classList.add('active')}
function stopGame(){clearTimeout(aiTimer);clearTimeout(stickerTimer);stickerNode?.classList.remove('is-visible');thinking=false;selected=chain=null}
async function startGame(){
 let phase='prepare';
 clearTimeout(stickerTimer);if(stickerNode)stickerNode.classList.remove('is-visible');
 if(requestBusy)return;requestBusy=true;
 try{
  phase='read-auth';
  const init=window.CheckersShop?.getInitData?.()||window.WebApp?.initData||'';
  if(!init)throw new Error('MAX_INIT_DATA_REQUIRED');
  phase='sync-shop';
  try{await window.CheckersShop?.sync?.()}catch(syncError){console.warn('Shop state sync failed before offline start:',syncError)}
  phase='prepare-board';
  applyTheme();
  showScreen('game-screen');thinking=true;update();
  const request={method:'POST',headers:{'content-type':'application/json','x-max-init-data':init},body:JSON.stringify({action:'offline_start',aiLevel:Number(window.CheckersShop?.state?.ai||1),initData:init}),cache:'no-store'};
  phase='request-server';
  const response=window.maxigraFetch?await window.maxigraFetch('/api/profile',request):await fetch(window.maxigraApiUrl('/api/profile'),request);
  phase='parse-server-response';
  const data=await response.json().catch(()=>({ok:false,error:'BAD_RESPONSE'}));
  if(!response.ok||!data?.ok)throw new Error(data?.error||('HTTP_'+response.status));
  const game=data?.game;
  if(!game||typeof game!=='object')throw new Error('INVALID_GAME_RESPONSE: сервер подтвердил запуск, но не вернул объект партии');
  if(!Array.isArray(game.board)||game.board.length!==8||!game.board.every(row=>Array.isArray(row)&&row.length===8))throw new Error('INVALID_GAME_BOARD: сервер вернул некорректную игровую доску');
  if(!game.id)throw new Error('INVALID_GAME_ID: в ответе сервера отсутствует номер партии');
  phase='render-server-game';
  serverGameId=String(game.id);applyServerGame(game);sound('start');
 }catch(error){console.error('Offline game start failed at '+phase+':',error,error?.stack);showToast(error.message==='MAX_INIT_DATA_REQUIRED'?'Не получены данные авторизации MAX.':'Не удалось начать партию ('+phase+'): '+(error.message||String(error)||'ошибка сервера'));showScreen('menu-screen')}
 finally{requestBusy=false;thinking=false;update()}
}
function applyServerGame(game,animations=[]){
 boardState=game.board.map(row=>row.slice());turn=Number(game.turn||1);chain=game.chain||null;selected=chain?{r:chain.r,c:chain.c}:null;
 halfMoves=Number(game.halfMoves||0);lastMove=game.lastMove||null;gameOver=false;thinking=false;render();update();playMoveAnimations(animations);
 if(game.status==='finished'){const result=game.winner==='draw'?'Ничья':Number(game.winner)===1?'Белые':'Чёрные';finish(result)}
}
async function sendOfflineMove(from,to){
 if(requestBusy||gameOver||!serverGameId)return;
 const init=window.WebApp?.initData||'';if(!init){showToast('Сессия MAX не найдена');return}
 requestBusy=true;thinking=true;update();showSticker('Думаю.png');
 try{
  const response=await fetch(window.maxigraApiUrl('/api/profile'),{method:'POST',headers:{'content-type':'application/json','x-max-init-data':init},body:JSON.stringify({action:'offline_move',gameId:serverGameId,from,to,initData:init})});
  const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||'MOVE_REJECTED');
  clearTimeout(stickerTimer);stickerNode?.classList.remove('is-visible','is-held','is-ai-capture');
  clearTimeout(stickerTimer);stickerNode?.classList.remove('is-visible','is-held','is-ai-capture');
  const game=data.game,animations=[];
  const playerMove=game?.playerMove||{from,to};
  const playerAnimation=prepareMoveAnimation(playerMove.from,[playerMove.to],0);if(playerAnimation)animations.push(playerAnimation);
  const computerMoves=Array.isArray(game?.computerMoves)?game.computerMoves:[];
  let captureCount=computerMoves.filter(move=>move.cap).length;
  let promoted=computerMoves.some(move=>move.king);
  if(computerMoves.length){
   const first=computerMoves[0],path=computerMoves.map(move=>move.to);
   const aiAnimation=prepareMoveAnimation(first.from,path,390);if(aiAnimation)animations.push(aiAnimation);
   if(promoted)showSticker('Я дамка.png',true);
   else if(captureCount>1)showSticker('Попался.png',true);
   else if(captureCount===1)showSticker('Ой.png',true);
  }
  applyServerGame(game,animations);sound(game?.lastMove?.cap?'capture':'move');
 }catch(error){clearTimeout(stickerTimer);stickerNode?.classList.remove('is-visible','is-held','is-ai-capture');showToast(error.message==='ILLEGAL_MOVE'?'Недопустимый ход.': 'Не удалось проверить ход. Повторите попытку.')}
 finally{requestBusy=false;thinking=false;update()}
}
function choose(r,c){
 if(window.CheckersOnline?.active||requestBusy)return;
 if(gameOver||thinking||turn!==W)return;
 const p=boardState[r][c];
 if(selected){
  const m=legalFor(W,selected.r,selected.c,boardState,!!chain).find(x=>x.r===r&&x.c===c);
  if(m){const from={...selected};selected=null;sendOfflineMove(from,{r,c});return}
  if(!chain&&p&&color(p)===W){selected={r,c};render()}return;
 }
 if(p&&color(p)===W&&(!hasCapture(W,boardState)||captures(r,c,boardState).length)){selected={r,c};render()}
}
function hint(){if(gameOver||thinking||turn!==W)return;const s=window.CheckersShop?.state;if(s&&Number(s.hints||0)<=0){showToast('Подсказки закончились');return}const m=allMoves(W,boardState)[0];if(!m)return;if(s){s.hints--;window.CheckersShop.save()}selected=m.from;render();const target=board.querySelector('.cell[data-r="'+m.move.r+'"][data-c="'+m.move.c+'"]');if(target)target.classList.add('hint');clearTimeout(hintTimer);hintTimer=setTimeout(render,1800);update();sound('hint')}
function showToast(text){let t=$('checkers-toast');if(!t){t=document.createElement('div');t.id='checkers-toast';t.className='checkers-toast';document.body.appendChild(t)}t.textContent=text;t.style.display='block';clearTimeout(t._timer);t._timer=setTimeout(()=>t.style.display='none',1800)}
async function resign(){if(gameOver||thinking||requestBusy||!serverGameId)return;if(!window.confirm('Сдаться и завершить партию?'))return;const init=window.WebApp?.initData||'';if(!init)return;requestBusy=true;try{const response=await fetch(window.maxigraApiUrl('/api/profile'),{method:'POST',headers:{'content-type':'application/json','x-max-init-data':init},body:JSON.stringify({action:'offline_resign',gameId:serverGameId,initData:init})});const data=await response.json();if(!response.ok||!data.ok)throw new Error(data.error||'RESIGN_FAILED');applyServerGame(data.game)}catch{showToast('Не удалось завершить партию.')}finally{requestBusy=false}}
window.CheckersOffline={resign,leave:()=>{stopGame();showScreen('menu-screen')}};
function toggleSound(){const off=localStorage.getItem('checkers-sound')==='off';localStorage.setItem('checkers-sound',off?'on':'off');update()}
function addControls(){const footer=document.querySelector('.bottom-controls');if(!footer)return;const soundButton=$('sound-btn')||$('sound-toggle');if(soundButton){soundButton.onclick=toggleSound;soundButton.setAttribute('aria-label','Звук')}const resignButton=$('resign-btn');if(resignButton)resignButton.onclick=resign}
if(board)board.addEventListener('click',e=>{const cell=e.target.closest('.cell');if(cell)choose(Number(cell.dataset.r),Number(cell.dataset.c))});
$('play-btn').onclick=startGame;$('rules-play').onclick=startGame;$('rules-back').onclick=()=>showScreen('menu-screen');$('back-btn').onclick=()=>{stopGame();showScreen('menu-screen')};$('new-game-btn').onclick=startGame;$('hint-btn').onclick=hint;
try{window.WebApp?.ready?.();window.WebApp?.expand?.()}catch(e){}
addControls();
window.addEventListener('shop-state-ready',applyTheme);
})();
