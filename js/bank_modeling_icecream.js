/**
 * js/bank_modeling_icecream.js
 * 高階數學建模班待測任務題庫：
 * 《雪糕的數學模型——函數與熱傳導的關係》原稿下載 → AI 濃度檢查 → 去 AI 化修訂 → 模型優化 → 內置方法上傳 Google Drive
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BANK_MODELING_ICECREAM = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  return [
    {
      id: 'MOD_IC_01',
      type: 'single_choice',
      topic: 'AI 濃度檢測與文體診斷',
      category: 'AI濃度檢查',
      difficulty: 2,
      stem: '【步驟 1–2：下載並檢視《學習材料》原稿】閱讀原稿第 3、4 節（「能很好解釋勻變溫相關的問題、使用門檻低」、「可用在簡單預測溫度變化，如預測某溫度的水會在多久後沸騰」），下列哪項最準確描述了此處的寫作與 AI 濃度問題？',
      options: [
        { key: 'A', text: '屬於典型的 AI 模板化總結與過度泛化，缺乏具體數據支撐，且水沸騰涉及劇烈相變與對流，不能直接套用線性勻變溫模型' },
        { key: 'B', text: '語言過於口語化，完全沒有任何模板化或 AI 輔助痕跡' },
        { key: 'C', text: '數學推導過於嚴謹，超出中學範圍，無需修訂' },
        { key: 'D', text: '引用了過多大學熱力學文獻導致篇幅冗長' }
      ],
      answer: 'A',
      hints: [
        '提示 1：對比文章開頭（「嘴饞」「McDonald 甜筒」）與結尾第 3、4 節的語氣落差。',
        '提示 2：檢查「水沸騰」是否屬於勻變溫線性問題，以及優缺點是否空洞無數據。'
      ],
      explanation: '原稿前半段具真實學生口吻，但後半段優缺點與泛用性呈現明顯的 AI 套話與空泛歸納，且將水沸騰（涉及強對流與汽化潛熱）錯誤類比為勻變溫一次函數問題。'
    },
    {
      id: 'MOD_IC_02',
      type: 'single_choice',
      topic: '物理量單位與公式幻覺排雷',
      category: 'AI濃度檢查',
      difficulty: 2,
      stem: '原稿情景 2 計算冰箱斷電後雪糕（-18℃）與室溫（25℃）的溫差時，寫作「溫差 = 316.15（開爾文）」。這個致命錯誤的根本原因是什麼？',
      options: [
        { key: 'A', text: '室溫應為 20℃ 而非 25℃' },
        { key: 'B', text: '混淆了「絕對溫度」與「溫差」：攝氏與開爾文的刻度間距相同，溫差 ΔT = 25 - (-18) = 43 K，不應再加上 273.15' },
        { key: 'C', text: '應將 43 乘以 273.15 而非相加' },
        { key: 'D', text: '開爾文溫標僅適用於液體，不適用於固體雪糕' }
      ],
      answer: 'B',
      hints: [
        '提示 1：分別把 25℃ 和 -18℃ 換算為開爾文，再相減看看 273.15 會怎樣。',
        '提示 2：(25 + 273.15) - (-18 + 273.15) = 43 K。'
      ],
      explanation: 'ΔT(K) = (25 + 273.15) - (-18 + 273.15) = 43 K。將溫差直接加上 273.15 是 AI 拼湊或盲套單位換算時的典型硬傷，會令熱流量被高估超過 7 倍。'
    },
    {
      id: 'MOD_IC_03',
      type: 'single_choice',
      topic: '熱傳導定律與模型一致性',
      category: '模型修訂與優化',
      difficulty: 2,
      stem: '原稿情景 2 寫出「熱流量 = (316.15 × 4.8×10⁻⁴ × 200) / 5 ≈ 6」，但後面求解卻直接用題幹給出的「每小時升溫 2℃」寫出 y = 2x - 18。這暴露了哪兩個核心建模缺陷？',
      options: [
        { key: 'A', text: '導熱係數不該用科學記數法，且應改用三維坐標' },
        { key: 'B', text: '面積（cm²）、厚度（cm）與導熱係數未統一國際單位且缺量綱標註，且該熱流量公式淪為「裝飾性公式」，與後續時間求解完全脫節' },
        { key: 'C', text: '計算精度太高，應該取整到十位數' },
        { key: 'D', text: '長方體雪糕不具備傳熱面積，無法計算熱流量' }
      ],
      answer: 'B',
      hints: [
        '提示 1：檢查代入的 200（cm²）、5（cm）與導熱係數是否統一單位並標註結果單位。',
        '提示 2：檢查算出「熱流量 ≈ 6」之後，後續方程有沒有真正用到這個數值。'
      ],
      explanation: '原稿雖寫出傅立葉熱傳導分式，但既把溫差錯算成 316.15 K、未統一 cm 與 m 單位及標註功率單位（W），也未將熱流量連結到顯熱與融化潛熱時間 t = (cmΔT + mL) / Φ，使物理公式淪為與數學求解無關的裝飾。'
    },
    {
      id: 'MOD_IC_04',
      type: 'single_choice',
      topic: '定義域約束與現實意義檢驗',
      category: '模型修訂與優化',
      difficulty: 2,
      stem: '原稿情景 1 建立一次函數 y = 3x - 5 (x ∈ R)，並代入 y = 25 得出「甜筒最多可堅持 10 分鐘不融化」。下列哪項修訂最符合數學嚴謹性與物理現實？',
      options: [
        { key: 'A', text: '保持 x ∈ R，但把斜率 k 改為 5' },
        { key: 'B', text: '限定合理定義域（如 0 ≤ x ≤ 10），並改以雪糕開始明顯軟化流淌的臨界溫度（約 -2℃ 至 0℃）計算可食用時間，而非等到與室溫 25℃ 相等' },
        { key: 'C', text: '只需把橫軸單位由分鐘改為秒即可解決所有問題' },
        { key: 'D', text: '由於散點圖共線，時間 x 可以取負數或無限大' }
      ],
      answer: 'B',
      hints: [
        '提示 1：若 x ∈ R，代入 x = 100 分鐘會算出什麼溫度？合乎常識嗎？',
        '提示 2：雪糕在 0℃ 左右還是 25℃ 時才開始融化滴水？'
      ],
      explanation: '若不限制定義域，模型會在 x > 10 後預測雪糕溫度超過室溫甚至沸騰；同時雪糕約在 -2℃ 至 0℃ 便明顯軟化流淌，升至 25℃ 時早已完全液化。'
    },
    {
      id: 'MOD_IC_05',
      type: 'single_choice',
      topic: '模型進階升級（牛頓升溫定律）',
      category: '模型修訂與優化',
      difficulty: 3,
      stem: '真實戶外環境中，雪糕與室溫溫差越大升溫越快，越接近室溫升溫越慢。若要將原稿的一次函數升級為更貼近現實的模型，應優先選用哪個函數？',
      options: [
        { key: 'A', text: '一次函數 T(t) = kt + b' },
        { key: 'B', text: '開口向上的二次函數 T(t) = at² + bt + c (a > 0)' },
        { key: 'C', text: '牛頓升溫指數模型 T(t) = T_env - (T_env - T_0)·e^(-kt) (t ≥ 0)' },
        { key: 'D', text: '週期正弦函數 T(t) = A·sin(ωt) + b' }
      ],
      answer: 'C',
      hints: [
        '提示 1：溫差越大、升溫速率 dT/dt 越大，即 dT/dt = k(T_env - T)。',
        '提示 2：當 t → ∞ 時，溫度應該漸近趨於環境溫度 T_env。'
      ],
      explanation: '牛頓冷卻／升溫定律 dT/dt = k(T_env - T) 的解為 T(t) = T_env - (T_env - T_0)e^(-kt)，既體現初期升溫快、後期趨緩，又保證 t → ∞ 時自然漸近室溫 T_env。'
    },
    {
      id: 'MOD_IC_06',
      type: 'upload_solution',
      topic: '全流程實戰：下載原稿 → 去 AI 化修訂 → 論文優化 → 上傳 Drive',
      category: '綜合實作與提交',
      difficulty: 3,
      stem: '【最終提交任務】請先從本 GitHub 倉庫下載完整待測原稿《學習材料.docx》（含內文、表格、公式與兩張散點圖），自行檢查其 AI 濃度並消除 AI 模板與公式硬傷，再將其優化為更高質素的數學建模報告（須包含修正後的公式、模型升級對比、中學可實操實驗設計及 AI 工具使用聲明）。完成後，請直接於下方選擇您修訂好的文章檔案（.docx / .doc / .pdf），並點擊「☁️ 立即上傳至 Google Drive」透過本平台內置接口完成繳交！',
      accept: '.docx,.doc,.pdf,image/*',
      downloadDocxScript: 'tasks/modeling_icecream_docx.js',
      downloadFileName: '學習材料.docx',
      downloadUrl: 'tasks/學習材料.doc',
      downloadLabel: '從 GitHub 下載完整 Word 檔（學習材料.docx，含雙散點圖）',
      workbenchUrl: 'tasks/modeling_icecream_workbench.html',
      workbenchLabel: '開啟完整工作台（含原稿下載、AI 濃度自檢清單與 Drive 上傳）',
      uploadLabel: '📄 選擇修改與優化後的建模報告（.docx / .doc / .pdf）並透過內置方法上傳至 Google Drive：',
      hints: [
        '提示 1：點擊上方「從 GitHub 下載完整 Word 檔（學習材料.docx）」即可直接由倉庫取得含雙散點圖與公式的 Word 原稿，亦可開啟工作台對照 AI 濃度自檢清單逐項修訂。',
        '提示 2：建議將上傳檔名命名為「高階建模_座號_姓名_雪糕模型優化版.docx」（或 .pdf），選取檔案後點擊「☁️ 立即上傳至 Google Drive」。'
      ],
      explanation: '本題採用平台內置 Google Apps Script Drive Uploader（core/config.js + core/api.js）直接將修訂後的報告上傳至指定 Google Drive 資料夾，教師將於後台審閱去 AI 化程度與模型優化品質。'
    }
  ];
});
