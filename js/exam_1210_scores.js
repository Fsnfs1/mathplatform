/**
 * exam_1210_scores.js — Static Score Store for 1210 數學大測三 (4C, 4D, 5B)
 */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) { define([], factory); }
  else if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else {
    var mod = factory();
    root.Exam1210ScoresModule = mod;
    root.EXAM_1210_SCORES = mod.EXAM_1210_SCORES;
    root.getStudentExam1210Record = mod.getStudentExam1210Record;
    root.getAllExam1210Records = mod.getAllExam1210Records;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var ROWS = [["4C",1,"古永晴",91,117,93,0,93],["4C",2,"王嘉熙",47,74,81,0,81],["4C",3,"宋榛",36,37,24,0,24],["4C",4,"周子謙",40,80,60,0,60],["4C",6,"谷雨",105,120,101,0,101],["4C",7,"冼周蔚",37,52.25,50,0,50],["4C",8,"林國榮",25,76,35,0,35],["4C",9,"林晨欣",59,92,49,0,49],["4C",10,"徐浟",59,48,57,0,57],["4C",11,"曹爵先",21,82,31,0,31],["4C",12,"梁寶娟",38,78,61,0,61],["4C",14,"莫芷瑤",65,84,79,0,79],["4C",15,"陳子豪",20,61.5,78,0,78],["4C",16,"陳心怡",32,45,31,0,31],["4C",17,"陳芷澄",14,74,55,0,55],["4C",18,"陳穎彤",24,41,39,0,39],["4C",19,"陸恩希",19,34,25,0,25],["4C",20,"麥曉楠",31,63,30,0,30],["4C",21,"溫愛嫦",26,38,17,0,17],["4C",22,"葉峰",50,79,75,0,75],["4C",23,"趙政熹",14,74,28,0,28],["4C",24,"劉卓盈",26,73,48,0,48],["4C",25,"蔡清琰",29,38,27,0,27],["4C",26,"謝嘉瑩",65,72,80,0,80],["4C",27,"譚梓鈞",22,71.5,60,0,60],["4C",28,"譚志坤",18,40,40,0,40],["4C",29,"譚欣",102,111,88,0,88],["4C",30,"羅清璋",36,23.25,27,0,27],["4D",1,"洪佳佳",103,101,89,5,94],["4D",2,"王偉德",74,83,48,5,53],["4D",3,"王煜鑫",6,57.5,50,null,50],["4D",4,"甘俊誠",18,86,67,5,72],["4D",5,"余浩賢",75,81,70,5,75],["4D",6,"李青霞",52,69,62,5,67],["4D",7,"李語鵑",70,113,47,5,52],["4D",8,"李樂瞳",41,71,61,5,66],["4D",9,"李穎欣",45,100,64,5,69],["4D",10,"李臻斌",40,89,62,null,62],["4D",11,"周梓霖",42,63,14,1,15],["4D",12,"林川雲",16,48,39,null,null],["4D",13,"施舒晨",93,90,73,5,78],["4D",14,"徐芷瑤",53,74.5,60,4,64],["4D",15,"翁淮洋",73,103,77,3,80],["4D",16,"馬雨彤",20,34,38,null,null],["4D",17,"張博聰",36,98,60,5,65],["4D",18,"曾浚恩",20,63,19,null,19],["4D",19,"黃悅軒",70,91,56,5,61],["4D",20,"黃梓建",35,63,46,5,51],["4D",21,"黃嫣然",43,91,58,5,63],["4D",22,"董清霞",36,39,33,null,null],["4D",23,"劉付穎",60,87,63,5,68],["4D",24,"劉泳欣",26,55,49,5,54],["4D",25,"鄭佩芝",26,71,45,5,50],["4D",26,"鄭東沅",100,115,68,5,73],["4D",27,"盧肇琪",61,88,69,3,72],["4D",28,"賴君華",30,81,41,null,41],["4D",29,"譚佩泳",68,86,68,5,73],["4D",30,"鄭梓浩",32,22,9,null,9],["4D",31,"鄭國樺",72,62.5,31,null,31],["5B",1,"吳鎂澄",45,62,55,3,58],["5B",2,"蘇子恩",64,54,52,5,57],["5B",4,"李曉熹",82,65,36,5,41],["5B",5,"周鈺燕",68,71,28,5,33],["5B",6,"林煜皓",95,57,82,null,82],["5B",7,"林穎豪",70,56,52,3,55],["5B",8,"柯鈺鑫",20,25,18,null,18],["5B",9,"洪泳棋",93,81,82,5,87],["5B",10,"高尚禮",103,103.5,111,1,112],["5B",11,"張啟赫",32,61,40,1,41],["5B",12,"張嘉城",24,55,37,5,42],["5B",13,"梁泳心",85,83,101,5,106],["5B",14,"梁芷韻",63,80,55,5,60],["5B",15,"梁偉烽",33,37,44,3,47],["5B",16,"姚皓然",68,91.5,92,3,95],["5B",17,"陳施攸",90,82,92,5,97],["5B",18,"陳柏琳",80,101,95,5,100],["5B",19,"陳國良",74,56.5,42,2.5,44.5],["5B",20,"陳紫涵",73,79,56,5,61],["5B",21,"陳鑫源",57,34,38,5,43],["5B",22,"彭婷婷",72,68,63,5,68],["5B",23,"黃少彬",67,67,55,5,60],["5B",24,"黃卓琳",76,78,82,5,87],["5B",25,"黃婉瑜",53,54,39,5,44],["5B",26,"葉棨釗",60,68,75,5,80],["5B",27,"潘子聰",54,33,27,5,32],["5B",28,"黎宛旻",63,69.5,52,3,55]];
  var EXAM_1210_SCORES = {}, NAME_INDEX = {};
  ROWS.forEach(function (r) {
    var entry = {
      packId: 'exam_1210_t3', title: '1210 數學大測三',
      classID: r[0], studentID: r[1], name: r[2],
      score: r[3], rawScore: r[3], origTotal: r[3], newTotal: r[3],
      exam1: r[4], exam2: r[5], exam2Bonus: r[6], exam2Adjusted: r[7],
      correctionBonus: 0, maxCorrectionBonus: 5, capScore: 120
    };
    EXAM_1210_SCORES[r[0] + '_' + r[1]] = entry;
    NAME_INDEX[r[0] + '_' + r[2]] = entry;
  });
  function cloneRecord(rec) { return rec ? Object.assign({}, rec) : null; }
  function getStudentExam1210Record(student) {
    if (!student || typeof student !== 'object') return null;
    var cls = String(student.classID || student.class || '').trim().toUpperCase();
    var idNum = parseInt(student.studentID !== undefined ? student.studentID : student.id, 10);
    if (cls && !isNaN(idNum) && EXAM_1210_SCORES[cls + '_' + idNum]) return cloneRecord(EXAM_1210_SCORES[cls + '_' + idNum]);
    var name = String(student.name || '').trim();
    if (cls && name && NAME_INDEX[cls + '_' + name]) return cloneRecord(NAME_INDEX[cls + '_' + name]);
    return null;
  }
  function getAllExam1210Records(classID) {
    var norm = classID ? String(classID).trim().toUpperCase() : '';
    return Object.keys(EXAM_1210_SCORES).map(function (k) { return EXAM_1210_SCORES[k]; })
      .filter(function (r) { return !norm || r.classID === norm; }).map(cloneRecord);
  }
  return { EXAM_1210_SCORES: EXAM_1210_SCORES, getStudentExam1210Record: getStudentExam1210Record, getAllExam1210Records: getAllExam1210Records };
});
