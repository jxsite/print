/**
 * 零依赖离线多页 PDF 导出器（基于 JPEG XObject 内嵌）
 * 可直接将排版好的每张打印纸 Canvas 打包为标准 PDF 文件下载
 */
(function (global) {
  "use strict";

  const MM_TO_PT = 72 / 25.4;

  function dataUrlToBytes(dataUrl) {
    const base64 = dataUrl.split(",")[1];
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function strToBytes(str) {
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) {
      arr[i] = str.charCodeAt(i) & 0xff;
    }
    return arr;
  }

  /**
   * @param {Array<{canvas: HTMLCanvasElement, widthMm: number, heightMm: number}>} pages
   * @param {string} filename
   * @param {number} jpegQuality
   */
  function exportCanvasesToPdf(pages, filename = "试卷批量打印.pdf", jpegQuality = 0.88) {
    if (!pages || pages.length === 0) {
      throw new Error("没有可导出的页面");
    }

    const chunks = [];
    const offsets = [0]; // obj 0 unused
    let pos = 0;

    function pushBytes(bytes) {
      chunks.push(bytes);
      pos += bytes.length;
    }

    function pushStr(str) {
      pushBytes(strToBytes(str));
    }

    function beginObj(id) {
      offsets[id] = pos;
      pushStr(`${id} 0 obj\n`);
    }

    function endObj() {
      pushStr("\nendobj\n");
    }

    // Header
    pushStr("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

    const catalogId = 1;
    const pagesId = 2;
    const pageObjIds = [];

    // 预分配每页 3 个对象：Image XObject, Content Stream, Page
    let nextId = 3;
    const prepared = pages.map((p) => {
      const imgId = nextId++;
      const contentId = nextId++;
      const pageId = nextId++;
      pageObjIds.push(pageId);

      const dataUrl = p.canvas.toDataURL("image/jpeg", jpegQuality);
      const jpegBytes = dataUrlToBytes(dataUrl);
      return {
        imgId,
        contentId,
        pageId,
        imgW: p.canvas.width,
        imgH: p.canvas.height,
        ptW: Number((p.widthMm * MM_TO_PT).toFixed(2)),
        ptH: Number((p.heightMm * MM_TO_PT).toFixed(2)),
        jpegBytes,
      };
    });

    // 1: Catalog
    beginObj(catalogId);
    pushStr(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
    endObj();

    // 2: Pages
    beginObj(pagesId);
    pushStr(`<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>`);
    endObj();

    // Each page objects
    for (const p of prepared) {
      // Image XObject
      beginObj(p.imgId);
      pushStr(
        `<< /Type /XObject /Subtype /Image /Width ${p.imgW} /Height ${p.imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
      );
      pushBytes(p.jpegBytes);
      pushStr("\nendstream");
      endObj();

      // Content Stream
      const streamStr = `q\n${p.ptW} 0 0 ${p.ptH} 0 0 cm\n/Im0 Do\nQ`;
      const streamBytes = strToBytes(streamStr);
      beginObj(p.contentId);
      pushStr(`<< /Length ${streamBytes.length} >>\nstream\n`);
      pushBytes(streamBytes);
      pushStr("\nendstream");
      endObj();

      // Page
      beginObj(p.pageId);
      pushStr(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${p.ptW} ${p.ptH}] /Resources << /XObject << /Im0 ${p.imgId} 0 R >> >> /Contents ${p.contentId} 0 R >>`
      );
      endObj();
    }

    // XRef table
    const totalObjs = nextId;
    const xrefPos = pos;
    pushStr(`xref\n0 ${totalObjs}\n`);
    pushStr("0000000000 65535 f \n");
    for (let i = 1; i < totalObjs; i++) {
      const off = String(offsets[i] || 0).padStart(10, "0");
      pushStr(`${off} 00000 n \n`);
    }

    pushStr(
      `trailer\n<< /Size ${totalObjs} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
    );

    const blob = new Blob(chunks, { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  global.PdfExport = {
    exportCanvasesToPdf,
  };
})(window);
