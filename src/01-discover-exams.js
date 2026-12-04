#!/usr/bin/env node
/**
 * 步骤 1：枚举全部考试
 *
 * 小程序本身没有"考试列表"接口，历史考试散落在两个来源：
 *   A. scoreLevel（按科目）：能拿到该科目有成绩的全部考试
 *   B. 错题本 wrong/student/list（按科目 + 时间窗）：能拿到有错题的考试
 *
 * 两者取并集后去重，得到完整考试清单。
 *
 * 用法：
 *   node src/01-discover-exams.js
 *
 * 输出：
 *   output/_exams.json
 */
const config = require('../lib/config');
const { api, sleep } = require('../lib/client');
const fs = require('fs');
const path = require('path');

const OUT = path.join(config.outputRoot, '_exams.json');

// 滚动时间窗：错题本接口限制单次查询不超过 180 天
function* windows(startMs, endMs, stepDays = 170) {
  const step = stepDays * 86400e3;
  for (let s = startMs; s < endMs; s += step) {
    yield [s, Math.min(s + (stepDays + 5) * 86400e3, endMs)];
  }
}

const fmt = ms => new Date(ms).toISOString().slice(0, 10);

(async () => {
  const sid = config.student.studentId;
  if (!sid) {
    console.error('学生 ID 未初始化，请先运行 node src/00-init.js');
    process.exit(1);
  }

  const union = {};   // examId -> { examId, examName, examType, startDate, courses:Set, sources:Set }
  const courseIds = Object.keys(config.courses).map(Number);

  function addExam(x, courseId, source) {
    if (!x || !x.examId) return;
    const e = union[x.examId] || (union[x.examId] = {
      examId: x.examId,
      examName: x.examName || '',
      examType: x.examType || 0,
      startDate: x.startDate || 0,
      courses: new Set(),
      sources: new Set()
    });
    if (courseId) e.courses.add(courseId);
    e.sources.add(source);
    if (!e.examName && x.examName) e.examName = x.examName;
    if (!e.startDate && x.startDate) e.startDate = x.startDate;
  }

  // ---- A. scoreLevel：需要一个锚点 examId（最新一场即可）----
  console.log('[A] 通过成绩等级列表枚举...');

  // 先随便取一场已知考试作为锚点：用最新考试接口
  const latest = await api({ studentId: sid }, '/api/exam/plan/student/latest');
  const anchor = (latest && latest.data && latest.data.exam && latest.data.exam[0] && latest.data.exam[0].examId) || 0;
  console.log('    锚点考试:', anchor);

  for (const cid of courseIds) {
    const r = await api({
      studentId: sid,
      examId: anchor,
      statId: 1,
      classId: config.student.classId,
      courseId: cid
    }, '/api/analysis/data/exam/student/weChat/scoreLevel');

    const list = (r && r.data && r.data.list) || [];
    for (const x of list) addExam(x, cid, 'scoreLevel');
    console.log(`    ${config.courses[cid]}: ${list.length} 场`);
    await sleep(config.delay.api);
  }

  // ---- B. 错题本：滚动时间窗 ----
  console.log('\n[B] 通过错题本滚动时间窗枚举...');
  const now = Date.now();
  const startAll = now - 3 * 365 * 86400e3;

  for (const cid of courseIds) {
    for (const [s, e] of windows(startAll, now)) {
      const r = await api({
        studentId: sid,
        courseId: cid,
        gradeType: config.student.gradeId ? 11 : 11,
        gradeYear: new Date().getFullYear(),
        startDate: fmt(s),
        endDate: fmt(e),
        wrongItemStatus: 0,
        wrongItemQuestionFrom: 1,
        pageNum: 1,
        pageSize: 100
      }, '/api/exam/own/wrong/student/list');

      const groups = (r && r.data && r.data.wrongQuestionGroups) || [];
      for (const g of groups) {
        addExam({ examId: g.groupId, examName: g.groupName, startDate: g.startDate }, cid, 'wrongBook');
      }
      await sleep(config.delay.api);
    }
    console.log(`    ${config.courses[cid]} 完成`);
  }

  // ---- 汇总 ----
  const exams = Object.values(union)
    .map(e => ({
      examId: e.examId,
      examName: e.examName,
      examType: e.examType,
      examTypeName: config.examType[e.examType] || '',
      startDate: e.startDate,
      date: e.startDate ? fmt(e.startDate) : '',
      courses: [...e.courses].sort((a, b) => a - b),
      sources: [...e.sources]
    }))
    .sort((a, b) => b.startDate - a.startDate);

  fs.mkdirSync(config.outputRoot, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(exams, null, 2));

  console.log(`\n=== 共发现 ${exams.length} 场考试 ===`);
  console.log('已写入', OUT);
  console.log('\n下一步: node src/02-crawl-exams.js');
})();
