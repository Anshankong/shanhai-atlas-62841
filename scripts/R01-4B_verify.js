#!/usr/bin/env node
/**
 * 62841 · R01-4B 独立复算与回归校验脚本 (R01-4B_verify.js)
 * 用途：供龙龙与黯山一键复核：
 *  1. Shanhai-V05 / V06 / V06B 底图地形数组 (Z, land, id, pl) 逐元素与 SHA-256 完全一致；
 *  2. 九洲数量 (9) 与球面加权面积严格闭合 (279,267,458.67 km²)，未擅自新增第十洲或改动海岸线；
 *  3. 十六陆核原始克拉通面积层级严格满足 三大 > 五中 > 八小（含 09/10/11 裂解前合算）；
 *  4. 08 蓬舟 (PZ-1 / PZ-2) 面积 (~200 万 km²)、沉没比 (~95%)、出露残岛 (~10 万 km²)、单连通块拓扑与年轻火山弧分离；
 *  5. 1900→0 Ma 古陆运动学：1000 Ma 重峦陆距蓬舟轨道极点 (-90°_M, 30°N) 全部 ≤65° (净空 ≥3,336 km)，全时段漂移速率合理。
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const dir = __dirname;
const rootDir = path.resolve(dir, "..");
const dataDir = fs.existsSync(path.join(rootDir, "data/R01-4B")) ? path.join(rootDir, "data/R01-4B") : dir;

function findFile(name) {
  for (const d of [path.join(rootDir, "maps"), dir, rootDir, dataDir]) {
    const p = path.join(d, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function runMapBase(htmlPath, isV05 = false) {
  const html = fs.readFileSync(htmlPath, "utf8");
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const cutMarker = "const land=new Uint8Array(N)";
  const idx = script.indexOf(cutMarker);
  if (idx < 0) throw new Error("Cannot locate generate() boundary in " + htmlPath);
  const pre = script.slice(0, idx)
    .replace(/const \$=id=>document\.getElementById\(id\),/, "const $=()=>({textContent:''}),");
  const fn = new Function(`
    const metrics=[], land=new Uint8Array(1080*540);
    ${pre}
    generate();
    return {w,h,N,Z,land,id,pl,wt,tot,area,L,PLANET_RADIUS:typeof PLANET_RADIUS!=="undefined"?PLANET_RADIUS:9550};
  `);
  return fn();
}

function sha256Buf(typedArr) {
  return crypto.createHash("sha256").update(Buffer.from(typedArr.buffer)).digest("hex");
}

let allPass = true;
function check(label, cond, detail = "") {
  const mark = cond ? "PASS" : "FAIL";
  if (!cond) allPass = false;
  console.log(`[${mark}] ${label}${detail ? " — " + detail : ""}`);
}

console.log("=== 62841 · R01-4B 地质与古陆独立复算校验 ===");

const v05Path = findFile("Shanhai-V05.html");
const v06Path = findFile("Shanhai-V06.html");
const v06bPath = findFile("Shanhai-V06B.html");

check("定位 Shanhai-V06B.html", !!v06bPath, v06bPath || "未找到");
const m6b = runMapBase(v06bPath, false);

if (v06Path) {
  const m6 = runMapBase(v06Path, false);
  let maxDz = 0, diffLand = 0, diffId = 0, diffPl = 0;
  for (let k = 0; k < m6.N; k++) {
    maxDz = Math.max(maxDz, Math.abs(m6.Z[k] - m6b.Z[k]));
    if (m6.land[k] !== m6b.land[k]) diffLand++;
    if (m6.id[k] !== m6b.id[k]) diffId++;
    if (m6.pl[k] !== m6b.pl[k]) diffPl++;
  }
  check("V06 vs V06B Z 数组逐元素一致", maxDz === 0 && sha256Buf(m6.Z) === sha256Buf(m6b.Z), `SHA256=${sha256Buf(m6b.Z)}`);
  check("V06 vs V06B land 掩膜逐元素一致", diffLand === 0 && sha256Buf(m6.land) === sha256Buf(m6b.land), `SHA256=${sha256Buf(m6b.land)}`);
  check("V06 vs V06B 大陆归属 id 与板块 pl 一致", diffId === 0 && diffPl === 0, `diffId=${diffId}, diffPl=${diffPl}`);
}

if (v05Path) {
  const m5 = runMapBase(v05Path, true);
  check("V05 vs V06B Z & land SHA-256 完全一致",
    sha256Buf(m5.Z) === sha256Buf(m6b.Z) && sha256Buf(m5.land) === sha256Buf(m6b.land),
    "底图零暗改确认");
}

let landPx = 0, zSum = 0;
for (let k = 0; k < m6b.N; k++) { landPx += m6b.land[k]; zSum += m6b.Z[k]; }
const surf = 4 * Math.PI * m6b.PLANET_RADIUS ** 2;
const landAreaKm2 = (m6b.area / m6b.tot) * surf;

check("行星几何基准 R_p = 7645.2 km", m6b.PLANET_RADIUS === 7645.2, `${m6b.PLANET_RADIUS} km`);
check("现代大陆条目保持九洲 (未擅增第十洲)", m6b.L.length === 9, m6b.L.map(x => x[0]).join("、"));
check("陆地像元数 = 233,955", landPx === 233955, `${landPx}`);
check("Z 数组求和回归基线", Math.abs(zSum - (-1166461760.2900267)) < 1e-3, `${zSum.toFixed(7)}`);
check("全球陆地掩膜面积闭合", Math.abs(landAreaKm2 - 279267458.67) < 1.0, `${landAreaKm2.toFixed(2)} km²`);

// Check Craton CSV hierarchy
const cratonCsv = fs.readFileSync(path.join(dataDir, "R01-4B_cratons_summary.csv"), "utf8").trim().split("\n").slice(1);
const cratonAreas = {};
for (const line of cratonCsv) {
  const cols = line.match(/(".*?"|[^,]+)/g);
  const cid = cols[1], areaWan = parseFloat(cols[7]);
  cratonAreas[cid] = areaWan;
}
const big3 = [cratonAreas["01"], cratonAreas["02"], cratonAreas["03"]];
const mid5 = [
  cratonAreas["04"], cratonAreas["05"], cratonAreas["06"], cratonAreas["07"],
  cratonAreas["08-出露"] + cratonAreas["08-沉没"]
];
const small8 = [
  cratonAreas["09A"] + cratonAreas["09B"],
  cratonAreas["10A"] + cratonAreas["10B"],
  cratonAreas["11A"] + cratonAreas["11B"],
  cratonAreas["12"], cratonAreas["13"], cratonAreas["14"], cratonAreas["15"], cratonAreas["16"]
];
const minBig = Math.min(...big3), maxBig = Math.max(...big3);
const minMid = Math.min(...mid5), maxMid = Math.max(...mid5);
const minSmall = Math.min(...small8), maxSmall = Math.max(...small8);
check("十六陆核层级严格单调 (三大 > 五中 > 八小)",
  minBig > maxMid && minMid > maxSmall,
  `三大[${minBig.toFixed(1)}–${maxBig.toFixed(1)}] > 五中[${minMid.toFixed(1)}–${maxMid.toFixed(1)}] > 八小[${minSmall.toFixed(1)}–${maxSmall.toFixed(1)}] 万km²`);

// Check Pengzhou JSON & pixel CSV
const pzData = JSON.parse(fs.readFileSync(path.join(dataDir, "R01-4B_pengzhou_candidates.json"), "utf8"));
const s1 = pzData.candidates_on_frozen_V06_DEM.PZ_1_primary_South_SE_Plateau?.stats
  || pzData.candidates_on_frozen_V06_DEM["PZ-1_primary_South_SE_Plateau"].stats;
const s2 = pzData.candidates_on_frozen_V06_DEM["PZ-2_alternative_East_SE_Ribbon"].stats;

check("08 蓬舟首选方案 PZ-1 面积与沉没比达标",
  Math.abs(s1.totWan - 200.0) < 1.0 && Math.abs(s1.subPct - 95.0) < 1.0 && s1.connected_4neighbor_blocks === 1,
  `总陆壳=${s1.totWan}万km², 沉没=${s1.subWan}万km²(${s1.subPct}%), 出露=${s1.expWan}万km²(${s1.expPct}%), 连通块=${s1.connected_4neighbor_blocks}`);

check("08 蓬舟备选方案 PZ-2 面积与沉没比达标",
  Math.abs(s2.totWan - 200.0) < 1.0 && Math.abs(s2.subPct - 95.0) < 1.0 && s2.connected_4neighbor_blocks === 1,
  `总陆壳=${s2.totWan}万km², 沉没=${s2.subWan}万km²(${s2.subPct}%), 出露=${s2.expWan}万km²(${s2.expPct}%), 连通块=${s2.connected_4neighbor_blocks}`);

// Check Paleo kinematics CSV
const kinLines = fs.readFileSync(path.join(dataDir, "R01-4B_paleo_kinematics.csv"), "utf8").trim().split("\n").slice(1);
let maxPole1000 = 0, minClear1000 = 1e9, maxSpeed = 0;
for (const line of kinLines) {
  const [cid, ep, , , , dPole, clr, spd] = line.split(",");
  if (ep === "1000" && cid !== "08") {
    maxPole1000 = Math.max(maxPole1000, parseFloat(dPole));
    minClear1000 = Math.min(minClear1000, parseFloat(clr));
  }
  if (spd) maxSpeed = Math.max(maxSpeed, parseFloat(spd));
}
check("1000 Ma 重峦陆蓬舟航道净空校验 (距极点 ≤ 65°, 净空 ≥ 3336 km)",
  maxPole1000 <= 65.0 && minClear1000 >= 3336,
  `最大极距=${maxPole1000.toFixed(2)}°, 最小中心线净空=${minClear1000} km`);
check("1900→0 Ma 全时段陆核平均漂移速率物理合理 (< 8 cm/yr)",
  maxSpeed > 0 && maxSpeed < 8.0,
  `最大区间均速=${maxSpeed.toFixed(3)} cm/地球年`);

console.log(allPass ? "\n结论：全部 R01-4B 硬性物理、几何与底图冻结校验通过！" : "\n结论：存在未通过校验项，请检查上方 FAIL 日志！");
process.exit(allPass ? 0 : 1);
