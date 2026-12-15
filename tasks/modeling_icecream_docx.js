/**
 * tasks/modeling_icecream_docx.js
 * Builds a complete, genuine Microsoft Word (.docx) file of 《學習材料》
 * (《雪糕的數學模型——函數與熱傳導的關係》) 100% client-side from this GitHub repository,
 * including the exact text, data table, formulas, and both embedded scatter-plot PNG charts.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ModelingIcecreamDocx = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const CRC_TABLE = (function () {
    const tbl = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      tbl[i] = c >>> 0;
    }
    return tbl;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZipStore(entries) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    entries.forEach(function (entry) {
      const nameBytes = enc.encode(entry.name);
      const dataBytes = typeof entry.content === 'string' ? enc.encode(entry.content) : entry.content;
      const crc = crc32(dataBytes);

      const lh = new ArrayBuffer(30 + nameBytes.length);
      const lhv = new DataView(lh);
      lhv.setUint32(0, 0x04034b50, true);
      lhv.setUint16(4, 20, true);
      lhv.setUint16(6, 0x0800, true);
      lhv.setUint16(8, 0, true);
      lhv.setUint16(10, 0, true);
      lhv.setUint16(12, 0, true);
      lhv.setUint32(14, crc, true);
      lhv.setUint32(18, dataBytes.length, true);
      lhv.setUint32(22, dataBytes.length, true);
      lhv.setUint16(26, nameBytes.length, true);
      lhv.setUint16(28, 0, true);
      new Uint8Array(lh, 30).set(nameBytes);

      const ch = new ArrayBuffer(46 + nameBytes.length);
      const chv = new DataView(ch);
      chv.setUint32(0, 0x02014b50, true);
      chv.setUint16(4, 20, true);
      chv.setUint16(6, 20, true);
      chv.setUint16(8, 0x0800, true);
      chv.setUint16(10, 0, true);
      chv.setUint16(12, 0, true);
      chv.setUint16(14, 0, true);
      chv.setUint32(16, crc, true);
      chv.setUint32(20, dataBytes.length, true);
      chv.setUint32(24, dataBytes.length, true);
      chv.setUint16(28, nameBytes.length, true);
      chv.setUint16(30, 0, true);
      chv.setUint16(32, 0, true);
      chv.setUint16(34, 0, true);
      chv.setUint16(36, 0, true);
      chv.setUint32(38, 0, true);
      chv.setUint32(42, offset, true);
      new Uint8Array(ch, 46).set(nameBytes);

      localParts.push(new Uint8Array(lh), dataBytes);
      centralParts.push(new Uint8Array(ch));
      offset += 30 + nameBytes.length + dataBytes.length;
    });

    const cdSize = centralParts.reduce(function (s, p) { return s + p.length; }, 0);
    const eocd = new ArrayBuffer(22);
    const ev = new DataView(eocd);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    return new Blob([].concat(localParts, centralParts, [new Uint8Array(eocd)]), {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    });
  }

  function dataUrlToBytes(dataUrl) {
    const base64 = String(dataUrl).split(',')[1] || '';
    const bin = atob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function renderScatterPng(opts) {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = opts.width || 420;
    canvas.height = opts.height || 520;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const padL = 44, padR = 16, padT = 18, padB = 30;
    const plotW = canvas.width - padL - padR;
    const plotH = canvas.height - padT - padB;
    const xMin = opts.xMin, xMax = opts.xMax, yMin = opts.yMin, yMax = opts.yMax;
    const sx = function (x) { return padL + ((x - xMin) / (xMax - xMin)) * plotW; };
    const sy = function (y) { return padT + ((yMax - y) / (yMax - yMin)) * plotH; };

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 1;
    for (let x = Math.ceil(xMin / opts.xStep) * opts.xStep; x <= xMax; x += opts.xStep) {
      const px = sx(x);
      ctx.beginPath(); ctx.moveTo(px, padT); ctx.lineTo(px, padT + plotH); ctx.stroke();
    }
    for (let y = Math.ceil(yMin / opts.yStep) * opts.yStep; y <= yMax; y += opts.yStep) {
      const py = sy(y);
      ctx.beginPath(); ctx.moveTo(padL, py); ctx.lineTo(padL + plotW, py); ctx.stroke();
    }

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.5;
    if (xMin <= 0 && xMax >= 0) {
      const x0 = sx(0);
      ctx.beginPath(); ctx.moveTo(x0, padT); ctx.lineTo(x0, padT + plotH); ctx.stroke();
    }
    if (yMin <= 0 && yMax >= 0) {
      const y0 = sy(0);
      ctx.beginPath(); ctx.moveTo(padL, y0); ctx.lineTo(padL + plotW, y0); ctx.stroke();
    }

    ctx.fillStyle = '#475569';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    for (let x = Math.ceil(xMin / opts.xStep) * opts.xStep; x <= xMax; x += opts.xStep) {
      if (x === 0) continue;
      ctx.fillText(String(x), sx(x), sy(0) + 14);
    }
    ctx.textAlign = 'right';
    for (let y = Math.ceil(yMin / opts.yStep) * opts.yStep; y <= yMax; y += opts.yStep) {
      if (y === 0) continue;
      ctx.fillText(String(y), sx(0) - 6, sy(y) + 4);
    }

    if (opts.line) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx(opts.line[0][0]), sy(opts.line[0][1]));
      ctx.lineTo(sx(opts.line[1][0]), sy(opts.line[1][1]));
      ctx.stroke();
    }

    opts.points.forEach(function (pt) {
      const px = sx(pt.x), py = sy(pt.y);
      ctx.fillStyle = '#1d4ed8';
      ctx.beginPath();
      ctx.arc(px, py, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#1d4ed8';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(pt.label, px + 6, py - 4);
    });

    return dataUrlToBytes(canvas.toDataURL('image/png'));
  }

  function xmlEsc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function wPara(text, bold, sizeHalfPt, align) {
    const pPr = align ? '<w:pPr><w:jc w:val="' + align + '"/></w:pPr>' : '';
    const rPr = (bold ? '<w:b/>' : '') + (sizeHalfPt ? '<w:sz w:val="' + sizeHalfPt + '"/><w:szCs w:val="' + sizeHalfPt + '"/>' : '');
    return '<w:p>' + pPr + '<w:r>' + (rPr ? '<w:rPr>' + rPr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xmlEsc(text) + '</w:t></w:r></w:p>';
  }

  function wTable(rows) {
    const trXml = rows.map(function (r) {
      return '<w:tr>' + r.map(function (cell) {
        return '<w:tc><w:tcPr><w:tcBorders><w:top w:val="single" w:sz="4" w:color="333333"/><w:left w:val="single" w:sz="4" w:color="333333"/><w:bottom w:val="single" w:sz="4" w:color="333333"/><w:right w:val="single" w:sz="4" w:color="333333"/></w:tcBorders></w:tcPr><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">' + xmlEsc(cell) + '</w:t></w:r></w:p></w:tc>';
      }).join('') + '</w:tr>';
    }).join('');
    return '<w:tbl><w:tblPr><w:tblW w:w="8500" w:type="dxa"/></w:tblPr>' + trXml + '</w:tbl>';
  }

  function wImage(rId, docPrId, name, cxEmu, cyEmu) {
    return '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>' +
      '<wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0">' +
      '<wp:extent cx="' + cxEmu + '" cy="' + cyEmu + '"/>' +
      '<wp:docPr id="' + docPrId + '" name="' + name + '"/>' +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
      '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:nvPicPr><pic:cNvPr id="' + docPrId + '" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="' + rId + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cxEmu + '" cy="' + cyEmu + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>' +
      '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  }

  function createDocxBlob() {
    const img1 = renderScatterPng({
      width: 360, height: 460, xMin: -2, xMax: 16, yMin: -6, yMax: 30, xStep: 2, yStep: 2,
      points: [
        { x: 0, y: -5, label: 'A' }, { x: 1, y: -2, label: 'B' }, { x: 2, y: 1, label: 'C' },
        { x: 3, y: 4, label: 'D' }, { x: 4, y: 7, label: 'E' }, { x: 5, y: 10, label: 'F' },
        { x: 6, y: 13, label: 'G' }, { x: 7, y: 16, label: 'H' }, { x: 8, y: 19, label: 'I' },
        { x: 9, y: 22, label: 'J' }, { x: 10, y: 25, label: 'K' }
      ]
    });

    const img2 = renderScatterPng({
      width: 340, height: 420, xMin: -10, xMax: 32, yMin: -30, yMax: 45, xStep: 10, yStep: 10,
      line: [[-6, -30], [31.5, 45]],
      points: [
        { x: 0, y: -18, label: 'L' }, { x: 4, y: -10, label: 'N' },
        { x: 8, y: -2, label: 'O' }, { x: 12, y: 6, label: 'P' }, { x: 21.5, y: 25, label: 'M' }
      ]
    });

    const bodyParts = [
      wPara('雪糕的數學模型——函數與熱傳導的關係', true, 32, 'center'),
      wPara('目錄：', true, 24),
      wPara('1 問題背景：雪糕的融化'),
      wPara('1.1 對融化的思考：融化何時發生及發生融化的條件'),
      wPara('2 模型架設：要在多少時間之內吃完雪糕？'),
      wPara('2.1 情景構想：以兩個模擬情景引出數學模型的線索'),
      wPara('2.2 求解：以引出來的線索推出數學模型的全貌'),
      wPara('2.3 檢驗：驗證推導結果是否與模擬情景相符合'),
      wPara('2.4 結論：總結該模型的結構及可用性'),
      wPara('3 研究討論：補充研究過程中所遺留的問題'),
      wPara('3.1 優劣：列舉該模型的優缺點'),
      wPara('3.2 改進：思考有待改進的空間'),
      wPara('4 結論：歸納研究成果'),
      wPara('4.1 模型及其影響因素'),
      wPara('4.2 可行性及泛用性'),
      wPara('1. 問題背景：雪糕的融化', true, 28, 'center'),
      wPara('我們嘴饞的時候可能附近會有一間小賣部，這個時候我們會買雪糕吃，在不知不覺間喜歡上這個零食。雖然雪糕是好吃，但卻有一個非常令人討厭的特點，那就是融化！因為雪糕融化之後會變成液體，很容易把手弄髒，所以每個人都想快點把雪糕吃完，不過一個問題也隨之而來：要在多少時間之內就搶在雪糕融化之前吃完它？'),
      wPara('這就不得不說雪糕在什麽情況下會融化了。'),
      wPara('1.1 對融化的思考', true, 24, 'center'),
      wPara('雪糕在-18℃以下的環境是不會融化的，所以若雪糕所處環境的溫度大於-18℃，那麼雪糕的溫度會緩慢上升並融化，直到雪糕溫度與外界溫度一致或環境溫度低於-18℃'),
      wPara('那麼我們在雪糕融化之前有多少時間吃完它呢？'),
      wPara('2 模型架設', true, 28, 'center'),
      wPara('2.1 情景構想', true, 24, 'center'),
      wPara('情景 1：你去 McDonald 幫你的同學買了一個甜筒，甜筒的溫度是-5℃，戶外的溫度是 25℃。你的同學接了一個電話，沒有馬上吃甜筒，你想知道甜筒最多能堅持多少分鐘不融化？'),
      wPara('情景 2：你家的冰箱里放了一盒長方體形狀的雪糕，長 20cm，寬 10cm，高 5cm，雪糕的溫度是-18℃，冰箱斷電時會以每小時上升 2℃的速度升溫。有一天，冰箱突然斷電了，你想知道這些雪糕最多能堅持多少分鐘不融化？'),
      wPara('從這兩個情景可知，影響雪糕融化時間的因素主要是雪糕與外界的溫差。'),
      wPara('2.2 模型求解', true, 24, 'center'),
      wPara('我們可以利用計量工具如溫度計來收集隨時間變化的數據，如：'),
      wTable([
        ['時間/min', '0', '2', '4', '6', '8', '10'],
        ['溫度/℃', '-5', '1', '7', '13', '19', '25']
      ]),
      wPara('然後繪製散點圖：'),
      img1 ? wImage('rId1', 1, 'scatter1.png', 2800000, 3580000) : wPara('［附圖 1：散點圖 A(0,-5) 至 K(10,25)］'),
      wPara('根據該圖的分佈狀況，可選擇 y = kx - 5 (k ∈ R, x ∈ R) 近似地建立對應模型'),
      wPara('當 x = 0 時，y = -5；當 x = 2 時，y = 1。所以 k = 3，得 y = 3x - 5（x ∈ R）'),
      wPara('對於情景 2 同理，已知外界溫度為 25 度（室溫），熱流量公式為：'),
      wPara('熱流量 = (溫差 × 導熱係數 (4.8×10⁻⁴) × 面積) / 厚度'),
      wPara('代入已知條件得：熱流量 = (316.15（開爾文）× 4.8×10⁻⁴ × 200) / 5 ≈ 6'),
      wPara('已知從-18℃到 25℃耗時 21.5 小時，可作下圖：'),
      img2 ? wImage('rId2', 2, 'scatter2.png', 2650000, 3270000) : wPara('［附圖 2：直線函數圖像 L(0,-18), N(4,-10), O(8,-2), P(12,6), M(21.5,25)］'),
      wPara('得函數 y = kx - 18（k ∈ R，x ∈ R）。當 x = 0 時，y = -18；當 x = 4 時，y = -10。所以 k = 2，得 y = 2x - 18（x ∈ R）'),
      wPara('2.3 函數檢驗', true, 24, 'center'),
      wPara('情景 1：將 y = 25 代入 y = 3x - 5（x ∈ R），得 3x - 5 = 25，x = 10。驗證結果與測量相等，得知雪糕可堅持 10 分鐘。'),
      wPara('情景 2：將 y = 25 代入 y = 2x - 18（x ∈ R），得 2x - 18 = 25，x = 21.5。驗證結果與測量相等，得知雪糕可堅持 21.5 小時，即 1290 分鐘。'),
      wPara('2.4 結論', true, 24, 'center'),
      wPara('由前兩個情景可知對應的數學模型為 y = kx + b，即一次函數。其中，b 為初始溫度，k 值可由設 x 值求得'),
      wPara('3 研究討論', true, 28, 'center'),
      wPara('3.1 模型優劣', true, 24, 'center'),
      wPara('優點：能很好解釋勻變溫相關的問題、使用門檻低'),
      wPara('缺點：對其他可能影響溫度變化的因素的探究未深入'),
      wPara('3.2 模型改進', true, 24, 'center'),
      wPara('該模型可以從面積、厚度和導熱係數方面改進，但涉及較為高等的數學和物理知識。'),
      wPara('4 結論', true, 28, 'center'),
      wPara('4.1 模型及影響因素', true, 24, 'center'),
      wPara('對勻變溫問題，可用一次函數解決。主要影響因素為初始溫度與結束溫度，其他因素包括面積、厚度、導熱係數等。'),
      wPara('4.2 可行性及泛用性', true, 24, 'center'),
      wPara('該模型在處理勻變溫問題的能力較強，可用在簡單預測溫度變化，如預測某溫度的水會在多久後沸騰。')
    ];

    const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '</Types>';

    const rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';

    const docRelItems = [];
    if (img1) docRelItems.push('<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>');
    if (img2) docRelItems.push('<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.png"/>');
    const docRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + docRelItems.join('') + '</Relationships>';

    const docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      bodyParts.join('') +
      '<w:sectPr/></w:body></w:document>';

    const entries = [
      { name: '[Content_Types].xml', content: contentTypes },
      { name: '_rels/.rels', content: rootRels },
      { name: 'word/_rels/document.xml.rels', content: docRels },
      { name: 'word/document.xml', content: docXml }
    ];
    if (img1) entries.push({ name: 'word/media/image1.png', content: img1 });
    if (img2) entries.push({ name: 'word/media/image2.png', content: img2 });

    return buildZipStore(entries);
  }

  async function downloadDocx(options) {
    const opts = options || {};
    const fileName = opts.fileName || '學習材料.docx';
    const probePath = opts.probePath || './學習材料.docx';
    try {
      const probe = await fetch(probePath, { method: 'HEAD', cache: 'no-store' });
      if (probe.ok) {
        const a = document.createElement('a');
        a.href = probePath;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return { source: 'repo_binary', fileName: fileName };
      }
    } catch (_) {}

    const blob = createDocxBlob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    return { source: 'repo_builder', fileName: fileName };
  }

  return {
    createDocxBlob: createDocxBlob,
    downloadDocx: downloadDocx
  };
});
