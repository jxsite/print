/**
 * 试卷/作业照片批量打印 & 分割打印助手
 * 核心流程：
 * 1. 批量导入照片（选择/文件夹/拖拽）或载入示例试卷
 * 2. 勾选「启用分割打印」即自动检测空白中缝并一分为二
 * 3. 图2 复刻「分割打印」弹窗：可拖动虚线与圆圈手柄、横/纵切换、加线、批量范围应用
 * 4. 实时预览（单页/总览网格）+ 全屏「批量打印预览」+ 离线 PDF 导出 + 原生打印
 */
(function () {
  "use strict";

  const PAPER_MM = {
    A4: { w: 210, h: 297 },
    A3: { w: 297, h: 420 },
    B5: { w: 176, h: 250 },
    Letter: { w: 215.9, h: 279.4 },
  };

  // ==================== 默认设置与状态 ====================
  function createDefaultSettings() {
    return {
      // 分割设置
      enableSplit: false,
      splitMode: "auto", // 'auto' | 'horizontal' | 'vertical'
      splitStrategy: "smart", // 'smart' | 'center'
      reverseSplitOrder: false,
      autoOrientHalf: true,

      // 基础设置
      copies: 1,
      grayscale: false,
      enhance: true,
      enhanceStrength: 48,

      // 页面范围
      pageRangeMode: "all", // 'all' | 'currentPhoto' | 'custom'
      pageRangeText: "",
      oddEven: "all", // 'all' | 'odd' | 'even'
      reversePages: false,

      // 打印方式
      layoutMode: "single", // 'single' | 'nup'
      scaleMode: "fit", // 'fit' | 'shrink' | 'fill' | 'custom'
      customScale: 100,
      nupCount: 2,
      nupBorder: true,

      // 页面设置
      paperSize: "A4",
      marginMm: 5,
      paperOrient: "auto", // 'auto' | 'portrait' | 'landscape'

      // 内容设置
      autoCenter: true,
      autoRotate: true,
      showHeader: false,
      showPageNum: false,
      showCutLine: false,
      watermark: "",

      // 预览视图
      previewView: "single", // 'single' | 'grid'
      mobileTab: "queue", // 'queue' | 'preview' | 'settings'
    };
  }

  const state = {
    photos: [], // PhotoItem[]
    selectedPhotoId: null,
    currentSheetIndex: 0,
    settings: createDefaultSettings(),
    sheets: [], // 当前计算出的最终打印纸列表
    totalSlicesBeforeFilter: 0,
    nextId: 1,
    // 缓存：处理后的基础图片 Canvas 与横排/竖排文字方向检测结果
    processedCache: new Map(),
    sidewaysCache: new Map(),
    // 分割弹窗临时草稿
    splitModal: {
      open: false,
      photoIndex: 0,
      drafts: new Map(), // photoId -> { rotation, splitMode, lines, autoResult, manual }
      selectedLineIdx: 0,
    },
  };

  // ==================== DOM 缓存 ====================
  const $ = (id) => document.getElementById(id);
  const dom = {
    statusSummary: $("statusSummary"),
    btnAddFiles: $("btnAddFiles"),
    btnAddFolder: $("btnAddFolder"),
    btnLoadDemo: $("btnLoadDemo"),
    btnClearAll: $("btnClearAll"),
    fileInput: $("fileInput"),
    folderInput: $("folderInput"),

    queueCount: $("queueCount"),
    chkSelectAll: $("chkSelectAll"),
    btnReAutoSplit: $("btnReAutoSplit"),
    queueList: $("queueList"),
    queueEmpty: $("queueEmpty"),

    splitStatPill: $("splitStatPill"),
    chkEnableSplit: $("chkEnableSplit"),
    splitOptionsBody: $("splitOptionsBody"),
    splitModeSeg: $("splitModeSeg"),
    selSplitStrategy: $("selSplitStrategy"),
    chkReverseSplitOrder: $("chkReverseSplitOrder"),
    chkAutoOrientHalf: $("chkAutoOrientHalf"),
    btnOpenSplitModal: $("btnOpenSplitModal"),

    inpCopies: $("inpCopies"),
    chkGrayscale: $("chkGrayscale"),
    chkEnhance: $("chkEnhance"),
    enhanceLevelRow: $("enhanceLevelRow"),
    rngEnhance: $("rngEnhance"),
    enhanceVal: $("enhanceVal"),

    inpPageRange: $("inpPageRange"),
    selOddEven: $("selOddEven"),
    chkReversePages: $("chkReversePages"),

    printLayoutSeg: $("printLayoutSeg"),
    singleLayoutOpts: $("singleLayoutOpts"),
    nupLayoutOpts: $("nupLayoutOpts"),
    inpCustomScale: $("inpCustomScale"),
    selNupCount: $("selNupCount"),
    chkNupBorder: $("chkNupBorder"),

    selPaperSize: $("selPaperSize"),
    selMargin: $("selMargin"),

    chkAutoCenter: $("chkAutoCenter"),
    chkAutoRotate: $("chkAutoRotate"),
    chkShowHeader: $("chkShowHeader"),
    chkShowPageNum: $("chkShowPageNum"),
    chkShowCutLine: $("chkShowCutLine"),
    inpWatermark: $("inpWatermark"),

    previewMeta: $("previewMeta"),
    previewViewSeg: $("previewViewSeg"),
    previewStage: $("previewStage"),
    previewEmpty: $("previewEmpty"),
    btnEmptyAdd: $("btnEmptyAdd"),
    btnEmptyDemo: $("btnEmptyDemo"),
    singlePreviewWrap: $("singlePreviewWrap"),
    mainPaperSheet: $("mainPaperSheet"),
    mainPreviewCanvas: $("mainPreviewCanvas"),
    previewCaption: $("previewCaption"),
    gridPreviewWrap: $("gridPreviewWrap"),

    fabWatermark: $("fabWatermark"),
    fabPageNum: $("fabPageNum"),
    fabHeader: $("fabHeader"),
    fabRotate: $("fabRotate"),
    fabSplit: $("fabSplit"),

    pgFirst: $("pgFirst"),
    pgPrev: $("pgPrev"),
    pgInput: $("pgInput"),
    pgTotal: $("pgTotal"),
    pgNext: $("pgNext"),
    pgLast: $("pgLast"),

    btnBatchPreview: $("btnBatchPreview"),
    btnExportPdf: $("btnExportPdf"),
    footerStat: $("footerStat"),
    btnPrint: $("btnPrint"),
    btnReset: $("btnReset"),

    // 分割弹窗（图2）
    splitModal: $("splitModal"),
    splitModalClose: $("splitModalClose"),
    btnModalHoriz: $("btnModalHoriz"),
    btnModalVert: $("btnModalVert"),
    btnModalNone: $("btnModalNone"),
    btnModalAutoDetect: $("btnModalAutoDetect"),
    btnModalCenter: $("btnModalCenter"),
    btnModalAddLine: $("btnModalAddLine"),
    btnModalRotate: $("btnModalRotate"),
    splitStagePaper: $("splitStagePaper"),
    splitEditorCanvas: $("splitEditorCanvas"),
    splitOverlay: $("splitOverlay"),
    splitHintBar: $("splitHintBar"),
    smFirst: $("smFirst"),
    smPrev: $("smPrev"),
    smPageBox: $("smPageBox"),
    smNext: $("smNext"),
    smLast: $("smLast"),
    smFileName: $("smFileName"),
    selSplitApplyScope: $("selSplitApplyScope"),
    inpSplitApplyRange: $("inpSplitApplyRange"),
    chkApplyLineRatio: $("chkApplyLineRatio"),
    btnApplySplit: $("btnApplySplit"),
    btnCancelSplit: $("btnCancelSplit"),

    // 批量打印预览弹窗
    batchPreviewModal: $("batchPreviewModal"),
    batchPreviewSummary: $("batchPreviewSummary"),
    rngBatchZoom: $("rngBatchZoom"),
    batchModalClose: $("batchModalClose"),
    batchPreviewGrid: $("batchPreviewGrid"),
    btnBatchExportPdf: $("btnBatchExportPdf"),
    btnBatchPrint: $("btnBatchPrint"),
    btnBatchClose: $("btnBatchClose"),

    printMount: $("printMount"),
    toastContainer: $("toastContainer"),
    busyOverlay: $("busyOverlay"),
    busyText: $("busyText"),

    // 手机端专用
    appShell: document.querySelector(".app-shell"),
    mobileTabs: $("mobileTabs"),
    mobileTabQueueBadge: $("mobileTabQueueBadge"),
    mobileTabPreviewBadge: $("mobileTabPreviewBadge"),
  };

  function isMobileViewport() {
    return window.matchMedia && window.matchMedia("(max-width: 768px)").matches;
  }

  function setMobileTab(tab, skipRender = false) {
    state.settings.mobileTab = tab;
    if (dom.appShell) dom.appShell.dataset.mobileTab = tab;
    if (dom.mobileTabs) {
      dom.mobileTabs.querySelectorAll(".mobile-tab").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.tab === tab);
      });
    }
    if (!skipRender && tab === "preview") {
      requestAnimationFrame(() => renderPreviewPanel());
    }
  }

  // ==================== 工具函数 ====================
  function showToast(msg, type = "info", duration = 2600) {
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = msg;
    dom.toastContainer.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.2s";
      setTimeout(() => el.remove(), 220);
    }, duration);
  }

  function setBusy(busy, text = "正在处理...") {
    dom.busyText.textContent = text;
    dom.busyOverlay.hidden = !busy;
  }

  function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 16)));
  }

  /**
   * 解析类似 "1-2, 4, 6-8" 的页码范围，返回 1-based Set
   */
  function parsePageRange(text, maxPage) {
    const result = new Set();
    if (!text || !text.trim() || maxPage <= 0) return result;
    const parts = text.replace(/，/g, ",").replace(/[—–~至]/g, "-").split(",");
    for (const raw of parts) {
      const token = raw.trim();
      if (!token) continue;
      if (token.includes("-")) {
        const [aStr, bStr] = token.split("-").map((s) => s.trim());
        const a = Math.max(1, parseInt(aStr, 10) || 1);
        const b = Math.min(maxPage, parseInt(bStr, 10) || maxPage);
        const start = Math.min(a, b);
        const end = Math.max(a, b);
        for (let i = start; i <= end; i++) result.add(i);
      } else {
        const n = parseInt(token, 10);
        if (n >= 1 && n <= maxPage) result.add(n);
      }
    }
    return result;
  }

  function loadImageFromUrl(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片加载失败"));
      img.src = url;
    });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`读取 ${file.name} 失败`));
      reader.readAsDataURL(file);
    });
  }

  function fileToArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`读取 ${file.name} 失败`));
      reader.readAsArrayBuffer(file);
    });
  }

  function isPdfFile(file) {
    return file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  }

  function isImageFile(file) {
    return (file.type && file.type.startsWith("image/")) || /\.(jpe?g|png|webp|bmp|gif)$/i.test(file.name || "");
  }

  /**
   * 使用离线 PDF.js 将 PDF 逐页渲染为高清图片条目（兼容 file:// 与 http://）
   */
  async function extractPdfPages(file, onProgress) {
    if (!window.pdfjsLib) {
      throw new Error("未加载 PDF 解析组件（vendor/pdf.min.js）");
    }
    const buf = await fileToArrayBuffer(file);
    const loadingTask = window.pdfjsLib.getDocument({
      data: new Uint8Array(buf),
      // 当已将 pdf.worker.min.js 引入主线程时，自动使用主线程模式避免 file:// Worker 限制
      useSystemFonts: true,
    });
    const pdf = await loadingTask.promise;
    const total = pdf.numPages;
    const results = [];

    for (let pageNum = 1; pageNum <= total; pageNum++) {
      if (onProgress) onProgress(pageNum, total);
      const page = await pdf.getPage(pageNum);
      const baseVp = page.getViewport({ scale: 1 });
      // 目标长边约 2200px（A4 约 190 DPI），文字锐利清晰且内存可控
      const maxBaseSide = Math.max(baseVp.width, baseVp.height, 1);
      const scale = Math.min(3.0, Math.max(1.5, 2200 / maxBaseSide));
      const vp = page.getViewport({ scale });

      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      const labelName = total > 1 ? `${file.name} - 第${pageNum}页` : file.name;
      // 电子试卷用 PNG 边缘更锐利；超大扫描页转高质量 JPEG 节省内存
      const url = canvas.toDataURL("image/png");
      results.push({
        name: labelName,
        url,
        sourceType: "pdf",
        pdfName: file.name,
        pdfPage: pageNum,
        pdfTotal: total,
      });

      if (page.cleanup) page.cleanup();
      if (pageNum % 2 === 0) await nextFrame();
    }

    if (pdf.cleanup) pdf.cleanup();
    if (pdf.destroy) await pdf.destroy();
    return results;
  }

  function makeThumbUrl(img, rotation = 0) {
    const c = ImageEngine.getRotatedCanvas(img, rotation, 160);
    return c.toDataURL("image/jpeg", 0.72);
  }

  function clearPhotoCache(photoId) {
    for (const key of Array.from(state.processedCache.keys())) {
      if (!photoId || key.startsWith(`${photoId}|`)) {
        state.processedCache.delete(key);
      }
    }
    for (const key of Array.from(state.sidewaysCache.keys())) {
      if (!photoId || key.startsWith(`${photoId}|`)) {
        state.sidewaysCache.delete(key);
      }
    }
  }

  function getCachedSideways(photo, rect) {
    const key = `${photo.id}|${photo.rotation}|${rect.x.toFixed(3)},${rect.y.toFixed(3)},${rect.w.toFixed(3)},${rect.h.toFixed(3)}`;
    if (state.sidewaysCache.has(key)) return state.sidewaysCache.get(key);
    const val = ImageEngine.detectSliceSideways(photo.img, photo.rotation, rect);
    state.sidewaysCache.set(key, val);
    return val;
  }

  /**
   * 获取指定质量级别下处理完成的整张照片 Canvas（带缓存）
   */
  function getProcessedPhotoCanvas(photo, rotation, maxSide) {
    const s = state.settings;
    const key = `${photo.id}|${rotation}|${maxSide}|${s.enhance ? 1 : 0}|${s.enhanceStrength}|${s.grayscale ? 1 : 0}`;
    const cached = state.processedCache.get(key);
    if (cached) return cached;

    const canvas = ImageEngine.getRotatedCanvas(photo.img, rotation, maxSide);
    ImageEngine.applyImageEnhancements(canvas, {
      enhance: s.enhance,
      enhanceStrength: s.enhanceStrength,
      grayscale: s.grayscale,
    });

    // 控制缓存上限，避免大量高清试卷占用过多内存
    if (state.processedCache.size > 48) {
      const firstKey = state.processedCache.keys().next().value;
      state.processedCache.delete(firstKey);
    }
    state.processedCache.set(key, canvas);
    return canvas;
  }

  // ==================== 自动分割分析 ====================
  function ensureAutoAnalysis(photo, force = false) {
    if (!force && photo.autoResult && photo.autoResultRot === photo.rotation && photo.autoResultPref === state.settings.splitMode) {
      return photo.autoResult;
    }
    const pref = state.settings.splitMode === "auto" ? "auto" : state.settings.splitMode;
    const res = ImageEngine.analyzeAutoSplit(photo.img, photo.rotation, pref);
    photo.autoResult = res;
    photo.autoResultRot = photo.rotation;
    photo.autoResultPref = pref;
    return res;
  }

  /**
   * 应用全局自动分割策略到所有未手动覆盖的照片
   */
  function runAutoSplitOnPhotos(forceOverrideManual = false) {
    const s = state.settings;
    for (const photo of state.photos) {
      if (photo.manualSplit && !forceOverrideManual) continue;
      if (forceOverrideManual) photo.manualSplit = false;

      const auto = ensureAutoAnalysis(photo, true);
      if (s.splitMode === "auto") {
        photo.splitMode = auto.mode; // 可能是 'horizontal' | 'vertical' | 'none'
        photo.autoSkipped = auto.mode === "none";
      } else {
        photo.splitMode = s.splitMode;
        photo.autoSkipped = false;
      }

      if (photo.splitMode === "none") {
        photo.splitLines = [];
      } else if (s.splitStrategy === "center") {
        photo.splitLines = [0.5];
      } else {
        photo.splitLines = [auto.ratio];
      }
    }
  }

  /**
   * 获取照片当前实际生效的分割模式与分割线
   */
  function getEffectiveSplit(photo) {
    if (!state.settings.enableSplit) {
      return { mode: "none", lines: [] };
    }
    if (!photo.splitMode) {
      const auto = ensureAutoAnalysis(photo, false);
      photo.splitMode = state.settings.splitMode === "auto" ? auto.mode : state.settings.splitMode;
      photo.autoSkipped = state.settings.splitMode === "auto" && auto.mode === "none";
      photo.splitLines = photo.splitMode === "none" ? [] : [state.settings.splitStrategy === "center" ? 0.5 : auto.ratio];
    }
    if (photo.splitMode === "none") {
      return { mode: "none", lines: [] };
    }
    return {
      mode: photo.splitMode,
      lines: ImageEngine.normalizeLines(photo.splitLines),
    };
  }

  // ==================== 照片导入 ====================
  async function importImageSources(items, autoLoadToastPrefix = "已导入", exactToast = false) {
    if (!items.length) return;
    setBusy(true, `正在导入 ${items.length} 张照片并分析版面...`);
    await nextFrame();

    let added = 0;
    for (const item of items) {
      try {
        const img = await loadImageFromUrl(item.url);
        const photo = {
          id: `p_${state.nextId++}`,
          name: item.name,
          url: item.url,
          img,
          width: img.naturalWidth,
          height: img.naturalHeight,
          rotation: 0,
          selected: true,
          thumbUrl: makeThumbUrl(img, 0),
          sourceType: item.sourceType || "image",
          pdfName: item.pdfName || null,
          pdfPage: item.pdfPage || null,
          pdfTotal: item.pdfTotal || null,
          // 分割状态
          splitMode: null,
          splitLines: [0.5],
          manualSplit: false,
          autoResult: null,
          autoResultRot: null,
          autoResultPref: null,
        };
        // 导入即预计算自动分割方案，勾选时瞬间生效
        const pref = state.settings.splitMode === "auto" ? "auto" : state.settings.splitMode;
        const auto = ImageEngine.analyzeAutoSplit(img, 0, pref);
        photo.autoResult = auto;
        photo.autoResultRot = 0;
        photo.autoResultPref = pref;
        photo.splitMode = pref === "auto" ? auto.mode : pref;
        photo.autoSkipped = pref === "auto" && auto.mode === "none";
        photo.splitLines = photo.splitMode === "none" ? [] : [state.settings.splitStrategy === "center" ? 0.5 : auto.ratio];

        state.photos.push(photo);
        added++;
      } catch (err) {
        console.error("导入失败:", item.name, err);
      }
    }

    setBusy(false);

    if (added > 0) {
      if (!state.selectedPhotoId && state.photos.length) {
        state.selectedPhotoId = state.photos[0].id;
      }
      if (isMobileViewport()) {
        setMobileTab("preview", true);
      }
      refreshAll();
      showToast(exactToast ? autoLoadToastPrefix : `${autoLoadToastPrefix} ${added} 张照片`, "success");
    } else {
      showToast("未发现可用的图片文件", "warn");
    }
  }

  async function handleFilesInput(fileList) {
    const files = Array.from(fileList || [])
      .filter((f) => isImageFile(f) || isPdfFile(f))
      .sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));

    if (!files.length) {
      showToast("请选择 JPG、PNG、WebP、BMP 图片或 PDF 文件", "warn");
      return;
    }

    const pdfCount = files.filter(isPdfFile).length;
    setBusy(true, pdfCount > 0 ? `正在读取 ${files.length} 个文件（含 ${pdfCount} 个 PDF）...` : `正在读取 ${files.length} 张照片...`);
    await nextFrame();

    const items = [];
    let failedPdfs = 0;

    for (const f of files) {
      try {
        if (isPdfFile(f)) {
          const pages = await extractPdfPages(f, (cur, tot) => {
            dom.busyText.textContent = `正在解析 PDF：${f.name}（第 ${cur} / ${tot} 页）...`;
          });
          items.push(...pages);
        } else {
          const url = await fileToDataUrl(f);
          items.push({ name: f.name, url, sourceType: "image" });
        }
      } catch (e) {
        console.error("导入文件失败:", f.name, e);
        if (isPdfFile(f)) {
          failedPdfs++;
          const isPwd = e && (e.name === "PasswordException" || /password/i.test(e.message || ""));
          showToast(isPwd ? `${f.name} 已加密，暂不支持直接导入` : `解析 ${f.name} 失败：${e.message || "文件异常"}`, "error", 3800);
        }
      }
    }

    if (items.length > 0) {
      const pdfPagesAdded = items.filter((i) => i.sourceType === "pdf").length;
      const imgAdded = items.length - pdfPagesAdded;
      let msg;
      if (pdfPagesAdded > 0 && imgAdded > 0) {
        msg = `已导入 ${imgAdded} 张照片、${pdfPagesAdded} 页 PDF（共 ${items.length} 页）`;
      } else if (pdfPagesAdded > 0) {
        msg = `已解析导入 PDF 共 ${pdfPagesAdded} 页`;
      } else {
        msg = `已导入 ${imgAdded} 张照片`;
      }
      await importImageSources(items, msg, true);
    } else {
      setBusy(false);
      if (!failedPdfs) showToast("未发现可用的图片或 PDF 页面", "warn");
    }
  }

  async function loadDemoPapers() {
    setBusy(true, "正在生成示例试卷与作业照片...");
    await nextFrame();
    const demos = ImageEngine.createDemoExamDataUrls();
    await importImageSources(demos, "已载入示例");
    // 自动勾选分割打印，让用户直观看到「勾选即自动分割」的效果！
    if (!state.settings.enableSplit) {
      state.settings.enableSplit = true;
      dom.chkEnableSplit.checked = true;
      runAutoSplitOnPhotos(false);
      refreshAll();
      showToast("已自动勾选「分割打印」并识别中缝：2 张试卷 → 4 页输出", "success", 3400);
    }
  }

  // ==================== 计算最终打印纸列表 ====================
  function buildSheetPlan() {
    const s = state.settings;
    const activePhotos = state.photos.filter((p) => p.selected);

    // 1. 生成所有切片（Slices）
    const allSlices = [];
    for (const photo of activePhotos) {
      const eff = getEffectiveSplit(photo);
      const rects = ImageEngine.computeSliceRects(eff.mode, eff.lines, s.reverseSplitOrder);
      for (const r of rects) {
        const sideways = getCachedSideways(photo, r);
        allSlices.push({
          photo,
          rect: r,
          splitMode: eff.mode,
          isSplit: eff.mode !== "none",
          sideways,
          caption: eff.mode === "none" ? `${photo.name}（整页）` : `${photo.name} · ${r.label}`,
        });
      }
    }
    state.totalSlicesBeforeFilter = allSlices.length;

    // 2. 应用页面范围筛选
    let filtered = allSlices;
    if (s.pageRangeMode === "currentPhoto" && state.selectedPhotoId) {
      filtered = allSlices.filter((sl) => sl.photo.id === state.selectedPhotoId);
    } else if (s.pageRangeMode === "custom" && s.pageRangeText.trim()) {
      const set = parsePageRange(s.pageRangeText, allSlices.length);
      if (set.size > 0) {
        filtered = allSlices.filter((_, idx) => set.has(idx + 1));
      }
    }

    // 3. 奇偶页筛选
    if (s.oddEven === "odd") {
      filtered = filtered.filter((_, idx) => (idx + 1) % 2 === 1);
    } else if (s.oddEven === "even") {
      filtered = filtered.filter((_, idx) => (idx + 1) % 2 === 0);
    }

    // 4. 逆序打印
    if (s.reversePages) {
      filtered = [...filtered].reverse();
    }

    // 5. 组合成最终纸张（单页 / 一张多页 N-up）
    const paperBase = PAPER_MM[s.paperSize] || PAPER_MM.A4;
    const sheets = [];

    if (s.layoutMode === "single" || filtered.length === 0) {
      for (let i = 0; i < filtered.length; i++) {
        const sl = filtered[i];
        const { widthMm, heightMm, orientation } = resolvePaperDimensions(paperBase, sl, s);
        sheets.push({
          index: i + 1,
          layout: "single",
          slices: [sl],
          widthMm,
          heightMm,
          orientation,
          label: sl.caption,
        });
      }
    } else {
      const n = s.nupCount;
      const grid = getNupGrid(n, s.paperOrient === "landscape" ? "landscape" : "portrait");
      for (let i = 0; i < filtered.length; i += n) {
        const chunk = filtered.slice(i, i + n);
        // 决定多合一纸张方向：auto 时 2页/张用横向左右排，4/6/9 用纵向
        let orient = s.paperOrient;
        if (orient === "auto") {
          orient = n === 2 ? "landscape" : n === 6 ? "landscape" : "portrait";
        }
        const widthMm = orient === "landscape" ? paperBase.h : paperBase.w;
        const heightMm = orient === "landscape" ? paperBase.w : paperBase.h;
        sheets.push({
          index: sheets.length + 1,
          layout: "nup",
          nupCols: orient === "landscape" ? Math.max(grid.cols, grid.rows) : Math.min(grid.cols, grid.rows),
          nupRows: orient === "landscape" ? Math.min(grid.cols, grid.rows) : Math.max(grid.cols, grid.rows),
          slices: chunk,
          widthMm,
          heightMm,
          orientation: orient,
          label: `第 ${i + 1}${chunk.length > 1 ? `-${i + chunk.length}` : ""} 页（${n}合1）`,
        });
      }
    }

    state.sheets = sheets;
    if (state.currentSheetIndex >= sheets.length) {
      state.currentSheetIndex = Math.max(0, sheets.length - 1);
    }
  }

  function getNupGrid(n) {
    if (n === 2) return { cols: 2, rows: 1 };
    if (n === 4) return { cols: 2, rows: 2 };
    if (n === 6) return { cols: 3, rows: 2 };
    if (n === 9) return { cols: 3, rows: 3 };
    return { cols: 1, rows: 1 };
  }

  function getSliceRawSize(slice) {
    const rot = slice.photo.rotation;
    const swap = rot === 90 || rot === 270;
    const baseW = swap ? slice.photo.height : slice.photo.width;
    const baseH = swap ? slice.photo.width : slice.photo.height;
    return {
      w: baseW * slice.rect.w,
      h: baseH * slice.rect.h,
    };
  }

  function resolvePaperDimensions(paperBase, slice, s) {
    let orient = s.paperOrient;
    if (orient === "auto") {
      const sz = getSliceRawSize(slice);
      const shouldCorrectSideways = slice.sideways && (s.autoRotate || (slice.isSplit && s.autoOrientHalf));
      const effW = shouldCorrectSideways ? sz.h : sz.w;
      const effH = shouldCorrectSideways ? sz.w : sz.h;
      orient = effW > effH * 1.04 ? "landscape" : "portrait";
    }
    return {
      orientation: orient,
      widthMm: orient === "landscape" ? paperBase.h : paperBase.w,
      heightMm: orient === "landscape" ? paperBase.w : paperBase.h,
    };
  }

  // ==================== 单张纸 Canvas 渲染核心 ====================
  /**
   * 把某个 Sheet 渲染到指定 Canvas 上
   * @param {HTMLCanvasElement} targetCanvas
   * @param {object} sheet
   * @param {object} opts { longEdgePx, sourceMaxSide, totalSheets }
   */
  function renderSheetToCanvas(targetCanvas, sheet, opts = {}) {
    const s = state.settings;
    const longEdge = opts.longEdgePx || 1000;
    const sourceMaxSide = opts.sourceMaxSide || 1600;
    const totalSheets = opts.totalSheets || state.sheets.length;

    const aspect = sheet.widthMm / sheet.heightMm;
    let cw, ch;
    if (aspect >= 1) {
      cw = longEdge;
      ch = Math.round(longEdge / aspect);
    } else {
      ch = longEdge;
      cw = Math.round(longEdge * aspect);
    }

    targetCanvas.width = cw;
    targetCanvas.height = ch;
    const ctx = targetCanvas.getContext("2d");

    // 纸张白底
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, cw, ch);

    const pxPerMm = cw / sheet.widthMm;
    const marginPx = s.marginMm * pxPerMm;
    const headerH = s.showHeader ? Math.max(16, Math.round(7.5 * pxPerMm)) : 0;
    const footerH = s.showPageNum ? Math.max(14, Math.round(6.5 * pxPerMm)) : 0;

    const contentX = marginPx;
    const contentY = marginPx + headerH;
    const contentW = Math.max(20, cw - marginPx * 2);
    const contentH = Math.max(20, ch - marginPx * 2 - headerH - footerH);

    function drawSliceIntoBox(slice, bx, by, bw, bh, isNupCell) {
      const processed = getProcessedPhotoCanvas(slice.photo, slice.photo.rotation, sourceMaxSide);
      const sx = Math.floor(slice.rect.x * processed.width);
      const sy = Math.floor(slice.rect.y * processed.height);
      const sw = Math.max(1, Math.round(slice.rect.w * processed.width));
      const sh = Math.max(1, Math.round(slice.rect.h * processed.height));

      // 自动旋转：
      // 1) 若检测到切片文字行侧躺90°（如竖拍横排的双版试卷），优先扶正为 -90°！
      // 2) 否则再按槽位宽高比匹配最佳方向以铺满纸张
      const shouldAutoRot = (s.autoRotate || (slice.isSplit && s.autoOrientHalf));
      let rotate90 = false;
      if (shouldAutoRot && slice.sideways) {
        rotate90 = true;
      } else if (shouldAutoRot) {
        const pieceLand = sw > sh * 1.05;
        const boxLand = bw > bh * 1.05;
        rotate90 = (pieceLand !== boxLand) && Math.abs(sw / sh - 1) > 0.12 && Math.abs(bw / bh - 1) > 0.12;
      }

      const drawSrcW = rotate90 ? sh : sw;
      const drawSrcH = rotate90 ? sw : sh;

      // 计算缩放比例
      let drawW, drawH;
      const fitScale = Math.min(bw / drawSrcW, bh / drawSrcH);
      if (isNupCell || s.scaleMode === "fit") {
        drawW = drawSrcW * fitScale;
        drawH = drawSrcH * fitScale;
      } else if (s.scaleMode === "shrink") {
        const sc = Math.min(1, fitScale);
        drawW = drawSrcW * sc;
        drawH = drawSrcH * sc;
      } else if (s.scaleMode === "fill") {
        const fillScale = Math.max(bw / drawSrcW, bh / drawSrcH);
        drawW = drawSrcW * fillScale;
        drawH = drawSrcH * fillScale;
      } else {
        const sc = fitScale * Math.max(0.25, Math.min(2, s.customScale / 100));
        drawW = drawSrcW * sc;
        drawH = drawSrcH * sc;
      }

      const dx = s.autoCenter ? bx + (bw - drawW) / 2 : bx;
      const dy = s.autoCenter ? by + (bh - drawH) / 2 : by;

      ctx.save();
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.clip();

      if (rotate90) {
        ctx.translate(dx + drawW / 2, dy + drawH / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.drawImage(processed, sx, sy, sw, sh, -drawH / 2, -drawW / 2, drawH, drawW);
      } else {
        ctx.drawImage(processed, sx, sy, sw, sh, dx, dy, drawW, drawH);
      }
      ctx.restore();

      // 可选：绘制裁切提示虚线（方便分割打印后老师裁纸对齐）
      if (s.showCutLine) {
        ctx.save();
        ctx.strokeStyle = "rgba(120, 130, 145, 0.65)";
        ctx.lineWidth = Math.max(1, pxPerMm * 0.25);
        ctx.setLineDash([pxPerMm * 2, pxPerMm * 1.6]);
        ctx.strokeRect(bx + 1, by + 1, bw - 2, bh - 2);
        ctx.restore();
      }
    }

    if (sheet.layout === "single") {
      drawSliceIntoBox(sheet.slices[0], contentX, contentY, contentW, contentH, false);
    } else {
      const gap = Math.max(4, Math.round(3.5 * pxPerMm));
      const cellW = (contentW - gap * (sheet.nupCols - 1)) / sheet.nupCols;
      const cellH = (contentH - gap * (sheet.nupRows - 1)) / sheet.nupRows;

      sheet.slices.forEach((sl, idx) => {
        const col = idx % sheet.nupCols;
        const row = Math.floor(idx / sheet.nupCols);
        const cx = contentX + col * (cellW + gap);
        const cy = contentY + row * (cellH + gap);
        drawSliceIntoBox(sl, cx, cy, cellW, cellH, true);

        if (s.nupBorder) {
          ctx.save();
          ctx.strokeStyle = "#cbd5e1";
          ctx.lineWidth = Math.max(1, pxPerMm * 0.22);
          ctx.strokeRect(cx, cy, cellW, cellH);
          ctx.restore();
        }
      });
    }

    // 页眉（文件名 / 部分标签）
    if (s.showHeader) {
      ctx.save();
      const fontSize = Math.max(9, Math.round(3.2 * pxPerMm));
      ctx.font = `${fontSize}px "Microsoft YaHei", sans-serif`;
      ctx.fillStyle = "#4b5563";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(sheet.label, contentX, marginPx + headerH / 2);
      ctx.strokeStyle = "#e5e7eb";
      ctx.lineWidth = Math.max(0.7, pxPerMm * 0.15);
      ctx.beginPath();
      ctx.moveTo(contentX, marginPx + headerH - 2);
      ctx.lineTo(contentX + contentW, marginPx + headerH - 2);
      ctx.stroke();
      ctx.restore();
    }

    // 页脚页码
    if (s.showPageNum) {
      ctx.save();
      const fontSize = Math.max(9, Math.round(3.1 * pxPerMm));
      ctx.font = `${fontSize}px "Microsoft YaHei", sans-serif`;
      ctx.fillStyle = "#4b5563";
      ctx.textBaseline = "middle";
      ctx.textAlign = "center";
      ctx.fillText(`第 ${sheet.index} / ${totalSheets} 页`, cw / 2, ch - marginPx - footerH / 2);
      ctx.restore();
    }

    // 水印
    if (s.watermark && s.watermark.trim()) {
      ctx.save();
      const wmText = s.watermark.trim();
      const fontSize = Math.max(14, Math.round(11 * pxPerMm));
      ctx.font = `600 ${fontSize}px "Microsoft YaHei", sans-serif`;
      ctx.fillStyle = "rgba(100, 116, 139, 0.18)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.translate(cw / 2, ch / 2);
      ctx.rotate(-Math.PI / 6);
      ctx.fillText(wmText, 0, -ch * 0.2);
      ctx.fillText(wmText, 0, 0);
      ctx.fillText(wmText, 0, ch * 0.2);
      ctx.restore();
    }
  }

  // ==================== UI 刷新 ====================
  function refreshAll() {
    buildSheetPlan();
    renderQueueList();
    renderControlStates();
    renderPreviewPanel();
    renderStatusBars();
  }

  function renderControlStates() {
    const s = state.settings;
    dom.chkEnableSplit.checked = s.enableSplit;
    dom.splitOptionsBody.classList.toggle("is-disabled", !s.enableSplit);

    // 高亮状态胶囊
    if (s.enableSplit && state.photos.length > 0) {
      const activePhotos = state.photos.filter((p) => p.selected);
      const skippedCount = activePhotos.filter((p) => getEffectiveSplit(p).mode === "none").length;
      const splitCount = activePhotos.length - skippedCount;
      dom.splitStatPill.textContent = skippedCount > 0
        ? `已分${splitCount} · 免分${skippedCount}`
        : `已启用 · ${state.totalSlicesBeforeFilter} 页`;
      dom.splitStatPill.classList.add("on");
    } else if (s.enableSplit) {
      dom.splitStatPill.textContent = "已启用";
      dom.splitStatPill.classList.add("on");
    } else {
      dom.splitStatPill.textContent = "未启用";
      dom.splitStatPill.classList.remove("on");
    }

    // 分割方向 segmented
    dom.splitModeSeg.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.value === s.splitMode);
    });
    dom.selSplitStrategy.value = s.splitStrategy;
    dom.chkReverseSplitOrder.checked = s.reverseSplitOrder;
    dom.chkAutoOrientHalf.checked = s.autoOrientHalf;
    dom.btnOpenSplitModal.disabled = state.photos.length === 0;

    // 增强
    dom.enhanceLevelRow.hidden = !s.enhance;
    dom.enhanceVal.textContent = `${s.enhanceStrength}%`;

    // 页码范围输入框
    dom.inpPageRange.disabled = s.pageRangeMode !== "custom";
    dom.inpCustomScale.disabled = s.scaleMode !== "custom";

    // 打印方式
    dom.printLayoutSeg.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.value === s.layoutMode);
    });
    dom.singleLayoutOpts.hidden = s.layoutMode !== "single";
    dom.nupLayoutOpts.hidden = s.layoutMode !== "nup";

    // 预览视图切换
    dom.previewViewSeg.querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.value === s.previewView);
    });

    // 悬浮条状态高亮
    dom.fabPageNum.classList.toggle("fab-active", s.showPageNum);
    dom.fabHeader.classList.toggle("fab-active", s.showHeader);
    dom.fabWatermark.classList.toggle("fab-active", Boolean(s.watermark.trim()));

    // 全选状态
    const allSelected = state.photos.length > 0 && state.photos.every((p) => p.selected);
    dom.chkSelectAll.checked = allSelected;

    // 底部操作按钮
    const hasSheets = state.sheets.length > 0;
    dom.btnPrint.disabled = !hasSheets;
    dom.btnBatchPreview.disabled = !hasSheets;
    dom.btnExportPdf.disabled = !hasSheets;
    dom.btnReAutoSplit.disabled = state.photos.length === 0;
    dom.btnClearAll.disabled = state.photos.length === 0;
  }

  function renderQueueList() {
    dom.queueCount.textContent = String(state.photos.length);
    if (dom.mobileTabQueueBadge) {
      dom.mobileTabQueueBadge.textContent = String(state.photos.length);
    }
    dom.queueList.innerHTML = "";

    if (state.photos.length === 0) {
      dom.queueList.appendChild(dom.queueEmpty);
      return;
    }

    state.photos.forEach((photo, idx) => {
      const eff = getEffectiveSplit(photo);
      const card = document.createElement("div");
      card.className = "queue-item";
      if (photo.id === state.selectedPhotoId) card.classList.add("active");
      if (!photo.selected) card.classList.add("unchecked");

      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.className = "queue-chk";
      chk.checked = photo.selected;
      chk.addEventListener("click", (e) => {
        e.stopPropagation();
        photo.selected = chk.checked;
        refreshAll();
      });

      const thumbWrap = document.createElement("div");
      thumbWrap.className = "queue-thumb-wrap";
      const img = document.createElement("img");
      img.src = photo.thumbUrl;
      img.alt = photo.name;
      thumbWrap.appendChild(img);

      // 缩略图上实时显示红色分割虚线！
      if (state.settings.enableSplit && eff.mode !== "none") {
        eff.lines.forEach((ratio) => {
          const line = document.createElement("div");
          line.className = `thumb-split-line ${eff.mode === "horizontal" ? "h" : "v"}`;
          if (eff.mode === "horizontal") {
            line.style.top = `${ratio * 100}%`;
          } else {
            line.style.left = `${ratio * 100}%`;
          }
          thumbWrap.appendChild(line);
        });
      }

      const info = document.createElement("div");
      info.className = "queue-info";

      const name = document.createElement("div");
      name.className = "queue-name";
      name.title = photo.name;
      name.textContent = `${idx + 1}. ${photo.name}`;

      const badges = document.createElement("div");
      badges.className = "queue-badges";
      if (photo.sourceType === "pdf") {
        const bPdf = document.createElement("span");
        bPdf.className = "badge badge-pdf";
        bPdf.textContent = "PDF";
        badges.appendChild(bPdf);
      }
      const bSplit = document.createElement("span");
      if (state.settings.enableSplit && eff.mode !== "none") {
        bSplit.className = "badge badge-split";
        const dirText = eff.mode === "horizontal" ? "横分" : "纵分";
        bSplit.textContent = `${dirText} ${eff.lines.length + 1}页`;
      } else if (state.settings.enableSplit && photo.autoSkipped) {
        bSplit.className = "badge badge-auto-skip";
        bSplit.textContent = "智能免分";
        bSplit.title = photo.autoResult?.reason || "检测到为单页排版，无需分割；点击「分割」仍可手动强制分割";
      } else {
        bSplit.className = "badge badge-off";
        bSplit.textContent = "整页";
      }
      badges.appendChild(bSplit);

      if (photo.manualSplit && state.settings.enableSplit) {
        const bMan = document.createElement("span");
        bMan.className = "badge";
        bMan.textContent = "已精调";
        badges.appendChild(bMan);
      }

      const actions = document.createElement("div");
      actions.className = "queue-actions";

      const btnSplit = document.createElement("button");
      btnSplit.type = "button";
      btnSplit.className = "mini-btn";
      btnSplit.textContent = "分割";
      btnSplit.title = "打开分割编辑器精调此照片";
      btnSplit.addEventListener("click", (e) => {
        e.stopPropagation();
        openSplitModal(idx);
      });

      const btnRot = document.createElement("button");
      btnRot.type = "button";
      btnRot.className = "mini-btn";
      btnRot.textContent = "↻";
      btnRot.title = "顺时针旋转90°";
      btnRot.addEventListener("click", (e) => {
        e.stopPropagation();
        rotatePhoto(photo, 90);
      });

      const btnUp = document.createElement("button");
      btnUp.type = "button";
      btnUp.className = "mini-btn";
      btnUp.textContent = "←";
      btnUp.title = "前移";
      btnUp.disabled = idx === 0;
      btnUp.addEventListener("click", (e) => {
        e.stopPropagation();
        if (idx > 0) {
          [state.photos[idx - 1], state.photos[idx]] = [state.photos[idx], state.photos[idx - 1]];
          refreshAll();
        }
      });

      const btnDown = document.createElement("button");
      btnDown.type = "button";
      btnDown.className = "mini-btn";
      btnDown.textContent = "→";
      btnDown.title = "后移";
      btnDown.disabled = idx === state.photos.length - 1;
      btnDown.addEventListener("click", (e) => {
        e.stopPropagation();
        if (idx < state.photos.length - 1) {
          [state.photos[idx + 1], state.photos[idx]] = [state.photos[idx], state.photos[idx + 1]];
          refreshAll();
        }
      });

      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "mini-btn del";
      btnDel.textContent = "×";
      btnDel.title = "移除照片";
      btnDel.addEventListener("click", (e) => {
        e.stopPropagation();
        clearPhotoCache(photo.id);
        state.photos.splice(idx, 1);
        if (state.selectedPhotoId === photo.id) {
          state.selectedPhotoId = state.photos[Math.min(idx, state.photos.length - 1)]?.id || null;
        }
        refreshAll();
      });

      actions.append(btnSplit, btnRot, btnUp, btnDown, btnDel);
      info.append(name, badges, actions);
      card.append(chk, thumbWrap, info);

      card.addEventListener("click", () => {
        state.selectedPhotoId = photo.id;
        // 跳转到包含该照片的第一张打印纸
        const targetSheetIdx = state.sheets.findIndex((sh) => sh.slices.some((sl) => sl.photo.id === photo.id));
        if (targetSheetIdx >= 0) state.currentSheetIndex = targetSheetIdx;
        if (isMobileViewport()) setMobileTab("preview", true);
        refreshAll();
      });

      dom.queueList.appendChild(card);
    });
  }

  function renderPreviewPanel() {
    const sheets = state.sheets;
    const total = sheets.length;

    if (dom.mobileTabPreviewBadge) {
      dom.mobileTabPreviewBadge.textContent = `${total}页`;
    }

    dom.pgTotal.textContent = String(total);
    dom.pgInput.value = total > 0 ? String(state.currentSheetIndex + 1) : "0";
    dom.pgInput.max = String(Math.max(1, total));
    dom.pgInput.disabled = total === 0;
    dom.pgFirst.disabled = state.currentSheetIndex <= 0 || total === 0;
    dom.pgPrev.disabled = state.currentSheetIndex <= 0 || total === 0;
    dom.pgNext.disabled = state.currentSheetIndex >= total - 1 || total === 0;
    dom.pgLast.disabled = state.currentSheetIndex >= total - 1 || total === 0;

    if (total === 0) {
      dom.previewEmpty.hidden = false;
      dom.singlePreviewWrap.hidden = true;
      dom.gridPreviewWrap.hidden = true;
      dom.previewMeta.textContent = "第 0 页 / 共 0 页";
      return;
    }

    dom.previewEmpty.hidden = true;
    const current = sheets[state.currentSheetIndex];
    dom.previewMeta.textContent = `第 ${state.currentSheetIndex + 1} 页 / 共 ${total} 页 · ${state.settings.paperSize} ${current.orientation === "landscape" ? "横向" : "纵向"}`;

    if (state.settings.previewView === "single") {
      dom.singlePreviewWrap.hidden = false;
      dom.gridPreviewWrap.hidden = true;

      // 让纸张按舞台实际可用尺寸等比缩放（桌面端预留右侧悬浮工具条宽度，手机端全宽）
      const stageRect = dom.previewStage.getBoundingClientRect();
      const mobile = isMobileViewport();
      const maxW = Math.max(180, stageRect.width - (mobile ? 28 : 132));
      const maxH = Math.max(200, stageRect.height - (mobile ? 92 : 76));
      const ratio = current.widthMm / current.heightMm;

      let dispW, dispH;
      if (maxW / maxH > ratio) {
        dispH = maxH;
        dispW = dispH * ratio;
      } else {
        dispW = maxW;
        dispH = dispW / ratio;
      }

      dom.mainPaperSheet.style.width = `${Math.round(dispW)}px`;
      dom.mainPaperSheet.style.height = `${Math.round(dispH)}px`;

      renderSheetToCanvas(dom.mainPreviewCanvas, current, {
        longEdgePx: 1100,
        sourceMaxSide: 1400,
        totalSheets: total,
      });

      dom.previewCaption.textContent = current.label;
    } else {
      dom.singlePreviewWrap.hidden = true;
      dom.gridPreviewWrap.hidden = false;
      dom.gridPreviewWrap.innerHTML = "";

      sheets.forEach((sh, idx) => {
        const card = document.createElement("div");
        card.className = "grid-card";
        if (idx === state.currentSheetIndex) card.classList.add("active");

        const cv = document.createElement("canvas");
        renderSheetToCanvas(cv, sh, {
          longEdgePx: 380,
          sourceMaxSide: 800,
          totalSheets: total,
        });

        const meta = document.createElement("div");
        meta.className = "grid-card-meta";
        const left = document.createElement("span");
        left.textContent = `第 ${idx + 1} 页`;
        const right = document.createElement("span");
        right.textContent = sh.orientation === "landscape" ? "横" : "纵";
        meta.append(left, right);

        card.append(cv, meta);
        card.addEventListener("click", () => {
          state.currentSheetIndex = idx;
          state.settings.previewView = "single";
          refreshAll();
        });
        dom.gridPreviewWrap.appendChild(card);
      });
    }
  }

  function renderStatusBars() {
    const selectedCount = state.photos.filter((p) => p.selected).length;
    const totalSheets = state.sheets.length;
    const copies = Math.max(1, parseInt(state.settings.copies, 10) || 1);

    if (state.photos.length === 0) {
      dom.statusSummary.textContent = "未添加文件 · 支持拖拽上传 JPG / PNG / WebP / PDF";
      dom.footerStat.textContent = "准备就绪";
      return;
    }

    const splitText = state.settings.enableSplit ? `分割为 ${state.totalSlicesBeforeFilter} 页` : "不分割";
    dom.statusSummary.textContent = `已选 ${selectedCount}/${state.photos.length} 张照片 · ${splitText} · 输出 ${totalSheets} 张 ${state.settings.paperSize} 纸`;
    dom.footerStat.textContent = `预计打印：${totalSheets} 张 × ${copies} 份 = 共 ${totalSheets * copies} 张纸`;
  }

  function rotatePhoto(photo, deltaDeg) {
    photo.rotation = ((photo.rotation + deltaDeg) % 360 + 360) % 360;
    photo.thumbUrl = makeThumbUrl(photo.img, photo.rotation);
    clearPhotoCache(photo.id);
    // 旋转后重新分析自动中缝
    const auto = ensureAutoAnalysis(photo, true);
    if (!photo.manualSplit && state.settings.enableSplit) {
      photo.splitMode = state.settings.splitMode === "auto" ? auto.mode : state.settings.splitMode;
      photo.autoSkipped = state.settings.splitMode === "auto" && auto.mode === "none";
      photo.splitLines = photo.splitMode === "none" ? [] : [state.settings.splitStrategy === "center" ? 0.5 : auto.ratio];
    }
    refreshAll();
  }

  // ==================== 图2 复刻：「分割打印」交互弹窗 ====================
  function openSplitModal(photoIndex) {
    if (state.photos.length === 0) {
      showToast("请先添加至少一张照片", "warn");
      return;
    }

    const startIdx = typeof photoIndex === "number"
      ? photoIndex
      : Math.max(0, state.photos.findIndex((p) => p.id === state.selectedPhotoId));

    // 为所有照片建立独立草稿，支持在弹窗里自由翻页调整，「取消」不污染原状态
    const drafts = new Map();
    for (const p of state.photos) {
      const auto = ensureAutoAnalysis(p, false);
      const effMode = p.splitMode || (state.settings.splitMode === "auto" ? auto.mode : state.settings.splitMode);
      const effLines = p.splitLines && p.splitLines.length
        ? [...p.splitLines]
        : [state.settings.splitStrategy === "center" ? 0.5 : auto.ratio];
      drafts.set(p.id, {
        rotation: p.rotation,
        splitMode: effMode,
        lines: ImageEngine.normalizeLines(effLines),
        autoResult: auto,
        manual: p.manualSplit,
      });
    }

    state.splitModal.open = true;
    state.splitModal.photoIndex = Math.max(0, Math.min(state.photos.length - 1, startIdx));
    state.splitModal.drafts = drafts;
    state.splitModal.selectedLineIdx = 0;

    dom.inpSplitApplyRange.value = `1-${state.photos.length}`;
    dom.selSplitApplyScope.value = "current";
    dom.chkApplyLineRatio.checked = false;
    dom.inpSplitApplyRange.disabled = true;

    dom.splitModal.hidden = false;
    renderSplitModal();
  }

  function closeSplitModal() {
    state.splitModal.open = false;
    dom.splitModal.hidden = true;
  }

  function getCurrentSplitDraft() {
    const photo = state.photos[state.splitModal.photoIndex];
    return { photo, draft: state.splitModal.drafts.get(photo.id) };
  }

  function renderSplitModal() {
    const { photo, draft } = getCurrentSplitDraft();
    const idx = state.splitModal.photoIndex;
    const total = state.photos.length;

    // 顶部方向按钮激活态
    dom.btnModalHoriz.classList.toggle("active", draft.splitMode === "horizontal");
    dom.btnModalVert.classList.toggle("active", draft.splitMode === "vertical");
    dom.btnModalNone.classList.toggle("active", draft.splitMode === "none");
    dom.btnModalAddLine.disabled = draft.splitMode === "none" || draft.lines.length >= 5;
    dom.btnModalAutoDetect.disabled = draft.splitMode === "none";
    dom.btnModalCenter.disabled = draft.splitMode === "none";

    // 底部分页
    dom.smPageBox.textContent = `${idx + 1}/${total}`;
    dom.smFileName.textContent = photo.name;
    dom.smFirst.disabled = idx <= 0;
    dom.smPrev.disabled = idx <= 0;
    dom.smNext.disabled = idx >= total - 1;
    dom.smLast.disabled = idx >= total - 1;

    // 渲染画布到弹窗舞台（留出圆圈手柄外扩空间）
    const stageOuter = dom.splitStagePaper.parentElement;
    const rect = stageOuter.getBoundingClientRect();
    const maxW = Math.max(240, rect.width - 76);
    const maxH = Math.max(220, rect.height - 68);

    const processed = getProcessedPhotoCanvas(photo, draft.rotation, 1200);
    const imgRatio = processed.width / processed.height;

    let dispW, dispH;
    if (maxW / maxH > imgRatio) {
      dispH = maxH;
      dispW = dispH * imgRatio;
    } else {
      dispW = maxW;
      dispH = dispW / imgRatio;
    }

    dom.splitStagePaper.style.width = `${Math.round(dispW)}px`;
    dom.splitStagePaper.style.height = `${Math.round(dispH)}px`;

    dom.splitEditorCanvas.width = processed.width;
    dom.splitEditorCanvas.height = processed.height;
    const ctx = dom.splitEditorCanvas.getContext("2d");
    ctx.drawImage(processed, 0, 0);

    renderSplitOverlay(draft, dispW, dispH);
  }

  function renderSplitOverlay(draft, dispW, dispH) {
    const overlay = dom.splitOverlay;
    overlay.innerHTML = "";

    if (draft.splitMode === "none") {
      const reason = draft.autoResult?.reason ? `（${draft.autoResult.reason}）` : "";
      dom.splitHintBar.textContent = `当前照片设置为「不分割」${reason}，将按整页打印；如需强制分割请点击上方「横向分割」或「纵向分割」`;
      return;
    }

    dom.splitHintBar.textContent = "拖动虚线或两端圆圈 ○ 即可自由调整分割位置；双击虚线可删除多余分割线；方向键可微调";

    const isH = draft.splitMode === "horizontal";
    const lines = ImageEngine.normalizeLines(draft.lines);
    draft.lines = lines;

    // 1. 淡淡的分块底色与「第1部分 / 第2部分」徽章
    const stops = [0, ...lines, 1];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      const shade = document.createElement("div");
      shade.className = `part-shade ${i % 2 === 1 ? "alt" : ""}`;
      if (isH) {
        shade.style.left = "0";
        shade.style.right = "0";
        shade.style.top = `${a * 100}%`;
        shade.style.height = `${(b - a) * 100}%`;
      } else {
        shade.style.top = "0";
        shade.style.bottom = "0";
        shade.style.left = `${a * 100}%`;
        shade.style.width = `${(b - a) * 100}%`;
      }

      const badge = document.createElement("span");
      badge.className = "part-badge";
      badge.textContent = `第 ${i + 1} 部分`;
      badge.style.left = "8px";
      badge.style.top = "8px";
      shade.appendChild(badge);
      overlay.appendChild(shade);
    }

    // 2. 绿色虚线：自动检测出的建议空白中缝（仅在靠近非手动拖拽时作为参考提示）
    if (draft.autoResult) {
      const suggestRatio = isH ? draft.autoResult.hRes.ratio : draft.autoResult.vRes.ratio;
      const guide = document.createElement("div");
      guide.className = `auto-guide-line ${isH ? "horizontal" : "vertical"}`;
      if (isH) guide.style.top = `${suggestRatio * 100}%`;
      else guide.style.left = `${suggestRatio * 100}%`;
      overlay.appendChild(guide);
    }

    // 3. 可拖动分割虚线 + 两端白色圆圈手柄（1:1 复刻图2）
    lines.forEach((ratio, lineIdx) => {
      const lineEl = document.createElement("div");
      lineEl.className = `split-line ${isH ? "horizontal" : "vertical"}`;
      if (lineIdx === state.splitModal.selectedLineIdx) {
        lineEl.classList.add("selected");
      }
      if (isH) lineEl.style.top = `${ratio * 100}%`;
      else lineEl.style.left = `${ratio * 100}%`;

      const stroke = document.createElement("div");
      stroke.className = "split-line-stroke";
      const hStart = document.createElement("div");
      hStart.className = "split-handle start";
      const hEnd = document.createElement("div");
      hEnd.className = "split-handle end";
      const tag = document.createElement("div");
      tag.className = "split-line-tag";
      tag.textContent = `${(ratio * 100).toFixed(1)}%`;

      lineEl.append(stroke, hStart, hEnd, tag);

      // 鼠标 / 触控拖拽
      lineEl.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.splitModal.selectedLineIdx = lineIdx;
        lineEl.classList.add("dragging");
        lineEl.setPointerCapture(e.pointerId);

        const stageRect = dom.splitStagePaper.getBoundingClientRect();

        function onMove(ev) {
          let r;
          if (isH) {
            r = (ev.clientY - stageRect.top) / stageRect.height;
          } else {
            r = (ev.clientX - stageRect.left) / stageRect.width;
          }
          r = Math.max(0.06, Math.min(0.94, r));
          draft.lines[lineIdx] = Number(r.toFixed(4));
          draft.manual = true;

          if (isH) lineEl.style.top = `${r * 100}%`;
          else lineEl.style.left = `${r * 100}%`;
          tag.textContent = `${(r * 100).toFixed(1)}%`;

          // 实时同步分块底色
          updateShadeBounds(overlay, isH, draft.lines);
        }

        function onUp(ev) {
          lineEl.classList.remove("dragging");
          try {
            lineEl.releasePointerCapture(ev.pointerId);
          } catch (_) {}
          lineEl.removeEventListener("pointermove", onMove);
          lineEl.removeEventListener("pointerup", onUp);
          lineEl.removeEventListener("pointercancel", onUp);
          draft.lines = ImageEngine.normalizeLines(draft.lines);
          renderSplitOverlay(draft, dispW, dispH);
        }

        lineEl.addEventListener("pointermove", onMove);
        lineEl.addEventListener("pointerup", onUp);
        lineEl.addEventListener("pointercancel", onUp);
      });

      // 双击删除多余分割线
      lineEl.addEventListener("dblclick", (e) => {
        e.stopPropagation();
        if (draft.lines.length <= 1) {
          showToast("至少保留 1 条分割线；如需整页打印请点「不分割」", "info");
          return;
        }
        draft.lines.splice(lineIdx, 1);
        draft.manual = true;
        state.splitModal.selectedLineIdx = Math.max(0, lineIdx - 1);
        renderSplitOverlay(draft, dispW, dispH);
      });

      overlay.appendChild(lineEl);
    });
  }

  function updateShadeBounds(overlay, isH, rawLines) {
    const sorted = [...rawLines].sort((a, b) => a - b);
    const stops = [0, ...sorted, 1];
    const shades = overlay.querySelectorAll(".part-shade");
    shades.forEach((sh, i) => {
      if (i >= stops.length - 1) return;
      const a = stops[i];
      const b = stops[i + 1];
      if (isH) {
        sh.style.top = `${a * 100}%`;
        sh.style.height = `${(b - a) * 100}%`;
      } else {
        sh.style.left = `${a * 100}%`;
        sh.style.width = `${(b - a) * 100}%`;
      }
    });
  }

  function applySplitModal() {
    const { photo: activePhoto, draft: activeDraft } = getCurrentSplitDraft();
    const scope = dom.selSplitApplyScope.value;
    const syncRatio = dom.chkApplyLineRatio.checked;

    // 决定哪些索引被批量同步
    const batchTargets = new Set();
    if (scope === "all") {
      state.photos.forEach((_, idx) => batchTargets.add(idx));
    } else if (scope === "custom") {
      const parsed = parsePageRange(dom.inpSplitApplyRange.value, state.photos.length);
      parsed.forEach((n) => batchTargets.add(n - 1));
    } else {
      batchTargets.add(state.splitModal.photoIndex);
    }

    // 1. 先把用户在弹窗里逐页修改过的草稿全部写回
    state.photos.forEach((p, idx) => {
      const d = state.splitModal.drafts.get(p.id);
      if (!d) return;

      if (d.rotation !== p.rotation) {
        p.rotation = d.rotation;
        p.thumbUrl = makeThumbUrl(p.img, p.rotation);
        clearPhotoCache(p.id);
      }

      if (batchTargets.has(idx) && p.id !== activePhoto.id && scope !== "current") {
        // 批量同步方向；如果勾选了同步比例，则同时同步当前分割线比例
        p.splitMode = activeDraft.splitMode;
        if (activeDraft.splitMode === "none") {
          p.splitLines = [];
        } else if (syncRatio) {
          p.splitLines = [...activeDraft.lines];
        } else {
          // 未勾选同步比例时，按各自照片智能检测对应方向的中缝
          const auto = ensureAutoAnalysis(p, false);
          p.splitLines = [activeDraft.splitMode === "horizontal" ? auto.hRes.ratio : auto.vRes.ratio];
        }
        p.manualSplit = true;
      } else {
        p.splitMode = d.splitMode;
        p.splitLines = d.splitMode === "none" ? [] : [...d.lines];
        p.autoSkipped = false;
        p.manualSplit = d.manual || p.id === activePhoto.id;
      }
    });

    // 2. 如果点了「立即分割」，自动开启全局分割开关（除非选的是不分割）
    if (activeDraft.splitMode !== "none") {
      state.settings.enableSplit = true;
      dom.chkEnableSplit.checked = true;
    }

    closeSplitModal();
    if (isMobileViewport()) setMobileTab("preview", true);
    refreshAll();
    showToast(`分割已应用！当前共生成 ${state.sheets.length} 张打印纸预览`, "success");
  }

  // ==================== 批量打印预览弹窗 ====================
  async function openBatchPreviewModal() {
    buildSheetPlan();
    if (state.sheets.length === 0) {
      showToast("没有可预览的页面", "warn");
      return;
    }

    dom.batchPreviewModal.hidden = false;
    dom.batchPreviewGrid.innerHTML = "";
    const copies = Math.max(1, parseInt(state.settings.copies, 10) || 1);
    dom.batchPreviewSummary.textContent = `共 ${state.sheets.length} 张 ${state.settings.paperSize} 输出纸 · 份数 ${copies} · 总印张 ${state.sheets.length * copies}`;

    setBusy(true, `正在生成 ${state.sheets.length} 页批量打印预览...`);
    await nextFrame();

    const total = state.sheets.length;
    for (let i = 0; i < total; i++) {
      const sh = state.sheets[i];
      const card = document.createElement("div");
      card.className = "batch-page-card";

      const cv = document.createElement("canvas");
      renderSheetToCanvas(cv, sh, {
        longEdgePx: 620,
        sourceMaxSide: 1100,
        totalSheets: total,
      });

      const foot = document.createElement("div");
      foot.className = "batch-page-footer";
      const left = document.createElement("strong");
      left.textContent = `第 ${i + 1} / ${total} 页`;
      const right = document.createElement("span");
      right.textContent = `${sh.orientation === "landscape" ? "横向" : "纵向"} · ${sh.label}`;
      right.style.maxWidth = "68%";
      right.style.overflow = "hidden";
      right.style.textOverflow = "ellipsis";
      right.style.whiteSpace = "nowrap";
      foot.append(left, right);

      card.append(cv, foot);
      dom.batchPreviewGrid.appendChild(card);

      if (i % 6 === 5) await nextFrame();
    }

    setBusy(false);
  }

  // ==================== 导出离线 PDF ====================
  async function handleExportPdf() {
    buildSheetPlan();
    if (state.sheets.length === 0) {
      showToast("没有可导出的页面", "warn");
      return;
    }

    setBusy(true, `正在渲染高清页面并生成 PDF（0/${state.sheets.length}）...`);
    await nextFrame();

    try {
      const rendered = [];
      const total = state.sheets.length;
      for (let i = 0; i < total; i++) {
        dom.busyText.textContent = `正在渲染高清页面并生成 PDF（${i + 1}/${total}）...`;
        const sh = state.sheets[i];
        const cv = document.createElement("canvas");
        renderSheetToCanvas(cv, sh, {
          longEdgePx: 1850,
          sourceMaxSide: 2200,
          totalSheets: total,
        });
        rendered.push({
          canvas: cv,
          widthMm: sh.widthMm,
          heightMm: sh.heightMm,
        });
        if (i % 2 === 1) await nextFrame();
      }

      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}_${String(d.getHours()).padStart(2, "0")}${String(d.getMinutes()).padStart(2, "0")}`;
      const fname = `试卷批量打印_${total}页_${stamp}.pdf`;
      PdfExport.exportCanvasesToPdf(rendered, fname, 0.88);
      showToast(`已导出 ${fname}`, "success", 3200);
    } catch (err) {
      console.error(err);
      showToast("导出 PDF 失败：" + err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  // ==================== 原生打印（window.print） ====================
  async function handlePrint() {
    buildSheetPlan();
    if (state.sheets.length === 0) {
      showToast("没有可打印的页面", "warn");
      return;
    }

    const copies = Math.max(1, Math.min(99, parseInt(state.settings.copies, 10) || 1));
    const total = state.sheets.length;

    setBusy(true, `正在准备高清打印页（共 ${total} 页）...`);
    await nextFrame();

    try {
      const mount = dom.printMount;
      mount.innerHTML = "";

      // 注入动态 @page 规则，兼容横向/纵向混合页
      const oldStyle = document.getElementById("dynamicPrintPageStyle");
      if (oldStyle) oldStyle.remove();

      const paper = PAPER_MM[state.settings.paperSize] || PAPER_MM.A4;
      const styleEl = document.createElement("style");
      styleEl.id = "dynamicPrintPageStyle";
      styleEl.textContent = `
        @page { margin: 0; }
        @page print_port { size: ${paper.w}mm ${paper.h}mm; margin: 0; }
        @page print_land { size: ${paper.h}mm ${paper.w}mm; margin: 0; }
        .print-sheet.port { page: print_port; width: ${paper.w}mm; height: ${paper.h}mm; }
        .print-sheet.land { page: print_land; width: ${paper.h}mm; height: ${paper.w}mm; }
      `;
      document.head.appendChild(styleEl);

      // 渲染每一张唯一页的 DataURL
      const sheetData = [];
      for (let i = 0; i < total; i++) {
        dom.busyText.textContent = `正在生成打印图像（${i + 1}/${total}）...`;
        const sh = state.sheets[i];
        const cv = document.createElement("canvas");
        renderSheetToCanvas(cv, sh, {
          longEdgePx: 2000,
          sourceMaxSide: 2400,
          totalSheets: total,
        });
        sheetData.push({
          url: cv.toDataURL("image/jpeg", 0.9),
          orientClass: sh.orientation === "landscape" ? "land" : "port",
        });
        if (i % 2 === 1) await nextFrame();
      }

      // 按份数展开到打印容器
      for (let c = 0; c < copies; c++) {
        for (const sd of sheetData) {
          const div = document.createElement("div");
          div.className = `print-sheet ${sd.orientClass}`;
          const img = document.createElement("img");
          img.src = sd.url;
          div.appendChild(img);
          mount.appendChild(div);
        }
      }

      // 等待全部 img 解码完成再触发系统打印
      const imgs = Array.from(mount.querySelectorAll("img"));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise((res) => {
                img.onload = res;
                img.onerror = res;
              })
        )
      );

      setBusy(false);
      await nextFrame();
      window.print();
    } catch (err) {
      console.error(err);
      setBusy(false);
      showToast("准备打印失败：" + err.message, "error");
    }
  }

  // ==================== 事件绑定 ====================
  function bindEvents() {
    // 导入
    dom.btnAddFiles.addEventListener("click", () => dom.fileInput.click());
    dom.btnEmptyAdd.addEventListener("click", () => dom.fileInput.click());
    dom.btnAddFolder.addEventListener("click", () => dom.folderInput.click());
    dom.fileInput.addEventListener("change", (e) => {
      handleFilesInput(e.target.files);
      e.target.value = "";
    });
    dom.folderInput.addEventListener("change", (e) => {
      handleFilesInput(e.target.files);
      e.target.value = "";
    });

    dom.btnLoadDemo.addEventListener("click", loadDemoPapers);
    dom.btnEmptyDemo.addEventListener("click", loadDemoPapers);

    dom.btnClearAll.addEventListener("click", () => {
      if (!state.photos.length) return;
      state.photos = [];
      state.selectedPhotoId = null;
      state.currentSheetIndex = 0;
      clearPhotoCache();
      refreshAll();
      showToast("已清空照片列表", "info");
    });

    // 全页拖拽导入
    let dragCounter = 0;
    document.addEventListener("dragenter", (e) => {
      if (!e.dataTransfer?.types?.includes("Files")) return;
      e.preventDefault();
      dragCounter++;
      document.body.classList.add("drag-active");
    });
    document.addEventListener("dragover", (e) => {
      if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
    });
    document.addEventListener("dragleave", () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) document.body.classList.remove("drag-active");
    });
    document.addEventListener("drop", (e) => {
      e.preventDefault();
      dragCounter = 0;
      document.body.classList.remove("drag-active");
      if (e.dataTransfer?.files?.length) {
        handleFilesInput(e.dataTransfer.files);
      }
    });

    // 队列工具
    dom.chkSelectAll.addEventListener("change", () => {
      const checked = dom.chkSelectAll.checked;
      state.photos.forEach((p) => (p.selected = checked));
      refreshAll();
    });
    dom.btnReAutoSplit.addEventListener("click", () => {
      runAutoSplitOnPhotos(true);
      state.settings.enableSplit = true;
      dom.chkEnableSplit.checked = true;
      refreshAll();
      showToast(`已重新自动识别中缝，当前共 ${state.sheets.length} 页`, "success");
    });

    // ★ 核心：勾选「启用分割打印」立即智能自动分割（无需分割的单页自动跳过！）
    dom.chkEnableSplit.addEventListener("change", () => {
      state.settings.enableSplit = dom.chkEnableSplit.checked;
      if (state.settings.enableSplit && state.photos.length > 0) {
        runAutoSplitOnPhotos(false);
        refreshAll();
        const active = state.photos.filter((p) => p.selected);
        const skipped = active.filter((p) => getEffectiveSplit(p).mode === "none").length;
        const splitCnt = active.length - skipped;
        const msg = skipped > 0
          ? `智能识别：${splitCnt} 张已自动分割，${skipped} 张无需分割保持整页 → 共 ${state.totalSlicesBeforeFilter} 页`
          : `已自动分割：${active.length} 张 → ${state.totalSlicesBeforeFilter} 页`;
        showToast(msg, "success", 3400);
      } else {
        refreshAll();
      }
    });

    // 分割方向切换
    dom.splitModeSeg.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.splitMode = btn.dataset.value;
        state.settings.enableSplit = true;
        dom.chkEnableSplit.checked = true;
        runAutoSplitOnPhotos(true);
        refreshAll();
        const label = btn.textContent;
        showToast(`已切换为「${label}」并重新生成分割线`, "success");
      });
    });

    dom.selSplitStrategy.addEventListener("change", () => {
      state.settings.splitStrategy = dom.selSplitStrategy.value;
      if (state.settings.enableSplit) {
        runAutoSplitOnPhotos(true);
      }
      refreshAll();
    });

    dom.chkReverseSplitOrder.addEventListener("change", () => {
      state.settings.reverseSplitOrder = dom.chkReverseSplitOrder.checked;
      refreshAll();
    });

    dom.chkAutoOrientHalf.addEventListener("change", () => {
      state.settings.autoOrientHalf = dom.chkAutoOrientHalf.checked;
      refreshAll();
    });

    dom.btnOpenSplitModal.addEventListener("click", () => openSplitModal());

    // 基础设置
    dom.inpCopies.addEventListener("change", () => {
      state.settings.copies = Math.max(1, Math.min(99, parseInt(dom.inpCopies.value, 10) || 1));
      dom.inpCopies.value = String(state.settings.copies);
      renderStatusBars();
    });
    dom.chkGrayscale.addEventListener("change", () => {
      state.settings.grayscale = dom.chkGrayscale.checked;
      clearPhotoCache();
      refreshAll();
    });
    dom.chkEnhance.addEventListener("change", () => {
      state.settings.enhance = dom.chkEnhance.checked;
      clearPhotoCache();
      refreshAll();
    });
    dom.rngEnhance.addEventListener("input", () => {
      state.settings.enhanceStrength = parseInt(dom.rngEnhance.value, 10) || 48;
      dom.enhanceVal.textContent = `${state.settings.enhanceStrength}%`;
      clearPhotoCache();
      refreshAll();
    });

    // 页面范围
    document.querySelectorAll('input[name="pageRangeMode"]').forEach((el) => {
      el.addEventListener("change", () => {
        if (el.checked) {
          state.settings.pageRangeMode = el.value;
          refreshAll();
        }
      });
    });
    dom.inpPageRange.addEventListener("input", () => {
      state.settings.pageRangeText = dom.inpPageRange.value;
      refreshAll();
    });
    dom.selOddEven.addEventListener("change", () => {
      state.settings.oddEven = dom.selOddEven.value;
      refreshAll();
    });
    dom.chkReversePages.addEventListener("change", () => {
      state.settings.reversePages = dom.chkReversePages.checked;
      refreshAll();
    });

    // 打印方式
    dom.printLayoutSeg.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.layoutMode = btn.dataset.value;
        refreshAll();
      });
    });
    document.querySelectorAll('input[name="scaleMode"]').forEach((el) => {
      el.addEventListener("change", () => {
        if (el.checked) {
          state.settings.scaleMode = el.value;
          refreshAll();
        }
      });
    });
    dom.inpCustomScale.addEventListener("input", () => {
      state.settings.customScale = Math.max(25, Math.min(200, parseInt(dom.inpCustomScale.value, 10) || 100));
      refreshAll();
    });
    dom.selNupCount.addEventListener("change", () => {
      state.settings.nupCount = parseInt(dom.selNupCount.value, 10) || 2;
      refreshAll();
    });
    dom.chkNupBorder.addEventListener("change", () => {
      state.settings.nupBorder = dom.chkNupBorder.checked;
      refreshAll();
    });

    // 页面设置
    dom.selPaperSize.addEventListener("change", () => {
      state.settings.paperSize = dom.selPaperSize.value;
      refreshAll();
    });
    dom.selMargin.addEventListener("change", () => {
      state.settings.marginMm = parseInt(dom.selMargin.value, 10) || 0;
      refreshAll();
    });
    document.querySelectorAll('input[name="paperOrient"]').forEach((el) => {
      el.addEventListener("change", () => {
        if (el.checked) {
          state.settings.paperOrient = el.value;
          refreshAll();
        }
      });
    });

    // 内容设置
    dom.chkAutoCenter.addEventListener("change", () => {
      state.settings.autoCenter = dom.chkAutoCenter.checked;
      refreshAll();
    });
    dom.chkAutoRotate.addEventListener("change", () => {
      state.settings.autoRotate = dom.chkAutoRotate.checked;
      refreshAll();
    });
    dom.chkShowHeader.addEventListener("change", () => {
      state.settings.showHeader = dom.chkShowHeader.checked;
      refreshAll();
    });
    dom.chkShowPageNum.addEventListener("change", () => {
      state.settings.showPageNum = dom.chkShowPageNum.checked;
      refreshAll();
    });
    dom.chkShowCutLine.addEventListener("change", () => {
      state.settings.showCutLine = dom.chkShowCutLine.checked;
      refreshAll();
    });
    dom.inpWatermark.addEventListener("input", () => {
      state.settings.watermark = dom.inpWatermark.value;
      refreshAll();
    });

    // 预览视图切换
    dom.previewViewSeg.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.settings.previewView = btn.dataset.value;
        refreshAll();
      });
    });

    // 悬浮快捷工具条
    dom.fabWatermark.addEventListener("click", () => {
      dom.inpWatermark.focus();
      dom.inpWatermark.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    dom.fabPageNum.addEventListener("click", () => {
      state.settings.showPageNum = !state.settings.showPageNum;
      dom.chkShowPageNum.checked = state.settings.showPageNum;
      refreshAll();
    });
    dom.fabHeader.addEventListener("click", () => {
      state.settings.showHeader = !state.settings.showHeader;
      dom.chkShowHeader.checked = state.settings.showHeader;
      refreshAll();
    });
    dom.fabRotate.addEventListener("click", () => {
      if (!state.sheets.length) return;
      const photo = state.sheets[state.currentSheetIndex]?.slices[0]?.photo;
      if (photo) rotatePhoto(photo, 90);
    });
    dom.fabSplit.addEventListener("click", () => openSplitModal());

    // 主预览分页
    dom.pgFirst.addEventListener("click", () => {
      state.currentSheetIndex = 0;
      renderPreviewPanel();
    });
    dom.pgPrev.addEventListener("click", () => {
      if (state.currentSheetIndex > 0) {
        state.currentSheetIndex--;
        renderPreviewPanel();
      }
    });
    dom.pgNext.addEventListener("click", () => {
      if (state.currentSheetIndex < state.sheets.length - 1) {
        state.currentSheetIndex++;
        renderPreviewPanel();
      }
    });
    dom.pgLast.addEventListener("click", () => {
      state.currentSheetIndex = Math.max(0, state.sheets.length - 1);
      renderPreviewPanel();
    });
    dom.pgInput.addEventListener("change", () => {
      const n = parseInt(dom.pgInput.value, 10);
      if (!Number.isNaN(n) && state.sheets.length > 0) {
        state.currentSheetIndex = Math.max(0, Math.min(state.sheets.length - 1, n - 1));
        renderPreviewPanel();
      }
    });

    // 底部操作按钮
    dom.btnBatchPreview.addEventListener("click", openBatchPreviewModal);
    dom.btnExportPdf.addEventListener("click", handleExportPdf);
    dom.btnPrint.addEventListener("click", handlePrint);
    dom.btnReset.addEventListener("click", () => {
      state.settings = createDefaultSettings();
      dom.inpCopies.value = "1";
      dom.chkGrayscale.checked = false;
      dom.chkEnhance.checked = true;
      dom.rngEnhance.value = "48";
      dom.inpPageRange.value = "";
      dom.selOddEven.value = "all";
      dom.chkReversePages.checked = false;
      dom.inpCustomScale.value = "100";
      dom.selNupCount.value = "2";
      dom.chkNupBorder.checked = true;
      dom.selPaperSize.value = "A4";
      dom.selMargin.value = "5";
      dom.chkAutoCenter.checked = true;
      dom.chkAutoRotate.checked = true;
      dom.chkShowHeader.checked = false;
      dom.chkShowPageNum.checked = false;
      dom.chkShowCutLine.checked = false;
      dom.inpWatermark.value = "";
      document.querySelector('input[name="pageRangeMode"][value="all"]').checked = true;
      document.querySelector('input[name="scaleMode"][value="fit"]').checked = true;
      document.querySelector('input[name="paperOrient"][value="auto"]').checked = true;
      clearPhotoCache();
      state.photos.forEach((p) => (p.manualSplit = false));
      refreshAll();
      showToast("已重置打印设置", "info");
    });

    // ==================== 图2 分割弹窗事件 ====================
    dom.splitModalClose.addEventListener("click", closeSplitModal);
    dom.btnCancelSplit.addEventListener("click", closeSplitModal);
    dom.btnApplySplit.addEventListener("click", applySplitModal);

    [dom.btnModalHoriz, dom.btnModalVert, dom.btnModalNone].forEach((btn) => {
      btn.addEventListener("click", () => {
        const { photo, draft } = getCurrentSplitDraft();
        const mode = btn.dataset.mode;
        draft.splitMode = mode;
        draft.manual = true;
        if (mode !== "none") {
          const auto = ImageEngine.analyzeAutoSplit(photo.img, draft.rotation, mode);
          draft.autoResult = auto;
          draft.lines = [auto.ratio];
          state.splitModal.selectedLineIdx = 0;
        }
        renderSplitModal();
      });
    });

    dom.btnModalAutoDetect.addEventListener("click", () => {
      const { photo, draft } = getCurrentSplitDraft();
      if (draft.splitMode === "none") return;
      const auto = ImageEngine.analyzeAutoSplit(photo.img, draft.rotation, draft.splitMode);
      draft.autoResult = auto;
      draft.lines = [auto.ratio];
      draft.manual = true;
      state.splitModal.selectedLineIdx = 0;
      renderSplitModal();
      showToast(`已定位到最佳空白中缝：${(auto.ratio * 100).toFixed(1)}%`, "success", 1800);
    });

    dom.btnModalCenter.addEventListener("click", () => {
      const { draft } = getCurrentSplitDraft();
      if (draft.splitMode === "none") return;
      draft.lines = [0.5];
      draft.manual = true;
      state.splitModal.selectedLineIdx = 0;
      renderSplitModal();
    });

    dom.btnModalAddLine.addEventListener("click", () => {
      const { draft } = getCurrentSplitDraft();
      if (draft.splitMode === "none" || draft.lines.length >= 5) return;
      const nextCount = draft.lines.length + 1;
      const evenLines = [];
      for (let i = 1; i <= nextCount; i++) {
        evenLines.push(Number((i / (nextCount + 1)).toFixed(4)));
      }
      draft.lines = evenLines;
      draft.manual = true;
      state.splitModal.selectedLineIdx = evenLines.length - 1;
      renderSplitModal();
    });

    dom.btnModalRotate.addEventListener("click", () => {
      const { photo, draft } = getCurrentSplitDraft();
      draft.rotation = ((draft.rotation + 90) % 360 + 360) % 360;
      if (draft.splitMode !== "none") {
        const auto = ImageEngine.analyzeAutoSplit(photo.img, draft.rotation, draft.splitMode);
        draft.autoResult = auto;
        draft.lines = [auto.ratio];
      }
      renderSplitModal();
    });

    dom.smFirst.addEventListener("click", () => {
      state.splitModal.photoIndex = 0;
      renderSplitModal();
    });
    dom.smPrev.addEventListener("click", () => {
      if (state.splitModal.photoIndex > 0) {
        state.splitModal.photoIndex--;
        renderSplitModal();
      }
    });
    dom.smNext.addEventListener("click", () => {
      if (state.splitModal.photoIndex < state.photos.length - 1) {
        state.splitModal.photoIndex++;
        renderSplitModal();
      }
    });
    dom.smLast.addEventListener("click", () => {
      state.splitModal.photoIndex = state.photos.length - 1;
      renderSplitModal();
    });

    dom.selSplitApplyScope.addEventListener("change", () => {
      dom.inpSplitApplyRange.disabled = dom.selSplitApplyScope.value !== "custom";
    });

    // 键盘微调分割线 & ESC 关闭弹窗
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (state.splitModal.open) closeSplitModal();
        if (!dom.batchPreviewModal.hidden) dom.batchPreviewModal.hidden = true;
        return;
      }
      if (!state.splitModal.open) return;
      if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;

      const { draft } = getCurrentSplitDraft();
      if (!draft || draft.splitMode === "none") return;

      const step = e.shiftKey ? 0.02 : 0.005;
      const isH = draft.splitMode === "horizontal";
      const idx = state.splitModal.selectedLineIdx;

      if (isH && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        draft.lines[idx] = Math.max(0.06, Math.min(0.94, Number((draft.lines[idx] + (e.key === "ArrowDown" ? step : -step)).toFixed(4))));
        draft.manual = true;
        renderSplitModal();
      } else if (!isH && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        draft.lines[idx] = Math.max(0.06, Math.min(0.94, Number((draft.lines[idx] + (e.key === "ArrowRight" ? step : -step)).toFixed(4))));
        draft.manual = true;
        renderSplitModal();
      }
    });

    // ==================== 批量打印预览弹窗事件 ====================
    dom.batchModalClose.addEventListener("click", () => (dom.batchPreviewModal.hidden = true));
    dom.btnBatchClose.addEventListener("click", () => (dom.batchPreviewModal.hidden = true));
    dom.rngBatchZoom.addEventListener("input", () => {
      dom.batchPreviewGrid.style.setProperty("--batch-card-w", `${dom.rngBatchZoom.value}px`);
    });
    dom.btnBatchExportPdf.addEventListener("click", handleExportPdf);
    dom.btnBatchPrint.addEventListener("click", () => {
      dom.batchPreviewModal.hidden = true;
      handlePrint();
    });

    // 窗口缩放重新适配单页预览与分割弹窗
    window.addEventListener("resize", () => {
      if (state.splitModal.open) {
        renderSplitModal();
      } else if (state.sheets.length > 0 && state.settings.previewView === "single") {
        renderPreviewPanel();
      }
    });

    // 手机端三步 Tab 切换
    if (dom.mobileTabs) {
      dom.mobileTabs.querySelectorAll(".mobile-tab").forEach((btn) => {
        btn.addEventListener("click", () => setMobileTab(btn.dataset.tab));
      });
    }
  }

  // ==================== 启动 ====================
  bindEvents();
  setMobileTab("queue", true);
  refreshAll();
})();
