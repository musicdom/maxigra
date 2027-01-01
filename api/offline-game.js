import crypto from 'node:crypto';
import { auth, body, errorResponse, redis, reply, initialBoard, captures, simpleMoves, pieces, hasCapture, applyMove } from './_lib.js';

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
  const side=s.turn, wasKing=king(s.board[from.r][from.c]);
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
  let guard=0;
  while(s.status==='playing'&&s.turn===2&&guard++<80) {
    const moves=legalMoves(s,2);
    if(!moves.length){s.status='finished';s.winner=1;break;}
    let chosen=moves[0],best=-Infinity;
    for(const item of moves) {
      const b=applyMove(s.board,item.from,item.move);
      const follow=item.move.cap?captures(b,item.move.r,item.move.c):[];
      const chain=follow.length?{side:2,r:item.move.r,c:item.move.c}:null;
      const score=search(b,chain?2:1,3,-Infinity,Infinity,chain);
      if(score>best){best=score;chosen=item;}
    }
    advance(s,chosen.from,chosen.move);
  }
}
async function recordStats(user,s,result) {
  if(s.statsRecorded)return;
  const lock='checkers:offline:stats-lock:'+user.id,token=crypto.randomUUID();
  if(await redis('SET',[lock,token,'NX','EX','8'])!=='OK')throw Object.assign(new Error('STATS_BUSY'),{status:409});
  try {
  const key=statsFor(user.id),raw=await redis('GET',[key]);
  let stats={id:String(user.id),name:user.name||'Игрок',username:user.username||'',photo:user.photo||'',games:0,wins:0,losses:0,draws:0};
  if(raw)try{stats={...stats,...JSON.parse(raw)}}catch{}
  stats.games=Number(stats.games||0)+1;
  stats[result]=Number(stats[result]||0)+1;
  stats.name=user.name||stats.name;stats.username=user.username||stats.username;stats.photo=user.photo||stats.photo;stats.updatedAt=Date.now();
  await redis('SET',[key,JSON.stringify(stats)]);
  s.statsRecorded=true;
  } finally {try{await redis('EVAL',["if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,lock,token])}catch{}}
}
export async function OPTIONS(){return reply({ok:true});}
export async function POST(request) {
  let lockKey='',lockToken='';
  try {
    const user=auth(request), data=await body(request), action=String(data.action||'');
    if(action==='start') {
      const rateKey='checkers:offline:start-rate:'+user.id;
      const attempts=Number(await redis('INCR',[rateKey])||0);
      if(attempts===1)await redis('EXPIRE',[rateKey,60]);
      if(attempts>8)return reply({ok:false,error:'START_RATE_LIMIT'},429);
      const activeId=await redis('GET',[activeFor(user.id)]);
      if(activeId){const activeRaw=await redis('GET',[keyFor(activeId)]);if(activeRaw){try{if(JSON.parse(activeRaw).status==='playing')return reply({ok:false,error:'GAME_ALREADY_ACTIVE'},409)}catch{}}}
      const id=crypto.randomUUID(), now=Date.now();
      const s={id,userId:String(user.id),board:initialBoard(),turn:1,chain:null,halfMoves:0,reps:{},status:'playing',winner:null,lastMove:null,createdAt:now,updatedAt:now,statsRecorded:false};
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
function publicState(s){return {id:s.id,board:s.board,turn:s.turn,chain:s.chain,status:s.status,winner:s.winner,halfMoves:s.halfMoves,lastMove:s.lastMove};}
export default {POST,OPTIONS};
