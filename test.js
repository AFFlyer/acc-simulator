#!/usr/bin/env node
/*
 * Copyright 2026 AFFlyer
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/* ============================================================
 * ACC シミュレーター ヘッドレステストハーネス
 *
 * - index.html から <script> 部を抽出して Node 上で実行する
 * - DOM / Canvas / rAF をスタブ化し、physics() を直接叩く
 * - 固定 seed で常に同一条件を再現し、失敗をリトライで隠さない
 *
 * 使い方:  node test.js
 * ============================================================ */
"use strict";
const fs = require("fs");
const path = require("path");

const INDEX_HTML = path.join(__dirname, "index.html");

/* ---------- スクリプト抽出 ---------- */
function extractScript() {
  const html = fs.readFileSync(INDEX_HTML, "utf8");
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error("<script> block not found in index.html");
  return m[1];
}

/* ---------- ブラウザスタブ ---------- */
// 万能チェーン可能モック: どのメソッドを呼んでも自身を返すので
// createLinearGradient().addColorStop() のようなファクトリ連鎖も模倣できる
function mkMagic() {
  const fn = function () { return magic; };
  const handler = {
    get(t, p) {
      if (p === "measureText") return () => ({ width: 10 });
      if (p === Symbol.toPrimitive) return () => 0;
      if (typeof p === "string") return fn;
      return undefined;
    },
    apply() { return magic; }
  };
  const magic = new Proxy(fn, handler);
  return magic;
}
function mkCtx() { return mkMagic(); }
function makeElem(id) {
  return {
    id, style: {}, dataset: {}, textContent: "", value: "100",
    width: 0, height: 0,
    addEventListener() {}, setPointerCapture() {}, setAttribute() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 430 }),
    getContext: () => mkCtx(),
    classList: { toggle() {}, add() {}, remove() {} }
  };
}

function loadModule(src) {
  const elems = {};
  const documentStub = {
    getElementById: id => (elems[id] ||= makeElem(id)),
    querySelectorAll: () => []
  };
  const windowStub = { devicePixelRatio: 1, addEventListener() {} };
  let exported = null;
  const __export = x => { exported = x; };
  const rafQueue = [];
  new Function("window", "document", "requestAnimationFrame", "__export",
    src + "\n;__export({physics, setScenario, setControlMode, setSensorCfg, setRandomSeed, setACC," +
          " setDriverKey, setStationaryPolicy, setRoadParams," +
          " roadInfo: s => ({k: kappaAt(s), e: bankAt(s)})," +
          " roadLimitAt," +
          " getState: () => ({ego, others, ctrl, collided, params})});"
  )(windowStub, documentStub, cb => rafQueue.push(cb), __export);

  // 描画パス（drawRoad / drawCharts）を Node 上で実行するためのポンプ
  exported.pumpFrames = (n = 1) => {
    for (let i = 0; i < n; i++) {
      const cbs = rafQueue.splice(0);
      if (!cbs.length) break;
      const t = performance.now();
      for (const cb of cbs) cb(t);
    }
    return rafQueue.length;
  };
  return exported;
}

/* ---------- シミュレーション実行ヘルパ ---------- */
function minInLaneGap(st) {
  let m = Infinity;
  for (const c of st.others) {
    const gap = c.x - st.ego.x - 4.6;
    if (c.x > st.ego.x && Math.abs(c.laneOffset) < 1.5 && gap < m) m = gap;
  }
  return m;
}

function run(mod, scenario, seconds, dt = 0.02) {
  mod.setScenario(scenario);
  const steps = Math.round(seconds / dt);
  let minGap = Infinity, minV = Infinity, lastMaxV = 0;
  const tLastWindowStart = seconds - 30;
  for (let i = 0; i < steps; i++) {
    mod.physics(dt);
    const st = mod.getState();
    const g = minInLaneGap(st);
    if (g < minGap) minGap = g;
    if (st.ego.v < minV) minV = st.ego.v;
    if (i * dt >= tLastWindowStart && st.ego.v > lastMaxV) lastMaxV = st.ego.v;
    if (st.collided) break;
  }
  const st = mod.getState();
  return {
    collided: st.collided,
    minGap,
    minV,
    lastMaxV,
    vKmh: st.ego.v * 3.6,
    finalGap: minInLaneGap(st),
    params: st.params
  };
}

/* ---------- スイート本体 ---------- */
function runSuite(mod) {
  const results = [];
  const check = (name, cond, info = "") =>
    results.push({ name, pass: !!cond, info });

  // 既定状態に戻す（各試験の独立性与ため）
  mod.setControlMode("cthg");
  mod.setSensorCfg({ period: 0, ng: 0, nv: 0, alpha: 1, confirm: 0, hold: 0 });
  mod.setStationaryPolicy("stop");
  mod.setRoadParams({ alat: 2.6, recog: 0 });
  mod.setACC(true);
  mod.setDriverKey("up", false);
  mod.setDriverKey("down", false);

  // 0) 描画パスのスモークテスト（drawRoad / drawCharts が例外なく動作するか）
  {
    let err = null;
    try { mod.pumpFrames(6); } catch (e) { err = e; }
    check("render: 6 frames draw without exception", !err,
      err ? `${err.message} @ ${String(err.stack).split("\n")[1] || ""}`.trim()
          : "drawRoad / drawCharts OK");
  }

  // 1) 先行車なし → 設定車速へ収束
  {
    const r = run(mod, "none", 30);
    check("none: no collision", !r.collided);
    check("none: reaches set speed", Math.abs(r.vKmh - 100) < 2,
      `v=${r.vKmh.toFixed(1)}km/h`);
  }

  // 2) 定速追従 → 車間が S0+v*T に正確に収束（車間優先: CTHG）
  {
    const r = run(mod, "cruise", 120);
    const expected = 3 + (90 / 3.6) * r.params.headway; // ≈48 m
    check("cruise: no collision", !r.collided,
      `minGap=${r.minGap.toFixed(1)}m`);
    check("cruise: gap converges to S0+v*T",
      Math.abs(r.finalGap - expected) < 4,
      `gap=${r.finalGap.toFixed(1)}m expected=${expected.toFixed(1)}m`);
    check("cruise: matches lead speed (~90km/h)",
      Math.abs(r.vKmh - 90) < 1.5, `v=${r.vKmh.toFixed(1)}km/h`);
  }

  // 3) 先行車が減速 → 衝突しない
  {
    const r = run(mod, "brake", 60);
    check("brake: no collision", !r.collided,
      `minGap=${isFinite(r.minGap) ? r.minGap.toFixed(2) + "m" : "-"}`);
  }

  // 4) カットイン → 衝突しない
  {
    const r = run(mod, "cutin", 60);
    check("cutin: no collision", !r.collided,
      `minGap=${isFinite(r.minGap) ? r.minGap.toFixed(2) + "m" : "-"}`);
  }

  // 5) ストップ＆ゴー → 停止保持＋自動発進
  {
    const r = run(mod, "stopgo", 120);
    check("stopgo: no collision", !r.collided,
      `minGap=${isFinite(r.minGap) ? r.minGap.toFixed(2) + "m" : "-"}`);
    check("stopgo: came to full stop behind queue", r.minV < 0.05,
      `minV=${(r.minV * 3.6).toFixed(1)}km/h`);
    check("stopgo: resumed after lead moved off", r.lastMaxV > 30 / 3.6,
      `maxV(last30s)=${(r.lastMaxV * 3.6).toFixed(1)}km/h`);
  }

  // 6) 車間時間 T の効果（短いほど詰まる）
  {
    const near = run(mod, "cruise", 60);   // params.headway 既定 1.8
    near.params.headway = 0.8;
    const gNear = run(mod, "cruise", 60).finalGap;
    near.params.headway = 3.0;
    const gFar = run(mod, "cruise", 60).finalGap;
    check("headway: T=0.8 closer than T=3.0", gNear < gFar - 5,
      `${gNear.toFixed(1)}m vs ${gFar.toFixed(1)}m`);
    near.params.headway = 1.8;
  }

  // 7) IDM モード: 急減速シナリオで衝突しない
  {
    mod.setControlMode("idm");
    const r = run(mod, "brake", 60);
    check("idm/brake: no collision", !r.collided,
      `minGap=${isFinite(r.minGap) ? r.minGap.toFixed(2) + "m" : "-"}`);
    mod.setControlMode("cthg");
  }

  // 8) PID モード: 定速追従で車間収束（緩めの許容差）
  {
    mod.setControlMode("pid");
    const r = run(mod, "cruise", 150);
    const expected = 3 + (90 / 3.6) * r.params.headway;
    check("pid/cruise: no collision", !r.collided,
      `minGap=${r.minGap.toFixed(1)}m`);
    check("pid/cruise: gap converges near S0+v*T",
      Math.abs(r.finalGap - expected) < 6,
      `gap=${r.finalGap.toFixed(1)}m expected=${expected.toFixed(1)}m`);
    mod.setControlMode("cthg");
  }

  // 9) センサ劣化（10Hz ZOH + ノイズ + 濾波）でも安全に追従
  {
    mod.setSensorCfg({ period: 0.1, ng: 0.5, nv: 0.3, alpha: 0.5 });
    const r = run(mod, "cruise", 120);
    check("degraded-sensor/cruise: no collision", !r.collided,
      `minGap=${r.minGap.toFixed(1)}m`);
    const expected = 3 + (90 / 3.6) * r.params.headway;
    check("degraded-sensor/cruise: still converges",
      Math.abs(r.finalGap - expected) < 8,
      `gap=${r.finalGap.toFixed(1)}m expected=${expected.toFixed(1)}m`);
    mod.setSensorCfg({ period: 0, ng: 0, nv: 0, alpha: 1 });
  }

  // 10) ACC OFF → 手動運転（アクセル/ブレーキ）
  {
    mod.setACC(false);
    mod.setScenario("none");
    mod.setDriverKey("up", true);
    for (let i = 0; i < Math.round(25 / 0.02); i++) mod.physics(0.02);
    const vAccel = mod.getState().ego.v * 3.6;
    mod.setDriverKey("up", false);
    mod.setDriverKey("down", true);
    for (let i = 0; i < Math.round(5 / 0.02); i++) mod.physics(0.02);
    const vBrake = mod.getState().ego.v * 3.6;
    mod.setDriverKey("down", false);
    mod.setACC(true);
    check("manual: throttle accelerates past set speed", vAccel > 115,
      `v=${vAccel.toFixed(1)}km/h (設定100超過で手動と分かる)`);
    check("manual: speed limiter prevents unbounded acceleration", vAccel <= 181,
      `v=${vAccel.toFixed(1)}km/h <= 181km/h`);
    check("manual: brake slows down clearly", vBrake < vAccel * 0.8,
      `${vAccel.toFixed(0)}→${vBrake.toFixed(1)}km/h in 5s`);
  }

  // 17) 固定seed: 同じ劣化条件はビット単位で再現可能
  {
    const a = loadModule(extractScript());
    const b = loadModule(extractScript());
    for (const m of [a, b]) {
      m.setRandomSeed(123456);
      m.setSensorCfg({ period: 0.1, ng: 1.2, nv: 0.8, alpha: 0.4 });
    }
    const ra = run(a, "brake", 45);
    const rb = run(b, "brake", 45);
    check("determinism: same seed reproduces noisy run",
      ra.minGap === rb.minGap && ra.vKmh === rb.vKmh,
      `gap=${ra.minGap.toFixed(6)}m v=${ra.vKmh.toFixed(6)}km/h`);
  }

  // 18) 相対速度ノイズは制御入力へ実際に伝わる（異なるseedで軌跡が変わる）
  {
    const a = loadModule(extractScript());
    const b = loadModule(extractScript());
    a.setRandomSeed(1); b.setRandomSeed(2);
    a.setSensorCfg({ period: 0.1, ng: 0, nv: 2.0, alpha: 1 });
    b.setSensorCfg({ period: 0.1, ng: 0, nv: 2.0, alpha: 1 });
    const ra = run(a, "brake", 35);
    const rb = run(b, "brake", 35);
    check("sensor: relative-speed noise changes closed-loop trajectory",
      Math.abs(ra.minGap - rb.minGap) > 1e-5 || Math.abs(ra.vKmh - rb.vKmh) > 1e-5,
      `seed1 gap=${ra.minGap.toFixed(3)}m, seed2 gap=${rb.minGap.toFixed(3)}m`);
  }

  // 19) PID積分は実dtを使い、10 ms/20 msで近い定常結果になる
  {
    const a = loadModule(extractScript());
    const b = loadModule(extractScript());
    a.setControlMode("pid"); b.setControlMode("pid");
    const r20 = run(a, "cruise", 150, 0.02);
    const r10 = run(b, "cruise", 150, 0.01);
    check("pid: result is stable across integration step",
      Math.abs(r20.finalGap - r10.finalGap) < 0.25,
      `dt20=${r20.finalGap.toFixed(3)}m dt10=${r10.finalGap.toFixed(3)}m`);
  }

  // 20) 公開APIは不正な時間刻み・設定値を拒否または安全域へ制限する
  {
    let threw = false;
    try { mod.physics(0); } catch (e) { threw = e instanceof RangeError; }
    mod.setSensorCfg({ period: -1, ng: -2, nv: -3, alpha: 4, confirm: -1, hold: 99 });
    const p = mod.getState().params.sens;
    check("api: invalid physics dt is rejected", threw);
    check("api: sensor parameters are clamped",
      p.period === 0 && p.ng === 0 && p.nv === 0 && p.alpha === 1
        && p.confirm === 0 && p.hold === 5,
      JSON.stringify(p));
  }

  // 21) 停止可能距離内の静止物に対しAEBが早期介入し、停止余裕を残す
  {
    const m = loadModule(extractScript());
    m.setScenario("none");
    m.setStationaryPolicy("stop");
    const st = m.getState();
    st.ego.v = 100 / 3.6;
    st.others.push({
      x: st.ego.x + 80 + 4.6, v: 0, a: 0, aCmd: 0,
      laneOffset: 0, targetOffset: 0,
      kind: "manual", manual: true, brake: false, color: "#fff"
    });
    let minGap = Infinity, sawEmergency = false;
    for (let i = 0; i < 12 / 0.02 && !m.getState().collided; i++) {
      m.physics(0.02);
      const s = m.getState();
      minGap = Math.min(minGap, s.others[0].x - s.ego.x - 4.6);
      sawEmergency ||= s.ctrl.status === "emergency";
    }
    const end = m.getState();
    check("safety: stationary object at 80m is avoided", !end.collided,
      `minGap=${minGap.toFixed(2)}m`);
    check("safety: required-deceleration AEB intervenes early", sawEmergency,
      `finalV=${(end.ego.v * 3.6).toFixed(1)}km/h`);
  }

  // 22) 衝突形状は前後関係と実車幅を使い、知覚の車線閾値と分離する
  {
    const vehicle = (s, dx, dy) => ({
      x: s.ego.x + dx, v: s.ego.v, a: 0, aCmd: 0,
      laneOffset: dy, targetOffset: dy,
      kind: "manual", manual: true, brake: false, color: "#fff"
    });
    const rear = loadModule(extractScript());
    rear.setScenario("none");
    rear.getState().others.push(vehicle(rear.getState(), -10, 0));
    rear.physics(0.02);
    check("collision: separated rear vehicle is not a collision", !rear.getState().collided);

    const overlap = loadModule(extractScript());
    overlap.setScenario("none");
    overlap.getState().others.push(vehicle(overlap.getState(), 4, 1.7));
    overlap.physics(0.02);
    check("collision: body-width overlap is detected", overlap.getState().collided);

    const clear = loadModule(extractScript());
    clear.setScenario("none");
    clear.getState().others.push(vehicle(clear.getState(), 4, 1.91));
    clear.physics(0.02);
    check("collision: lateral clearance outside body width is safe", !clear.getState().collided);
  }

  // 23) トラック保持時間と目標切替時のフィルタ初期化
  {
    const m = loadModule(extractScript());
    m.setScenario("none");
    m.setSensorCfg({ hold: 1.0, alpha: 0.1, period: 0 });
    const s = m.getState();
    const lead = {
      x: s.ego.x + 50 + 4.6, v: s.ego.v, a: 0, aCmd: 0,
      laneOffset: 0, targetOffset: 0,
      kind: "manual", manual: true, brake: false, color: "#fff"
    };
    s.others.push(lead);
    m.physics(0.02);
    lead.laneOffset = lead.targetOffset = 2.2;
    for (let i = 0; i < 0.8 / 0.02; i++) m.physics(0.02);
    check("tracking: lane-exit target is retained inside hold time",
      m.getState().ctrl.det?.car === lead);
    for (let i = 0; i < 0.3 / 0.02; i++) m.physics(0.02);
    check("tracking: lane-exit target expires after hold time",
      m.getState().ctrl.det == null);

    const next = {
      x: m.getState().ego.x + 100 + 4.6, v: m.getState().ego.v,
      a: 0, aCmd: 0, laneOffset: 0, targetOffset: 0,
      kind: "manual", manual: true, brake: false, color: "#fff"
    };
    m.getState().others.push(next);
    m.physics(0.02);
    check("tracking: target switch resets the low-pass filter",
      m.getState().ctrl.det?.car === next && m.getState().ctrl.det.gap > 95,
      `gap=${m.getState().ctrl.det?.gap?.toFixed(2) ?? "none"}m`);
  }

  // 11) トラッキング確定遅延: カットイン制動が遅れて最小車間が縮む
  {
    mod.setSensorCfg({ confirm: 0 });
    const fast = run(mod, "cutin", 60);
    mod.setSensorCfg({ confirm: 0.8, hold: 0.4 });
    const slow = run(mod, "cutin", 60);
    check("track-delay/cutin: no collision even with delay", !slow.collided,
      `minGap=${slow.minGap.toFixed(2)}m`);
    check("track-delay/cutin: later braking shrinks min gap",
      slow.minGap < fast.minGap - 2,
      `confirm0.8s=${slow.minGap.toFixed(1)}m < confirm0s=${fast.minGap.toFixed(1)}m`);
    mod.setSensorCfg({ confirm: 0, hold: 0 });
  }

  // 12) 静止物「無視」ポリシー（初期型ACC相当）→ 新規の停止車に衝突
  {
    mod.setScenario("none");
    const st = mod.getState();
    st.others.push({                    // 停止車を 40 m 前方に配置
      x: st.ego.x + 40, v: 0, a: 0, aCmd: 0,
      laneOffset: 0, targetOffset: 0,
      kind: "manual", manual: true, brake: false, color: "#ffffff"
    });
    mod.setStationaryPolicy("ignore");
    let hit = false;
    for (let i = 0; i < Math.round(20 / 0.02); i++) {
      mod.physics(0.02);
      if (mod.getState().collided) { hit = true; break; }
    }
    check("ignore-stationary: collides with newly stopped object", hit,
      hit ? "初期型挙動を再現" : "衝突せず");
    mod.setStationaryPolicy("stop");
    mod.setScenario("none");
  }

  // 13) カーブ予見減速: 設定140 km/hでも曲線内の横加速度は上限以下
  //     （緩和区間を含む全走行で a_y = κv² − g·e の最大値を評価）
  {
    mod.setScenario("curve");
    mod.setControlMode("cthg");
    const savedV0 = mod.getState().params.setSpeed;
    mod.getState().params.setSpeed = 140;
    const dt = 0.02, g = 9.81;
    let maxAy = -Infinity, entered = false;
    for (let i = 0; i < Math.round(70 / dt); i++) {
      mod.physics(dt);
      const st = mod.getState();
      const inf = mod.roadInfo(st.ego.x);
      if (Math.abs(inf.k) > 1e-6) {
        entered = true;
        const ay = Math.abs(inf.k) * st.ego.v * st.ego.v - g * inf.e;
        maxAy = Math.max(maxAy, ay);
      }
      if (st.collided) break;
    }
    check("curve: enters curve section", entered, "");
    check("curve: lateral acceleration stays within limit (+0.5 transient)",
      maxAy <= 2.6 + 0.5,
      `max a_y=${maxAy.toFixed(2)}m/s² <= A_lat=2.6+0.5`);
    mod.getState().params.setSpeed = savedV0;
  }

  // 14) 緩和曲線: 曲率が連続（直線↔円弧の境界でステップしない）
  {
    let maxStep = 0;
    for (let s = 180; s <= 560; s += 2) {
      maxStep = Math.max(maxStep,
        Math.abs(mod.roadInfo(s + 2).k - mod.roadInfo(s).k));
    }
    check("clothoid: curvature is continuous (no step)",
      maxStep < 1e-4,
      `max |Δκ| per 2m = ${maxStep.toExponential(2)} (< 1e-4)`);
  }

  // 15) 片勾配: 横勾配があると限界速度が式どおり上がる
  {
    const limWithE = mod.roadLimitAt(350) * 3.6;          // e=0.05 込み
    const alat = 2.6, g = 9.81, R = 420, e = 0.05;
    const expect = Math.sqrt(R * (alat + g * e)) * 3.6;   // km/h
    const limNoE = Math.sqrt(alat * R) * 3.6;
    check("superelevation: raises curve speed limit per formula",
      Math.abs(limWithE - expect) < 0.5 && limWithE > limNoE,
      `${limNoE.toFixed(1)} → ${limWithE.toFixed(1)}km/h (e=0.05)`);
  }

  // 16) 認識距離 120 m（カメラのみ相当）: 制動開始が遅れ横加速度が上振れ
  {
    const g = 9.81;
    const maxAyRun = () => {
      let m = -Infinity, brakeStartX = NaN;
      let started = false, pastFirst = false;
      for (let i = 0; i < Math.round(45 / 0.02); i++) {
        mod.physics(0.02);
        const st = mod.getState();
        if (st.collided) break;
        // 1つ目のカーブ領域を通過したフラグ
        if (!pastFirst && st.ego.x > 520) { pastFirst = true; started = false; }
        // 2つ目のカーブ（R320）への減速開始位置を記録
        if (pastFirst && !started && st.ctrl.cmd <= -0.5) {
          started = true; brakeStartX = st.ego.x;
        }
        const inf = mod.roadInfo(st.ego.x);
        if (Math.abs(inf.k) > 1e-6) {
          m = Math.max(m, Math.abs(inf.k) * st.ego.v * st.ego.v - g * inf.e);
        }
      }
      return { maxAy: m, brakeStartX };
    };
    mod.setRoadParams({ recog: 0 });
    mod.setScenario("curve");
    mod.getState().params.setSpeed = 140;
    const navi = maxAyRun();
    mod.setScenario("curve");
    mod.getState().params.setSpeed = 140;
    mod.setRoadParams({ recog: 120 });
    const cam = maxAyRun();
    check("recognition: unlimited (navi) keeps lateral accel near limit",
      navi.maxAy <= 2.6 + 0.5,
      `navi max a_y=${navi.maxAy.toFixed(2)}m/s²`);
    check("recognition: camera-only starts braking much later",
      cam.brakeStartX > navi.brakeStartX + 10,
      `navi brakes from ${navi.brakeStartX.toFixed(0)}m, camera from ${cam.brakeStartX.toFixed(0)}m`);
    mod.setRoadParams({ recog: 0 });
    mod.getState().params.setSpeed = 100;
  }

  return results;
}

/* ---------- メイン ---------- */
let ok = false;
try {
  const mod = loadModule(extractScript());
  const results = runSuite(mod);
  let failures = 0;
  for (const r of results) {
    console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.name}${r.info ? "  [" + r.info + "]" : ""}`);
    if (!r.pass) failures++;
  }
  ok = failures === 0;
  console.log(ok ? `\nALL ${results.length} TESTS PASSED` : `\n${failures}/${results.length} TESTS FAILED`);
} catch (err) {
  console.error("ERROR:", err.stack || err.message);
}
process.exit(ok ? 0 : 1);
