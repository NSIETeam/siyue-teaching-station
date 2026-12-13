/* ============ 纸张规格（预览与 PDF / Word 导出共用的唯一真源） ============
   所有讲义页面都按这里的尺寸走：默认 A4，每一讲新起一页；老师可随时切换纸张。
   - mm：毫米，CSS 预览按宽高比显示
   - pt：pdf-lib 用的点（1mm = 72/25.4 pt）
   - twip：Word OOXML 用的二十分之一磅（1mm = 1440/25.4 twip）
   经典脚本挂 window.PaperSpecs；导出模块（ES module）从 globalThis.PaperSpecs 读，
   单独加载时回退 A4，保证任何入口都能出图。
*/
(function () {
  var PT = 72 / 25.4, TWIP = 1440 / 25.4;
  var RAW = {
    A4:     { label: 'A4 · 210×297mm',     w: 210, h: 297 },
    A5:     { label: 'A5 · 148×210mm',     w: 148, h: 210 },
    B5:     { label: 'B5 · 176×250mm',     w: 176, h: 250 },
    D16:    { label: '16开 · 184×260mm',   w: 184, h: 260 },
    Letter: { label: 'Letter · 216×279mm', w: 216, h: 279 }
  };
  var out = {};
  Object.keys(RAW).forEach(function (k) {
    var r = RAW[k];
    out[k] = {
      key: k, label: r.label, wMm: r.w, hMm: r.h,
      pt: [+(r.w * PT).toFixed(2), +(r.h * PT).toFixed(2)],
      twip: [Math.round(r.w * TWIP), Math.round(r.h * TWIP)],
      ratio: r.w + ' / ' + r.h
    };
  });
  out.defaultKey = 'A4';
  out.keys = Object.keys(RAW);
  out.get = function (k) { return out[k] || out.A4; };
  window.PaperSpecs = out;
})();
