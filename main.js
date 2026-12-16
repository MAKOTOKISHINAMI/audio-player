import * as THREE from 'three';
import { bakeCubes, placeModel, instanceSize, parseTint, GD_TO_THREE, D2R } from './gd.js';

const $ = s => document.querySelector(s);
const status = $('#status'), loadtext = $('#loadtext');

// ---------------- 元プロジェクトから取れなかった設定(必要ならここを調整) ----------------
// 面テクスチャを「タイル状に繰り返す」立方体。scene-data.json には繰り返し設定が含まれていないため推定。
const REPEAT_OBJECTS = new Set(['大理石', '壁2', 'Floor', '屋根']);
// 面の画像の向き。多くの立方体は 'Z'(縦面で画像の上が上)。壁2のみ 'Y'。
const ORIENT_Y = new Set(['壁2']);
// 半透明で描くもの
const GLASS = new Set(['ガラス', '窓']);
// 当たり判定を持つ立方体
const SOLID = new Set(['黒壁白壁', '壁2', '外壁', '外壁正面', '大理石', 'トイレ', 'ガラス']);
// 描画しない(プレイヤーの目印)
const HIDDEN = new Set(['Camera']);
const EYE_HEIGHT = 2.2;       // 床上面からの目の高さ(m)
const PLAYER_RADIUS = 0.45;
const WALK_SPEED = 4.2;

// ---------------- three.js 基本 ----------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia('(pointer:coarse)').matches ? 1.25 : 1.7));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xa9cdee);
scene.fog = new THREE.Fog(0xa9cdee, 80, 260);
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, .05, 300);
camera.rotation.order = 'YXZ';
scene.add(new THREE.HemisphereLight(0xfff3e0, 0x8a8070, 1.7));
const sun = new THREE.DirectionalLight(0xffffff, 1.1); sun.position.set(-25, 45, 20); scene.add(sun);

// GDevelop座標のまま入れて、world行列で three(y-up, m)へ変換する
const world = new THREE.Group();
world.matrixAutoUpdate = false;
world.matrix.copy(GD_TO_THREE);
scene.add(world);

// ---------------- データ ----------------
const data = await fetch('./scene-data.json').then(r => r.json());
const enc = p => encodeURI(p);

// テクスチャ(縮小画像を textures.json に内蔵。元画像サイズはタイル計算用に保持)
const TEX = await fetch('./textures.json').then(r => r.json());
const texLoader = new THREE.TextureLoader();
const texCache = new Map();
const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
async function loadTex(path) {
  if (texCache.has(path)) return texCache.get(path);
  const e = TEX[path];
  const p = e ? texLoader.loadAsync(e.src).then(t => {
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = anisotropy; return t;
  }).catch(() => null) : Promise.resolve(null);
  texCache.set(path, p); return p;
}

// ---------------- 実物写真に合わせた手描きテクスチャ ----------------
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function toTex(c) { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; }
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
// 商品棚の引き出し前面: 段ボール色の枠 + 窓 + ラベル (0=青 1=オレンジ 2=空)
function drawerTexture(variant) {
  const [c, g] = mkCanvas(256, 128);
  g.fillStyle = '#d9a95c'; g.fillRect(0, 0, 256, 128);
  for (let k = 0; k < 500; k++) { g.fillStyle = rnd() < .5 ? 'rgba(255,230,170,.18)' : 'rgba(90,50,10,.15)'; g.fillRect(rnd() * 256, rnd() * 128, 2, 2); }
  g.fillStyle = 'rgba(255,235,180,.55)'; g.fillRect(0, 0, 256, 4); g.fillRect(0, 0, 4, 128);
  g.fillStyle = 'rgba(80,45,10,.45)'; g.fillRect(0, 124, 256, 4); g.fillRect(252, 0, 4, 128);
  if (variant === 3) {                                                     // 最下段: 無地の扉(わずかな目地)
    g.strokeStyle = 'rgba(90,55,15,.35)'; g.lineWidth = 3; g.strokeRect(10, 10, 236, 108);
    g.fillStyle = 'rgba(255,235,185,.10)'; g.fillRect(13, 13, 230, 102);
    return toTex(c);
  }
  const x0 = 24, y0 = 18, w = 208, h = 92;
  g.fillStyle = '#4a2f12'; g.fillRect(x0, y0, w, h);                       // 窓の奥(影)
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x0, y0, w, 7); g.fillRect(x0, y0, 7, h);
  if (variant < 2) {
    const col = variant === 0 ? '#1f55c4' : '#f08418';
    g.fillStyle = col; g.fillRect(x0 + 10, y0 + 9, w - 20, h - 22);        // ラベル
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(x0 + 40, y0 + 46, 26, 31, 0, 0, 7); g.fill();   // 白い丸(商品写真)
    for (let k = 0; k < 4; k++) { g.fillStyle = ['#d33', '#333', '#e9a', '#e92'][k]; g.beginPath(); g.arc(x0 + 30 + (k % 2) * 20, y0 + 36 + ((k / 2) | 0) * 22, 6, 0, 7); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,.92)'; g.fillRect(x0 + 80, y0 + 20, 100, 9); g.fillRect(x0 + 80, y0 + 38, 70, 6); g.fillRect(x0 + 80, y0 + 52, 90, 5); g.fillRect(x0 + 80, y0 + 66, 60, 5);
  } else {
    const gr = g.createLinearGradient(0, y0, 0, y0 + h); gr.addColorStop(0, '#8d6b42'); gr.addColorStop(1, '#3b2a18');
    g.fillStyle = gr; g.fillRect(x0 + 8, y0 + 8, w - 16, h - 16);
  }
  g.fillStyle = 'rgba(255,255,255,.14)'; g.beginPath(); g.moveTo(x0, y0 + h); g.lineTo(x0 + 70, y0); g.lineTo(x0 + 110, y0); g.lineTo(x0 + 40, y0 + h); g.fill();   // ガラスの反射
  return toTex(c);
}
// 天井: 炭色の壁紙(細い筋目)。実物写真に合わせる。端でつながるよう上下左右にずらして描く
function ceilingTexture() {
  const [c, g] = mkCanvas(256, 256);
  g.fillStyle = '#423c37'; g.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 420; k++) {
    const x = rnd() * 256, y = rnd() * 256, len = 18 + rnd() * 50, ang = -1.05 + (rnd() - .5) * .35;
    g.strokeStyle = rnd() < .6 ? 'rgba(210,190,170,' + (.03 + rnd() * .05) + ')' : 'rgba(10,8,6,' + (.08 + rnd() * .08) + ')'; g.lineWidth = 1;
    for (const ox of [-256, 0, 256]) for (const oy of [-256, 0, 256]) { g.beginPath(); g.moveTo(x + ox, y + oy); g.lineTo(x + ox + Math.cos(ang) * len, y + oy + Math.sin(ang) * len); g.stroke(); }
  }
  return toTex(c);
}
// 2階以上の床: 灰色の市松カーペット(1枚=50cm角、2x2で100cm)
function carpetTexture() {
  const [c, g] = mkCanvas(256, 256);
  for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
    const light = (tx + ty) % 2 === 0;
    g.fillStyle = light ? '#c9cbd0' : '#8f929a'; g.fillRect(tx * 128, ty * 128, 128, 128);
    g.save(); g.beginPath(); g.rect(tx * 128, ty * 128, 128, 128); g.clip();      // 織り目は自分のマスの中だけに描く
    g.strokeStyle = light ? 'rgba(255,255,255,.35)' : 'rgba(255,255,255,.18)'; g.lineWidth = 1;     // 織り目
    for (let k = -128; k < 128; k += 4) { g.beginPath(); if (tx === ty) { g.moveTo(tx * 128 + k, ty * 128); g.lineTo(tx * 128 + k + 128, ty * 128 + 128); } else { g.moveTo(tx * 128 + k + 128, ty * 128); g.lineTo(tx * 128 + k, ty * 128 + 128); } g.stroke(); }
    g.restore();
  }
  g.strokeStyle = 'rgba(0,0,0,.18)'; g.lineWidth = 2; g.strokeRect(1, 1, 254, 254); g.beginPath(); g.moveTo(128, 0); g.lineTo(128, 256); g.moveTo(0, 128); g.lineTo(256, 128); g.stroke();
  return toTex(c);
}
const cubes = data.instances.filter(i => i.kind === 'cube' && !HIDDEN.has(i.name));
// 実物の写真に合わせた補正 (不要なら該当行を消すと元データどおりに戻る)
const hash01 = i => Math.abs(Math.sin(i.x * 12.9898 + i.y * 78.233 + i.z * 37.719) * 43758.5453) % 1;
// 実物: 最下段=無地の扉 / 下の2〜3段=空の窓が多い / 上の段=ラベル(通路の片側は青、反対側はオレンジ)
function drawerVariant(i) {
  const L = Math.round((i.z - 60) / 30), h = hash01(i), label = i.angle === 180 ? 1 : 0;
  if (L <= 0) return 3;
  if (L === 1) return h < .8 ? 2 : label;
  if (L === 2) return h < .5 ? 2 : label;
  return h < .12 ? 2 : label;
}
for (const i of cubes) {
  if (i.name === '商品棚') i.faces = { ...i.faces, bottom: 'proc:drawer' + drawerVariant(i), top: i.faces.front };   // 前面=窓付き、背面(top)は無地の段ボール色             // 引き出しの前面(通路側)に窓とラベル
  else if (i.name === '屋根' && i.z >= 450) { i.visible = { ...i.visible, back: true }; i.faces = { ...i.faces, back: 'proc:ceiling' }; }   // 天井(下側)
  else if (i.name === 'Floor') i.faces = { ...i.faces, front: 'proc:carpet' };                          // 灰色の市松カーペット
  else if (i.name === '大理石' && i.d <= 30 && i.rx % 180 === 0) i.faces = { ...i.faces, front: '' };      // 階段の踏面は白(大理石は蹴上げ側)
}
const texPaths = [...new Set(cubes.flatMap(i => Object.entries(i.faces).filter(([f, p]) => p && i.visible[f]).map(([, p]) => p)))];
let n = 0;
const texs = new Map();
await Promise.all(texPaths.map(async p => { texs.set(p, await loadTex(p)); loadtext.textContent = `画像を読み込み中… ${++n}/${texPaths.length}`; }));
for (const v of [0, 1, 2, 3]) texs.set('proc:drawer' + v, drawerTexture(v));
texs.set('proc:carpet', carpetTexture());
texs.set('proc:ceiling', ceilingTexture());
const texInfo = p => p === 'proc:carpet' ? { w: 100, h: 100 } : p === 'proc:ceiling' ? { w: 200, h: 200 } : TEX[p] && texs.get(p) ? { w: TEX[p].w, h: TEX[p].h } : null;

// ---------------- 立方体(マテリアルごとに1メッシュへ焼き込み) ----------------
loadtext.textContent = '建物を組み立て中…';
const matCache = new Map();
function getMaterial(b) {
  const { path, i } = b.meta;
  const key = b.key;
  if (matCache.has(key)) return matCache.get(key);
  const glass = GLASS.has(i.name);
  const opts = { color: parseTint(i.tint).multiply(i.name === 'wood' ? new THREE.Color(1.9, 1.2, 1.0) : new THREE.Color(1, 1, 1)), map: path ? texs.get(path) || null : null, side: THREE.FrontSide };
  if (glass) { opts.transparent = true; opts.depthWrite = false; }
  else if (/\.png$/i.test(path)) opts.alphaTest = .05;
  const m = i.materialType === 'Basic' ? new THREE.MeshBasicMaterial(opts)
    : new THREE.MeshStandardMaterial({ ...opts, roughness: .9, metalness: 0 });
  matCache.set(key, m); return m;
}
const batches = bakeCubes(cubes, {
  texInfo,
  orientationOf: name => ORIENT_Y.has(name) ? 'Y' : 'Z',
  repeatOf: name => REPEAT_OBJECTS.has(name),
  matKey: (i, face) => [i.faces[face] || '-', i.materialType, i.tint, GLASS.has(i.name) ? 'g' : '', REPEAT_OBJECTS.has(i.name) ? 'r' : ''].join('|'),
});
for (const b of batches.values()) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
  g.setIndex(b.idx.length > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
  const mesh = new THREE.Mesh(g, getMaterial(b));
  mesh.frustumCulled = false;       // 焼き込みメッシュは範囲が広いので常時描画
  if (GLASS.has(b.meta.i.name)) mesh.renderOrder = 2;
  world.add(mesh);
}


// ---------------- ダウンライト(天井の丸い照明) ----------------
{
  const pos = [];
  for (const i of cubes) if (i.name === '屋根' && i.z >= 450 && i.z <= 520) {
    const nx = Math.max(1, Math.floor(i.w / 260)), ny = Math.max(1, Math.floor(i.h / 260));
    for (let a = 0; a < nx; a++) for (let b = 0; b < ny; b++) pos.push([(i.x + (a + .5) * i.w / nx) / 100, i.z / 100 - .02, (i.y + (b + .5) * i.h / ny) / 100]);
  }
  const geo = new THREE.CircleGeometry(.14, 16); geo.rotateX(Math.PI / 2);          // 下向き
  const lamps = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: 0xfff1cc }), pos.length);
  const m = new THREE.Matrix4(); pos.forEach((p, k) => lamps.setMatrixAt(k, m.makeTranslation(p[0], p[1], p[2])));
  lamps.frustumCulled = false; scene.add(lamps);
}

// ---------------- 当たり判定(壁のOBB, GD座標) ----------------
const solids = cubes.filter(i => SOLID.has(i.name)).map(i => ({
  cx: i.x + i.w / 2, cy: i.y + i.h / 2, hw: i.w / 2, hh: i.h / 2, a: i.angle * D2R, z0: i.z, z1: i.z + i.d,
  rotated: i.rx % 360 !== 0 || i.ry % 360 !== 0,
}));

// ---------------- 3Dモデル (元GLBを軽量化して頂点カラーに焼き込んだもの) ----------------
const b64 = str => { const bin = atob(str), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); return u.buffer; };
const lin = new Float32Array(256); for (let k = 0; k < 256; k++) { const c = k / 255; lin[k] = c <= .04045 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4); }
const MODELS = await fetch('./models.json').then(r => r.json());
const modelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .75, metalness: 0, side: THREE.DoubleSide });
const modelInsts = data.instances.filter(i => i.kind === 'model' && i.model && MODELS[i.model]);
const models = new Map();
for (const [url, m] of Object.entries(MODELS)) {
  const q = new Uint16Array(b64(m.pos)), pos = new Float32Array(q.length);
  for (let k = 0; k < q.length; k++) pos[k] = m.min[k % 3] + q[k] / 65535 * m.span[k % 3];
  const c8 = new Uint8Array(b64(m.col)), col = new Float32Array(c8.length);
  for (let k = 0; k < c8.length; k++) col[k] = lin[c8[k]];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(m.idx32 ? new Uint32Array(b64(m.idx)) : new Uint16Array(b64(m.idx)), 1));
  g.computeVertexNormals();
  g.boundingBox = new THREE.Box3(new THREE.Vector3(...m.bmin), new THREE.Vector3(...m.bmax));   // 元モデルの寸法のまま正規化する
  g.boundingSphere = new THREE.Sphere(g.boundingBox.getCenter(new THREE.Vector3()), g.boundingBox.getSize(new THREE.Vector3()).length() / 2);
  models.set(url, new THREE.Mesh(g, modelMat));
}
const modelObjs = [];
for (const i of modelInsts) {
  const m = models.get(i.model); if (!m) continue;
  const o = placeModel(m, i, data.objects[i.name], instanceSize(i));
  world.add(o); modelObjs.push({ o, x: i.x / 100, z: i.y / 100, r: Math.max(...instanceSize(i)) / 100 });
}
const MODEL_VIEW_DIST = 60;   // m。これより遠いGLBは描画しない(iPad負荷対策)

// ---------------- プレイヤー ----------------
const start = data.camera;                     // GD座標 (x,y,z,angle)
// スタート位置の床上面(Floorの上面)を探す
const floors = cubes.filter(i => i.name === 'Floor' && start.x >= i.x && start.x <= i.x + i.w && start.y >= i.y && start.y <= i.y + i.h);
const floorTop = floors.length ? Math.max(...floors.map(f => f.z + f.d)) : start.z;
let feetY = floorTop / 100, vy = 0;           // 足元の高さ(m)と落下速度
camera.position.set(start.x / 100, feetY + EYE_HEIGHT, start.y / 100);
// GDの前方向は (cos a, sin a) → three(x, z)。three のカメラは yaw=0 で -z を向く
let yaw = -(start.angle * D2R + Math.PI / 2), pitch = 0;
camera.rotation.set(pitch, yaw, 0);
let clip = true;
const setClip = v => { clip = v; $('#clipBtn').textContent = '壁: ' + (v ? 'ON' : 'OFF'); };
$('#clipBtn').onclick = () => setClip(!clip);

// ---------------- 床の当たり判定: 上面が水平な立方体の上に立つ(段差・階段・落下) ----------------
const NOT_FLOOR = new Set(['商品棚', 'Camera', 'ガラス', '窓', '屋根']);
const floorBoxes = cubes.filter(i => !NOT_FLOOR.has(i.name) && i.rx % 180 === 0 && i.ry % 180 === 0 && i.w > 5 && i.h > 5).map(i => ({
  cx: i.x + i.w / 2, cy: i.y + i.h / 2, hw: i.w / 2, hh: i.h / 2, a: i.angle * D2R, top: (i.z + i.d) / 100,
}));
const STEP_UP = 0.55, GRAVITY = 24, FALL_LIMIT = -60;
function groundHeight(x, z) {                      // x,z: three座標(m)。足元+STEP_UP以下で最も高い上面
  const gx = x * 100, gy = z * 100; let best = null;
  for (const f of floorBoxes) {
    if (f.top > feetY + STEP_UP || (best !== null && f.top <= best)) continue;
    const c = Math.cos(-f.a), sn = Math.sin(-f.a), dx = gx - f.cx, dy = gy - f.cy;
    if (Math.abs(dx * c - dy * sn) <= f.hw && Math.abs(dx * sn + dy * c) <= f.hh) best = f.top;
  }
  return best;
}
function updateVertical(dt) {
  const g = groundHeight(camera.position.x, camera.position.z);
  if (!clip) { camera.position.y = feetY + EYE_HEIGHT; return; }      // 壁OFF中は高さ固定(自由に歩ける)
  if (g !== null && feetY <= g + 0.02 && vy <= 0) { feetY += Math.min(g - feetY, 12 * dt + 0.05) ; if (g - feetY < 0.001) feetY = g; vy = 0; }
  else { vy -= GRAVITY * dt; feetY += vy * dt; if (g !== null && feetY <= g) { feetY = g; vy = 0; } }
  if (feetY < FALL_LIMIT) { feetY = floorTop / 100; vy = 0; camera.position.x = start.x / 100; camera.position.z = start.y / 100; }
  camera.position.y = feetY + EYE_HEIGHT;
}

function collide() {
  if (!clip) return;
  const px = camera.position.x * 100, py = camera.position.z * 100;
  const r = PLAYER_RADIUS * 100, zlo = feetY * 100 + 40, zhi = (feetY + EYE_HEIGHT) * 100;
  let x = px, y = py;
  for (let pass = 0; pass < 2; pass++) for (const s of solids) {
    if (s.z1 < zlo || s.z0 > zhi) continue;
    const c = Math.cos(-s.a), sn = Math.sin(-s.a);
    const dx = x - s.cx, dy = y - s.cy;
    const lx = dx * c - dy * sn, ly = dx * sn + dy * c;
    const qx = Math.max(-s.hw, Math.min(s.hw, lx)), qy = Math.max(-s.hh, Math.min(s.hh, ly));
    let ox = lx - qx, oy = ly - qy, d = Math.hypot(ox, oy);
    if (d >= r) continue;
    if (d < 1e-6) {          // 箱の中に入った場合は最も近い辺へ押し出す
      const ex = s.hw - Math.abs(lx), ey = s.hh - Math.abs(ly);
      if (ex < ey) { ox = Math.sign(lx || 1); oy = 0; d = -ex; } else { ox = 0; oy = Math.sign(ly || 1); d = -ey; }
    } else { ox /= d; oy /= d; }
    const push = r - d, nx = lx + ox * push, ny = ly + oy * push;
    const c2 = Math.cos(s.a), s2 = Math.sin(s.a);
    x = s.cx + nx * c2 - ny * s2; y = s.cy + nx * s2 + ny * c2;
  }
  camera.position.x = x / 100; camera.position.z = y / 100;
}

// ---------------- 入力 ----------------
loadtext.parentElement.style.display = 'none';
status.textContent = '';
const keys = {};
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'KeyC') setClip(!clip); if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault(); });
addEventListener('keyup', e => keys[e.code] = false);
let locked = false;
renderer.domElement.addEventListener('click', () => { if (matchMedia('(pointer:fine)').matches) renderer.domElement.requestPointerLock?.(); });
document.addEventListener('pointerlockchange', () => locked = document.pointerLockElement === renderer.domElement);
document.addEventListener('mousemove', e => { if (locked) { yaw -= e.movementX * .0022; pitch -= e.movementY * .0022; pitch = Math.max(-1.45, Math.min(1.45, pitch)); camera.rotation.set(pitch, yaw, 0); } });
// ---- タッチ操作: 画面左40%=移動(押した場所にスティックが出る) / 右60%=見回し ----
const joy = $('#joystick'), stick = $('#stick');
const isTouch = matchMedia('(pointer:coarse)').matches;
let joyId = null, jx = 0, jy = 0, jox = 0, joy0 = 0, lookId = null, lastX = 0, lastY = 0;
const JOY_MAX = 50, LOOK_SENS = 0.0065;
function setJoy(e) {
  let dx = e.clientX - jox, dy = e.clientY - joy0; const len = Math.hypot(dx, dy);
  if (len > JOY_MAX) { dx = dx / len * JOY_MAX; dy = dy / len * JOY_MAX; }
  jx = dx / JOY_MAX; jy = dy / JOY_MAX;
  stick.style.transform = `translate(${dx}px,${dy}px)`;
}
function endTouch(e) {
  if (e.pointerId === joyId) { joyId = null; jx = jy = 0; stick.style.transform = ''; joy.style.opacity = '.45'; }
  if (e.pointerId === lookId) lookId = null;
}
const cv = renderer.domElement;
cv.addEventListener('pointerdown', e => {
  if (e.pointerType !== 'touch') return;
  if (e.clientX < innerWidth * .4 && joyId === null) {
    joyId = e.pointerId; jox = e.clientX; joy0 = e.clientY;
    joy.style.display = 'block'; joy.style.opacity = '.9';
    joy.style.left = (jox - 58) + 'px'; joy.style.top = (joy0 - 58) + 'px'; joy.style.bottom = 'auto';
    cv.setPointerCapture(e.pointerId); setJoy(e);
  } else if (e.clientX >= innerWidth * .4 && lookId === null) {
    lookId = e.pointerId; lastX = e.clientX; lastY = e.clientY; cv.setPointerCapture(e.pointerId);
  }
});
cv.addEventListener('pointermove', e => {
  if (e.pointerId === joyId) setJoy(e);
  else if (e.pointerId === lookId) {
    yaw -= (e.clientX - lastX) * LOOK_SENS; pitch -= (e.clientY - lastY) * LOOK_SENS;
    pitch = Math.max(-1.45, Math.min(1.45, pitch)); camera.rotation.set(pitch, yaw, 0);
    lastX = e.clientX; lastY = e.clientY;
  }
});
cv.addEventListener('pointerup', endTouch); cv.addEventListener('pointercancel', endTouch);
cv.addEventListener('lostpointercapture', endTouch);
// iPad Safariのピンチ拡大・スクロール・長押しメニューが操作を奪うのを防ぐ
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, e => e.preventDefault());
document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
document.addEventListener('contextmenu', e => e.preventDefault());

const clock = new THREE.Clock();
const fwd = new THREE.Vector3(), right = new THREE.Vector3();
let frames = 0, fpsT = 0;
function animate() {
  requestAnimationFrame(animate);
  const rawDt = clock.getDelta(), dt = Math.min(rawDt, .1);
  frames++; fpsT += rawDt; if (fpsT > .6) { status.textContent = Math.round(frames / fpsT) + ' FPS'; frames = 0; fpsT = 0; }
  if ((frames & 7) === 0) for (const m of modelObjs) m.o.visible = Math.hypot(m.x - camera.position.x, m.z - camera.position.z) - m.r / 2 < MODEL_VIEW_DIST;
  let f = 0, s = 0;
  if (keys.KeyW || keys.ArrowUp) f += 1; if (keys.KeyS || keys.ArrowDown) f -= 1;
  if (keys.KeyD || keys.ArrowRight) s += 1; if (keys.KeyA || keys.ArrowLeft) s -= 1;
  f += -jy; s += jx;
  const len = Math.hypot(f, s); if (len > 1) { f /= len; s /= len; }
  fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw)); right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  camera.position.addScaledVector(fwd, f * WALK_SPEED * dt).addScaledVector(right, s * WALK_SPEED * dt);
  collide();
  updateVertical(dt);
  renderer.render(scene, camera);
}
animate();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
$('#helpBtn').onclick = () => $('#help').style.display = 'block'; $('#closeHelp').onclick = () => $('#help').style.display = 'none';
window.__daio = { camera, world, scene, data };   // デバッグ用
