import crypto from 'node:crypto';
import { auth, body, errorResponse, redis, reply, initialBoard, captures, simpleMoves, pieces, hasCapture, applyMove } from './_lib.js';
import { recordGameActivity } from './_retention.js';
import { submitAppSupport } from '../lib/support.js';

const keyFor = id => `checkers:offline:game:${id}`;
const activeFor = id => `checkers:offline:active:${id}`;
const statsFor = id => `checkers:stats:offline:${id}`;
const color = p => p & 3;
const king = p => (p & 4) !== 0;
const other = side => side === 1 ? 2 : 1;
const stateKey = s => s.turn + '|' + s.board.flat().join(',');
function legalMoves(s, side) {
  if (s.chain && s.chain.side === side) {
    const p = s.chain;
    return captures(s.board,p.r,p.c).map(move=>({from:{r:p.r,c:p.c},move}));
  }
  const forced = hasCapture(s.board,side), out=[];
  for (const p of pieces(s.board,side)) {
    const moves=forced?captures(s.board,p.r,p.c):simpleMoves(s.board,p.r,p.c);
    for(const move of moves) out.push({from:p,move});
  }
  return out;
}
function evaluate(board) {
  let score=0;
  for(let r=0;r<8;r++) for(let c=0;c<8;c++) {
    const p=board[r][c]; if(!p) continue;
    const v=king(p)?7:1;
    score+=(color(p)===2?1:-1)*v;
  }
  return score;
}
function advance(s,from,move) {
  const side=s.turn;
  s.board=applyMove(s.board,from,move);
  s.lastMove={from,to:{r:move.r,c:move.c},cap:move.cap||null};
  s.halfMoves=move.cap?0:s.halfMoves+1;
  const follow=move.cap?captures(s.board,move.r,move.c):[];
  if(follow.length) s.chain={side,r:move.r,c:move.c};
  else {s.chain=null;s.turn=other(side);}
  const k=stateKey(s);s.reps[k]=(s.reps[k]||0)+1;
  if(s.halfMoves>=100||s.reps[k]>=3){s.status='finished';s.winner='draw';}
  else if(!legalMoves(s,s.turn).length){s.status='finished';s.winner=side;}
}
function search(board,side,depth,alpha,beta,chain=null) {
  const state={board,turn:side,chain};
  const moves=legalMoves(state,side);
  if(!moves.length)return side===2?-100000:100000;
  if(depth<=0)return evaluate(board);
  let best=side===2?-Infinity:Infinity;
  for(const item of moves) {
    const next=board.map(row=>row.slice()),p=next[item.from.r][item.from.c];
    const b=applyMove(next,item.from,item.move);
    const follow=item.move.cap?captures(b,item.move.r,item.move.c):[];
    const nextChain=follow.length?{side,r:item.move.r,c:item.move.c}:null;
    const nextSide=nextChain?side:other(side);
    const value=search(b,nextSide,depth-1,alpha,beta,nextChain);
    if(side===2){best=Math.max(best,value);alpha=Math.max(alpha,best);}
    else {best=Math.min(best,value);beta=Math.min(beta,best);}
    if(alpha>=beta)break;
  }
  return best;
}
function computerTurn(s) {
  const computerMoves=[];
  const level=Math.min(4,Math.max(1,Number(s.aiLevel)||1));
  const depth=level>=4?5:level===3?4:level===2?3:2;
  let guard=0;
  while(s.status==='playing'&&s.turn===2&&guard++<80) {
    const moves=legalMoves(s,2);
    if(!moves.length){s.status='finished';s.winner=1;break;}
    let chosen=moves[0],best=-Infinity;
    for(const item of moves) {
      const b=applyMove(s.board,item.from,item.move);
      const follow=item.move.cap?captures(b,item.move.r,item.move.c):[];
      const chain=follow.length?{side:2,r:item.move.r,c:item.move.c}:null;
      const score=search(b,chain?2:1,depth-1,-Infinity,Infinity,chain);
      if(score>best){best=score;chosen=item;}
    }
    computerMoves.push({from:{...chosen.from},to:{r:chosen.move.r,c:chosen.move.c},cap:chosen.move.cap||null});
    advance(s,chosen.from,chosen.move);
    computerMoves[computerMoves.length-1].king=king(s.board[chosen.move.r][chosen.move.c]);
  }
  s.computerMoves=computerMoves;
}
async function recordStats(user,s,result) {
  if(s.statsRecorded)return;
  const lock='checkers:offline:stats-lock:'+user.id,token=crypto.randomUUID();
  if(await redis('SET',[lock,token,'NX','EX','8'])!=='OK')throw Object.assign(new Error('STATS_BUSY'),{status:409});
  try {
  const key=statsFor(user.id),raw=await redis('GET',[key]);
  let stats={id:String(user.id),name:user.name||'Игрок',username:user.username||'',photo:user.photo||'',games:0,wins:0,losses:0,draws:0};
  if(raw)try{stats={...stats,...JSON.parse(raw)}}catch{}
  // Migrate counters written by the earlier bug (win/loss/draw instead of wins/losses/draws).
  stats.wins=Number(stats.wins||stats.win||0);
  stats.losses=Number(stats.losses||stats.loss||0);
  stats.draws=Number(stats.draws||stats.draw||0);
  delete stats.win;delete stats.loss;delete stats.draw;
  stats.games=Number(stats.games||0)+1;
  const resultField=result==='win'?'wins':result==='loss'?'losses':'draws';
  stats[resultField]=Number(stats[resultField]||0)+1;
  stats.name=user.name||stats.name;stats.username=user.username||stats.username;stats.photo=user.photo||stats.photo;stats.updatedAt=Date.now();
  await redis('SET',[key,JSON.stringify(stats)]);
  s.statsRecorded=true;
  } finally {try{await redis('EVAL',["if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,lock,token])}catch{}}
}

async function handleOffline(user,data) {

  let lockKey='',lockToken='';
  try {
    const action=String(data.action||'').replace(/^offline_/,'');
    if(action==='start') {
      const rateKey='checkers:offline:start-rate:'+user.id;
      const attempts=Number(await redis('INCR',[rateKey])||0);
      if(attempts===1)await redis('EXPIRE',[rateKey,60]);
      if(attempts>8)return reply({ok:false,error:'START_RATE_LIMIT'},429);
      const activeId=await redis('GET',[activeFor(user.id)]);
      if(activeId){const activeRaw=await redis('GET',[keyFor(activeId)]);if(activeRaw){try{const activeGame=JSON.parse(activeRaw);if(activeGame.status==='playing')return reply({ok:true,game:publicState(activeGame),resumed:true})}catch{}}}
      const id=crypto.randomUUID(), now=Date.now();
      const s={id,userId:String(user.id),board:initialBoard(),turn:1,chain:null,halfMoves:0,reps:{},status:'playing',winner:null,lastMove:null,aiLevel:Math.min(4,Math.max(1,Number(data.aiLevel)||1)),createdAt:now,updatedAt:now,statsRecorded:false};
      s.reps[stateKey(s)]=1;
      await redis('SET',[keyFor(id),JSON.stringify(s),'EX','7200']);
      await redis('SET',[activeFor(user.id),id,'EX','7200']);
      return reply({ok:true,game:publicState(s)});
    }
    const id=String(data.gameId||'');
    if(!id)return reply({ok:false,error:'GAME_REQUIRED'},400);
    lockKey='checkers:offline:lock:'+id;lockToken=crypto.randomUUID();
    if(await redis('SET',[lockKey,lockToken,'NX','EX','8'])!=='OK')return reply({ok:false,error:'BUSY'},409);
    const raw=await redis('GET',[keyFor(id)]);
    if(!raw)return reply({ok:false,error:'GAME_NOT_FOUND'},404);
    const s=JSON.parse(raw);
    if(s.userId!==String(user.id))return reply({ok:false,error:'NOT_YOUR_GAME'},403);
    if(s.status!=='playing')return reply({ok:true,game:publicState(s)});
    if(action==='resign') {s.status='finished';s.winner=2;await recordStats(user,s,'loss');}
    else if(action==='move') {
      const from={r:Number(data.from?.r),c:Number(data.from?.c)},to={r:Number(data.to?.r),c:Number(data.to?.c)};
      if(![from.r,from.c,to.r,to.c].every(Number.isInteger)||![from.r,from.c,to.r,to.c].every(v=>v>=0&&v<8))return reply({ok:false,error:'BAD_MOVE'},400);
      if(s.turn!==1)return reply({ok:false,error:'NOT_YOUR_TURN'},409);
      const legal=legalMoves(s,1).filter(x=>x.from.r===from.r&&x.from.c===from.c).map(x=>x.move);
      const move=legal.find(x=>x.r===to.r&&x.c===to.c);
      if(!move)return reply({ok:false,error:'ILLEGAL_MOVE'},400);
      s.playerMove={from,to,cap:move.cap||null};
      s.computerMoves=[];
      advance(s,from,move);
      if(s.status==='playing'&&s.turn===2)computerTurn(s);
      if(s.status==='finished')await recordStats(user,s,s.winner==='draw'?'draw':s.winner===1?'win':'loss');
    } else return reply({ok:false,error:'BAD_ACTION'},400);
    s.updatedAt=Date.now();
    await redis('SET',[keyFor(id),JSON.stringify(s),'EX','7200']);
    return reply({ok:true,game:publicState(s)});
  } catch(error) {return errorResponse(error);}
  finally {if(lockKey&&lockToken)try{await redis('EVAL',["if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,lockKey,lockToken])}catch{}}
}
function publicState(s){return {id:s.id,board:s.board,turn:s.turn,chain:s.chain,status:s.status,winner:s.winner,halfMoves:s.halfMoves,lastMove:s.lastMove,playerMove:s.playerMove||null,computerMoves:s.computerMoves||[]};}

const statsKey = (id,mode='offline') => `checkers:stats:${mode}:${id}`;

function emptyStats(user){
  return { id:String(user.id), name:user.name||'Игрок', username:user.username||'', photo:user.photo||'', games:0, wins:0, losses:0, draws:0, updatedAt:Date.now() };
}

export async function OPTIONS(){return reply({ok:true});}

export async function GET(request){
  try{
    const url=new URL(request.url);
    const user=auth(request,url.searchParams.get('initData')||'');
    if(url.searchParams.get('leaderboard')==='1'){
      const mode=url.searchParams.get('mode')==='online'?'online':'offline';
      const disabled=false;
      const keys=disabled?[]:await redis('KEYS',[`checkers:stats:${mode}:*`]);
      const rows=[];
      for(const key of (keys||[])){
        const raw=await redis('GET',[key]);if(!raw)continue;
        try{
          const s=JSON.parse(raw);
          const hadLegacy=Object.prototype.hasOwnProperty.call(s,'win')||Object.prototype.hasOwnProperty.call(s,'loss')||Object.prototype.hasOwnProperty.call(s,'draw');
          if(hadLegacy){
            s.wins=Number(s.wins||s.win||0);s.losses=Number(s.losses||s.loss||0);s.draws=Number(s.draws||s.draw||0);
            delete s.win;delete s.loss;delete s.draw;
            await redis('SET',[key,JSON.stringify(s)]);
          }
          if(Number(s.games||0)>0)rows.push({id:String(s.id),name:s.name||'Игрок',username:s.username||'',photo:s.photo||'',games:Number(s.games||0),wins:Number(s.wins||0),losses:Number(s.losses||0),draws:Number(s.draws||0)});
        }catch{}
      }
      rows.sort((a,b)=>b.wins-a.wins||b.games-a.games||b.draws-a.draws||a.losses-b.losses||a.name.localeCompare(b.name,'ru'));
      const limit=Math.min(100,Math.max(1,Number(url.searchParams.get('limit')||100)));
      const leaderboard=rows.slice(0,limit).map((x,i)=>({...x,rank:i+1}));
      const me=leaderboard.find(x=>x.id===String(user.id));
      const seasonStartedAt=Number(await redis('GET',['checkers:season:startedAt'])||0);
      let seasonEndsAt=0;if(seasonStartedAt){const end=new Date(seasonStartedAt);const day=end.getDate();end.setDate(1);end.setMonth(end.getMonth()+1);const lastDay=new Date(end.getFullYear(),end.getMonth()+1,0).getDate();end.setDate(Math.min(day,lastDay));seasonEndsAt=end.getTime();}
      return reply({ok:true,mode,disabled,message:disabled?'Оффлайн-рейтинг временно отключён: проверка результатов против компьютера обновляется.':undefined,leaderboard,me:me||null,total:rows.length,season:{startedAt:seasonStartedAt,endsAt:seasonEndsAt}});
    }
    const raw=await redis('GET',[statsKey(user.id)]);
    let stats=null;try{stats=raw?JSON.parse(raw):null}catch{}
    const ticketRaw=await redis('GET',[`checkers:tournament:prize-battle:tickets:${user.id}`]);
    const tickets=Math.max(0,Math.floor(Number(ticketRaw)||0));
    return reply({ok:true,stats:stats||emptyStats(user),tickets});
  }catch(error){return errorResponse(error)}
}

export async function POST(request){
  try{
    const payload=await body(request);
    const user=auth(request,payload?.initData||'');
    if(String(payload?.action||'').startsWith('offline_'))return await handleOffline(user,payload);
    if(payload?.action==='support'){
      await submitAppSupport(user, String(payload.message||''));
      return reply({ok:true});
    }
    if(payload?.action==='reset_season'){
      if(String(user.id)!=='163701646')throw Object.assign(new Error('FORBIDDEN'),{status:403});
      const modes=['offline','online'];
      let resetCount=0;
      for(const mode of modes){
        const keys=await redis('KEYS',['checkers:stats:'+mode+':*']);
        for(const key of (Array.isArray(keys)?keys:[])){
          const raw=await redis('GET',[key]);
          if(!raw)continue;
          try{
            const stats=JSON.parse(raw);
            stats.games=0;stats.wins=0;stats.losses=0;stats.draws=0;
            stats.resultIds=[];stats.updatedAt=Date.now();
            await redis('SET',[key,JSON.stringify(stats)]);
            resetCount++;
          }catch{}
        }
      }
      const startedAt=Date.now();
      const end=new Date(startedAt);const day=end.getDate();end.setDate(1);end.setMonth(end.getMonth()+1);const lastDay=new Date(end.getFullYear(),end.getMonth()+1,0).getDate();end.setDate(Math.min(day,lastDay));const endsAt=end.getTime();
      await redis('SET',['checkers:season:startedAt',String(startedAt)]);
      await redis('SET',['checkers:season:endsAt',String(endsAt)]);
      return reply({ok:true,resetCount,startedAt,endsAt});
    }
    if(payload?.action==='record_result')return reply({ok:false,error:'CLIENT_RESULTS_NOT_ACCEPTED'},410);
    const now=Date.now(),key=`checkers:user:${user.id}`;
    const existingRaw=await redis('GET',[key]);let existing=null;
    if(existingRaw){try{existing=JSON.parse(existingRaw)}catch{}}
    const profile={id:String(user.id),name:user.name,username:user.username||'',photo:user.photo||'',createdAt:existing?.createdAt||Number(payload?.createdAt)||now,updatedAt:now,lastSeenAt:now,openCount:Math.max(0,Number(existing?.openCount)||0)+1};
    // Keep the account record permanently so older players remain visible in admin.
    await redis('SET',[key,JSON.stringify(profile)]);
    await redis('SET',[`checkers:presence:${user.id}`,'1','EX','120']);
    await recordGameActivity(user);
    return reply({ok:true,registered:Boolean(existing),isNew:!existing,user:profile});
  }catch(error){return errorResponse(error)}
}

export default {GET,POST,OPTIONS};
