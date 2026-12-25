const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

let level = 1;
let balls = 3;
let score = 0;
let percent = 0;
let targetPercent = 55;

const levelDisplay = document.getElementById("level");
const ballsDisplay = document.getElementById("balls");
const percentDisplay = document.getElementById("percent");
const targetPercentDisplay = document.getElementById("targetPercent");
const scoreDisplay = document.getElementById("score");
const startButton = document.getElementById("startButton");

let expandingBalls = [];
let fixedBalls = [];
let enemies = [];
let gameOver = false;
let stageCleared = false; // クリア時はGAME OVER表示を出さないための区別
let timeScale = 1; // 60fps基準の時間倍率（端末のリフレッシュレートに依存しないため）
let paused = false;
let debugStamina = false;    // デバッグ：スタミナ無限
let debugInvincible = false; // デバッグ：当たり判定無効（膨らみ中の形が敵に当たっても消えない）
function anyDebug() { return debugStamina || debugInvincible; } // どちらかONならアイテム無限
let boards = [];        // 動く板
let diagCut = 0;        // 斜め角の一辺（0なら通常の四角）
let boardTime = 0;      // 板の往復運動用の経過時間（秒）
let gimmickName = "";
let walls = [];          // 仕切り壁（静止した矩形）
let stageBlock = null;   // 中央ブロック（固定の障害物図形）
let rotor = null;        // 回る板
let warpHoles = null;    // ワープホール（2点ペア）
let enemyMix = null;     // 敵バリエーションの種類
let stageOverlap = false; // 図形重ねOKステージ
let meltMode = false;    // 溶ける形ステージ
let timeLimitSec = null; // 制限時間ステージ（秒）
let stageShapeOnly = null; // 形しばりステージ
let shrinkMode = false;  // 縮む部屋ステージ
let darkMode = false;    // 暗闇ステージ
let areaInset = 0;       // 縮む部屋の現在の内側オフセット
let stageElapsed = 0;    // ステージ経過時間（秒）
let lastPointer = { x: 400, y: 300 }; // 最後に触れた場所

// 暗闇ステージの明かり中心（時間でゆっくり移動する）
function darkLightPos() {
    return {
        x: canvas.width / 2 + Math.sin(boardTime * 0.22) * canvas.width * 0.33,
        y: canvas.height / 2 + Math.cos(boardTime * 0.31) * canvas.height * 0.32
    };
}

function solids() { return boards.concat(walls); }

// アイテム（フィールドに出現し、図形で覆って固定すると効果発動）
let activeItem = null;   // {x, y, type, bornAt}
let itemSpawnTimer = 0;  // 次の出現までの経過
let slowTimer = 0;       // スロー効果の残り秒数
let floaters = [];       // 効果発動時の浮き文字 {x, y, text, t0}
const ITEM_TYPES = ["enemyMinus", "slow", "ballPlus", "targetMinus"];
const ITEM_STYLE = {
    enemyMinus: { color: "#ff5a5a", label: "敵-1" },
    slow: { color: "#4dc9ff", label: "遅" },
    ballPlus: { color: "#ffd94d", label: "+1" },
    targetMinus: { color: "#ff9800", label: "-5%" }
};

function spawnItem() {
    const type = forcedItemType || ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)];
    forcedItemType = null;
    for (let tries = 0; tries < 30; tries++) {
        const x = 40 + Math.random() * (canvas.width - 80);
        const y = 40 + Math.random() * (canvas.height - 80);
        if (!pointInArea(x, y)) continue;
        if (fixedBalls.some(fb => pointInShape(x, y, fb))) continue;
        if (stageBlock && pointInShape(x, y, stageBlock)) continue;
        if (rotor && pointInPolygon(x, y, rotorPts())) continue;
        if (solids().some(b => x >= b.x - 10 && x <= b.x + b.w + 10 && y >= b.y - 10 && y <= b.y + b.h + 10)) continue;
        activeItem = { x, y, type, bornAt: stageElapsed };
        return;
    }
}

let stageEnemyMax = 0; // ステージ開始時の敵数（敵マイナスの基準）
// アイテムのストック（ステージをまたいで持ち越し、セーブされる。本体は progress.items で、下のセーブ読み込み後に差し替える）
let itemStock = { enemy: 2, slow: 1, ball: 1, target: 1 };
let stagePickupCount = 0; // このステージで拾った数（上限3）
let stageBallPlusUsed = 0; // このステージでボール+1を使った数（上限3）
let stageTargetMinusUsed = 0; // このステージで目標-5%を使った数（上限2）

// 敵マイナスの共通ルール：開始時の最大値から-4まで。0体にはならない（最低1体）
function enemyFloor() { return Math.max(1, stageEnemyMax - 4); }
function tryRemoveEnemy() {
    if (enemies.length <= enemyFloor()) return null;
    const idx = Math.floor(Math.random() * enemies.length);
    return enemies.splice(idx, 1)[0];
}

const ITEM_STOCK_KEY = { enemyMinus: "enemy", slow: "slow", ballPlus: "ball", targetMinus: "target" };

function applyItem(item) {
    // マップで拾ったアイテムは即適用ではなくストックに入る（ステージ持ち越し）
    const key = ITEM_STOCK_KEY[item.type];
    itemStock[key]++;
    stagePickupCount++;
    runStats.pickups++;
    sfx("pickup");
    saveProgress();
    refreshItemButtons();
    floaters.push({ x: item.x, y: item.y, text: ITEM_STYLE[item.type].label + " ゲット！", t0: boardTime });
}
function obstacleShapes() { return stageBlock ? fixedBalls.concat([stageBlock]) : fixedBalls; }
function rotorPts() {
    if (!rotor) return null;
    const a = boardTime * rotor.speed;
    const ux = Math.cos(a), uy = Math.sin(a), vx = -uy, vy = ux;
    const hl = rotor.len / 2, hw = rotor.w / 2;
    return [
        { x: rotor.cx + ux * hl + vx * hw, y: rotor.cy + uy * hl + vy * hw },
        { x: rotor.cx + ux * hl - vx * hw, y: rotor.cy + uy * hl - vy * hw },
        { x: rotor.cx - ux * hl - vx * hw, y: rotor.cy - uy * hl - vy * hw },
        { x: rotor.cx - ux * hl + vx * hw, y: rotor.cy - uy * hl + vy * hw }
    ];
}

// ステージごとのギミック割り当て（1〜8は従来通り、9〜24で新ギミック、25以降は9〜24を繰り返し）
function gimmickForStage(n) {
    const base = n <= 24 ? n : 9 + ((n - 9) % 16);
    const speedMul = n > 24 ? 1 + Math.floor((n - 9) / 16) * 0.25 : 1;
    const H = { axis: "x", w: 220, h: 26, range: 170, speed: 0.9 * speedMul, yOff: 0 };
    const V = { axis: "y", w: 26, h: 200, range: 120, speed: 0.8 * speedMul, yOff: 0 };
    const none = { boards: [], diag: 0, name: "" };
    switch (base) {
        case 3: return { ...none, boards: [H], name: "動く板" };
        case 4: return { ...none, diag: 90, name: "斜め角" };
        case 5: return { ...none, boards: [V], name: "動く板（縦）" };
        case 6: return { ...none, boards: [H], diag: 90, name: "斜め角＋動く板" };
        case 7: return { ...none, boards: [H, V], name: "動く板（十字）" };
        case 8: return { ...none, boards: [V], diag: 150, name: "大きな斜め角＋動く板" };
        case 9: return { ...none, block: true, name: "中央ブロック" };
        case 10: return { ...none, partition: true, name: "仕切り壁" };
        case 11: return { ...none, rotor: true, name: "回る板" };
        case 12: return { ...none, warp: true, name: "ワープホール" };
        case 13: return { ...none, enemyMix: "variations", name: "敵バリエーション" };
        case 14: return { ...none, enemyMix: "ghost", name: "幽霊敵" };
        case 15: return { ...none, enemyMix: "homing", name: "追いかけてくる敵" };
        case 16: return { ...none, enemyMix: "split", name: "分裂する敵" };
        case 17: return { ...none, overlap: true, name: "図形重ねOK" };
        case 18: return { ...none, melt: true, name: "溶ける形" };
        case 19: return { ...none, timeLimit: 60, name: "制限時間60秒" };
        case 20: {
            const onlyShapes = ["triangle", "square", "diamond", "star", "circle"];
            const onlySym = { triangle: "▽", square: "■", diamond: "◆", star: "★", circle: "●" };
            const occ = n <= 24 ? 0 : Math.floor((n - 9) / 16);
            const only = onlyShapes[occ % onlyShapes.length];
            return { ...none, shapeOnly: only, name: "この形のみ：" + onlySym[only] };
        }
        case 21: return { ...none, shrink: true, name: "縮む部屋" };
        case 22: return { ...none, dark: true, name: "暗闇" };
        case 23: return { ...none, rotor: true, diag: 90, name: "斜め角＋回る板" };
        case 24: return { ...none, warp: true, partition: true, name: "仕切り壁＋ワープ" };
        default: return none;
    }
}

function buildGimmicks(n) {
    const g = gimmickForStage(n);
    diagCut = g.diag || 0;
    gimmickName = g.name || "";
    boardTime = 0;
    stageElapsed = 0;
    areaInset = 0;
    boards = (g.boards || []).map((b, i) => ({
        baseX: canvas.width / 2 - b.w / 2,
        baseY: canvas.height / 2 - b.h / 2 + (b.yOff || 0),
        x: canvas.width / 2 - b.w / 2,
        y: canvas.height / 2 - b.h / 2 + (b.yOff || 0),
        w: b.w, h: b.h, axis: b.axis, range: b.range, speed: b.speed,
        phase: i * 1.7
    }));
    walls = g.partition ? [
        { x: canvas.width / 2 - 13, y: 0, w: 26, h: canvas.height * 0.35, isWall: true },
        { x: canvas.width / 2 - 13, y: canvas.height * 0.65, w: 26, h: canvas.height * 0.35, isWall: true }
    ] : [];
    stageBlock = g.block ? { x: canvas.width / 2, y: canvas.height / 2, r: 70, shape: "circle", isBlock: true } : null;
    rotor = g.rotor ? { cx: canvas.width / 2, cy: canvas.height / 2, len: 320, w: 30, speed: 0.7 } : null;
    warpHoles = g.warp ? [
        { x: 150, y: 150, r: 26 }, { x: canvas.width - 150, y: canvas.height - 150, r: 26 }
    ] : null;
    enemyMix = g.enemyMix || null;
    stageOverlap = !!g.overlap;
    meltMode = !!g.melt;
    timeLimitSec = g.timeLimit || null;
    stageShapeOnly = g.shapeOnly || null;
    shrinkMode = !!g.shrink;
    darkMode = !!g.dark;
    if (stageShapeOnly) selectedShape = stageShapeOnly;
    activeItem = null;
    itemSpawnTimer = 6; // 最初のアイテムは約5秒で出現
    slowTimer = 0;
    floaters = [];
    const label = document.getElementById("gimmickLabel");
    if (label) label.textContent = gimmickName ? "ギミック：" + gimmickName : "";
}

// 点がプレイエリア内か（斜め角の外は false）
function pointInArea(x, y) {
    if (x < areaInset || x > canvas.width - areaInset || y < areaInset || y > canvas.height - areaInset) return false;
    if (!diagCut) return true;
    const d = diagCut;
    if (x + y < d) return false;
    if ((canvas.width - x) + y < d) return false;
    if (x + (canvas.height - y) < d) return false;
    if ((canvas.width - x) + (canvas.height - y) < d) return false;
    return true;
}

// 円がプレイエリアからはみ出すか（膨らみ停止の判定）
function circleHitsBoundary(ball) {
    if (ball.x - ball.r < areaInset || ball.x + ball.r > canvas.width - areaInset ||
        ball.y - ball.r < areaInset || ball.y + ball.r > canvas.height - areaInset) return true;
    if (!diagCut) return false;
    const d = diagCut, W = canvas.width, H = canvas.height;
    const corners = [
        { s: ball.x + ball.y, near: ball.x < d + ball.r && ball.y < d + ball.r },
        { s: (W - ball.x) + ball.y, near: (W - ball.x) < d + ball.r && ball.y < d + ball.r },
        { s: ball.x + (H - ball.y), near: ball.x < d + ball.r && (H - ball.y) < d + ball.r },
        { s: (W - ball.x) + (H - ball.y), near: (W - ball.x) < d + ball.r && (H - ball.y) < d + ball.r }
    ];
    // 斜め線までの距離 = (s - d) / √2 が r 未満なら線に触れている
    return corners.some(c => c.near && (c.s - d) / Math.SQRT2 < ball.r);
}

// 形の頂点（円以外）。描画・当たり判定・配置チェックで共通に使う
function shapePoints(ball) {
    if (ball.pts) return ball.pts;
    const { x, y, r } = ball;
    if (ball.shape === "triangle") {
        const pts = [];
        for (let i = 0; i < 3; i++) {
            const a = Math.PI / 2 + i * (Math.PI * 2 / 3);
            pts.push({ x: x + Math.cos(a) * r, y: y + Math.sin(a) * r });
        }
        return pts;
    }
    if (ball.shape === "square") {
        const s = r * 0.88;
        return [
            { x: x - s, y: y - s }, { x: x + s, y: y - s },
            { x: x + s, y: y + s }, { x: x - s, y: y + s }
        ];
    }
    if (ball.shape === "diamond") {
        return [
            { x: x, y: y - r }, { x: x + r, y: y },
            { x: x, y: y + r }, { x: x - r, y: y }
        ];
    }
    if (ball.shape === "star") {
        const pts = [];
        for (let i = 0; i < 10; i++) {
            const a = -Math.PI / 2 + i * Math.PI / 5;
            const rad = i % 2 === 0 ? r : r * 0.5;
            pts.push({ x: x + Math.cos(a) * rad, y: y + Math.sin(a) * rad });
        }
        return pts;
    }
    return null; // circle
}

function pointInPolygon(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
        if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

// 点がその形の中にあるか（埋めた領域への配置チェック用）
function pointInShape(px, py, ball) {
    const pts = shapePoints(ball);
    if (!pts) return Math.hypot(px - ball.x, py - ball.y) < ball.r;
    return pointInPolygon(px, py, pts);
}

function closestOnSegment(px, py, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return { x: a.x + dx * t, y: a.y + dy * t };
}

// 円（敵）から多角形までの最接近情報
function polygonCircleInfo(cx, cy, pts) {
    let best = null;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const cp = closestOnSegment(cx, cy, pts[j], pts[i]);
        const d = Math.hypot(cx - cp.x, cy - cp.y);
        if (!best || d < best.dist) best = { dist: d, x: cp.x, y: cp.y };
    }
    best.inside = pointInPolygon(cx, cy, pts);
    return best;
}

function segmentsCross(a, b, c, d) {
    const cross = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
    const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

// 2つの形が触れているか（円・多角形の組み合わせすべて対応）
function shapesTouch(a, b) {
    const pa = shapePoints(a);
    const pb = shapePoints(b);
    if (!pa && !pb) return Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r;
    if (pa && !pb) {
        const info = polygonCircleInfo(b.x, b.y, pa);
        return info.inside || info.dist < b.r;
    }
    if (!pa && pb) {
        const info = polygonCircleInfo(a.x, a.y, pb);
        return info.inside || info.dist < a.r;
    }
    if (pa.some(pt => pointInPolygon(pt.x, pt.y, pb))) return true;
    if (pb.some(pt => pointInPolygon(pt.x, pt.y, pa))) return true;
    for (let i = 0, j = pa.length - 1; i < pa.length; j = i++) {
        for (let k = 0, l = pb.length - 1; k < pb.length; l = k++) {
            if (segmentsCross(pa[j], pa[i], pb[l], pb[k])) return true;
        }
    }
    return false;
}

// 膨らみ中の形が板に触れているか（頂点・辺・板の角で判定）
function shapeHitsBoard(ball, rect) {
    const pts = shapePoints(ball);
    if (!pts) return circleRectHit(ball.x, ball.y, ball.r, rect);
    const corners = [
        { x: rect.x, y: rect.y }, { x: rect.x + rect.w, y: rect.y },
        { x: rect.x + rect.w, y: rect.y + rect.h }, { x: rect.x, y: rect.y + rect.h }
    ];
    if (pts.some(pt => pt.x >= rect.x && pt.x <= rect.x + rect.w && pt.y >= rect.y && pt.y <= rect.y + rect.h)) return true;
    if (corners.some(cn => pointInPolygon(cn.x, cn.y, pts))) return true;
    if (pointInPolygon(ball.x, ball.y, pts) && ball.x >= rect.x && ball.x <= rect.x + rect.w && ball.y >= rect.y && ball.y <= rect.y + rect.h) return true;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        for (let k = 0; k < 4; k++) {
            if (segmentsCross(pts[j], pts[i], corners[k], corners[(k + 1) % 4])) return true;
        }
    }
    return false;
}

// 膨らみ中の形が壁・斜め角に触れているか（頂点で判定：エリアは半平面の組み合わせなので頂点チェックで足りる）
function shapeHitsBoundary(ball) {
    const pts = shapePoints(ball);
    if (!pts) return circleHitsBoundary(ball);
    const W = canvas.width, H = canvas.height, d = diagCut;
    for (const pt of pts) {
        if (pt.x < areaInset || pt.x > W - areaInset || pt.y < areaInset || pt.y > H - areaInset) return true;
        if (d) {
            if (pt.x < d && pt.y < d && pt.x + pt.y < d) return true;
            if ((W - pt.x) < d && pt.y < d && (W - pt.x) + pt.y < d) return true;
            if (pt.x < d && (H - pt.y) < d && pt.x + (H - pt.y) < d) return true;
            if ((W - pt.x) < d && (H - pt.y) < d && (W - pt.x) + (H - pt.y) < d) return true;
        }
    }
    return false;
}

// 円と矩形（板）の重なり
function circleRectHit(cx, cy, r, rect) {
    const nx = Math.max(rect.x, Math.min(cx, rect.x + rect.w));
    const ny = Math.max(rect.y, Math.min(cy, rect.y + rect.h));
    return Math.hypot(cx - nx, cy - ny) < r;
}
let scoreAtStageStart = 0;
let initialBalls = 3;

// ふくらませる形と、その形が使えるようになるステージ
const SHAPES = {
    circle:   { unlock: 1, growth: 1.25, scoreMul: 1.0, trait: "● まる：膨らむのが速い" },
    triangle: { unlock: 2, growth: 0.95, scoreMul: 1.3, trait: "▽ さんかく：スコア1.3倍" },
    square:   { unlock: 4, growth: 1.0,  scoreMul: 1.0, trait: "■ しかく：バランス型" },
    diamond:  { unlock: 6, growth: 0.9,  scoreMul: 1.1, trait: "◆ ひしがた：ニアミス判定が広い" },
    star:     { unlock: 8, growth: 0.8,  scoreMul: 1.5, trait: "★ ほし：遅いけどスコア1.5倍＆コンボ+2" }
};
let selectedShape = "circle";

// ステージ進行の保存（最高到達ステージ・ステージごとの星・今のステージと形）
const PROGRESS_KEY = "zone-stage-progress-v1";
let progress = { unlocked: 1, current: 1, stars: {}, items: { enemy: 2, slow: 1, ball: 1, target: 1 } };
try {
    const saved = JSON.parse(localStorage.getItem(PROGRESS_KEY) || "null");
    if (saved && saved.unlocked >= 1) progress = saved;
    if (!progress.items) progress.items = { enemy: 2, slow: 1, ball: 1, target: 1 }; // 旧セーブには初期ストックを付与
    if (typeof progress.items.target !== "number" || progress.items.target < 0) progress.items.target = 1; // 新アイテム「目標-5%」の配布分
    itemStock = progress.items;
} catch {}
if (!progress.stamina) progress.stamina = { v: 5, t: Date.now() };
if (!progress.itemTutSeen) progress.itemTutSeen = {};
if (!progress.missions) progress.missions = {};
if (!progress.theme) progress.theme = "murasaki";
if (progress.sound === undefined) progress.sound = true;
if (!progress.endlessBest) progress.endlessBest = { percent: 0, score: 0 };
if (progress.stars[level] === undefined && SHAPES[progress.shape]) selectedShape = progress.shape;
if (SHAPES[selectedShape] && SHAPES[selectedShape].unlock > progress.unlocked) selectedShape = "circle";
function saveProgress() {
    progress.current = level;
    progress.shape = selectedShape;
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch {}
}
let lastTimestamp = 0;
let loopRunning = false;

// ---------------------------
// ゲームリセット
// ---------------------------
let stageFlags = { debut: false, boss: false };

// ギミック初登場ステージで出す説明文
const GIMMICK_INFO = {
    9: "真ん中にグレーのブロックがあるよ。図形は置けないし、膨らみが当たると壁みたいにそこで止まる。敵は跳ね返るよ。",
    10: "真ん中に壁があって部屋が左右に分かれてるよ。真ん中の隙間だけ行き来できる。壁に膨らみが当たると止まるよ。",
    11: "真ん中で板がくるくる回るよ。タイミングを見て膨らませよう。膨らみが当たるとそこで止まる。",
    12: "青と紫の穴はワープホール。敵が入ると反対側の穴から出てくるよ。敵の位置が急に変わるから気をつけて。",
    13: "大きい敵は遅くて、小さい敵は速いよ。大きさで性格が違うから、置く場所を考えよう。",
    14: "半透明の幽霊敵は、固定した図形や板をすり抜けてくるよ。でも膨らんでる図形には今まで通り当たる。",
    15: "ピンクの敵は、膨らませてる間だけその図形に向かって近づいてくるよ。膨らませる場所とタイミングが大事。",
    16: "紫の敵は、膨らんでる図形に当たると小さい敵2匹に分裂するよ。増える前にうまく避けよう。",
    17: "このステージでは図形同士が重なってOK！ただし重なった部分は％に数えられないから、広く塗るのが大事。",
    18: "固定した図形が少しずつ溶けて小さくなるよ。消えると％も減るから、手早く積み上げよう。",
    19: "制限時間は60秒！ヘッダーに残り時間が出るよ。時間切れになる前に目標％に届かせよう。",
    20: "このステージで使える形は1種類だけ。形バーもその形以外押せないよ。その形のクセを活かして塗ろう。",
    21: "時間がたつと壁が少しずつ内側に寄ってきて、部屋が狭くなるよ。のんびりしてると置ける場所が減っちゃう。",
    22: "暗闇ステージ。明かりの場所がゆっくり動いて、その周りだけ見えるよ。敵の位置は明かりが来た時に確認しよう。",
    23: "斜め角と回る板の合わせ技。置ける場所が限られるから、回る板のタイミングと場所をよく見て。",
    24: "仕切り壁とワープホールの合わせ技。敵がワープで反対の部屋に来ることもあるよ。"
};

// アイテムのチュートリアルステージ（各アイテムの初登場ステージで1回だけ説明＆プレゼント）
const ITEM_TUTORIALS = {
    2: {
        key: "enemy", type: "enemyMinus", title: "アイテム登場！「敵-1」",
        text: "フィールドにアイテムが出ることがあるよ。図形で覆って固定すると拾えて、ストックに入る。使う時は下のボタンから。\n「敵-1」は敵を1体消せるアイテム。ただし減らせるのは開始時の数から-4までで、0体にはならないよ。\nこのステージでは敵-1を1個プレゼント！最初のアイテムも敵-1が出るよ。"
    },
    3: {
        key: "slow", type: "slow", title: "アイテム登場！「スロー」",
        text: "「スロー」は敵全員が10秒間ゆっくりになるアイテム。残り秒数はヘッダーに出るよ。\nピンチの時や、大きく膨らませたい時に使おう。\nこのステージではスローを1個プレゼント！最初のアイテムもスローが出るよ。"
    },
    5: {
        key: "ball", type: "ballPlus", title: "アイテム登場！「ボール+1」",
        text: "「ボール+1」は図形を作れる回数が1回増えるアイテム。あと少しで目標に届きそうな時に心強いよ。\nただしアイテムで増やせるのは1ステージに3回まで。拾えるアイテムも1ステージ3つまでだよ。\nこのステージではボール+1を1個プレゼント！最初のアイテムもボール+1が出るよ。"
    }
};
let forcedItemType = null; // チュートリアル等で最初の出現アイテムを指定する

// ---------------------------
// ゲーム性アップの仕組み（コンボ／ニアミス／ジャスト／囲い込み／ミッション／テーマ／音／エンドレス）
// ---------------------------
let combo = 0;
let runStats = { misses: 0, maxCombo: 0, pickups: 0, justs: 0, captures: 0, nearMisses: 0, itemsUsed: 0 };
let capturedCells = new Set(); // 囲い込みで確保したマス（"i,j"、8pxグリッド）
let particles = [];
let endlessMode = false;
let endlessLives = 3;
let endlessSpawnTimer = 0;

const MISSION_DEFS = {
    noMiss:   { label: "敵に当たらずクリア", check: (s) => s.misses === 0 },
    time90:   { label: "90秒以内にクリア",   check: (s, t) => t <= 90 },
    combo5:   { label: "5コンボ達成",         check: (s) => s.maxCombo >= 5 },
    capture1: { label: "囲い込み1回",         check: (s) => s.captures >= 1 },
    just2:    { label: "ジャスト2回",         check: (s) => s.justs >= 2 },
    pickup2:  { label: "アイテム2個ゲット",   check: (s) => s.pickups >= 2 },
    near3:    { label: "ニアミス3回",         check: (s) => s.nearMisses >= 3 },
    noItem:   { label: "アイテムを使わずクリア", check: (s) => s.itemsUsed === 0 }
};
const MISSION_ROT = ["combo5", "capture1", "just2", "pickup2", "near3"];
const MISSION_REWARD = ["enemy", "slow", "ball", "target"]; // ミッションの並び順に対応する報酬アイテム
function missionsForStage(n) { return ["noMiss", "time90", MISSION_ROT[n % MISSION_ROT.length], "noItem"]; }

const THEMES = [
    { id: "murasaki", name: "むらさき", need: 0,  fixed: "blue",    exp: "green",   bg: "radial-gradient(circle at 50% 30%, #4b2a85, #17102e)" },
    { id: "yuyake",   name: "ゆうやけ", need: 15, fixed: "#ff7a3c", exp: "#ffd23c", bg: "radial-gradient(circle at 50% 30%, #a03d5c, #2e1020)" },
    { id: "uchu",     name: "うちゅう", need: 30, fixed: "#3cd6ff", exp: "#7affc9", bg: "radial-gradient(circle at 50% 30%, #123a6e, #050914)" }
];
function totalStars() { return Object.values(progress.stars || {}).reduce((a, b) => a + b, 0); }
function currentTheme() { return THEMES.find(t => t.id === progress.theme) || THEMES[0]; }
function applyTheme() {
    const t = currentTheme();
    if (typeof document !== "undefined" && document.body) document.body.style.background = t.bg;
    renderThemeButtons();
}
function renderThemeButtons() {
    const box = document.getElementById("themeButtons");
    if (!box) return;
    box.innerHTML = "";
    const total = totalStars();
    for (const t of THEMES) {
        const b = document.createElement("button");
        b.type = "button";
        const locked = total < t.need;
        b.textContent = t.name + (t.need ? "（★" + t.need + "）" : "");
        b.disabled = locked;
        if (currentTheme().id === t.id) b.setAttribute("aria-pressed", "true");
        b.addEventListener("click", () => { progress.theme = t.id; saveProgress(); applyTheme(); });
        box.appendChild(b);
    }
}

// 効果音（WebAudioの簡単なビープ）と振動
let audioCtx = null;
function ensureAudio() {
    try {
        if (!audioCtx) {
            const AC = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
            if (AC) audioCtx = new AC();
        }
        if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
    } catch {}
}
function beep(freq, dur = 0.08, type = "square", delay = 0, vol = 0.04) {
    if (progress.sound === false || !audioCtx) return;
    try {
        const t0 = audioCtx.currentTime + delay;
        const o = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        o.type = type; o.frequency.value = freq;
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        o.connect(g); g.connect(audioCtx.destination);
        o.start(t0); o.stop(t0 + dur + 0.02);
    } catch {}
}
function sfx(name) {
    if (progress.sound === false) return;
    ensureAudio();
    if (!audioCtx) return;
    if (name === "fix") { beep(520, 0.07); beep(780, 0.06, "square", 0.05); }
    else if (name === "destroy") { beep(150, 0.22, "sawtooth", 0, 0.06); }
    else if (name === "near") { beep(1250, 0.05, "square", 0, 0.03); }
    else if (name === "pickup") { beep(660, 0.06); beep(990, 0.08, "square", 0.06); }
    else if (name === "capture") { beep(440, 0.08); beep(880, 0.12, "square", 0.07); }
    else if (name === "just") { beep(880, 0.06); beep(1320, 0.08, "square", 0.05); }
    else if (name === "clear") { [523, 659, 784, 1046].forEach((f, i) => beep(f, 0.12, "square", i * 0.09, 0.05)); }
}
function buzz(pattern) {
    try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(pattern); } catch {}
}

function spawnParticles(x, y, color, n = 12) {
    for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 0.8 + Math.random() * 2.4;
        particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.45 + Math.random() * 0.3, t: 0, color });
    }
}
function updateParticles(dt) {
    for (const pt of particles) { pt.t += dt; pt.x += pt.vx * dt * 60; pt.y += pt.vy * dt * 60; }
    particles = particles.filter(pt => pt.t < pt.life);
}

function updateComboUI() {
    const el = document.getElementById("comboDisplay");
    if (!el) return;
    if (combo >= 2) { el.hidden = false; el.textContent = combo + "コンボ！"; }
    else el.hidden = true;
}
function updateMissionLine() {
    const el = document.getElementById("missionLine");
    if (!el) return;
    if (endlessMode) { el.textContent = "エンドレス：ミスあと" + endlessLives + "回／敵は15秒ごとに増える"; return; }
    const done = progress.missions[level] || [];
    el.textContent = "ミッション：" + missionsForStage(level).map(id => (done.includes(id) ? "✓" : "・") + MISSION_DEFS[id].label).join("　");
}
function updateShapeTrait() {
    const el = document.getElementById("shapeTrait");
    if (el && SHAPES[selectedShape]) el.textContent = SHAPES[selectedShape].trait;
}

// 固定した形の、壁・他の形・障害物までの最小の隙間（ジャスト判定用）
function gapToNearest(ball) {
    const r = ball.r;
    let gap = Math.min(
        ball.x - r - areaInset, canvas.width - areaInset - (ball.x + r),
        ball.y - r - areaInset, canvas.height - areaInset - (ball.y + r));
    for (const fb of fixedBalls) {
        if (fb === ball) continue;
        gap = Math.min(gap, Math.hypot(ball.x - fb.x, ball.y - fb.y) - r - fb.r);
    }
    if (stageBlock) gap = Math.min(gap, Math.hypot(ball.x - stageBlock.x, ball.y - stageBlock.y) - r - stageBlock.r);
    for (const b of solids()) {
        const nx = Math.max(b.x, Math.min(ball.x, b.x + b.w));
        const ny = Math.max(b.y, Math.min(ball.y, b.y + b.h));
        gap = Math.min(gap, Math.hypot(ball.x - nx, ball.y - ny) - r);
    }
    return gap;
}

// 囲い込み判定：固定した形と壁で仕切られた領域のうち、敵がいない領域は確保。
// 敵がいても十分狭いポケットなら、その敵ごと囲い込み成功にする
function enclosureCheck() {
    const step = 8;
    const nx = Math.ceil(canvas.width / step), ny = Math.ceil(canvas.height / step);
    const idx = (i, j) => j * nx + i;
    const blocked = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const x = i * step + step / 2, y = j * step + step / 2;
        if (!pointInArea(x, y)) { blocked[idx(i, j)] = 1; continue; }
        if (fixedBalls.some(fb => pointInShape(x, y, fb))) blocked[idx(i, j)] = 1;
        else if (stageBlock && pointInShape(x, y, stageBlock)) blocked[idx(i, j)] = 1;
        else if (walls.some(w => x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + w.h)) blocked[idx(i, j)] = 1;
    }
    const comp = new Int32Array(nx * ny).fill(-1);
    let compCount = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const start = idx(i, j);
        if (blocked[start] || comp[start] >= 0) continue;
        const cells = [];
        const queue = [start];
        comp[start] = compCount;
        while (queue.length) {
            const c = queue.pop();
            cells.push(c);
            const ci = c % nx, cj = (c / nx) | 0;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const i2 = ci + di, j2 = cj + dj;
                if (i2 < 0 || j2 < 0 || i2 >= nx || j2 >= ny) continue;
                const k = idx(i2, j2);
                if (!blocked[k] && comp[k] < 0) { comp[k] = compCount; queue.push(k); }
            }
        }
        // この領域にいる敵（幽霊はすり抜けるので数えない）
        const inside = enemies.filter(e => !e.ghost && comp[idx(Math.min(nx - 1, Math.max(0, Math.floor(e.x / step))), Math.min(ny - 1, Math.max(0, Math.floor(e.y / step))))] === compCount);
        if (inside.length === 0 || cells.length <= 200) {
            for (const c of cells) capturedCells.add((c % nx) + "," + ((c / nx) | 0));
            for (const e of inside) {
                enemies.splice(enemies.indexOf(e), 1);
                runStats.captures++;
                score += 150;
                floaters.push({ x: e.x, y: e.y, text: "囲い込み！+150", t0: boardTime });
                spawnParticles(e.x, e.y, "#ffe066", 14);
            }
        }
        compCount++;
    }
}

// 膨らみ中の形が敵に壊された時
function onBallDestroyed(ball) {
    combo = 0;
    updateComboUI();
    runStats.misses++;
    sfx("destroy");
    buzz([60, 40, 60]);
    spawnParticles(ball.x, ball.y, "#ff5a5a", 12);
    if (endlessMode) {
        endlessLives--;
        floaters.push({ x: canvas.width / 2, y: 110, text: "ミス！あと" + endlessLives + "回", t0: boardTime });
        updateMissionLine();
        if (endlessLives <= 0) triggerGameOver();
    }
}

function spawnEndlessEnemy() {
    const speed = Math.min(3 + percent / 25, 7);
    let ex = 60, ey = 60;
    for (let tries = 0; tries < 30; tries++) {
        ex = Math.random() * (canvas.width - 40) + 20;
        ey = Math.random() * (canvas.height - 40) + 20;
        if (pointInArea(ex, ey) && !fixedBalls.some(fb => pointInShape(ex, ey, fb))) break;
    }
    enemies.push({
        x: ex, y: ey,
        dx: (Math.random() > 0.5 ? 1 : -1) * speed, dy: (Math.random() > 0.5 ? 1 : -1) * speed,
        r: 10, speed, kind: "normal", ghost: false, warpCd: 0
    });
    floaters.push({ x: canvas.width / 2, y: 80, text: "敵が増えた！", t0: boardTime });
}

// スタミナ制：最大5、入場は無料（0の時は入れない）、ゲームオーバーで1消費、クリアでは減らない、3分に1回復。デバッグ中は無制限
const STAMINA_MAX = 5;
const STAMINA_REGEN_MS = 3 * 60 * 1000;

function regenStamina() {
    const s = progress.stamina;
    if (!s) return;
    if (s.v >= STAMINA_MAX) { s.t = Date.now(); return; }
    const gain = Math.floor((Date.now() - s.t) / STAMINA_REGEN_MS);
    if (gain > 0) {
        s.v = Math.min(STAMINA_MAX, s.v + gain);
        s.t = s.v >= STAMINA_MAX ? Date.now() : s.t + gain * STAMINA_REGEN_MS;
        saveProgress();
    }
}

// 入場ゲート：スタミナが1以上あれば入れる（入場では減らない）
function hasStamina() {
    if (debugStamina) return true;
    regenStamina();
    if (progress.stamina.v <= 0) { updateStaminaUI(); return false; }
    return true;
}

// ゲームオーバー時のみ1消費（クリアでは減らない）
function spendStaminaOnGameOver() {
    if (debugStamina) return;
    regenStamina();
    const s = progress.stamina;
    if (s.v >= STAMINA_MAX) s.t = Date.now();
    s.v = Math.max(0, s.v - 1);
    saveProgress();
    updateStaminaUI();
}

function staminaWaitText() {
    const s = progress.stamina;
    const remainMs = Math.max(0, STAMINA_REGEN_MS - (Date.now() - s.t));
    const sec = Math.ceil(remainMs / 1000);
    return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}

function updateStaminaUI() {
    const el = document.getElementById("staminaDisplay");
    if (!el) return;
    if (debugStamina) { el.textContent = "♥ ∞ スタミナ無限"; return; }
    regenStamina();
    const s = progress.stamina;
    el.textContent = s.v >= STAMINA_MAX ? "♥ " + s.v + " FULL" : "♥ " + s.v + "（次まで " + staminaWaitText() + "）";
}

let toastTimer = null;
function showToast(msg) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

setInterval(updateStaminaUI, 1000);

// ソシャゲ式の難易度設計：
// - 通常：ボールは最大8個まで（ずっとMaxにならないよう頭打ちを下げた）
// - ギミック初登場ステージ（9〜24）はチュートリアル：ボール少なめ・敵少なめ・目標低め
// - 5の倍数ステージは高難易度：敵+2・ボール-1（初登場と重なる時はチュートリアル優先）
function stageParams(n) {
    const debut = n >= 9 && n <= 24;
    const boss = !debut && n % 5 === 0;
    let target = Math.min(45, 25 + n); // 実際の被覆率ベースの目標（25%から少しずつ上がって最大45%）
    let enemyCount = Math.min(1 + Math.floor(n / 2), 10); // 敵の増え方はゆっくりめ（2ステージで+1）
    let speed = Math.min(1.5 + n * 0.4, 8); // 序盤は遅く、最高速は従来通り8
    let ballCount = Math.min(3 + Math.floor(n / 2), 8);
    if (debut) {
        target -= 5;
        enemyCount = Math.max(1, enemyCount - 2);
        speed = Math.max(2, speed - 1);
        ballCount = Math.max(3, ballCount - 2);
    } else if (boss) {
        target = Math.min(50, target + 5);
        enemyCount = Math.min(12, enemyCount + 2);
        speed = Math.min(8, speed + 0.5);
        ballCount = Math.max(3, ballCount - 1);
    }
    return { target, enemyCount, speed, balls: ballCount, debut, boss };
}

function resetGame(fullReset = false, keepSpeed = false) {
    expandingBalls = [];
    fixedBalls = [];
    enemies = [];
    capturedCells = new Set();
    particles = [];
    combo = 0;
    runStats = { misses: 0, maxCombo: 0, pickups: 0, justs: 0, captures: 0, nearMisses: 0, itemsUsed: 0 };
    endlessLives = 3;
    endlessSpawnTimer = 0;
    buildGimmicks(level);
    if (endlessMode) {
        // エンドレスはギミックなしの素のフィールド
        boards = []; walls = []; diagCut = 0; stageBlock = null; rotor = null; warpHoles = null;
        enemyMix = null; stageOverlap = false; meltMode = false; timeLimitSec = null;
        stageShapeOnly = null; shrinkMode = false; darkMode = false; areaInset = 0;
        gimmickName = "エンドレス";
        const label = document.getElementById("gimmickLabel");
        if (label) label.textContent = "ギミック：エンドレス";
    }

    const params = stageParams(level);
    if (endlessMode) { params.target = 101; params.balls = 99; params.enemyCount = 3; params.speed = 3; params.debut = false; params.boss = false; }
    stageFlags = { debut: params.debut, boss: params.boss };
    stageEnemyMax = params.enemyCount;
    targetPercent = params.target;

    const enemyCount = params.enemyCount;
    for (let i = 0; i < enemyCount; i++) {
        const speed = params.speed;

        let dx = (Math.random() > 0.5 ? 1 : -1) * speed;
        let dy = (Math.random() > 0.5 ? 1 : -1) * speed;
        let ex = 0, ey = 0;
        for (let tries = 0; tries < 30; tries++) {
            ex = Math.random() * (canvas.width - 40) + 20;
            ey = Math.random() * (canvas.height - 40) + 20;
            if (pointInArea(ex, ey)) break;
        }
        const enemy = {
            x: ex,
            y: ey,
            dx: dx,
            dy: dy,
            r: 10,
            speed: speed,
            kind: "normal",
            ghost: false,
            warpCd: 0
        };
        // 敵バリエーションの割り当て
        if (enemyMix === "variations") {
            if (i % 3 === 0) { enemy.kind = "big"; enemy.r = 18; enemy.dx *= 0.55; enemy.dy *= 0.55; }
            else if (i % 3 === 1) { enemy.kind = "small"; enemy.r = 6; enemy.dx *= 1.5; enemy.dy *= 1.5; }
        } else if (enemyMix === "ghost") {
            if (i % 2 === 0) { enemy.kind = "ghost"; enemy.ghost = true; }
        } else if (enemyMix === "homing") {
            if (i < 2) enemy.kind = "homing";
        } else if (enemyMix === "split") {
            if (i < 2) enemy.kind = "split";
        }
        enemies.push(enemy);
    }

    percent = 0;
    stageCleared = false;
    balls = params.balls;
    initialBalls = balls;
    stagePickupCount = 0;
    stageBallPlusUsed = 0;
    stageTargetMinusUsed = 0;
    refreshItemButtons();
    gameOver = false;

    levelDisplay.textContent = endlessMode ? "∞" : level;
    updateStageHeader();
    refreshShapeBar();
    updateComboUI();
    updateMissionLine();
    ballsDisplay.textContent = balls;
    percentDisplay.textContent = percent + "%";
    targetPercentDisplay.textContent = targetPercent + "%";
    scoreDisplay.textContent = score;
}

// ---------------------------
// 描画関数
// ---------------------------
function drawCircle(x, y, r, color) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.closePath();
}

// ふくらませる形の描画。当たり判定と敵の反射は今まで通り半径rの円で近似する
function drawShape(ball, color) {
    const { x, y, r } = ball;
    ctx.fillStyle = color;
    ctx.beginPath();
    const pts = shapePoints(ball);
    if (pts) {
        pts.forEach((pt, i) => { if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y); });
        ctx.closePath();
    } else {
        ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
}

// ---------------------------
// 拡大ボール更新
// ---------------------------
// 重ねOKステージ用：固定した形の「重なりを除いた実際の被覆率」をグリッドで測る
function computeUnionPercent() {
    const step = 8;
    let total = 0, covered = 0;
    for (let y = step / 2; y < canvas.height; y += step) {
        for (let x = step / 2; x < canvas.width; x += step) {
            if (!pointInArea(x, y)) continue;
            total++;
            if (fixedBalls.some(fb => pointInShape(x, y, fb))) covered++;
            else if (capturedCells.has(Math.floor(x / step) + "," + Math.floor(y / step))) covered++;
        }
    }
    return total ? Math.floor(covered / total * 100) : 0;
}

function rotorHitBy(ball) {
    if (!rotor) return false;
    return shapesTouch(ball, { x: rotor.cx, y: rotor.cy, r: 0, pts: rotorPts() });
}

function updateSlowUI() {
    const el = document.getElementById("slowDisplay");
    if (!el) return;
    if (slowTimer > 0) {
        el.hidden = false;
        el.textContent = "スロー あと" + Math.ceil(slowTimer) + "秒";
    } else {
        el.hidden = true;
    }
}

function updateStageRules(dt) {
    stageElapsed += dt;
    updateSlowUI();
    updateParticles(dt);
    if (endlessMode) {
        endlessSpawnTimer += dt;
        if (endlessSpawnTimer >= 15 && enemies.length < 14) {
            endlessSpawnTimer = 0;
            spawnEndlessEnemy();
        }
    }
    itemSpawnTimer += dt;
    if (!activeItem && itemSpawnTimer >= 11 && stagePickupCount < 3) { spawnItem(); itemSpawnTimer = 0; }
    if (activeItem && stageElapsed - activeItem.bornAt > 12) activeItem = null; // 12秒で消える
    if (slowTimer > 0) {
        slowTimer = Math.max(0, slowTimer - dt);
        if (slowTimer === 0) refreshItemButtons();
    }
    if (shrinkMode) {
        areaInset = Math.min(120, stageElapsed * 2); // 1秒で2px、最大120pxまで縮む
    }
    if (timeLimitSec !== null) {
        const remain = Math.max(0, Math.ceil(timeLimitSec - stageElapsed));
        const label = document.getElementById("gimmickLabel");
        if (label) label.textContent = "ギミック：" + gimmickName + "（残り" + remain + "秒）";
        if (stageElapsed >= timeLimitSec && percent < targetPercent) {
            triggerGameOver();
        }
    }
    if (meltMode) {
        for (let i = fixedBalls.length - 1; i >= 0; i--) {
            const fb = fixedBalls[i];
            fb.r -= 1.2 * dt; // 1秒で半径1.2ずつ溶ける
            if (fb.r < 8) fixedBalls.splice(i, 1);
        }
        percent = computeUnionPercent(); // 溶けた分だけ％も減る
        percentDisplay.textContent = percent + "%";
    }
}

function updateBoards(dtSeconds) {
    boardTime += dtSeconds;
    for (const b of boards) {
        const off = Math.sin(boardTime * b.speed + b.phase) * b.range;
        if (b.axis === "x") { b.x = b.baseX + off; b.y = b.baseY; }
        else { b.x = b.baseX; b.y = b.baseY + off; }
    }
}

function updateExpandingBalls() {
    for (let i = expandingBalls.length - 1; i >= 0; i--) {
        let ball = expandingBalls[i];

        if (ball.expanding) {
            ball.r += (SHAPES[ball.shape] ? SHAPES[ball.shape].growth : 1) * timeScale;

            // 敵に当たったら、そのボールだけ消す（手持ちは配置時に減らしてあるので
            // ここでは減らさない。残り0で固定済みもなければゲームオーバー判定はループ側で行う）
            // 判定は形に合わせる（□の角など、円近似だとすり抜けていた部分も当たる）
            if (!debugInvincible) {
                for (let enemy of enemies) {
                    const pts = shapePoints(ball);
                    const info = pts ? polygonCircleInfo(enemy.x, enemy.y, pts) : null;
                    const hit = pts
                        ? (info.inside || info.dist < enemy.r)
                        : (Math.hypot(ball.x - enemy.x, ball.y - enemy.y) < ball.r + enemy.r);
                    // ニアミス：当たってはいないがギリギリをかすめたらボーナス（形ごとに1回ずつ）
                    if (!hit && ball.nearSet && !ball.nearSet.has(enemy)) {
                        const surf = pts
                            ? (info.inside ? -1 : info.dist - enemy.r)
                            : (Math.hypot(ball.x - enemy.x, ball.y - enemy.y) - ball.r - enemy.r);
                        const thr = ball.shape === "diamond" ? 30 : 18;
                        if (surf > 0 && surf <= thr) {
                            ball.nearSet.add(enemy);
                            runStats.nearMisses++;
                            score += 30;
                            scoreDisplay.textContent = score;
                            floaters.push({ x: enemy.x, y: enemy.y - 16, text: "あぶない！+30", t0: boardTime });
                            sfx("near");
                        }
                    }
                    if (hit) {
                        expandingBalls.splice(i, 1);
                        onBallDestroyed(ball);
                        // 分裂する敵：消える代わりに小さい敵2匹になる
                        if (enemy.kind === "split") {
                            const mag = Math.hypot(enemy.dx, enemy.dy) || 3;
                            const baseA = Math.atan2(enemy.dy, enemy.dx);
                            enemies.splice(enemies.indexOf(enemy), 1);
                            for (const off of [-0.7, 0.7]) {
                                const a = baseA + off + Math.PI;
                                enemies.push({
                                    x: enemy.x, y: enemy.y,
                                    dx: Math.cos(a) * mag, dy: Math.sin(a) * mag,
                                    r: 7, speed: mag, kind: "small", ghost: false, warpCd: 0
                                });
                            }
                        }
                        break;
                    }
                }
            }
            if (expandingBalls[i] !== ball) continue;

            // 壁・斜め角・動く板/壁・作成済みの図形に触れたら固定化（形に合わせた判定）
            // 重ねOKステージでは図形同士は重なってOK（壁や板では今まで通り止まる）
            if (shapeHitsBoundary(ball) || solids().some(b => shapeHitsBoard(ball, b)) ||
                rotorHitBy(ball) ||
                (!stageOverlap && obstacleShapes().some(fb => shapesTouch(ball, fb)))) {
                ball.fixContact = true; // 接触で止まった（ジャスト判定からは外す）
                ball.expanding = false;
            }
        } else {
            // 固定化処理
            fixedBalls.push(ball);
            const comboStep = ball.shape === "star" ? 2 : 1; // ★はコンボが伸びやすい
            const comboBefore = combo;
            combo += comboStep;
            if (combo > runStats.maxCombo) runStats.maxCombo = combo;
            let gained = Math.round(100 * (SHAPES[ball.shape] ? SHAPES[ball.shape].scoreMul : 1) * (1 + 0.1 * (combo - 1)));
            // ジャスト：離して固定した時、壁や他の形との隙間がわずかならボーナス
            if (!ball.fixContact && gapToNearest(ball) <= 10) {
                gained += 50;
                runStats.justs++;
                floaters.push({ x: ball.x, y: ball.y, text: "ジャスト！+50", t0: boardTime });
                sfx("just");
            }
            score += gained;
            // 囲い込み判定（確保した領域も％に数える）
            const capBefore = runStats.captures;
            enclosureCheck();
            if (runStats.captures > capBefore) sfx("capture");
            // ％は「実際に塗れている面積の割合」で数える（重なりは二重に数えない）
            percent = computeUnionPercent();
            // コンボの節目でアイテムボーナス
            if (Math.floor(combo / 5) > Math.floor(comboBefore / 5)) {
                const key = ITEM_STOCK_KEY[ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)]];
                itemStock[key]++;
                saveProgress();
                refreshItemButtons();
                floaters.push({ x: ball.x, y: ball.y - 26, text: "コンボボーナス！", t0: boardTime });
            }
            spawnParticles(ball.x, ball.y, currentTheme().exp, 10);
            sfx("fix");
            buzz(12);
            updateComboUI();
            // アイテムを覆って固定したら効果発動
            if (activeItem && pointInShape(activeItem.x, activeItem.y, ball)) {
                applyItem(activeItem);
                activeItem = null;
                itemSpawnTimer = 0;
            }
            percentDisplay.textContent = percent + "%";
            scoreDisplay.textContent = score;

            expandingBalls.splice(i, 1);
        }
    }
}

// ---------------------------
// 敵更新
// ---------------------------
function updateEnemies() {
    const moveScale = timeScale * (slowTimer > 0 ? 0.55 : 1); // スロー中は敵がゆっくりに
    enemies.forEach(enemy => {
        enemy.x += enemy.dx * moveScale;
        enemy.y += enemy.dy * moveScale;

        // 画面反射（位置も内側へ戻す。めり込んだままだと毎フレーム反転して震えるため）
        if (enemy.x - enemy.r < areaInset) { enemy.x = areaInset + enemy.r; enemy.dx = Math.abs(enemy.dx); }
        if (enemy.x + enemy.r > canvas.width - areaInset) { enemy.x = canvas.width - areaInset - enemy.r; enemy.dx = -Math.abs(enemy.dx); }
        if (enemy.y - enemy.r < areaInset) { enemy.y = areaInset + enemy.r; enemy.dy = Math.abs(enemy.dy); }
        if (enemy.y + enemy.r > canvas.height - areaInset) { enemy.y = canvas.height - areaInset - enemy.r; enemy.dy = -Math.abs(enemy.dy); }

        // 固定ボールに当たったら、接点の法線で反射してボールの外へ押し出す
        // （元の縦横まるごと反転だと跳ね方がおかしく、めり込むと震え続けた）
        for (let ball of (enemy.ghost ? [] : obstacleShapes())) {
            const pts = shapePoints(ball);
            if (pts) {
                // 多角形（□など）：一番近い辺から押し出す。円近似だと角をすり抜けていた
                const info = polygonCircleInfo(enemy.x, enemy.y, pts);
                if (info.inside || info.dist < enemy.r) {
                    let ux, uy;
                    if (info.inside) {
                        // 中に入っている時は、中心→最接近点の向きへ押し出す
                        ux = info.x - ball.x; uy = info.y - ball.y;
                        const len = Math.hypot(ux, uy) || 1;
                        ux /= len; uy /= len;
                        enemy.x = info.x + ux * enemy.r;
                        enemy.y = info.y + uy * enemy.r;
                    } else {
                        ux = (enemy.x - info.x) / (info.dist || 1);
                        uy = (enemy.y - info.y) / (info.dist || 1);
                        enemy.x = info.x + ux * enemy.r;
                        enemy.y = info.y + uy * enemy.r;
                    }
                    const dot = enemy.dx * ux + enemy.dy * uy;
                    if (dot < 0) {
                        enemy.dx -= 2 * dot * ux;
                        enemy.dy -= 2 * dot * uy;
                    }
                }
                continue;
            }
            const nx = enemy.x - ball.x;
            const ny = enemy.y - ball.y;
            const dist = Math.hypot(nx, ny);
            const minDist = ball.r + enemy.r;
            if (dist < minDist) {
                const ux = dist > 0 ? nx / dist : 1;
                const uy = dist > 0 ? ny / dist : 0;
                enemy.x = ball.x + ux * minDist;
                enemy.y = ball.y + uy * minDist;
                const dot = enemy.dx * ux + enemy.dy * uy;
                if (dot < 0) {
                    enemy.dx -= 2 * dot * ux;
                    enemy.dy -= 2 * dot * uy;
                }
            }
        }

        // 斜め角での反射
        if (diagCut) {
            const d = diagCut, W = canvas.width, H = canvas.height, k = Math.SQRT1_2;
            const corners = [
                { s: enemy.x + enemy.y, nx: k, ny: k, near: enemy.x < d + enemy.r && enemy.y < d + enemy.r },
                { s: (W - enemy.x) + enemy.y, nx: -k, ny: k, near: (W - enemy.x) < d + enemy.r && enemy.y < d + enemy.r },
                { s: enemy.x + (H - enemy.y), nx: k, ny: -k, near: enemy.x < d + enemy.r && (H - enemy.y) < d + enemy.r },
                { s: (W - enemy.x) + (H - enemy.y), nx: -k, ny: -k, near: (W - enemy.x) < d + enemy.r && (H - enemy.y) < d + enemy.r }
            ];
            for (const c of corners) {
                if (!c.near) continue;
                const distLine = (c.s - d) / Math.SQRT2;
                if (distLine < enemy.r) {
                    const push = enemy.r - distLine;
                    enemy.x += c.nx * push;
                    enemy.y += c.ny * push;
                    const dot = enemy.dx * c.nx + enemy.dy * c.ny;
                    if (dot < 0) {
                        enemy.dx -= 2 * dot * c.nx;
                        enemy.dy -= 2 * dot * c.ny;
                    }
                }
            }
        }

        // 動く板・仕切り壁での反射（円と矩形）。幽霊敵はすり抜ける
        for (const b of (enemy.ghost ? [] : solids())) {
            const nx = Math.max(b.x, Math.min(enemy.x, b.x + b.w));
            const ny = Math.max(b.y, Math.min(enemy.y, b.y + b.h));
            const ddx = enemy.x - nx, ddy = enemy.y - ny;
            const dist = Math.hypot(ddx, ddy);
            if (dist < enemy.r) {
                if (dist > 0) {
                    const ux = ddx / dist, uy = ddy / dist;
                    enemy.x = nx + ux * enemy.r;
                    enemy.y = ny + uy * enemy.r;
                    const dot = enemy.dx * ux + enemy.dy * uy;
                    if (dot < 0) {
                        enemy.dx -= 2 * dot * ux;
                        enemy.dy -= 2 * dot * uy;
                    }
                } else {
                    // 中心が板の内側に入った場合は一番近い辺へ押し出す
                    const left = enemy.x - b.x, right = b.x + b.w - enemy.x;
                    const top = enemy.y - b.y, bottom = b.y + b.h - enemy.y;
                    const m = Math.min(left, right, top, bottom);
                    if (m === left) { enemy.x = b.x - enemy.r; enemy.dx = -Math.abs(enemy.dx); }
                    else if (m === right) { enemy.x = b.x + b.w + enemy.r; enemy.dx = Math.abs(enemy.dx); }
                    else if (m === top) { enemy.y = b.y - enemy.r; enemy.dy = -Math.abs(enemy.dy); }
                    else { enemy.y = b.y + b.h + enemy.r; enemy.dy = Math.abs(enemy.dy); }
                }
            }
        }

        // 回る板での反射（幽霊敵はすり抜ける）
        if (rotor && !enemy.ghost) {
            const pts = rotorPts();
            const info = polygonCircleInfo(enemy.x, enemy.y, pts);
            if (info.inside || info.dist < enemy.r) {
                let ux, uy;
                if (info.inside) {
                    ux = info.x - rotor.cx; uy = info.y - rotor.cy;
                    const len = Math.hypot(ux, uy) || 1; ux /= len; uy /= len;
                    enemy.x = info.x + ux * enemy.r; enemy.y = info.y + uy * enemy.r;
                } else {
                    ux = (enemy.x - info.x) / (info.dist || 1); uy = (enemy.y - info.y) / (info.dist || 1);
                    enemy.x = info.x + ux * enemy.r; enemy.y = info.y + uy * enemy.r;
                }
                const dot = enemy.dx * ux + enemy.dy * uy;
                if (dot < 0) { enemy.dx -= 2 * dot * ux; enemy.dy -= 2 * dot * uy; }
            }
        }

        // 追いかけてくる敵：膨らみ中の形へ少しずつ向きを変える
        if (enemy.kind === "homing" && expandingBalls.length > 0) {
            const target = expandingBalls[expandingBalls.length - 1];
            const speedMag = Math.hypot(enemy.dx, enemy.dy) || 1;
            const cur = Math.atan2(enemy.dy, enemy.dx);
            const want = Math.atan2(target.y - enemy.y, target.x - enemy.x);
            let diff = want - cur;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const maxTurn = 1.8 * (timeScale / 60);
            const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
            const na = cur + turn;
            enemy.dx = Math.cos(na) * speedMag;
            enemy.dy = Math.sin(na) * speedMag;
        }

        // ワープホール
        if (warpHoles) {
            enemy.warpCd = Math.max(0, (enemy.warpCd || 0) - timeScale / 60);
            if (enemy.warpCd <= 0) {
                for (let hi = 0; hi < 2; hi++) {
                    const hole = warpHoles[hi];
                    if (Math.hypot(enemy.x - hole.x, enemy.y - hole.y) < hole.r) {
                        const other = warpHoles[1 - hi];
                        const mag = Math.hypot(enemy.dx, enemy.dy) || 1;
                        enemy.x = other.x + (enemy.dx / mag) * (other.r + enemy.r + 2);
                        enemy.y = other.y + (enemy.dy / mag) * (other.r + enemy.r + 2);
                        enemy.warpCd = 1;
                        break;
                    }
                }
            }
        }
    });
}

// ---------------------------
// 描画ループ
// ---------------------------
function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // プレイエリア（斜め角がある時は八角形）。外側は濃いグレーで塗る
    const W = canvas.width, H = canvas.height, d = diagCut;
    const X0 = areaInset, Y0 = areaInset, X1 = W - areaInset, Y1 = H - areaInset;
    const areaPath = () => {
        ctx.beginPath();
        if (d) {
            ctx.moveTo(X0 + d, Y0); ctx.lineTo(X1 - d, Y0); ctx.lineTo(X1, Y0 + d); ctx.lineTo(X1, Y1 - d);
            ctx.lineTo(X1 - d, Y1); ctx.lineTo(X0 + d, Y1); ctx.lineTo(X0, Y1 - d); ctx.lineTo(X0, Y0 + d);
            ctx.closePath();
        } else {
            ctx.rect(X0, Y0, X1 - X0, Y1 - Y0);
        }
    };
    areaPath();
    ctx.fillStyle = "black";
    ctx.fill();
    ctx.strokeStyle = "#777";
    ctx.lineWidth = 3;
    ctx.stroke();
    if (d || areaInset > 0) {
        // エリア外を薄く覆って「入れない場所」だと分かるようにする
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        if (d) {
            ctx.moveTo(X0 + d, Y0); ctx.lineTo(X1 - d, Y0); ctx.lineTo(X1, Y0 + d); ctx.lineTo(X1, Y1 - d);
            ctx.lineTo(X1 - d, Y1); ctx.lineTo(X0 + d, Y1); ctx.lineTo(X0, Y1 - d); ctx.lineTo(X0, Y0 + d);
            ctx.closePath();
        } else {
            ctx.rect(X0, Y0, X1 - X0, Y1 - Y0);
        }
        ctx.fillStyle = "rgba(70,70,90,0.55)";
        ctx.fill("evenodd");
    }

    // 囲い込みで確保した領域
    if (capturedCells.size) {
        ctx.fillStyle = "rgba(90,150,255,0.35)";
        for (const key of capturedCells) {
            const [ci, cj] = key.split(",").map(Number);
            ctx.fillRect(ci * 8, cj * 8, 8, 8);
        }
    }

    // 中央ブロック
    if (stageBlock) {
        drawCircle(stageBlock.x, stageBlock.y, stageBlock.r, "#555");
        ctx.strokeStyle = "#999";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(stageBlock.x, stageBlock.y, stageBlock.r, 0, Math.PI * 2);
        ctx.stroke();
    }

    // ワープホール
    if (warpHoles) {
        const holeColors = ["#3aa0ff", "#c04dff"];
        warpHoles.forEach((hole, i) => {
            ctx.strokeStyle = holeColors[i];
            ctx.lineWidth = 5;
            ctx.beginPath();
            ctx.arc(hole.x, hole.y, hole.r, 0, Math.PI * 2);
            ctx.stroke();
            ctx.fillStyle = "rgba(20,20,40,0.9)";
            ctx.beginPath();
            ctx.arc(hole.x, hole.y, hole.r - 4, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    // 回る板
    if (rotor) {
        const pts = rotorPts();
        ctx.beginPath();
        pts.forEach((pt, i) => { if (i === 0) ctx.moveTo(pt.x, pt.y); else ctx.lineTo(pt.x, pt.y); });
        ctx.closePath();
        ctx.fillStyle = "#c98a2d";
        ctx.fill();
        ctx.strokeStyle = "#8a5a14";
        ctx.lineWidth = 3;
        ctx.stroke();
        drawCircle(rotor.cx, rotor.cy, 9, "#8a5a14");
    }

    // 動く板・仕切り壁
    for (const b of solids()) {
        ctx.fillStyle = b.isWall ? "#7a7f8c" : "#c98a2d";
        ctx.fillRect(b.x, b.y, b.w, b.h);
        ctx.strokeStyle = b.isWall ? "#565b66" : "#8a5a14";
        ctx.lineWidth = 3;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.beginPath();
        ctx.arc(b.x + 14, b.y + b.h / 2, 4, 0, Math.PI * 2);
        ctx.arc(b.x + b.w - 14, b.y + b.h / 2, 4, 0, Math.PI * 2);
        ctx.fill();
    }

    const theme = currentTheme();
    fixedBalls.forEach(ball => drawShape(ball, theme.fixed));
    expandingBalls.forEach(ball => drawShape(ball, theme.exp));
    enemies.forEach(enemy => {
        const colors = { normal: "red", big: "#b3001b", small: "#ff8c1a", ghost: "#e8e4ff", homing: "#ff4dd2", split: "#b04df0" };
        if (enemy.ghost) ctx.globalAlpha = 0.55;
        drawCircle(enemy.x, enemy.y, enemy.r, colors[enemy.kind] || "red");
        ctx.globalAlpha = 1;
    });

    // 暗闇：明かりの場所がゆっくり動く。その周りだけ明るい
    if (darkMode && !gameOver) {
        const light = darkLightPos();
        ctx.beginPath();
        ctx.rect(0, 0, W, H);
        ctx.arc(light.x, light.y, 130, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(0,0,0,0.87)";
        ctx.fill("evenodd");
    }

    // アイテム
    if (activeItem) {
        const st = ITEM_STYLE[activeItem.type];
        const pulse = 16 + Math.sin(boardTime * 4) * 2;
        ctx.beginPath();
        ctx.arc(activeItem.x, activeItem.y, pulse, 0, Math.PI * 2);
        ctx.fillStyle = st.color;
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.85)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "#222";
        ctx.font = "bold 12px Arial";
        ctx.textAlign = "center";
        ctx.fillText(st.label, activeItem.x, activeItem.y + 4);
        ctx.textAlign = "left";
    }

    // 固定・囲い込みなどの粒子エフェクト
    for (const pt of particles) {
        ctx.globalAlpha = Math.max(0, 1 - pt.t / pt.life);
        drawCircle(pt.x, pt.y, 3, pt.color);
        ctx.globalAlpha = 1;
    }

    // アイテム効果の浮き文字
    floaters = floaters.filter(f => boardTime - f.t0 < 1.2);
    for (const f of floaters) {
        const age = boardTime - f.t0;
        ctx.globalAlpha = Math.max(0, 1 - age / 1.2);
        ctx.fillStyle = "#ffe066";
        ctx.font = "bold 20px Arial";
        ctx.textAlign = "center";
        ctx.fillText(f.text, f.x, f.y - age * 30);
        ctx.textAlign = "left";
        ctx.globalAlpha = 1;
    }

    if (gameOver && !stageCleared && !atHome) {
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "white";
        ctx.font = "48px Arial";
        ctx.fillText("GAME OVER", canvas.width / 2 - 120, canvas.height / 2);
    }
}

// ---------------------------
// ゲームループ
// ---------------------------
function startLoop() {
    if (loopRunning) return; // スタート連打などでループが二重に走ると全部倍速になるため
    loopRunning = true;
    lastTimestamp = 0;
    requestAnimationFrame(gameLoop);
}

function gameLoop(timestamp) {
    if (paused) { requestAnimationFrame(gameLoop); return; }
    if (!gameOver) {
        if (lastTimestamp && timestamp) {
            timeScale = Math.min(Math.max((timestamp - lastTimestamp) / (1000 / 60), 0), 3);
        } else {
            timeScale = 1;
        }
        if (timestamp) lastTimestamp = timestamp;
        updateBoards(timeScale / 60);
        updateStageRules(timeScale / 60);
        updateExpandingBalls();
        updateEnemies();
        draw();

        // クリア判定 → クリア画面を出して止まる（次のステージはボタンで進む）
        if (percent >= targetPercent) {
            stageClear();
            draw();
            loopRunning = false;
            return;
        }
        if (balls <= 0 && expandingBalls.length === 0 && percent < targetPercent) {
            triggerGameOver();
        }

        requestAnimationFrame(gameLoop);
    } else {
        loopRunning = false;
        draw();
    }
}

// ---------------------------
// ゲームオーバー
// ---------------------------
const gameOverPanel = document.getElementById("gameOverPanel");
const retryButton = document.getElementById("retryButton");
const restartButton = document.getElementById("restartButton");

function triggerGameOver() {
    if (gameOver) return;
    gameOver = true;
    spendStaminaOnGameOver();
    if (endlessMode) {
        const b = progress.endlessBest;
        if (percent > b.percent || (percent === b.percent && score > b.score)) {
            progress.endlessBest = { percent, score };
            saveProgress();
        }
    }

    setTimeout(() => {
        document.getElementById("finalScore").textContent = score;
        document.getElementById("finalLevel").textContent = endlessMode ? "エンドレス " + percent + "%（ベスト " + progress.endlessBest.percent + "%）" : level;
        gameOverPanel.hidden = false;
    }, 200);
}

retryButton.addEventListener("click", () => {
    if (endlessMode) { startEndless(); return; }
    startStage(level, scoreAtStageStart, true); // リトライ: 同じステージ・速度維持・スコアはステージ開始時に戻す
});

restartButton.addEventListener("click", () => {
    startStage(1, 0); // ステージ1から
});

// ---------------------------
// ステージ進行
// ---------------------------
const stageTitleEl = document.getElementById("stageTitle");
const stageStarsEl = document.getElementById("stageStars");
const stageClearPanel = document.getElementById("stageClearPanel");
const stageSelectPanel = document.getElementById("stageSelectPanel");
const stageGridEl = document.getElementById("stageGrid");

function starText(n) { return "★".repeat(n) + "☆".repeat(3 - n); }

function updateStageHeader() {
    if (endlessMode) { stageTitleEl.textContent = "エンドレスモード"; stageStarsEl.textContent = ""; return; }
    stageTitleEl.textContent = "ステージ " + level + (stageFlags.boss ? "（高難易度！）" : "") + (stageFlags.debut ? "（NEWギミック）" : "");
    stageStarsEl.textContent = progress.stars[level] ? starText(progress.stars[level]) : "";
}

function refreshShapeBar() {
    document.querySelectorAll("[data-shape]").forEach(btn => {
        const shape = btn.dataset.shape;
        const locked = stageShapeOnly ? (shape !== stageShapeOnly) : (SHAPES[shape].unlock > progress.unlocked);
        btn.disabled = locked;
        btn.setAttribute("aria-pressed", shape === selectedShape ? "true" : "false");
        if (locked) btn.title = "ステージ" + SHAPES[shape].unlock + "で解放";
    });
    updateShapeTrait();
}
document.querySelectorAll("[data-shape]").forEach(btn => {
    btn.addEventListener("click", () => {
        selectedShape = btn.dataset.shape;
        saveProgress();
        refreshShapeBar();
    });
});

function startStage(n, scoreValue, keepSpeed = false) {
    endlessMode = false;
    if (!hasStamina()) {
        showToast("スタミナ不足（あと " + staminaWaitText() + " で回復）");
        return;
    }
    atHome = false;
    homePanel.hidden = true;
    level = n;
    score = scoreValue;
    scoreAtStageStart = scoreValue;
    stageClearPanel.hidden = true;
    gameOverPanel.hidden = true;
    stageSelectPanel.hidden = true;
    paused = false;
    resetGame(false, keepSpeed);
    saveProgress();
    startLoop();
    // ギミック初登場ステージでは説明ポップを出す（閉じるまでポーズ）
    if (stageFlags.debut && GIMMICK_INFO[level]) {
        const tp = document.getElementById("tutorialPanel");
        document.getElementById("tutorialTitle").textContent = "NEWギミック！「" + gimmickName + "」";
        document.getElementById("tutorialText").textContent = GIMMICK_INFO[level];
        tp.hidden = false;
        paused = true;
    }
    // アイテムのチュートリアルステージ（初回のみ：説明＋そのアイテムを1個プレゼント＋最初の出現を固定）
    const itemTut = ITEM_TUTORIALS[level];
    if (itemTut && !progress.itemTutSeen[level]) {
        progress.itemTutSeen[level] = true;
        itemStock[itemTut.key]++;
        forcedItemType = itemTut.type;
        itemSpawnTimer = 10.5; // ポップを閉じてすぐ出現
        saveProgress();
        refreshItemButtons();
        const tp = document.getElementById("tutorialPanel");
        document.getElementById("tutorialTitle").textContent = itemTut.title;
        document.getElementById("tutorialText").textContent = itemTut.text;
        tp.hidden = false;
        paused = true;
    }
}

function stageClear() {
    if (endlessMode) return; // エンドレスにクリアはない
    gameOver = true;
    stageCleared = true;
    sfx("clear");
    buzz([30, 50, 30, 50, 80]);
    // 星：残りボールが初期の半分以上で★★★、1個以上で★★、0個で★
    const stars = balls >= Math.ceil(initialBalls / 2) ? 3 : (balls >= 1 ? 2 : 1);
    if (!progress.stars[level] || progress.stars[level] < stars) progress.stars[level] = stars;
    progress.unlocked = Math.max(progress.unlocked, level + 1);
    saveProgress();
    updateStageHeader();
    refreshShapeBar();
    document.getElementById("clearStars").textContent = starText(stars);
    document.getElementById("clearScore").textContent = score;
    // ミッション判定：初達成はアイテム報酬つき
    const mids = missionsForStage(level);
    const doneList = progress.missions[level] || [];
    const newly = mids.filter(id => !doneList.includes(id) && MISSION_DEFS[id].check(runStats, stageElapsed));
    newly.forEach(id => {
        itemStock[MISSION_REWARD[mids.indexOf(id)]]++;
        doneList.push(id);
    });
    if (newly.length) { progress.missions[level] = doneList; saveProgress(); refreshItemButtons(); }
    document.getElementById("clearMissions").innerHTML = mids.map(id => {
        const done = doneList.includes(id);
        const isNew = newly.includes(id);
        return (done ? "✓ " : "・ ") + MISSION_DEFS[id].label + (isNew ? ' <span class="cm-new">NEW！報酬ゲット</span>' : "");
    }).join("<br>");
    updateMissionLine();
    setTimeout(() => { stageClearPanel.hidden = false; }, 250);
}

document.getElementById("nextStageButton").addEventListener("click", () => startStage(level + 1, score));

function startEndless() {
    if (!hasStamina()) {
        showToast("スタミナ不足（あと " + staminaWaitText() + " で回復）");
        return;
    }
    atHome = false;
    homePanel.hidden = true;
    endlessMode = true;
    score = 0;
    scoreAtStageStart = 0;
    stageClearPanel.hidden = true;
    gameOverPanel.hidden = true;
    stageSelectPanel.hidden = true;
    paused = false;
    resetGame();
    saveProgress();
    startLoop();
    showToast("エンドレス開始！ミス3回で終了");
}
document.getElementById("endlessButton").addEventListener("click", () => startEndless());

// テスト用：その場でクリア扱いにする（確認が済んだらボタンごと消してよい）
const itemEnemyButton = document.getElementById("itemEnemyButton");
const itemSlowButton = document.getElementById("itemSlowButton");
const itemBallButton = document.getElementById("itemBallButton");
const itemTargetButton = document.getElementById("itemTargetButton");

function refreshItemButtons() {
    if (!itemEnemyButton) return;
    // どちらかのデバッグがONならアイテム無限（バッジは∞、ストックも減らない、+1の回数上限もなし）
    itemEnemyButton.querySelector(".ib-badge").textContent = anyDebug() ? "∞" : itemStock.enemy;
    itemEnemyButton.disabled = (!anyDebug() && itemStock.enemy <= 0) || enemies.length <= enemyFloor();
    itemSlowButton.querySelector(".ib-badge").textContent = anyDebug() ? "∞" : itemStock.slow;
    itemSlowButton.disabled = (!anyDebug() && itemStock.slow <= 0) || slowTimer > 0;
    itemBallButton.querySelector(".ib-badge").textContent = anyDebug() ? "∞" : itemStock.ball;
    itemBallButton.disabled = !anyDebug() && (itemStock.ball <= 0 || stageBallPlusUsed >= 3);
    itemTargetButton.querySelector(".ib-badge").textContent = anyDebug() ? "∞" : itemStock.target;
    itemTargetButton.disabled = endlessMode || targetPercent <= 10 || (!anyDebug() && (itemStock.target <= 0 || stageTargetMinusUsed >= 2));
}

itemEnemyButton.addEventListener("click", () => {
    if (!anyDebug() && itemStock.enemy <= 0) return;
    const removed = tryRemoveEnemy();
    if (!removed) { refreshItemButtons(); return; }
    if (!anyDebug()) { itemStock.enemy--; saveProgress(); }
    runStats.itemsUsed++;
    floaters.push({ x: removed.x, y: removed.y, text: "敵-1！", t0: boardTime });
    refreshItemButtons();
});
itemSlowButton.addEventListener("click", () => {
    if ((!anyDebug() && itemStock.slow <= 0) || slowTimer > 0) return;
    if (!anyDebug()) { itemStock.slow--; saveProgress(); }
    runStats.itemsUsed++;
    slowTimer = 10;
    floaters.push({ x: canvas.width / 2, y: 110, text: "スロー10秒！", t0: boardTime });
    refreshItemButtons();
});
itemBallButton.addEventListener("click", () => {
    if (!anyDebug() && (itemStock.ball <= 0 || stageBallPlusUsed >= 3)) return; // アイテムによる図形追加は1ステージ3回まで（デバッグ中は無制限）
    if (!anyDebug()) { itemStock.ball--; stageBallPlusUsed++; }
    runStats.itemsUsed++;
    saveProgress();
    balls++;
    ballsDisplay.textContent = balls;
    floaters.push({ x: canvas.width / 2, y: 110, text: "ボール+1！", t0: boardTime });
    refreshItemButtons();
});
itemTargetButton.addEventListener("click", () => {
    if (endlessMode || targetPercent <= 10) return;
    if (!anyDebug() && (itemStock.target <= 0 || stageTargetMinusUsed >= 2)) return; // 目標-5%は1ステージ2回まで（デバッグ中は回数無制限、下限10%）
    if (!anyDebug()) { itemStock.target--; stageTargetMinusUsed++; }
    targetPercent = Math.max(10, targetPercent - 5);
    targetPercentDisplay.textContent = targetPercent + "%";
    runStats.itemsUsed++;
    saveProgress();
    sfx("just");
    floaters.push({ x: canvas.width / 2, y: 110, text: "目標-5%！ あと" + targetPercent + "%", t0: boardTime });
    refreshItemButtons();
});

const soundButton = document.getElementById("soundButton");
function refreshSoundButton() { soundButton.textContent = progress.sound === false ? "サウンド：OFF" : "サウンド：ON"; }
soundButton.addEventListener("click", () => {
    progress.sound = progress.sound === false ? true : false;
    saveProgress();
    refreshSoundButton();
    if (progress.sound) sfx("fix");
});
refreshSoundButton();

const debugStaminaButton = document.getElementById("debugStaminaButton");
const debugInvincibleButton = document.getElementById("debugInvincibleButton");
function refreshDebugButtons() {
    debugStaminaButton.setAttribute("aria-pressed", debugStamina ? "true" : "false");
    debugStaminaButton.textContent = debugStamina ? "デバッグ：スタミナ無限 ON" : "デバッグ：スタミナ無限 OFF";
    debugInvincibleButton.setAttribute("aria-pressed", debugInvincible ? "true" : "false");
    debugInvincibleButton.textContent = debugInvincible ? "デバッグ：当たり判定無効 ON" : "デバッグ：当たり判定無効 OFF";
}
debugStaminaButton.addEventListener("click", () => {
    debugStamina = !debugStamina;
    refreshDebugButtons();
    updateStaminaUI();
    refreshItemButtons();
});
debugInvincibleButton.addEventListener("click", () => {
    debugInvincible = !debugInvincible;
    refreshDebugButtons();
    refreshItemButtons();
});
refreshDebugButtons();

document.getElementById("tutorialOkButton").addEventListener("click", () => {
    document.getElementById("tutorialPanel").hidden = true;
    paused = false;
});

const settingsPanel = document.getElementById("settingsPanel");
document.getElementById("settingsButton").addEventListener("click", () => { settingsPanel.hidden = false; });
document.getElementById("closeSettingsButton").addEventListener("click", () => { settingsPanel.hidden = true; });

const resetProgressButton = document.getElementById("resetProgressButton");
let resetArmed = false;
let resetArmTimer = null;
resetProgressButton.addEventListener("click", () => {
    if (!resetArmed) {
        resetArmed = true;
        resetProgressButton.textContent = "本当にリセットする？（もう一度押す）";
        resetArmTimer = setTimeout(() => {
            resetArmed = false;
            resetProgressButton.textContent = "進捗リセット";
        }, 3000);
        return;
    }
    clearTimeout(resetArmTimer);
    resetArmed = false;
    resetProgressButton.textContent = "進捗リセット";
    try { localStorage.removeItem(PROGRESS_KEY); } catch {}
    progress = { unlocked: 1, current: 1, stars: {}, items: { enemy: 2, slow: 1, ball: 1, target: 1 }, stamina: { v: 5, t: Date.now() }, itemTutSeen: {}, missions: {}, theme: "murasaki", sound: true, endlessBest: { percent: 0, score: 0 } };
    itemStock = progress.items;
    level = 1;
    score = 0;
    scoreAtStageStart = 0;
    selectedShape = "circle";
    saveProgress();
    settingsPanel.hidden = true;
    resetGame();
    updateStaminaUI();
    refreshItemButtons();
    showToast("進捗をリセットしました");
});

document.getElementById("testClearButton").addEventListener("click", () => {
    settingsPanel.hidden = true; // 設定パネル内から押されるので閉じてから
    if (gameOver) return;
    percent = targetPercent;
    percentDisplay.textContent = percent + "%";
    stageClear();
});
document.getElementById("replayStageButton").addEventListener("click", () => startStage(level, scoreAtStageStart));
document.getElementById("clearSelectButton").addEventListener("click", () => { stageClearPanel.hidden = true; openStageSelect(); });
document.getElementById("overSelectButton").addEventListener("click", () => { gameOverPanel.hidden = true; openStageSelect(); });
document.getElementById("stageSelectButton").addEventListener("click", openStageSelect);
document.getElementById("closeSelectButton").addEventListener("click", () => {
    stageSelectPanel.hidden = true;
    if (atHome) { homePanel.hidden = false; } else { paused = false; }
});

// ホーム画面（起動時と🏠ボタンで表示。続き・ステージ選択・エンドレス・設定への入口）
const homePanel = document.getElementById("homePanel");
const homeContinueButton = document.getElementById("homeContinueButton");
let atHome = false;
function showHome() {
    atHome = true;
    gameOver = true; // ループを止める（atHome中はGAME OVER文字を描かない）
    stageClearPanel.hidden = true;
    gameOverPanel.hidden = true;
    stageSelectPanel.hidden = true;
    settingsPanel.hidden = true;
    homeContinueButton.textContent = "▶ ステージ" + (progress.current || 1) + "からはじめる";
    const totalStars = Object.values(progress.stars || {}).reduce((a, b) => a + b, 0);
    document.getElementById("homeSummary").textContent = "★合計 " + totalStars + "　解放ステージ " + progress.unlocked + "　エンドレス最高 " + (progress.endlessBest ? progress.endlessBest.percent : 0) + "%";
    homePanel.hidden = false;
    updateStaminaUI();
    refreshItemButtons();
}
document.getElementById("homeButton").addEventListener("click", showHome);
homeContinueButton.addEventListener("click", () => startStage(progress.current || 1, 0));
document.getElementById("homeSelectButton").addEventListener("click", () => { homePanel.hidden = true; openStageSelect(); });
document.getElementById("homeEndlessButton").addEventListener("click", () => startEndless());
document.getElementById("homeSettingsButton").addEventListener("click", () => { settingsPanel.hidden = false; });

function openStageSelect() {
    paused = true;
    const eb = document.getElementById("endlessButton");
    if (eb) eb.textContent = "エンドレスモード（ベスト " + progress.endlessBest.percent + "%）";
    stageGridEl.innerHTML = "";
    for (let n = 1; n <= progress.unlocked; n++) {
        const b = document.createElement("button");
        b.type = "button";
        b.innerHTML = n + '<span class="gs">' + (progress.stars[n] ? starText(progress.stars[n]) : "　") + "</span>";
        b.addEventListener("click", () => startStage(n, 0));
        stageGridEl.appendChild(b);
    }
    stageSelectPanel.hidden = false;
}

// ---------------------------
// スタートボタン
// ---------------------------
startButton.addEventListener("click", () => {
    settingsPanel.hidden = true; // 設定パネル内から押されるので閉じてから
    if (endlessMode) { startEndless(); return; }
    startStage(level, scoreAtStageStart); // 今のステージを最初から
});

// 初期表示：保存された続きのステージをセットしてホーム画面を出す
level = progress.current || 1;
score = 0;
scoreAtStageStart = 0;
resetGame();
updateStaminaUI();
showHome();
applyTheme();

// ---------------------------
// ボール操作
// ---------------------------
// 画面上の座標 → キャンバス内座標（スマホで縮小表示されてもズレないよう比率で換算）
function toCanvasPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
        x: (clientX - rect.left) * canvas.width / rect.width,
        y: (clientY - rect.top) * canvas.height / rect.height
    };
}

function placeBall(clientX, clientY) {
    if (!gameOver && balls > 0) {
        const p = toCanvasPoint(clientX, clientY);
        lastPointer = { x: p.x, y: p.y };
        if (!pointInArea(p.x, p.y)) return; // 斜め角の外・縮んだ部屋の外には置けない
        if (stageBlock && pointInShape(p.x, p.y, stageBlock)) return; // 中央ブロックの上には置けない
        if (rotor && pointInPolygon(p.x, p.y, rotorPts())) return; // 回る板の上には置けない
        if (!stageOverlap) {
            if (fixedBalls.some(fb => pointInShape(p.x, p.y, fb))) return; // 既に埋めた領域には置けない
            if (expandingBalls.some(eb => pointInShape(p.x, p.y, eb))) return; // 膨らみ中の形の中にも置けない
        }
        if (solids().some(b => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)) return; // 板・仕切り壁の上には置けない
        ensureAudio();
        expandingBalls.push({ x: p.x, y: p.y, r: 5, expanding: true, shape: selectedShape, nearSet: new Set() });
        balls--;
        ballsDisplay.textContent = balls;
    }
}

function releaseBall() {
    if (!gameOver && expandingBalls.length > 0) {
        expandingBalls[expandingBalls.length - 1].expanding = false;
    }
}

canvas.addEventListener("mousedown", (e) => placeBall(e.clientX, e.clientY));
canvas.addEventListener("mouseup", releaseBall);

// スマホ対応：タップ長押しで膨らませ、離すと固定（マウス操作と同じ動き）
canvas.addEventListener("touchstart", (e) => {
    e.preventDefault();
    const t = e.changedTouches[0];
    placeBall(t.clientX, t.clientY);
}, { passive: false });

canvas.addEventListener("touchend", (e) => {
    e.preventDefault();
    releaseBall();
}, { passive: false });

canvas.addEventListener("touchcancel", () => releaseBall());
