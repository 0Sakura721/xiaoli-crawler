#!/usr/bin/env node
/**
 * 步骤 2：抓取全部考试的科目数据
 *
 * 每场考试 × 每个科目：
 *   1. 探测有效 statId（0..3，部分考试报告被撤回会返回 10024）
 *   2. 拿 courseInfo 得到该科 paperId
 *   3. 拿本人作答（paper/question）
 *   4. 拿逐题解析 + 正确答案（result/question/analysis + error/analysis）
 *   5. 拿题型分析、得分率、超越率、最高最低分
 *   6. 一次性拿整卷题目（tiku/own/paper/detail），快照题干/选项/解析
 *   7. 下载题干插图
 *   8. 下载整卡答题卡（异步任务）
 *
 * 用法：
 *   node src/02-crawl-exams.js            # 全量
 *   node src/02-crawl-exams.js --limit 3  # 只跑前 3 场（调试）
 */
const config = require('../lib/config');
const { api, apiPost, download, sleep, safeName, dateStr } = require('../lib/client');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const LIMIT = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : 0;

const ROOT = config.outputRoot;
const EXAMS = path.join(ROOT, '_exams.json');

const CNAME = config.courses;
const CHOSEN = config.chosenCourses;

// ---------- 异步任务：发起 + 轮询 ----------
async function asyncTask(initPath, params, maxTry = 25) {
  const r = await api(params, initPath);
  const uuid = r && r.data && r.data.uuid;
  if (!uuid) return null;
  for (let i = 0; i < maxTry; i++) {
    await sleep(1200);
    const p = await api({ uuid }, '/api/common/my/async');
    const d = p && p.data;
    if (!d) continue;
    if (d.status === 40) return d.data;
    if (d.status === 30) return { _fail: d.message };
  }
  return null;
}

// ---------- 探测 statId ----------
async function findStatId(examId) {
  for (const statId of [0, 1, 2, 3]) {
    const r = await api({
      studentId: config.student.studentId,
      examId,
      statId,
      classId: config.student.classId,
      schoolId: config.student.schoolId
    }, '/api/analysis/data/exam/student/weChat/info');
    if (r && r.status === 0 && r.data) return { statId, info: r.data };
    await sleep(80);
  }
  return null;
}

// ---------- 提取题干中的图片地址 ----------
function extractImages(html) {
  if (!html) return [];
  const out = [];
  const re = /src="(?:https?:)?\/\/([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) out.push(m[1]);
  return [...new Set(out)];
}

// ---------- 渲染试卷 HTML ----------
function renderPaper(stems, info) {
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const rows = stems.map(s => {
    const correct = s.本人作答 != null && s.正确答案 != null && String(s.本人作答) === String(s.正确答案);
    return `
<div class="q">
  <div class="h">
    <span class="no">第 ${esc(s.题号)} 题</span>
    <span class="t">${esc(s.题型)}</span>
    <span>满分 ${s.满分 ?? '—'}</span>
    ${s.本人得分 != null ? `<span>本人 ${s.本人得分}</span>` : ''}
    ${s.正确答案 ? `<span class="a">答案 ${esc(s.正确答案)}</span>` : ''}
    ${s.本人作答 ? `<span class="${correct ? 'ok' : 'no'}">作答 ${esc(s.本人作答)}</span>` : ''}
    ${s.年级得分率 ? `<span>年级得分率 ${(parseFloat(s.年级得分率) * 100).toFixed(0)}%</span>` : ''}
  </div>
  ${s.有题干
    ? `<div class="stem">${s.题干}</div>
       ${s.选项 && s.选项.length ? `<ol class="opt">${s.选项.map(o => `<li>${o}</li>`).join('')}</ol>` : ''}`
    : `<div class="miss">（本题原卷未录入题库，无题干）</div>`}
  ${(s.题干图片 || []).map(p => `<img src="${esc(p)}" class="pic">`).join('')}
  ${s.解析 ? `<details class="ex"><summary>查看解析</summary><div>${s.解析}</div></details>` : ''}
</div>`;
  }).join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<title>${esc(info.考试)} · ${esc(info.科目)}</title>
<style>
body{max-width:940px;margin:0 auto;padding:24px;font:15px/1.85 "Microsoft YaHei",sans-serif;background:#f6f8fc;color:#1c2536}
h1{font-size:20px;margin:0 0 6px}
.meta{color:#6b7793;font-size:13px;margin-bottom:20px;padding-bottom:12px;border-bottom:1px solid #e3e8f0}
.q{border:1px solid #e3e8f0;border-radius:9px;padding:14px 16px;margin:14px 0;background:#fff}
.h{font-size:12px;color:#7a8699;margin-bottom:9px;display:flex;gap:12px;flex-wrap:wrap}
.no{font-weight:700;color:#2f5597}.t{background:#eef2fa;padding:1px 7px;border-radius:10px}
.a{color:#1e8e4e;font-weight:600}.ok{color:#1e8e4e;font-weight:600}.no{color:#c0392b;font-weight:600}
.stem{line-height:1.9}.opt{list-style:upper-alpha;margin:8px 0 0 22px;padding:0}.opt li{margin:5px 0}
.pic{max-width:460px;display:block;margin:10px 0;border:1px solid #eee;border-radius:4px}
.miss{color:#b0b8c8;font-size:13px;padding:6px 0}
.ex{margin-top:10px;font-size:13.5px;color:#4b5c7d}.ex summary{cursor:pointer;color:#2f5597;outline:none}
.ex div{margin-top:8px;padding:10px 12px;background:#f7f9fd;border-radius:6px;line-height:1.8}
img{max-width:100%}
</style></head><body>
<h1>${esc(info.考试)} · ${esc(info.科目)}</h1>
<div class="meta">
  ${esc(info.考试日期)} ｜ ${esc(info.考试类型)} ｜ ${esc(config.student.studentName)}（${esc(config.student.className)}）
  ｜ 得分 <b>${info.得分 ?? '—'}</b>/${info.卷面满分 ?? '—'} ｜ ${info.题量} 题 ｜ 错 ${info.错题数} 题
  ${info.选科 === '是' ? ' ｜ <b style="color:#2f5597">选考</b>' : ''}
</div>
${rows}</body></html>`;
}

// ---------- 主流程 ----------
(async () => {
  const exams = JSON.parse(fs.readFileSync(EXAMS, 'utf8'));
  const todo = LIMIT ? exams.slice(0, LIMIT) : exams;
  console.log(`=== 待处理 ${todo.length} 场考试 ===`);

  const index = [];
  const stat = { exams: 0, courses: 0, questions: 0, stems: 0, cards: 0, imgs: 0 };

  for (let i = 0; i < todo.length; i++) {
    const ex = todo[i];
    const eid = ex.examId;
    const dirName = `${ex.date}_${safeName(ex.examName)}`;
    const dir = path.join(ROOT, dirName);
    console.log(`\n[${i + 1}/${todo.length}] ${ex.examName}`);

    const rec = {
      examId: eid,
      examName: ex.examName,
      examType: ex.examTypeName,
      date: ex.date,
      dir: dirName,
      courses: []
    };

    // 选考科目优先
    const courseIds = ex.courses.slice().sort((a, b) =>
      (CHOSEN.includes(CNAME[b]) ? 1 : 0) - (CHOSEN.includes(CNAME[a]) ? 1 : 0));

    for (const cid of courseIds) {
      const cname = CNAME[cid] || String(cid);
      const isChosen = CHOSEN.includes(cname);
      const ctag = (isChosen ? '选考-' : '') + cname;

      // 1. statId
      const found = await findStatId(eid);
      if (!found) {
        rec.courses.push({ 科目: cname, 状态: '无成绩报告' });
        continue;
      }
      const { statId, info } = found;
      const cidToUse = info.classId || config.student.classId;

      // 2. courseInfo
      const ci = await api({
        studentId: config.student.studentId,
        examId: eid,
        statId,
        classId: cidToUse
      }, '/api/analysis/data/exam/student/weChat/courseInfo');

      const mineCourse = ((ci && ci.data) || []).find(c => c.courseId === cid);
      if (!mineCourse) {
        rec.courses.push({ 科目: cname, 状态: '未参加' });
        continue;
      }

      const paperId = mineCourse.paperId;
      const cdir = path.join(dir, ctag);
      fs.mkdirSync(cdir, { recursive: true });

      const base = {
        studentId: config.student.studentId,
        examId: eid, statId, classId: cidToUse,
        schoolId: config.student.schoolId,
        courseId: cid, paperId
      };

      // 3. 本人作答
      const pq = await api(base, '/api/analysis/data/exam/student/weChat/paper/question');
      const mine = ((pq && pq.data && pq.data.student) || [])
        .find(s => s.studentId === config.student.studentId);
      const myQs = (mine && mine.questions) || [];
      const absent = !mine || mine.resultStatus === 1 || myQs.length === 0;

      // 4. 逐题解析
      const qa = await api(base, '/api/analysis/data/exam/student/weChat/result/question/analysis');
      const qlist = (qa && qa.data && qa.data.question) || [];

      // 正确答案（需要带一个题号触发）
      let ansMap = {};
      if (qlist.length) {
        const ea = await api(
          Object.assign({}, base, { questionNumber: qlist[0].questionNumber }),
          '/api/analysis/data/monitor/exam/item/student/question/error/analysis'
        );
        for (const a of (Array.isArray(ea) ? ea : [])) ansMap[a.questionNumber] = a.correctAnswer;
      }

      // 5. 统计
      const pt = await api(base, '/api/analysis/data/exam/student/weChat/paper/questionType');
      const sr = await api(base, '/api/analysis/data/monitor/exam/student/scoreRate');
      const beat = await api({ studentId: config.student.studentId, examId: eid, statId },
        '/api/analysis/data/exam/student/weChat/beatRate');
      const mm = await api({ studentId: config.student.studentId, examId: eid, statId },
        '/api/analysis/data/exam/student/weChat/maxMinScore');

      const totalFull = myQs.reduce((a, q) => a + (q.scoreValue || 0), 0);
      const wrongN = myQs.filter(q => (q.finallyScore || 0) < (q.scoreValue || 0)).length;

      const summary = {
        考试: info.examName, 考试类型: config.examType[info.examType],
        考试日期: dateStr(info.startDate),
        科目: cname, 选科: isChosen ? '是' : '否',
        学生: config.student.studentName, 学号: config.student.studentNum,
        班级: config.student.className, 学校: config.student.schoolName,
        得分: mine ? mine.totalScore : null,
        原始分: mine ? mine.originalScore : null,
        卷面满分: totalFull,
        状态: absent ? (mine && mine.resultStatus === 1 ? '缺考/未录入' : '无作答明细') : '正常',
        题量: myQs.length, 错题数: wrongN,
        本人得分率: ((sr && sr.data && sr.data.studentScoreRate) || []).find(x => x.courseId === cid)?.scoreRate || null,
        年级得分率: ((sr && sr.data && sr.data.scoreRate) || []).find(x => x.courseId === cid)?.averageRate || null,
        全校最高分: mm && mm.data ? mm.data.highestScore : null,
        全校平均分: mm && mm.data ? mm.data.averageScore : null,
        全校最低分: mm && mm.data ? mm.data.lowestScore : null,
        examId: eid, statId, courseId: cid, paperId
      };

      fs.writeFileSync(path.join(cdir, '00_作答与成绩.json'), JSON.stringify({
        概要: summary, 本人作答: mine, 逐题解析: qlist,
        题型分析: pt && pt.data, 得分率: sr && sr.data, 超越率: beat && beat.data
      }, null, 2));

      // 6. 整卷题目（一次拿全）
      const qdir = path.join(cdir, '01_试卷题目');
      fs.mkdirSync(qdir, { recursive: true });

      const pd = await api({ paperId, studentId: config.student.studentId }, '/api/tiku/own/paper/detail');
      const flat = [];
      for (const p of ((pd && pd.data && pd.data.parts) || []))
        for (const c of (p.categories || []))
          for (const q of (c.questions || []))
            flat.push({ part: p.partTitle, cat: c.categoryTitle, q });

      const stems = [];
      let stemOk = 0;

      for (const item of flat) {
        const q = item.q;
        const qo = q.question || {};
        const st = (q.structures || [])[0] || {};
        const qn = st.questionNumber || q.questionNumber;
        const sn = q.structureNumber || q.questionNumber;
        const ana = qlist.find(x => x.questionNumber === qn) || {};

        const stemHtml = (qo.stem || '').trim();
        let opts = [];
        let explains = '';
        const qq = qo.questions || [];
        if (qq.length) {
          opts = qq[0].options || [];
          explains = qq.map(x => x.explain || '').filter(Boolean).join('\n');
        }

        // 图片
        const imgs = [];
        const collect = h => { for (const u of extractImages(h)) imgs.push(u); };
        collect(stemHtml);
        for (const o of opts) collect(String(o));
        collect(explains);
        const uniq = [...new Set(imgs)];
        const local = [];
        for (let k = 0; k < uniq.length; k++) {
          const fn = path.join(qdir, '图片', `第${sn}题_${k + 1}_${path.basename(uniq[k])}`);
          const res = await download(config.cdnUrl + '/' + uniq[k], fn);
          if (res.ok) { local.push(path.relative(cdir, fn).replace(/\\/g, '/')); stat.imgs++; }
        }

        if (stemHtml) stemOk++;
        stems.push({
          卷: item.part, 大题: item.cat,
          题号: sn, questionNumber: qn,
          题型: q.questionTypeName || ana.questionTypeName || '',
          满分: ana.scoreValue != null ? ana.scoreValue : q.scoreValue,
          本人得分: ana.finallyScore,
          本人作答: ana.recognitionValue,
          正确答案: st.answer || ansMap[qn] || null,
          年级得分率: ana.averageRate || null,
          难度: q.difficulty != null ? q.difficulty : (ana.difficulty || null),
          题干: stemHtml, 选项: opts, 解析: explains,
          题干图片: local,
          答题卡图: ana.saveFileUrl || null,
          有题干: !!stemHtml
        });
        await sleep(config.delay.question);
      }

      stems.sort((a, b) =>
        (parseFloat(String(a.题号).replace(/[^0-9.]/g, '')) || 0) -
        (parseFloat(String(b.题号).replace(/[^0-9.]/g, '')) || 0));

      fs.writeFileSync(path.join(qdir, '题目.json'), JSON.stringify(stems, null, 2));
      fs.writeFileSync(path.join(qdir, '试卷.html'), renderPaper(stems, summary));

      // 7. 整卡答题卡
      const cardDir = path.join(cdir, '02_答题卡');
      fs.mkdirSync(cardDir, { recursive: true });
      let cardOk = 0;

      for (const mode of ['/api/exam/answerCard/view/student/new/async', '/api/exam/answerCard/view/student/async']) {
        const data = await asyncTask(mode, base);
        if (data && data.answerCardList && data.answerCardList.length) {
          for (const card of data.answerCardList) {
            if (!card.filePath) continue;
            // 原始 filePath 的扩展名可能是 .TIF，但 CDN 返回的实体是 PNG/JPEG
            // 统一存为 .jpg，避免下游工具不认 TIF；浏览器按内容嗅探也能正常显示
            const fn = path.join(cardDir, `整卡_第${card.pageNumber || 1}页.jpg`);
            const res = await download(config.cdnUrl + '/' + card.filePath, fn);
            if (res.ok) cardOk++;
          }
          fs.writeFileSync(path.join(cardDir, '整卡信息.json'), JSON.stringify({
            学生: data.studentInfo,
            答题卡: data.answerCardList
          }, null, 2));
          break;
        }
      }

      // 8. 题型分析
      const minePT = ((pt && pt.data && pt.data.student) || [])
        .find(s => s.studentId === config.student.studentId);
      fs.writeFileSync(path.join(cdir, '03_题型分析.json'),
        JSON.stringify({ 本人: minePT || null, 全卷: pt && pt.data }, null, 2));

      rec.courses.push({
        科目: cname, 选考: isChosen,
        得分: summary.得分, 满分: totalFull,
        题量: myQs.length, 错题: wrongN,
        题干: stemOk, 答题卡: cardOk, 状态: summary.状态
      });

      stat.courses++; stat.questions += stems.length; stat.stems += stemOk; stat.cards += cardOk;
      console.log(`    ${ctag}: ${summary.得分 ?? '—'}/${totalFull} · ${myQs.length}题 · 错${wrongN} · 题干${stemOk}/${stems.length} · 卡${cardOk}`);
      await sleep(config.delay.api);
    }

    index.push(rec);
    stat.exams++;
    fs.writeFileSync(path.join(ROOT, '_index.json'), JSON.stringify({ 统计: stat, 考试: index }, null, 2));
  }

  console.log(`\n=== 完成 ===`);
  console.log(`考试 ${stat.exams} · 科目 ${stat.courses} · 题目 ${stat.questions} · 题干 ${stat.stems} · 答题卡 ${stat.cards}`);
  console.log('\n下一步: node src/03-organize.js');
})();
