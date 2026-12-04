#!/usr/bin/env node
/**
 * 步骤 4：数据自检
 *
 * 检查完整性并给出报告：
 *   - 每场考试每科的得分 / 题干 / 答题卡是否齐全
 *   - 哪些科目题干缺失（区分数据源限制 vs 抓取遗漏）
 *   - 文件体积与数量
 *
 * 用法：
 *   node src/04-selfcheck.js
 *   node src/04-selfcheck.js --json   # 机器可读输出
 */
const config = require('../lib/config');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const AS_JSON = args.includes('--json');
const ROOT = config.outputRoot;
const DST = path.join(ROOT, '考试记录');

function walkLedger() {
  const out = [];
  if (!fs.existsSync(DST)) return out;
  for (const term of fs.readdirSync(DST)) {
    const tp = path.join(DST, term);
    if (!fs.statSync(tp).isDirectory()) continue;
    for (const cat of fs.readdirSync(tp)) {
      const cp = path.join(tp, cat);
      if (!fs.statSync(cp).isDirectory()) continue;
      for (const subj of fs.readdirSync(cp)) {
        const sp = path.join(cp, subj);
        if (!fs.statSync(sp).isDirectory()) continue;
        for (const examDir of fs.readdirSync(sp)) {
          const ep = path.join(sp, examDir);
          if (!fs.statSync(ep).isDirectory()) continue;

          const r = {
            term, cat, subj, examDir,
            date: (examDir.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || '',
            score: null, full: null, status: '',
            q: 0, stem: 0, cards: 0, imgs: 0, size: 0
          };

          const inf = path.join(ep, '00_作答与成绩.json');
          if (fs.existsSync(inf)) {
            const d = JSON.parse(fs.readFileSync(inf, 'utf8'));
            r.score = d.概要?.得分 ?? null;
            r.full = d.概要?.卷面满分 ?? null;
            r.status = d.概要?.状态 || '';
          }

          const qf = path.join(ep, '01_试卷题目', '题目.json');
          if (fs.existsSync(qf)) {
            const qs = JSON.parse(fs.readFileSync(qf, 'utf8'));
            r.q = qs.length;
            r.stem = qs.filter(x => (x.题干 || '').trim()).length;
          }

          const cf = path.join(ep, '02_答题卡');
          if (fs.existsSync(cf)) {
            r.cards = fs.readdirSync(cf).filter(f => /^整卡_.*\.(jpg|png|jpe?g|TIF)$/i.test(f)).length;
          }

          const idir = path.join(ep, '01_试卷题目', '图片');
          if (fs.existsSync(idir)) r.imgs = fs.readdirSync(idir).length;

          // 体积
          const sizeOf = p => {
            let s = 0;
            for (const e of fs.readdirSync(p, { withFileTypes: true })) {
              const fp = path.join(p, e.name);
              s += e.isDirectory() ? sizeOf(fp) : fs.statSync(fp).size;
            }
            return s;
          };
          r.size = sizeOf(ep);

          out.push(r);
        }
      }
    }
  }
  return out;
}

const rows = walkLedger();

if (!rows.length) {
  console.error(`没有数据。请先运行 02-crawl-exams.js 和 03-organize.js`);
  console.error(`查找路径: ${DST}`);
  process.exit(1);
}

const totalQ = rows.reduce((a, r) => a + r.q, 0);
const totalStem = rows.reduce((a, r) => a + r.stem, 0);
const totalCards = rows.reduce((a, r) => a + r.cards, 0);
const totalImgs = rows.reduce((a, r) => a + r.imgs, 0);
const totalSize = rows.reduce((a, r) => a + r.size, 0);

const full = rows.filter(r => r.q > 0 && r.stem === r.q).length;
const none = rows.filter(r => r.q > 0 && r.stem === 0).length;
const partial = rows.filter(r => r.q > 0 && r.stem > 0 && r.stem < r.q).length;
const noScore = rows.filter(r => r.score == null).length;

if (AS_JSON) {
  console.log(JSON.stringify({
    summary: {
      records: rows.length,
      exams: new Set(rows.map(r => r.examDir)).size,
      questions: totalQ,
      stems: totalStem,
      stemRate: totalQ ? +(totalStem / totalQ * 100).toFixed(1) : 0,
      cards: totalCards,
      images: totalImgs,
      sizeMB: +(totalSize / 1048576).toFixed(1),
      stemComplete: full,
      stemPartial: partial,
      stemMissing: none,
      noScore
    },
    rows
  }, null, 2));
  process.exit(0);
}

console.log('=== 数据自检 ===\n');
console.log(`科目记录      ${rows.length}`);
console.log(`考试场次      ${new Set(rows.map(r => r.examDir)).size}`);
console.log(`题目总数      ${totalQ}`);
console.log(`含原始题干    ${totalStem}  (${totalQ ? (totalStem / totalQ * 100).toFixed(1) : 0}%)`);
console.log(`答题卡        ${totalCards} 页`);
console.log(`题干插图      ${totalImgs} 张`);
console.log(`总体积        ${(totalSize / 1048576).toFixed(1)} MB`);

console.log('\n--- 题干覆盖 ---');
console.log(`  完整  ${full} 个科目`);
console.log(`  部分  ${partial} 个科目`);
console.log(`  全无  ${none} 个科目  ← 学校未录入题库`);

if (noScore) console.log(`\n--- 无得分记录 ${noScore} 个科目 ---`);

if (partial > 0) {
  console.log('\n--- 部分缺失（可能还能补）---');
  for (const r of rows.filter(r => r.q > 0 && r.stem > 0 && r.stem < r.q).slice(0, 20)) {
    console.log(`  ${r.term} / ${r.subj} / ${r.examDir.slice(0, 40)}: ${r.stem}/${r.q}`);
  }
}

if (none > 0) {
  console.log('\n--- 完全无题干（数据源限制）---');
  const bySubj = {};
  for (const r of rows.filter(r => r.q > 0 && r.stem === 0)) {
    bySubj[r.subj] = (bySubj[r.subj] || 0) + 1;
  }
  for (const [s, n] of Object.entries(bySubj).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${s}: ${n} 次`);
  }
}

console.log('\n自检完成。');
