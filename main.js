// Mimi Runner — build v50 (stable start + spawn-at-landing off-screen)
//
// - Bouton "Nouvelle Partie" fiable (overlay cliquable + startGame global)
// - Chat: spawn quand Mimi atterrit sur la plateforme APRÈS le trou,
//   placé tout à droite de la plateforme (juste avant le prochain trou),
//   et UNIQUEMENT si ce point est hors-écran (sinon on attend).
//   Max 1 chat à l'écran; file d'attente si besoin.
// - Trous via scheduler (<=1 visible), écart > largeur écran pour cacher le spawn du chat
// - Timer 30s, tombe 1.5s, os doré 10% (+5), hitboxes serrées, saut légèrement réduit

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud') || {textContent:''};
const timerEl = document.getElementById('timer') || {textContent:''};
const startOverlay = document.getElementById('startOverlay') || null;
const startBtn = document.getElementById('startBtn') || null;
const bigScoreEl = document.getElementById('bigScore') || {style:{display:''}, textContent:''};

function resize(){
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  baseGroundY = canvas.height - 96;
}
let baseGroundY = 0;
resize(); window.addEventListener('resize', resize);

// --- IMAGES (.PNG exact) ---
const bg        = new Image(); bg.src        = 'paris.PNG';
const mimi      = new Image(); mimi.src      = 'Mimi.PNG';
const boneI     = new Image(); boneI.src     = 'bone.PNG';
const goldBoneI = new Image(); goldBoneI.src = 'goldbone.PNG';
const catI      = new Image(); catI.src      = 'cat.PNG';
const tombI     = new Image(); tombI.src     = 'tomb.PNG';

// --- Joueur ---
const GRAV = 0.55;
const player = { x: 140, y: 0, w: 56, h: 56, vy: 0, onGround:false, speed: 4 };
player.y = baseGroundY - player.h;

// --- Monde & état ---
let camX = 0, moveL=false, moveR=false;
let score = 0;
let bones = [];                  // {x,y,w,h,isGold,pts}
let holes = [];                  // {x,w}
let nextHoleX = null;            // position du prochain trou
let holeCount = 0;
let cat = null;                  // chat courant
let pendingCat = false;          // un chat en attente (si déjà un en cours)
let lastDeath = null;
let overlayTimeout = null;

// Flags atterrissage
let prevOverHole = false;
let requestCatSpawn = false;

// Trous
const HOLE_MIN_W = 60, HOLE_MAX_W = 120;
const HOLE_GAP_MARGIN = 160; // marge en plus de la largeur écran
let lastHoleEnd = -1e9;

// Chat
const CAT_SPEED = -0.9;
const CAT_SAFE_MARGIN = 140;
const CAT_WIDTH = 64, CAT_HEIGHT = 48;

let gameActive = false;
let timeLeft = 30;
let lastTs = 0;

// ---------- Os ----------
function spawnBone(){
  if(!gameActive) return;
  const gap = 180 + Math.random()*120;
  const x = camX + canvas.width + gap;
  const y = baseGroundY - (40 + Math.floor(Math.random()*70));
  const isGold = Math.random() < 0.10; // 10%
  const w = 28, h = 22;
  const pts = isGold ? 5 : 1;
  bones.push({x,y,w,h,isGold,pts});
}
const MAX_BONES = 300;
setInterval(()=>{
  spawnBone();
  if (bones.length > MAX_BONES) bones.splice(0, bones.length - MAX_BONES);
}, 500);

// ---------- Trous ----------
function countVisibleHoles(){
  const L = camX, R = camX + canvas.width;
  let c = 0;
  for(const h of holes){
    const right = h.x + h.w, left = h.x;
    if (right >= L && left <= R) c++;
  }
  return c;
}

// Scheduler: <=1 trou visible, prochain trou AU-DELÀ d'une largeur d'écran + marge
function scheduleHoleIfNeeded(){
  if (!gameActive) return;
  if (countVisibleHoles() === 0 && nextHoleX === null){
    const distance = canvas.width + HOLE_GAP_MARGIN;
    nextHoleX = Math.max(camX + canvas.width + distance, lastHoleEnd + distance);
  }
  if (nextHoleX !== null && (nextHoleX - camX) < canvas.width + 8){
    const w = Math.floor(HOLE_MIN_W + Math.random()*(HOLE_MAX_W - HOLE_MIN_W));
    holes.push({x: nextHoleX, w});
    lastHoleEnd = nextHoleX + w;
    holeCount++;
    nextHoleX = null;
    // Note: le chat ne spawn PAS ici; il spawnera à l'atterrissage (voir plus bas)
  }
}

// ---------- Chats ----------
// Spawn au moment de l’atterrissage sur la plateforme, tout à droite (juste avant le prochain trou)
function trySpawnCatAfterLanding(){
  if (!requestCatSpawn) return;
  if (cat){ pendingCat = true; requestCatSpawn = false; return; }
  if (typeof nextHoleX !== 'number' || nextHoleX === null) return; // on attend d’avoir la position

  // Position cible: bord droit de la plateforme actuelle
  let x = nextHoleX - CAT_WIDTH - 6;
  // Doit être hors-écran pour rester invisible au pop
  if ((x - camX) <= canvas.width + 2) return;

  // Parano: pas dans un trou
  for (const h of holes){
    if (x > h.x - 2 && x < h.x + h.w + 2){
      x = h.x + h.w + CAT_SAFE_MARGIN;
    }
  }

  cat = {x, y: baseGroundY - CAT_HEIGHT, w: CAT_WIDTH, h: CAT_HEIGHT, vy:0, vx: CAT_SPEED};
  requestCatSpawn = false;
}

// ---------- Contrôles ----------
document.addEventListener('keydown', e=>{
  if(e.code==='ArrowLeft')  moveL=true;
  if(e.code==='ArrowRight') moveR=true;
  if(e.code==='Space' || e.code==='ArrowUp') jump();
});
document.addEventListener('keyup', e=>{
  if(e.code==='ArrowLeft')  moveL=false;
  if(e.code==='ArrowRight') moveR=false;
});
const L=document.getElementById('left'),R=document.getElementById('right'),J=document.getElementById('jump');
['touchstart','mousedown'].forEach(ev=>{
  if (L) L.addEventListener(ev,e=>{e.preventDefault();moveL=true});
  if (R) R.addEventListener(ev,e=>{e.preventDefault();moveR=true});
  if (J) J.addEventListener(ev,e=>{e.preventDefault();jump()});
});
['touchend','touchcancel','mouseup','mouseleave'].forEach(ev=>{
  if (L) L.addEventListener(ev,()=>moveL=false);
  if (R) L && R.addEventListener(ev,()=>moveR=false);
});
// Saut légèrement réduit
function jump(){ if(gameActive && player.onGround){ player.vy=-9.2; player.onGround=false; } }

// ---------- Cycle de vie ----------
function startGame(){
  if (overlayTimeout){ clearTimeout(overlayTimeout); overlayTimeout = null; }
  gameActive = false;
  moveL = moveR = false;
  score = 0; hud.textContent = 'Os: 0';
  timeLeft = 30; timerEl.textContent = '30s'; lastTs = 0;
  lastDeath = null;
  camX = 0;
  bones.length = 0;
  holes.length = 0;
  nextHoleX = null;
  holeCount = 0;
  lastHoleEnd = -1e9;
  cat = null; pendingCat = false;
  prevOverHole = false; requestCatSpawn = false;

  player.x = 140; player.y = baseGroundY - player.h; player.vy = 0; player.onGround = true;

  for(let i=0;i<12;i++) spawnBone();
  scheduleHoleIfNeeded(); // planifie
  scheduleHoleIfNeeded(); // s'assure d'avoir le prochain trou en file

  bigScoreEl.style.display = 'none';
  gameActive = true;
  if (startOverlay) startOverlay.style.display = 'none';
}
window.startGame = startGame;
if (startBtn){
  const fire = (e)=>{ e.preventDefault(); e.stopPropagation(); startGame(); };
  ['click','touchstart','pointerup'].forEach(ev=> startBtn.addEventListener(ev, fire, {passive:false}));
}
if (startOverlay){
  ['click','touchstart','pointerup'].forEach(ev=> startOverlay.addEventListener(ev, (e)=>{
    if (e.target && e.target.id === 'startBtn') return;
    e.preventDefault(); e.stopPropagation(); startGame();
  }, {passive:false}));
}

// ---------- Fin de partie ----------
function showEndWithScore(){
  bigScoreEl.textContent = `Score : ${score} os`;
  bigScoreEl.style.display = 'block';
  timerEl.textContent = '30s';
  if (startOverlay) startOverlay.style.display = 'flex';
}
function die(){
  lastDeath = { x: camX + player.x, y: player.y };
  gameActive = false;
  if (overlayTimeout){ clearTimeout(overlayTimeout); }
  overlayTimeout = setTimeout(showEndWithScore, 1500);
}
function endByTimer(){
  lastDeath = null;
  gameActive = false;
  showEndWithScore();
}

// ---------- Boucle ----------
function loop(ts){
  if (gameActive){
    if (!lastTs) lastTs = ts;
    const dt = (ts - lastTs)/1000;
    timeLeft -= dt;
    lastTs = ts;
    if (timeLeft <= 0){
      timeLeft = 0; endByTimer();
    }
    timerEl.textContent = `${Math.ceil(timeLeft)}s`;
  } else {
    lastTs = ts;
  }

  if (gameActive){
    const worldX = camX + player.x;
    const overHole = holes.some(h => worldX + player.w*0.5 > h.x && worldX + player.w*0.5 < h.x + h.w);
    const groundY = overHole ? canvas.height + 1000 : baseGroundY;

    player.y += player.vy;
    if(player.y + player.h < groundY){ player.vy += GRAV; player.onGround=false; }
    else { player.vy = 0; player.y = groundY - player.h; player.onGround=true; }

    if (prevOverHole && !overHole && player.onGround && typeof nextHoleX === 'number') {
      // On vient d'atterrir sur une plateforme après un trou
      requestCatSpawn = true;
    }
    prevOverHole = overHole;

    if(player.y > canvas.height) die();

    if(moveR) camX += player.speed;
    if(moveL) camX = Math.max(0, camX - player.speed);
  }

  // Rendu
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = '#87c7ff'; ctx.fillRect(0,0,canvas.width,canvas.height);

  scheduleHoleIfNeeded();
  trySpawnCatAfterLanding();

  bones = bones.filter(b => (b.x - camX) > -300);
  holes = holes.filter(h => (h.x + h.w) > camX - 300);

  drawBackground();
  drawGround();
  drawMimi();
  drawBones();
  updateAndDrawCat();

  if (!gameActive && lastDeath && tombI.complete){
    const tombW = Math.min(canvas.width*0.35, 200);
    const tombH = tombW;
    const cx = canvas.width/2, cy = canvas.height/2;
    ctx.drawImage(tombI, cx - tombW/2, cy - tombH/2, tombW, tombH);
  }

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Dessin ----------
function drawBackground(){
  if(!bg.complete) return;
  const w=bg.width,h=bg.height;
  const scale = Math.max(canvas.height/h, 1);
  const dw = w*scale, dh = h*scale;
  const shift = (camX*0.5) % dw;
  for(let x=-shift; x<canvas.width; x+=dw) ctx.drawImage(bg, x, 0, dw, dh);
}

function drawGround(){
  const vis = holes
    .map(h => ({ sx: h.x - camX, ex: h.x - camX + h.w }))
    .filter(h => h.ex > 0 && h.sx < canvas.width)
    .sort((a,b) => a.sx - b.sx);

  const segments = [];
  let from = 0;
  for (const h of vis) {
    const a = Math.max(0, h.sx);
    const b = Math.min(canvas.width, h.ex);
    if (a > from) segments.push([from, a]);
    from = Math.max(from, b);
  }
  if (from < canvas.width) segments.push([from, canvas.width]);

  ctx.fillStyle = '#3b2a1d';
  for (const [a,b] of segments) {
    ctx.fillRect(a, baseGroundY, b - a, canvas.height - baseGroundY);
  }

  const tw=48, th=20;
  for (const [a,b] of segments) {
    let x = a - ((camX * 0.8) % tw);
    for (; x < b; x += tw) {
      const xx = Math.max(x, a);
      const w = Math.min(tw - 2, b - xx);
      if (w <= 0) continue;
      ctx.fillStyle = '#b8743b';
      ctx.fillRect(xx, baseGroundY - 20, w, th);
      ctx.strokeStyle = '#8b5a2b';
      ctx.strokeRect(xx + 0.5, baseGroundY - 20.5, w - 1, th - 1);
    }
  }
}

function drawMimi(){
  ctx.drawImage(mimi, player.x, player.y, player.w, player.h);
  ctx.font='16px system-ui,-apple-system'; ctx.fillStyle='#fff'; ctx.textAlign='center';
  ctx.fillText('Mimi', player.x+player.w/2, player.y-10);
}

function drawBones(){
  for(let i=bones.length-1;i>=0;i--){
    const b = bones[i];
    b.x -= (gameActive && moveR?player.speed:0);
    b.x += (gameActive && moveL?player.speed:0);
    const sx = b.x - camX;

    const img = b.isGold ? goldBoneI : boneI;
    ctx.drawImage(img, sx, b.y, b.w, b.h);

    const bPadX = b.w * 0.45;
    const bPadY = b.h * 0.50;
    const bx = sx + bPadX, by = b.y + bPadY;
    const bw = b.w - bPadX*2, bh = b.h - bPadY*2;

    if (gameActive && overlap(player.x,player.y,player.w,player.h, bx,by,bw,bh)){
      bones.splice(i,1);
      score += (b.pts || 1);
      hud.textContent = 'Os: ' + score;
    }
  }
}

function updateAndDrawCat(){
  if (!cat) return;
  if (gameActive){
    cat.x += cat.vx;
    cat.x -= (moveR?player.speed:0);
    cat.x += (moveL?player.speed:0);

    const cx = cat.x + cat.w*0.5;
    const overHole = holes.some(h => cx > h.x && cx < h.x + h.w);
    const gY = overHole ? canvas.height + 1000 : baseGroundY;
    if (cat.y + cat.h < gY){ cat.vy += GRAV; cat.y += cat.vy; } else { cat.vy = 0; cat.y = gY - cat.h; }

    if ((cat.x - camX) < -400 || cat.y > canvas.height){
      cat = null;
      return;
    }
  }
  if (!cat) return;
  const sx = cat.x - camX;
  if (catI.complete) ctx.drawImage(catI, sx, cat.y, cat.w, cat.h);

  const hitPadX = cat.w * 0.45;
  const hitPadY = cat.h * 0.50;
  const hx = sx + hitPadX;
  const hy = cat.y + hitPadY;
  const hw = cat.w - hitPadX * 2;
  const hh = cat.h - hitPadY * 2;

  if (gameActive && overlap(player.x,player.y,player.w,player.h, hx,hy,hw,hh)) die();
}

function overlap(ax,ay,aw,ah,bx,by,bw,bh){
  return ax < bx+bw && ax+aw > bx && ay < by+bh && ay+ah > by;
}
