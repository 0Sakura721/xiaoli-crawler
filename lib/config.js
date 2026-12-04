// 配置：改这里适配不同账号 / 环境
// 所有参数都可以用环境变量覆盖

module.exports = {
  // 后端地址
  baseUrl: process.env.NZY_BASE || 'https://m.nicezhuanye.com',

  // 登录令牌（Cookie/Storage 里的 nzyToken）
  token: process.env.NZY_TOKEN || '',

  // 出口 IP：签名用到，需与请求时的公网 IP 一致
  // 获取方式：curl https://m.nicezhuanye.com/ip
  egressIp: process.env.NZY_IP || '',

  // 图片与文件的 CDN
  cdnUrl: process.env.NZY_CDN || 'https://cdn.dongni100.com',

  // 学生身份
  student: {
    studentId: Number(process.env.STUDENT_ID || 0),
    studentNum: process.env.STUDENT_NUM || '',
    studentName: process.env.STUDENT_NAME || '',
    classId: Number(process.env.CLASS_ID || 0),
    schoolId: Number(process.env.SCHOOL_ID || 0),
    gradeId: Number(process.env.GRADE_ID || 0),
    className: process.env.CLASS_NAME || '',
    schoolName: process.env.SCHOOL_NAME || '',
  },

  // 输出根目录
  outputRoot: process.env.OUTPUT_ROOT || './output',

  // 考试类型映射
  examType: {
    1: '周测',
    2: '常规考试',
    3: '期中考试',
    4: '期末考试',
    5: '其他'
  },

  // 科目 ID → 名称
  courses: {
    2: '语文', 3: '数学', 4: '英语',
    5: '物理', 6: '化学',
    7: '生物', 8: '政治', 9: '历史', 10: '地理',
    284: '日语'
  },

  // 选考科目（按需修改）
  chosenCourses: (process.env.CHOSEN_COURSES || '物理,化学,地理').split(',').map(s => s.trim()),

  // 必考科目
  requiredCourses: ['语文', '数学', '英语'],

  // 限速（毫秒）
  delay: {
    api: Number(process.env.DELAY_API || 120),
    question: Number(process.env.DELAY_QUESTION || 50),
    download: Number(process.env.DELAY_DOWNLOAD || 0)
  }
};

// ---- 自动加载 00-init 写入的身份信息 ----
(function loadIdentity() {
  try {
    const fs = require('fs');
    const path = require('path');
    const f = path.resolve(module.exports.outputRoot, '_identity.json');
    if (!fs.existsSync(f)) return;
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (!module.exports.egressIp && d.egressIp) module.exports.egressIp = d.egressIp;
    if (d.student) {
      for (const [k, v] of Object.entries(d.student)) {
        if (!module.exports.student[k]) module.exports.student[k] = v;
      }
    }
  } catch (e) { /* ignore */ }
})();
