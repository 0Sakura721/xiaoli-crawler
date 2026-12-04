#!/usr/bin/env node
/**
 * 步骤 3：按学期 / 科目性质 / 科目 / 考试重新归类
 *
 * 输出结构：
 *   考试记录/<学年-学期>/<必考科目|选考科目|学考科目>/<科目>/<日期_考试名>/
 *
 * 同时生成各级 README 索引。
 *
 * 用法：
 *   node src/03-organize.js
 *   node src/03-organize.js --no-move   # 只生成 README，不动文件
 */
const config = require('../lib/config');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const NO_MOVE = args.includes('--no-move');

const SRC = config.outputRoot;
const DST = path.join(SRC, '考试记录');
const IDX_PATH = path.join(SRC, '_index.json');

const CHOSEN = config.chosenCourses;
const MUST = config.requiredCourses;

function categoryOf(subject) {
  if (CHOSEN.includes(subject)) return '选考科目';
  if (MUST.includes(subject)) return '必考科目';
  return '学考科目';
}

function termOf(date) {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  if (m >= 9) return `${y}-${y + 1}-第一学期`;
  if (m <= 2) return `${y - 1}-${y}-第一学期`;
  return `${y - 1}-${y}-第二学期`;
}

// ---- 搬移文件 ----
if (!NO_MOVE) {
  if (!fs.existsSync(IDX_PATH)) {
    console.error('缺少 _index.json，请先运行 02-crawl-exams.js');
    process.exit(1);
  }
  const idx = JSON.parse(fs.readFileSync(IDX_PATH, 'utf8'));

  for (const exam of idx.考试) {
    const term = termOf(exam.date);
    for (const c of exam.courses) {
      if (!c.科目) continue;
      const src = path.join(SRC, exam.dir, (c.选考 ? '选考-' : '') + c.科目);
      if (!fs.existsSync(src)) continue;

      const cat = categoryOf(c.科目);
      const dest = path.join(DST, term, cat, c.科目, exam.dir);
      fs.mkdirSync(path.dirname(dest), { recursive: true });

      if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      fs.renameSync(src, dest);
    }

    // 清空旧考试目录
    const oldDir = path.join(SRC, exam.dir);
    if (fs.existsSync(oldDir) && fs.readdirSync(oldDir).length === 0) {
      fs.rmdirSync(oldDir);
    }
  }
  console.log('文件归类完成 ->', DST);
}

// ---- 生成 README ----
function collectRecords() {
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

          let date = '', type = '';
          const m = examDir.match(/^(\d{4}-\d{2}-\d{2})_(.+)$/);
          if (m) { date = m[1]; }

          let q = 0, stem = 0, cards = 0, score = null, full = null;
          const qf = path.join(ep, '01_试卷题目', '题目.json');
          if (fs.existsSync(qf)) {
            const qs = JSON.parse(fs.readFileSync(qf, 'utf8'));
            q = qs.length;
            stem = qs.filter(x => (x.题干 || '').trim()).length;
          }
          const cf = path.join(ep, '02_答题卡');
          if (fs.existsSync(cf)) {
            cards = fs.readdirSync(cf).filter(f => /^整卡_.*\.(jpg|png|jpe?g|TIF)$/i.test(f)).length;
          }
          const inf = path.join(ep, '00_作答与成绩.json');
          if (fs.existsSync(inf)) {
            const d = JSON.parse(fs.readFileSync(inf, 'utf8'));
            score = d.概要 && d.概要.得分;
            full = d.概要 && d.概要.卷面满分;
            type = (d.概要 && d.概要.考试类型) || '';
          }

          out.push({ term, cat, subj, examDir, date, type, q, stem, cards, score, full });
        }
      }
    }
  }
  return out;
}

const records = collectRecords();
console.log(`收录 ${records.length} 条记录`);

// 科目 README
const bySubj = {};
for (const r of records) {
  const k = `${r.term}|${r.cat}|${r.subj}`;
  (bySubj[k] = bySubj[k] || []).push(r);
}
for (const [k, rs] of Object.entries(bySubj)) {
  const [term, cat, subj] = k.split('|');
  const d = path.join(DST, term, cat, subj);
  const lines = [
    `# ${subj} · ${term}`, '',
    `共 ${rs.length} 次考试记录。`, '',
    '| 日期 | 考试 | 类型 | 得分 | 题量 | 题干 | 答题卡 | 目录 |',
    '|---|---|---|---|---|---|---|---|'
  ];
  for (const r of rs.sort((a, b) => b.date.localeCompare(a.date))) {
    const name = r.examDir.replace(/^\d{4}-\d{2}-\d{2}_/, '');
    const sc = r.score != null && r.full ? `${r.score}/${r.full}` : '—';
    const st = r.q ? `${r.stem}/${r.q}` : '—';
    lines.push(`| ${r.date} | ${name} | ${r.type} | ${sc} | ${r.q || '—'} | ${st} | ${r.cards} 页 | [查看](./${r.examDir}/) |`);
  }
  fs.writeFileSync(path.join(d, 'README.md'), lines.join('\n') + '\n');
}

// 类别 README
for (const term of [...new Set(records.map(r => r.term))]) {
  for (const cat of [...new Set(records.filter(r => r.term === term).map(r => r.cat))]) {
    const rs = records.filter(r => r.term === term && r.cat === cat);
    const subs = [...new Set(rs.map(r => r.subj))].sort();
    const d = path.join(DST, term, cat);
    const lines = [
      `# ${term} · ${cat}`, '',
      `${rs.length} 条记录，${subs.length} 个科目。`, '',
      '| 科目 | 考试次数 |', '|---|---|'
    ];
    for (const s of subs) {
      lines.push(`| [${s}](./${s}/) | ${rs.filter(r => r.subj === s).length} |`);
    }
    fs.writeFileSync(path.join(d, 'README.md'), lines.join('\n') + '\n');
  }
}

// 根 README
const totalQ = records.reduce((a, r) => a + r.q, 0);
const totalStem = records.reduce((a, r) => a + r.stem, 0);
const totalCards = records.reduce((a, r) => a + r.cards, 0);
const terms = [...new Set(records.map(r => r.term))].sort().reverse();

const termRows = terms.map(t => {
  const rs = records.filter(r => r.term === t);
  return `| ${t} | ${new Set(rs.map(r => r.examDir)).size} | ${rs.length} | ${rs.reduce((a, r) => a + r.cards, 0)} |`;
}).join('\n');

const root = `# 学习数据归档

高中学习数据：考试记录、试卷题目、答题卡扫描件。

**选科：${CHOSEN.join(' / ')}**

## 数据规模

| 项目 | 数量 |
|---|---|
| 考试场次 | ${new Set(records.map(r => r.examDir)).size} |
| 科目记录 | ${records.length} |
| 题目总数 | ${totalQ} |
| 含原始题干 | ${totalStem} |
| 答题卡扫描件 | ${totalCards} 页 |

## 目录结构

\`\`\`
考试记录/
└─ <学年-学期>/
   ├─ 必考科目/    ${MUST.join(' ')}
   ├─ 选考科目/    ${CHOSEN.join(' ')}
   └─ 学考科目/    其余
      └─ <科目>/
         └─ <日期>_<考试名>/
            ├─ 00_作答与成绩.json    作答 / 正确答案 / 逐题解析 / 得分率
            ├─ 01_试卷题目/
            │  ├─ 题目.json          结构化题目
            │  ├─ 试卷.html          可直接浏览
            │  └─ 图片/              题干插图
            ├─ 02_答题卡/            整卡扫描件
            └─ 03_题型分析.json
\`\`\`

## 学期概览

| 学期 | 考试场次 | 科目记录 | 答题卡 |
|---|---|---|---|
${termRows}

## 说明

**题干缺失** — 部分科目学校只上传答题卡、未将原卷录入题库，题目文字无法获取。这些记录仍保留完整作答、正确答案、得分与答题卡。

**答题卡** — 整卡扫描件为学校上传的原始答题卡。未上传扫描件或学生缺考的，\`02_答题卡/\` 为空。
`;

fs.writeFileSync(path.join(SRC, 'README.md'), root);
console.log('README 生成完毕');
console.log('\n下一步: node src/04-selfcheck.js');
