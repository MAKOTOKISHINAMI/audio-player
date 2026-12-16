// GDevelop 3D -> Three.js 変換ロジック (純粋関数のみ。DOM非依存でNodeからテスト可能)
//
// GDevelopの座標系: x=右 / y=下(2D画面基準) / z=上。three.jsのシーンにそのまま (x,y,z) で置かれ、
// カメラ側でY反転して表示される(=見た目は鏡像座標系)。
// ここでは GD座標のまま全オブジェクトを `world` グループに入れ、world に
//   (x,y,z) -> (x, z, y)   (det=-1 の反射行列)
// を掛けて three.js の y-up 右手系に変換する。こうすると GD内部の面順・UV・Yフリップが
// そのまま正しく見える。
import * as THREE from 'three';

export const D2R = Math.PI / 180;
export const SCALE = 100;                      // worldScale (GDの100px = 1m)

/** GD(x,y,z) -> three(x,z,y) を メートル換算(÷100)して適用 */
const K = 1 / SCALE;                           // GDの100 = 1m
export const GD_TO_THREE = new THREE.Matrix4().set(
  K, 0, 0, 0,
  0, 0, K, 0,
  0, K, 0, 0,
  0, 0, 0, 1
);

// BoxGeometry の material index -> GDevelop の面名
export const FACE_BY_MATERIAL = ['right', 'left', 'bottom', 'top', 'front', 'back'];

// ---- 面ごとのUV (GDevelop Cube3DRuntimeObjectPixiRenderer と同じ表) ----------
const TBL = [[0, 0], [1, 0], [0, 1], [1, 1]];
const TBL_Z_SIDE = [[0, 1], [0, 0], [1, 1], [1, 0]];

/** タイルしない面のUV。negated=true の面は 1-u,1-v で表す(GDの -u,-v と RepeatWrapping 上で等価) */
export function plainUV(m, k, orient) {
  let [x, y] = TBL[k];
  let neg = false;
  if (m === 0) { if (orient === 'Z') [x, y] = TBL_Z_SIDE[k]; }
  else if (m === 1) { if (orient === 'Z') { [x, y] = TBL_Z_SIDE[k]; neg = true; } }
  else if (m === 3) { if (orient === 'Z') neg = true; }
  else if (m === 5) { neg = true; }            // backFaceUpThroughWhichAxisRotation = 'X'(既定)
  return neg ? [1 - x, 1 - y] : [x, y];
}

/** タイル(repeat)する面のUV。p=単位立方体上の頂点(±0.5), s=オブジェクトサイズ, tw/th=画像px */
export function repeatUV(m, p, s, tw, th, orient) {
  const [px, py, pz] = p, [sx, sy, sz] = s;
  switch (m) {
    case 0: return orient === 'Y'
      ? [-(sz / tw) * (pz - .5), -(sy / th) * (py + .5)]
      : [-(sy / tw) * (py - .5), (sz / th) * (pz - .5)];
    case 1: return orient === 'Y'
      ? [(sz / tw) * (pz + .5), -(sy / th) * (py + .5)]
      : [(sy / tw) * (py + .5), (sz / th) * (pz - .5)];
    case 2: return [(sx / tw) * (px + .5), (sz / th) * (pz - .5)];
    case 3: return orient === 'Y'
      ? [(sx / tw) * (px + .5), -(sz / th) * (pz + .5)]
      : [-(sx / tw) * (px - .5), (sz / th) * (pz - .5)];
    case 4: return [(sx / tw) * (px + .5), -(sy / th) * (py + .5)];
    default: return [(sx / tw) * (px + .5), (sy / th) * (py - .5)];
  }
}

export function parseTint(v) {
  if (!v) return new THREE.Color(1, 1, 1);
  const a = String(v).split(';').map(Number);
  return new THREE.Color((a[0] ?? 255) / 255, (a[1] ?? 255) / 255, (a[2] ?? 255) / 255);
}

/** インスタンスの回転行列 (GDevelop: Euler(rx, ry, angle) 順序 'ZYX') */
export function instanceRotation(i) {
  return new THREE.Euler(i.rx * D2R, i.ry * D2R, i.angle * D2R, 'ZYX');
}

// BoxGeometry(1,1,1) から面ごとの頂点・法線・index を取り出しておく
const SRC = new THREE.BoxGeometry(1, 1, 1);
const SRC_POS = SRC.getAttribute('position').array;
const SRC_NRM = SRC.getAttribute('normal').array;
const SRC_IDX = SRC.getIndex().array;

/**
 * 立方体インスタンス群を「マテリアルごとに1つのBufferGeometry」へ焼き込む。
 * @param {object[]} cubes  scene-data.json の kind==='cube' インスタンス
 * @param {object} opt { texInfo(path)->{w,h}|null, orientationOf(name)->'Y'|'Z', repeatOf(name,face)->bool, matKey(inst,face)->string }
 * @returns {Map<string,{key:string, pos:number[], nrm:number[], uv:number[], idx:number[], meta:object}>}
 */
export function bakeCubes(cubes, opt) {
  const batches = new Map();
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pv = new THREE.Vector3(),
        sc = new THREE.Vector3(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  for (const i of cubes) {
    const size = [Math.max(.01, i.w), Math.max(.01, i.h), Math.max(.01, i.d)];
    pv.set(i.x + size[0] / 2, i.y + size[1] / 2, i.z + size[2] / 2);
    q.setFromEuler(instanceRotation(i));
    sc.set(size[0], size[1], size[2]);
    m4.compose(pv, q, sc);
    nm.getNormalMatrix(m4);
    const orient = opt.orientationOf(i.name);
    for (let m = 0; m < 6; m++) {
      const face = FACE_BY_MATERIAL[m];
      if (!i.visible[face]) continue;
      const key = opt.matKey(i, face);
      let b = batches.get(key);
      if (!b) { b = { key, pos: [], nrm: [], uv: [], idx: [], meta: { path: i.faces[face] || '', i, face } }; batches.set(key, b); }
      const base = b.pos.length / 3;
      const path = i.faces[face];
      const tex = path ? opt.texInfo(path) : null;
      const rep = !!(tex && opt.repeatOf(i.name, face));
      for (let k = 0; k < 4; k++) {
        const o = (m * 4 + k) * 3;
        const lp = [SRC_POS[o], SRC_POS[o + 1], SRC_POS[o + 2]];
        v.set(lp[0], lp[1], lp[2]).applyMatrix4(m4);
        b.pos.push(v.x, v.y, v.z);
        v.set(SRC_NRM[o], SRC_NRM[o + 1], SRC_NRM[o + 2]).applyMatrix3(nm).normalize();
        b.nrm.push(v.x, v.y, v.z);
        const uv = rep ? repeatUV(m, lp, size, tex.w, tex.h, orient) : plainUV(m, k, orient);
        b.uv.push(uv[0], uv[1]);
      }
      for (let t = 0; t < 6; t++) b.idx.push(base + SRC_IDX[m * 6 + t] - m * 4);
    }
  }
  return batches;
}

/**
 * GLBモデルを GDevelop と同じ手順で配置する。
 *  1. オブジェクト設定の rotation[rx,ry,rz] を Euler 'ZYX' でモデルに適用
 *  2. 回転後のバウンディングボックスを算出し、中心を原点へ(origin/center=ObjectCenter 前提)
 *  3. 1x1x1 に正規化し、Yだけ符号反転(右手系との鏡像を避けるためGDevelopが行う処理)
 *  4. インスタンスの size(w,h,d) でスケール、(rx,ry,angle) 'ZYX' で回転、(x,y,z)=中心 に配置
 */
export function placeModel(modelScene, inst, objCfg, size) {
  const holder = new THREE.Group();
  holder.rotation.order = 'ZYX';
  const model = modelScene.clone(true);
  holder.add(model);
  const r = objCfg.rotation || [0, 0, 0];
  holder.rotation.set(r[0] * D2R, r[1] * D2R, r[2] * D2R);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const W = box.max.x - box.min.x, H = box.max.y - box.min.y, D = box.max.z - box.min.z;
  const eps = 1e-5;
  const R = new THREE.Matrix4().makeRotationFromEuler(holder.rotation);
  const T = new THREE.Matrix4().makeTranslation(-(box.min.x + W / 2), -(box.min.y + H / 2), -(box.min.z + D / 2));
  const S = new THREE.Matrix4().makeScale(W < eps ? 1 : 1 / W, -(H < eps ? 1 : 1 / H), D < eps ? 1 : 1 / D);
  const wrapper = new THREE.Group();
  wrapper.matrixAutoUpdate = false;
  wrapper.matrix.copy(S).multiply(T).multiply(R);
  wrapper.add(model);
  const outer = new THREE.Group();
  outer.rotation.order = 'ZYX';
  outer.position.set(inst.x, inst.y, inst.z);
  outer.rotation.copy(instanceRotation(inst));
  outer.scale.set(size[0], size[1], size[2]);
  outer.add(wrapper);
  return outer;
}

export function instanceSize(i) {
  const d = i.defaultSize || [100, 100, 100];
  return [i.w || d[0], i.h || d[1], i.d || d[2]];
}
