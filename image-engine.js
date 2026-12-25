/**
 * 图像处理与智能自动分割引擎（零依赖纯前端）
 * 专为学生试卷照片、作业照片设计：
 * 1. 智能空白中缝 / 折痕检测（支持横向、纵向及自动判断方向）
 * 2. 试卷去灰底增白 + 对比度增强 + 灰度省墨模式
 * 3. 无损旋转、切片裁切
 * 4. 内置示例试卷生成器（模拟真实一年级数学双版测试卷 + 纵向作业单）
 */
(function (global) {
  "use strict";

  /**
   * 仅旋转图片生成 Canvas
   */
  function getRotatedCanvas(img, rotationDeg, maxSide) {
    const rot = ((rotationDeg % 360) + 360) % 360;
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;

    let scale = 1;
    if (maxSide && Math.max(natW, natH) > maxSide) {
      scale = maxSide / Math.max(natW, natH);
    }

    const sw = Math.max(1, Math.round(natW * scale));
    const sh = Math.max(1, Math.round(natH * scale));
    const swap = rot === 90 || rot === 270;

    const canvas = document.createElement("canvas");
    canvas.width = swap ? sh : sw;
    canvas.height = swap ? sw : sh;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.drawImage(img, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
    return canvas;
  }

  /**
   * 对 Canvas 像素做「去灰底增白」和「灰度打印」处理
   * 对手机拍的偏灰、阴影试卷效果显著
   */
  function applyImageEnhancements(canvas, { enhance = false, enhanceStrength = 48, grayscale = false } = {}) {
    if (!enhance && !grayscale) return canvas;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const w = canvas.width;
    const h = canvas.height;
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;

    // 采样估计背景亮度分位值（避免大阴影试卷被压灰）
    const s = Math.max(0, Math.min(1, enhanceStrength / 100));
    let bgEstimate = 240;
    if (enhance) {
      const hist = new Uint32Array(256);
      const step = Math.max(1, Math.floor((w * h) / 25000));
      for (let i = 0; i < w * h; i += step) {
        const idx = i * 4;
        const lum = Math.round(0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2]);
        hist[lum]++;
      }
      let total = 0;
      for (let i = 0; i < 256; i++) total += hist[i];
      let acc = 0;
      const target = total * 0.85;
      for (let i = 0; i < 256; i++) {
        acc += hist[i];
        if (acc >= target) {
          bgEstimate = Math.max(150, i);
          break;
        }
      }
    }

    // 线性拉伸白点 + 黑点增强
    const whitePoint = enhance ? Math.max(140, bgEstimate - s * 42) : 255;
    const blackPoint = enhance ? s * 48 : 0;
    const invRange = 255 / Math.max(30, whitePoint - blackPoint);
    const gamma = enhance ? 1 + s * 0.28 : 1;

    // 预生成 LUT 提升大图处理速度
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) {
      let x = (v - blackPoint) * invRange;
      if (x <= 0) {
        lut[v] = 0;
      } else if (x >= 255) {
        lut[v] = 255;
      } else {
        lut[v] = Math.round(Math.pow(x / 255, gamma) * 255);
      }
    }

    if (enhance && grayscale) {
      for (let i = 0; i < d.length; i += 4) {
        const g = lut[Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2])];
        d[i] = g;
        d[i + 1] = g;
        d[i + 2] = g;
      }
    } else if (enhance) {
      for (let i = 0; i < d.length; i += 4) {
        d[i] = lut[d[i]];
        d[i + 1] = lut[d[i + 1]];
        d[i + 2] = lut[d[i + 2]];
      }
    } else if (grayscale) {
      for (let i = 0; i < d.length; i += 4) {
        const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
        d[i] = g;
        d[i + 1] = g;
        d[i + 2] = g;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  /**
   * 检测某个轴向的最佳空白中缝分割位置
   * axis: 'horizontal'（沿 y 找水平切割线） | 'vertical'（沿 x 找垂直切割线）
   */
  function findBestSplitAlongAxis(gray, w, h, axis) {
    const isH = axis === "horizontal";
    const mainLen = isH ? h : w;
    const crossLen = isH ? w : h;

    // 忽略两端 5% 边缘（避免桌边、阴影边框影响）
    const crossStart = Math.floor(crossLen * 0.05);
    const crossEnd = Math.ceil(crossLen * 0.95);
    const effectiveCross = Math.max(1, crossEnd - crossStart);

    // 计算每一行/每一列的「文字墨迹活跃度」：结合梯度变化 + 低于局部阈值的暗像素
    const profile = new Float32Array(mainLen);
    const inkCount = new Float32Array(mainLen);

    for (let m = 0; m < mainLen; m++) {
      let gradSum = 0;
      let darkSum = 0;
      let prev = 255;

      // 先取该行中位数/平均亮度做局部基准，抵御纸张左右阴影
      let lumSum = 0;
      for (let c = crossStart; c < crossEnd; c++) {
        const val = isH ? gray[m * w + c] : gray[c * w + m];
        lumSum += val;
      }
      const meanLum = lumSum / effectiveCross;
      const darkThresh = Math.min(205, meanLum - 20);

      for (let c = crossStart; c < crossEnd; c++) {
        const val = isH ? gray[m * w + c] : gray[c * w + m];
        if (c > crossStart) {
          const diff = Math.abs(val - prev);
          if (diff > 14) gradSum += diff;
        }
        prev = val;
        if (val < darkThresh) darkSum += 1;
      }

      // 归一化：梯度体现文字笔画密度，暗像素体现大块黑字/图形
      const normGrad = gradSum / (effectiveCross * 48);
      const normDark = darkSum / effectiveCross;
      profile[m] = normGrad * 0.72 + normDark * 0.28;
      inkCount[m] = normDark;
    }

    // 窗口平滑（大约占全长 2.4%）以找出真正的空白走廊而非行内单像素缝隙
    const winRadius = Math.max(3, Math.round(mainLen * 0.015));
    const smooth = new Float32Array(mainLen);
    for (let m = 0; m < mainLen; m++) {
      let sum = 0;
      let weight = 0;
      const a = Math.max(0, m - winRadius);
      const b = Math.min(mainLen - 1, m + winRadius);
      for (let k = a; k <= b; k++) {
        const wt = 1 - Math.abs(k - m) / (winRadius + 1);
        sum += profile[k] * wt;
        weight += wt;
      }
      smooth[m] = sum / weight;
    }

    // 搜索中心区域 [33%, 67%]
    const sMin = Math.floor(mainLen * 0.33);
    const sMax = Math.ceil(mainLen * 0.67);

    // 统计搜索区平均值，用来评估空白缝的「纯净度」
    let avgEnergy = 0;
    for (let m = sMin; m <= sMax; m++) avgEnergy += smooth[m];
    avgEnergy /= Math.max(1, sMax - sMin + 1);

    let bestPos = Math.round(mainLen * 0.5);
    let bestCost = Infinity;

    for (let m = sMin; m <= sMax; m++) {
      const dist = Math.abs(m / mainLen - 0.5);
      // 轻微偏置中间，防止纯空白页切到边缘
      const centerBias = dist * dist * 0.45;
      const cost = smooth[m] + centerBias;
      if (cost < bestCost) {
        bestCost = cost;
        bestPos = m;
      }
    }

    // 计算信心度：空白谷值相对区域平均越低，越可能是试卷双版之间的中缝
    const valley = smooth[bestPos];
    const ratio = bestPos / mainLen;
    const contrastRatio = avgEnergy > 0.005 ? 1 - valley / avgEnergy : 0;
    const cleanScore = Math.max(0, Math.min(1, contrastRatio * 0.8 + (valley < 0.08 ? 0.35 : 0)));

    return {
      axis,
      ratio: Math.max(0.2, Math.min(0.8, Number(ratio.toFixed(4)))),
      valley,
      avgEnergy,
      confidence: cleanScore,
    };
  }

  /**
   * 检测某条轴向上所有「空白走廊」的统计特征
   * 用于区分「真正的跨页中缝」与「普通均匀行距」
   */
  function measureGutterStats(gray, w, h, axis) {
    const isH = axis === "horizontal";
    const mainLen = isH ? h : w;
    const crossLen = isH ? w : h;

    const crossStart = Math.floor(crossLen * 0.05);
    const crossEnd = Math.ceil(crossLen * 0.95);
    const effCross = Math.max(1, crossEnd - crossStart);

    // 估计全图内框亮度，自动适应偏灰手机照片
    let lumSum = 0;
    let lumCnt = 0;
    const step = Math.max(1, Math.floor((w * h) / 20000));
    for (let y = Math.floor(h * 0.05); y < Math.ceil(h * 0.95); y += step) {
      for (let x = Math.floor(w * 0.05); x < Math.ceil(w * 0.95); x += 1) {
        lumSum += gray[y * w + x];
        lumCnt++;
      }
    }
    const meanLum = lumCnt ? lumSum / lumCnt : 240;
    const thresh = Math.min(210, meanLum - 20);

    // 计算每行/每列的墨迹占比 + 局部高频文字梯度（抵抗折痕/书脊阴影）
    const inkProf = new Float32Array(mainLen);
    const gradProf = new Float32Array(mainLen);

    for (let m = 0; m < mainLen; m++) {
      let dark = 0;
      let gradSum = 0;
      let prev = 255;

      // 用局部行/列均值做基准，抵御平滑书脊阴影
      let lineLum = 0;
      for (let c = crossStart; c < crossEnd; c++) {
        lineLum += isH ? gray[m * w + c] : gray[c * w + m];
      }
      const lineThresh = Math.min(thresh, lineLum / effCross - 16);

      for (let c = crossStart; c < crossEnd; c++) {
        const val = isH ? gray[m * w + c] : gray[c * w + m];
        if (val < lineThresh) dark++;
        if (c > crossStart) {
          const diff = Math.abs(val - prev);
          if (diff > 18) gradSum += diff;
        }
        prev = val;
      }
      inkProf[m] = dark / effCross;
      gradProf[m] = gradSum / (effCross * 52);
    }

    // 「近似空白」行/列：允许存在极细折痕/淡虚线，但绝不包含正常文字行
    const scanStart = Math.floor(mainLen * 0.08);
    const scanEnd = Math.ceil(mainLen * 0.92);
    const runs = [];
    let runStart = null;
    for (let m = scanStart; m < scanEnd; m++) {
      const isBlank = inkProf[m] < 0.02 && gradProf[m] < 0.045;
      if (isBlank && runStart === null) {
        runStart = m;
      } else if (!isBlank && runStart !== null) {
        runs.push({ start: runStart, end: m, len: m - runStart });
        runStart = null;
      }
    }
    if (runStart !== null) {
      runs.push({ start: runStart, end: scanEnd, len: scanEnd - runStart });
    }

    // 统计全部非极小间隙的中位数（代表本页「普通行距 / 普通字列距」）
    const significant = runs.map((r) => r.len).filter((l) => l >= 2).sort((a, b) => a - b);
    const medianGap = significant.length
      ? significant[Math.floor(significant.length / 2)]
      : 0;
    const medianGapPct = medianGap / mainLen;

    // 找出中心在 [34%, 66%] 内最宽的空白走廊
    const centerRuns = runs.filter((r) => {
      const c = (r.start + r.end) / 2 / mainLen;
      return c >= 0.34 && c <= 0.66;
    });

    let bestGapPct = 0;
    let bestGapCenter = 0.5;
    let gapVsMedian = 0;

    if (centerRuns.length) {
      const best = centerRuns.reduce((a, b) => (b.len > a.len ? b : a));
      bestGapPct = best.len / mainLen;
      bestGapCenter = (best.start + best.end) / 2 / mainLen;
      gapVsMedian = medianGap > 0 ? best.len / medianGap : bestGapPct > 0.02 ? 99 : 0;
    }

    // 计算第二大空白走廊，判断是否「一枝独秀的跨页中缝」
    const sortedLens = runs.map((r) => r.len).sort((a, b) => b - a);
    const secondGapPct = sortedLens.length >= 2 ? sortedLens[1] / mainLen : 0;
    const standoutRatio = secondGapPct > 0.002 ? bestGapPct / secondGapPct : (bestGapPct > 0.02 ? 99 : 0);

    // 判断分割点两侧是否都有实质内容（防止把半张空白的单页误切）
    const splitIdx = Math.max(1, Math.min(mainLen - 1, Math.round(bestGapCenter * mainLen)));
    let inkA = 0;
    let inkB = 0;
    for (let m = scanStart; m < splitIdx; m++) inkA += inkProf[m];
    for (let m = splitIdx; m < scanEnd; m++) inkB += inkProf[m];
    const balance = (inkA + inkB) > 0 ? Math.min(inkA, inkB) / (inkA + inkB) : 0;

    return {
      medianGapPct,
      bestGapPct,
      bestGapCenter,
      gapVsMedian,
      standoutRatio,
      balance,
    };
  }

  /**
   * 计算图片内框的文字行排向比：colVar / rowVar
   * - 正常横排文字（行间白缝水平）：rowVar 大、colVar 小 → ratio 明显 < 1（如 0.14）
   * - 侧躺90°文字（行间白缝垂直）：colVar 大、rowVar 小 → ratio 明显 > 1（如 2.28）
   */
  function measureTextOrientationRatio(gray, w, h) {
    const mx = Math.floor(w * 0.05);
    const my = Math.floor(h * 0.05);
    const cw = Math.max(12, w - mx * 2);
    const ch = Math.max(12, h - my * 2);

    let lumSum = 0;
    for (let y = my; y < my + ch; y++) {
      const off = y * w;
      for (let x = mx; x < mx + cw; x++) lumSum += gray[off + x];
    }
    const thresh = Math.min(210, lumSum / (cw * ch) - 18);

    const rowDark = new Float32Array(ch);
    const colDark = new Float32Array(cw);
    for (let y = 0; y < ch; y++) {
      const off = (y + my) * w;
      for (let x = 0; x < cw; x++) {
        if (gray[off + x + mx] < thresh) {
          rowDark[y]++;
          colDark[x]++;
        }
      }
    }

    function variance(arr, denom) {
      let mean = 0;
      for (let i = 0; i < arr.length; i++) mean += arr[i] / denom;
      mean /= arr.length;
      let v = 0;
      for (let i = 0; i < arr.length; i++) {
        const d = arr[i] / denom - mean;
        v += d * d;
      }
      return v / arr.length;
    }

    const rowVar = variance(rowDark, cw);
    const colVar = variance(colDark, ch);
    return {
      rowVar,
      colVar,
      colOverRow: colVar / Math.max(rowVar, 1e-6),
    };
  }

  /**
   * 综合分析图像：
   * - preferredMode='auto' 时，会智能判断是否「真的需要分割」：
   *   若判断为普通单页试卷（例如竖版正排文字且无跨页大中缝），返回 mode: 'none'（无需分割）！
   * - preferredMode='horizontal' | 'vertical' 时，强制按指定方向定位最佳空白中缝。
   */
  function analyzeAutoSplit(img, rotationDeg = 0, preferredMode = "auto") {
    const work = getRotatedCanvas(img, rotationDeg, 520);
    const w = work.width;
    const h = work.height;
    const ctx = work.getContext("2d", { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, w, h).data;

    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      gray[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }

    const hRes = findBestSplitAlongAxis(gray, w, h, "horizontal");
    const vRes = findBestSplitAlongAxis(gray, w, h, "vertical");
    const hStats = measureGutterStats(gray, w, h, "horizontal");
    const vStats = measureGutterStats(gray, w, h, "vertical");
    const orient = measureTextOrientationRatio(gray, w, h);

    if (preferredMode === "horizontal") {
      const ratio = hStats.bestGapPct >= 0.02 ? Number(hStats.bestGapCenter.toFixed(4)) : hRes.ratio;
      return { mode: "horizontal", shouldSplit: true, ratio, confidence: hRes.confidence, hRes, vRes, hStats, vStats, orient };
    }
    if (preferredMode === "vertical") {
      const ratio = vStats.bestGapPct >= 0.02 ? Number(vStats.bestGapCenter.toFixed(4)) : vRes.ratio;
      return { mode: "vertical", shouldSplit: true, ratio, confidence: vRes.confidence, hRes, vRes, hStats, vStats, orient };
    }

    const aspect = w / h;
    let decidedMode = "none";
    let decidedRatio = 0.5;
    let reason = "单页排版，无需分割";

    if (aspect < 0.92) {
      // 竖版纸张（A4 纵向等）
      const isSidewaysTwoUp =
        orient.colOverRow >= 1.28 &&
        hStats.balance >= 0.18 &&
        (hStats.bestGapPct >= 0.018 || hRes.valley < 0.08);

      const hasHugeHorizontalGutter =
        hStats.balance >= 0.2 &&
        hStats.bestGapPct >= 0.048 &&
        (hStats.gapVsMedian >= 2.0 || hStats.standoutRatio >= 1.9);

      if (isSidewaysTwoUp) {
        decidedMode = "horizontal";
        decidedRatio = hStats.bestGapPct >= 0.02 ? Number(hStats.bestGapCenter.toFixed(4)) : hRes.ratio;
        reason = "检测到竖纸侧躺双版试卷，自动横向分割";
      } else if (hasHugeHorizontalGutter) {
        decidedMode = "horizontal";
        decidedRatio = Number(hStats.bestGapCenter.toFixed(4));
        reason = "检测到明显上下分栏大空白中缝，自动横向分割";
      } else {
        decidedMode = "none";
        decidedRatio = 0.5;
        reason = "正排单页试卷，智能跳过分割";
      }
    } else if (aspect > 1.12) {
      // 横版宽纸张（摊开的试卷/作业本左右双页）
      const hasVerticalGutter =
        vStats.balance >= 0.2 &&
        (vStats.bestGapPct >= 0.022 || (vRes.valley < 0.075 && vRes.confidence >= 0.35));

      const isSidewaysVerticalTwoUp =
        orient.colOverRow < 0.78 && vStats.balance >= 0.22 && vStats.bestGapPct >= 0.016;

      // 特例：横版纸上如果文字却是横排两页上下叠？极少，但检测一下巨型水平中缝
      if (hasVerticalGutter || isSidewaysVerticalTwoUp) {
        decidedMode = "vertical";
        decidedRatio = vStats.bestGapPct >= 0.02 ? Number(vStats.bestGapCenter.toFixed(4)) : vRes.ratio;
        reason = "检测到横版左右双页，自动纵向分割";
      } else if (hStats.bestGapPct >= 0.055 && hStats.balance >= 0.22 && hStats.standoutRatio >= 2.0) {
        decidedMode = "horizontal";
        decidedRatio = Number(hStats.bestGapCenter.toFixed(4));
        reason = "检测到明显上下分栏大空白中缝，自动横向分割";
      } else {
        decidedMode = "none";
        decidedRatio = 0.5;
        reason = "横版单页内容，智能跳过分割";
      }
    } else {
      // 接近正方形的照片：仅在存在显著突出空白中缝时才分割
      const hStrong = hStats.balance >= 0.22 && hStats.bestGapPct >= 0.045 && hStats.standoutRatio >= 1.8;
      const vStrong = vStats.balance >= 0.22 && vStats.bestGapPct >= 0.045 && vStats.standoutRatio >= 1.8;
      if (hStrong && (!vStrong || hStats.bestGapPct >= vStats.bestGapPct)) {
        decidedMode = "horizontal";
        decidedRatio = Number(hStats.bestGapCenter.toFixed(4));
        reason = "检测到明显横向中缝，自动横向分割";
      } else if (vStrong) {
        decidedMode = "vertical";
        decidedRatio = Number(vStats.bestGapCenter.toFixed(4));
        reason = "检测到明显纵向中缝，自动纵向分割";
      } else {
        decidedMode = "none";
        reason = "未检测到明显跨页中缝，智能跳过分割";
      }
    }

    return {
      mode: decidedMode,
      shouldSplit: decidedMode !== "none",
      ratio: decidedRatio,
      reason,
      confidence: decidedMode === "horizontal" ? hRes.confidence : decidedMode === "vertical" ? vRes.confidence : 0,
      hRes,
      vRes,
      hStats,
      vStats,
      orient,
    };
  }

  /**
   * 检测某张图片（或切片）里的文字行是否侧躺90°（如竖拍横排试卷）
   * 原理：正常横排文字的「行投影方差」远大于「列投影方差」；
   * 侧躺90°排版的文字则相反，「列投影方差」远大于「行投影方差」。
   */
  function detectSliceSideways(img, rotationDeg, rect) {
    const work = getRotatedCanvas(img, rotationDeg, 600);
    const sx = Math.floor(rect.x * work.width);
    const sy = Math.floor(rect.y * work.height);
    const sw = Math.max(16, Math.round(rect.w * work.width));
    const sh = Math.max(16, Math.round(rect.h * work.height));

    // 仅分析内框 86%（避开装订边框/桌边）
    const mx = Math.floor(sw * 0.07);
    const my = Math.floor(sh * 0.07);
    const cw = Math.max(12, sw - mx * 2);
    const ch = Math.max(12, sh - my * 2);

    const ctx = work.getContext("2d", { willReadFrequently: true });
    const data = ctx.getImageData(sx + mx, sy + my, cw, ch).data;

    const rowDark = new Float32Array(ch);
    const colDark = new Float32Array(cw);

    // 简单局部暗点判断（文字笔画）
    let lumSum = 0;
    const total = cw * ch;
    for (let i = 0; i < data.length; i += 4) {
      lumSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }
    const thresh = Math.min(205, lumSum / total - 18);

    for (let y = 0; y < ch; y++) {
      const rowOff = y * cw * 4;
      for (let x = 0; x < cw; x++) {
        const idx = rowOff + x * 4;
        const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
        if (lum < thresh) {
          rowDark[y] += 1;
          colDark[x] += 1;
        }
      }
    }

    // 归一化为占比后计算方差
    function variance(arr, denom) {
      let mean = 0;
      for (let i = 0; i < arr.length; i++) mean += arr[i] / denom;
      mean /= arr.length;
      let v = 0;
      for (let i = 0; i < arr.length; i++) {
        const d = arr[i] / denom - mean;
        v += d * d;
      }
      return v / arr.length;
    }

    const rowVar = variance(rowDark, cw);
    const colVar = variance(colDark, ch);

    // 如果列投影起伏明显大于行投影起伏，说明文字行是竖向排列（被顺时针旋转90°拍的）
    return colVar > rowVar * 1.45;
  }

  /**
   * 规范化并排序分割线列表（0.05 ~ 0.95）
   */
  function normalizeLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) return [0.5];
    const cleaned = lines
      .map((v) => Math.max(0.06, Math.min(0.94, Number(v))))
      .filter((v) => !Number.isNaN(v))
      .sort((a, b) => a - b);

    const dedup = [];
    for (const v of cleaned) {
      if (dedup.length === 0 || v - dedup[dedup.length - 1] > 0.04) {
        dedup.push(Number(v.toFixed(4)));
      }
    }
    return dedup.length ? dedup : [0.5];
  }

  /**
   * 根据分割模式与分割线数组，计算所有切片归一化矩形 { x, y, w, h, label, index }
   */
  function computeSliceRects(splitMode, lines, reverseOrder = false) {
    if (splitMode === "none") {
      return [{ x: 0, y: 0, w: 1, h: 1, label: "整页", partIndex: 1, partTotal: 1 }];
    }

    const sorted = normalizeLines(lines);
    const stops = [0, ...sorted, 1];
    const rects = [];
    const total = stops.length - 1;

    for (let i = 0; i < total; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      if (splitMode === "horizontal") {
        const label = total === 2 ? (i === 0 ? "上半部分" : "下半部分") : `第 ${i + 1} 段(上→下)`;
        rects.push({ x: 0, y: a, w: 1, h: b - a, label, partIndex: i + 1, partTotal: total });
      } else {
        const label = total === 2 ? (i === 0 ? "左半部分" : "右半部分") : `第 ${i + 1} 段(左→右)`;
        rects.push({ x: a, y: 0, w: b - a, h: 1, label, partIndex: i + 1, partTotal: total });
      }
    }

    if (reverseOrder && rects.length > 1) {
      rects.reverse();
    }
    return rects;
  }

  /**
   * 生成真实感模拟试卷图片（DataURL），方便用户零准备直接测试「勾选自动分割 + 图2拖动分割线 + 批量预览打印」
   */
  function createDemoExamDataUrls() {
    // 示例1：复刻图1/图2的「竖向拍摄横排双版一年级数学测试卷」
    const c1 = document.createElement("canvas");
    c1.width = 1240;
    c1.height = 1754;
    const x1 = c1.getContext("2d");

    // 模拟轻微偏灰拍照底色（让用户也能体验去灰底增白！）
    const bgGrad = x1.createLinearGradient(0, 0, 1240, 1754);
    bgGrad.addColorStop(0, "#f2f1ed");
    bgGrad.addColorStop(1, "#e7e5df");
    x1.fillStyle = bgGrad;
    x1.fillRect(0, 0, c1.width, c1.height);

    // 模拟试卷白纸内框
    x1.fillStyle = "#faf9f6";
    x1.fillRect(72, 62, 1096, 1630);
    x1.strokeStyle = "#dedcd6";
    x1.lineWidth = 2;
    x1.strokeRect(72, 62, 1096, 1630);

    // 绘制上半版（侧躺90度排版，与图1/图2完全一致！）
    function drawRotatedPanel(ctx, cy, title, sectionLines, isTop) {
      ctx.save();
      ctx.translate(620, cy);
      ctx.rotate(Math.PI / 2);

      // 试卷边框虚线
      ctx.strokeStyle = "#c8ccd2";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-335, -490, 670, 980);

      // 装订线信息（仅上半版显示）
      if (isTop) {
        ctx.fillStyle = "#333";
        ctx.font = "20px 'Microsoft YaHei', sans-serif";
        ctx.fillText("学校：____________   班级：____________   姓名：____________", -280, -432);
        ctx.beginPath();
        ctx.moveTo(-310, -408);
        ctx.lineTo(310, -408);
        ctx.strokeStyle = "#9aa0a6";
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 标题
      ctx.fillStyle = "#111827";
      ctx.font = "bold 28px 'Microsoft YaHei', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(title, 0, isTop ? -365 : -425);

      ctx.font = "16px 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = "#444";
      ctx.fillText(isTop ? "考试时间：60分钟    满分：100分" : "请认真读题，细心作答！", 0, isTop ? -332 : -394);

      // 题目内容
      ctx.textAlign = "left";
      ctx.fillStyle = "#1f2937";
      let y = isTop ? -275 : -335;
      for (const item of sectionLines) {
        if (item.heading) {
          ctx.font = "bold 20px 'Microsoft YaHei', sans-serif";
          ctx.fillText(item.heading, -295, y);
          y += 38;
        } else if (item.boxes) {
          // 画几个田字格/算术框增加真实试卷感
          for (let b = 0; b < 4; b++) {
            const bx = -280 + b * 140;
            ctx.strokeStyle = "#374151";
            ctx.lineWidth = 1.6;
            ctx.strokeRect(bx, y - 16, 78, 52);
            ctx.beginPath();
            ctx.moveTo(bx + 39, y - 16);
            ctx.lineTo(bx + 39, y + 36);
            ctx.moveTo(bx, y + 10);
            ctx.lineTo(bx + 78, y + 10);
            ctx.setLineDash([3, 3]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.font = "15px 'Microsoft YaHei', sans-serif";
            ctx.fillText(item.labels[b], bx + 4, y + 54);
          }
          y += 88;
        } else if (item.grid) {
          ctx.font = "21px 'Microsoft YaHei', sans-serif";
          item.grid.forEach((rowText, idx) => {
            ctx.fillText(rowText, -280, y + idx * 42);
          });
          y += item.grid.length * 42 + 22;
        } else {
          ctx.font = "19px 'Microsoft YaHei', sans-serif";
          ctx.fillText(item.text, -285, y);
          y += 40;
        }
      }

      // 页脚页码
      ctx.textAlign = "center";
      ctx.fillStyle = "#666";
      ctx.font = "15px 'Microsoft YaHei', sans-serif";
      ctx.fillText(isTop ? "第 1 页（上半卷）" : "第 2 页（下半卷）", 0, 456);

      ctx.restore();
    }

    drawRotatedPanel(
      x1,
      465,
      "2025人教版一年级上册数学期末综合测试卷",
      [
        { heading: "第一关：填一填，写一写。（23分）" },
        { text: "1. 看图写数，并把数字规范写在田字格里。" },
        { boxes: true, labels: ["十位 个位", "十位 个位", "十位 个位", "十位 个位"] },
        { text: "2. 按顺序填数：  11   (   )   13   14   (   )   16" },
        { text: "3. 2个一和1个十合起来是(    )；20里面有(    )个十。" },
        { text: "4. 与19相邻的两个数是(    )和(    )。" },
        { text: "5. 在 ○ 里填上 “>” “<” 或 “=”。" },
        { grid: ["5+4 ○ 10       17-7 ○ 15       10-0 ○ 10", "2+9 ○ 10       8+6  ○ 13       16-6 ○ 11"] },
        { text: "6. 小红读一本书，从第3页读到第9页，一共读了(    )页。" },
        { text: "7. 找规律填数：(1) 19, 17, 15, (   ), (   )   (2) 3, 6, 9, (   ), (   )" },
      ],
      true
    );

    // 刻意制造一条略微偏离正中（在 52% 位置附近）的干净空白折痕带，演示自动中缝检测！
    x1.fillStyle = "#f9f8f4";
    x1.fillRect(74, 868, 1092, 68);
    x1.strokeStyle = "rgba(180,178,170,0.4)";
    x1.lineWidth = 2;
    x1.beginPath();
    x1.moveTo(74, 902);
    x1.lineTo(1166, 902);
    x1.stroke();

    drawRotatedPanel(
      x1,
      1318,
      "第二关：精挑细选 & 计算王国",
      [
        { heading: "二、选一选。（填序号）（10分）" },
        { text: "1. 下面各数中，大于4且小于10的数有(    )个。" },
        { text: "    ① 7个       ② 6个       ③ 5个" },
        { text: "2. 下面算式(    )能解决 “一共有多少只” 的问题。" },
        { text: "    ① 10-4=6    ② 6+4=10    ③ 10-6=4" },
        { text: "3. 有15个小朋友，每人发一个面包，买哪两盒最合适？" },
        { text: "    ① A款和B款      ② A款和C款      ③ B款和C款" },
        { heading: "三、算一算，填一填。（24分）" },
        {
          grid: [
            "8+3 =        4+7 =        9+1+8 =       17-10+8 =",
            "10+0 =       6+2 =        7+8-4 =       12-2-8 =",
            "3+7 =        9+6 =        15-0+3 =      4+6+5 =",
          ],
        },
        { heading: "四、在 □ 里填上合适的数。" },
        { grid: ["3 + □ = 9      6 + □ = 10      □ + 5 = 15      17 - □ = 7", "16 - □ = 10    10 - □ = 2      □ - 5 = 4       15 - □ = 10"] },
      ],
      false
    );

    // 示例2：横版双页摊开的学生语文/数学作业本（纵向自动分割！）
    const c2 = document.createElement("canvas");
    c2.width = 1754;
    c2.height = 1240;
    const x2 = c2.getContext("2d");

    x2.fillStyle = "#eceae3";
    x2.fillRect(0, 0, c2.width, c2.height);
    x2.fillStyle = "#fcfbf8";
    x2.fillRect(58, 52, 1638, 1136);
    x2.strokeStyle = "#d5d3cc";
    x2.lineWidth = 2;
    x2.strokeRect(58, 52, 1638, 1136);

    // 模拟中间书脊轻微阴影折痕（位于约 48% 处）
    const spine = x2.createLinearGradient(812, 0, 882, 0);
    spine.addColorStop(0, "rgba(0,0,0,0)");
    spine.addColorStop(0.5, "rgba(0,0,0,0.08)");
    spine.addColorStop(1, "rgba(0,0,0,0)");
    x2.fillStyle = spine;
    x2.fillRect(812, 52, 70, 1136);

    // 左页作业
    x2.fillStyle = "#1f2937";
    x2.font = "bold 34px 'Microsoft YaHei', sans-serif";
    x2.fillText("每日口算作业（第 12 天）", 120, 140);
    x2.font = "22px 'Microsoft YaHei', sans-serif";
    x2.fillStyle = "#4b5563";
    x2.fillText("姓名：张明    日期：12月21日    用时：___分", 120, 186);

    // 模拟红笔批改痕迹（让灰度打印对比鲜明）
    x2.strokeStyle = "#e11d48";
    x2.lineWidth = 4;
    x2.beginPath();
    x2.moveTo(645, 110);
    x2.lineTo(750, 110);
    x2.stroke();
    x2.fillStyle = "#e11d48";
    x2.font = "bold 46px 'Microsoft YaHei', sans-serif";
    x2.fillText("98", 665, 102);

    x2.fillStyle = "#111827";
    x2.font = "26px 'Microsoft YaHei', sans-serif";
    const leftProbs = [
      "12 + 5 = 17       9 + 8 = 17",
      "16 - 7 = 9       14 - 6 = 8",
      "7 + 6 = 13       11 - 4 = 7",
      "18 - 9 = 9        8 + 7 = 15",
      "13 - 5 = 8        6 + 9 = 15",
      "15 - 8 = 7       10 + 9 = 19",
      "19 - 6 = 13       5 + 8 = 13",
      "11 - 3 = 8        9 + 4 = 13",
      "14 - 9 = 5        7 + 9 = 16",
    ];
    leftProbs.forEach((line, i) => {
      const py = 270 + i * 88;
      x2.fillText(line, 125, py);
      x2.strokeStyle = "#d1d5db";
      x2.lineWidth = 1;
      x2.beginPath();
      x2.moveTo(120, py + 22);
      x2.lineTo(755, py + 22);
      x2.stroke();
      // 红勾
      x2.strokeStyle = "#e11d48";
      x2.lineWidth = 3;
      x2.beginPath();
      x2.moveTo(715, py - 10);
      x2.lineTo(728, py + 4);
      x2.lineTo(752, py - 24);
      x2.stroke();
    });

    // 右页作业
    x2.fillStyle = "#1f2937";
    x2.font = "bold 34px 'Microsoft YaHei', sans-serif";
    x2.fillText("看图列式 & 应用题", 940, 140);
    x2.font = "22px 'Microsoft YaHei', sans-serif";
    x2.fillStyle = "#4b5563";
    x2.fillText("订正栏 / 家长签字：____________", 940, 186);

    const rightBlocks = [
      { title: "1. 树上原来有 12 只小鸟，飞走了 5 只，还剩几只？", ans: "答：12 - 5 = 7（只）" },
      { title: "2. 小明有 8 本故事书，小红有 7 本，两人一共有几本？", ans: "答：8 + 7 = 15（本）" },
      { title: "3. 妈妈买了 15 个苹果，吃了 6 个，还剩几个？", ans: "答：15 - 6 = 9（个）" },
      { title: "4. 教室里有 9 张桌子，又搬来 6 张，现在有多少张？", ans: "答：9 + 6 = 15（张）" },
    ];
    rightBlocks.forEach((b, i) => {
      const py = 285 + i * 215;
      x2.fillStyle = "#111827";
      x2.font = "bold 24px 'Microsoft YaHei', sans-serif";
      x2.fillText(b.title, 940, py);
      x2.strokeStyle = "#cbd5e1";
      x2.lineWidth = 1.5;
      x2.strokeRect(940, py + 24, 675, 118);
      x2.fillStyle = "#1e3a8a";
      x2.font = "24px 'Microsoft YaHei', sans-serif";
      x2.fillText(b.ans, 968, py + 92);
    });

    return [
      { name: "一年级数学期末测试卷.jpg", url: c1.toDataURL("image/jpeg", 0.9) },
      { name: "张明_每日口算作业双页.jpg", url: c2.toDataURL("image/jpeg", 0.9) },
    ];
  }

  global.ImageEngine = {
    getRotatedCanvas,
    applyImageEnhancements,
    analyzeAutoSplit,
    detectSliceSideways,
    normalizeLines,
    computeSliceRects,
    createDemoExamDataUrls,
  };
})(window);
