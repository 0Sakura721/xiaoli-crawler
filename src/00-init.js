#!/usr/bin/env node
/**
 * 步骤 0：初始化与自检
 *
 * 1. 探测出口 IP（签名需要）
 * 2. 校验 token 是否有效
 * 3. 拉取学生基本信息，回填 config
 *
 * 用法：
 *   NZY_TOKEN=xxx node src/00-init.js
 */
const config = require('../lib/config');
const { request, api, md5 } = require('../lib/client');
const fs = require('fs');
const path = require('path');

async function probeIp() {
  return new Promise(resolve => {
    const https = require('https');
    https.get(config.baseUrl + '/ip', { timeout: 15000 }, res => {
      let b = '';
      res.on('data', d => b += d);
      res.on('end', () => resolve(b.trim()));
    }).on('error', () => resolve(''));
  });
}

(async () => {
  console.log('=== 初始化 ===');

  if (!config.token) {
    console.error('缺少 NZY_TOKEN 环境变量');
    console.error('获取方式：微信打开小程序 → 开发者工具 → Storage → nzyToken');
    process.exit(1);
  }

  // 1. 出口 IP
  const ip = await probeIp();
  if (!ip) {
    console.error('无法探测出口 IP，请设置 NZY_IP 环境变量');
    console.error('签名必须使用请求时的公网 IP');
    process.exit(1);
  }
  config.egressIp = ip;
  console.log('出口 IP:', ip);

  // 2. 校验 token
  const probe = await api({}, '/api/base/data/system/info/getSysTime');
  if (!probe || probe.status !== 0) {
    console.error('token 无效或已过期:', JSON.stringify(probe).slice(0, 200));
    console.error('\n排查：');
    console.error('  - token 是否复制完整（32 位十六进制）');
    console.error('  - 出口 IP 是否与首次登录时一致');
    process.exit(1);
  }
  console.log('token 有效，服务器时间:', probe.data);

  // 3. 学生信息
  const info = await api({}, '/api/base/data/export/student/common/info');
  if (!info || info.status !== 0 || !info.data) {
    console.error('无法获取学生信息:', JSON.stringify(info).slice(0, 300));
    process.exit(1);
  }

  const d = info.data;
  const student = {
    studentId: d.studentId,
    studentNum: d.sutdentNum,
    studentName: d.studentName,
    classId: d.classId,
    schoolId: d.schoolId,
    gradeId: d.gradeId,
    className: d.className,
    schoolName: d.schoolName,
    gradeName: d.gradeName
  };

  console.log('\n=== 学生信息 ===');
  for (const [k, v] of Object.entries(student)) console.log(`  ${k}: ${v}`);

  // 保存供后续步骤使用
  const out = path.resolve(config.outputRoot);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, '_identity.json'), JSON.stringify({
    egressIp: ip,
    student,
    probedAt: new Date().toISOString()
  }, null, 2));

  console.log('\n已写入', path.join(out, '_identity.json'));
  console.log('\n下一步: node src/01-discover-exams.js');
})();
