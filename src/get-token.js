#!/usr/bin/env node
/**
 * 步骤 -1：从微信本地缓存提取 token（Windows）
 *
 * 微信小程序的登录态存在 webview 的 Session Storage（leveldb）里，
 * 键名叫 nzyToken。这个脚本直接读 leveldb 文件把值抠出来。
 *
 * 前提：微信已打开过该小程序，且当前处于登录状态。
 *
 * 用法：
 *   node src/get-token.js
 *   node src/get-token.js --vp 1
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const args = process.argv.slice(2);
const vpIdx = args.includes('--vp') ? Number(args[args.indexOf('--vp') + 1]) : 0;

function findProfiles() {
  const base = path.join(os.homedir(), 'AppData', 'Roaming', 'Tencent', 'xwechat', 'radium', 'web', 'profiles');
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base)
    .filter(d => d.startsWith('webview_'))
    .map(d => path.join(base, d));
}

// leveldb 的 .ldb/.log 里，key 和 value 通常是 UTF-16LE 或 UTF-8 混排
// 这里用宽松扫描：找出所有像 token 的 32 位十六进制串，并定位到 nzyToken 附近
function extractToken(dir) {
  const ssDir = path.join(dir, 'Session Storage');
  if (!fs.existsSync(ssDir)) return null;

  const files = fs.readdirSync(ssDir).filter(f => /\.(ldb|log)$/.test(f));
  const hits = [];

  for (const f of files) {
    const buf = fs.readFileSync(path.join(ssDir, f));

    // 方式 A：UTF-16LE —— 逐字节找 "n z y T o k e n" 后跟值
    const s16 = buf.toString('utf16le');
    let idx = 0;
    while ((idx = s16.indexOf('nzyToken', idx)) !== -1) {
      const seg = s16.slice(idx, idx + 200);
      // 值紧跟其后，取第一个 32 位十六进制串
      const m = seg.match(/\b([0-9a-f]{32})\b/i);
      if (m) hits.push({ token: m[1], file: f, enc: 'utf16' });
      idx += 8;
    }

    // 方式 B：UTF-8
    const s8 = buf.toString('latin1');
    idx = 0;
    while ((idx = s8.indexOf('nzyToken', idx)) !== -1) {
      // 之后 200 字节内找 32 位 hex（可能夹着 \x00 分隔）
      const raw = buf.slice(idx, idx + 200);
      const clean = raw.toString('latin1').replace(/\x00/g, '');
      const m = clean.match(/\b([0-9a-f]{32})\b/i);
      if (m) hits.push({ token: m[1], file: f, enc: 'utf8' });
      idx += 8;
    }
  }

  if (!hits.length) return null;

  // 取出现次数最多的（多个 profile 可能都有）
  const freq = {};
  for (const h of hits) freq[h.token] = (freq[h.token] || 0) + 1;
  const best = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
  return { token: best[0], count: best[1], total: hits.length };
}

function extractEgressHint(dir) {
  // sessionStorage.ip 里存着最近一次探测的出口 IP
  const ssDir = path.join(dir, 'Session Storage');
  if (!fs.existsSync(ssDir)) return null;
  for (const f of fs.readdirSync(ssDir).filter(f => /\.(ldb|log)$/.test(f))) {
    const s = fs.readFileSync(path.join(ssDir, f)).toString('latin1').replace(/\x00/g, '');
    const m = s.match(/\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/);
    if (m && !m[1].startsWith('0.') && m[1] !== '127.0.0.1') return m[1];
  }
  return null;
}

const profiles = findProfiles();
if (!profiles.length) {
  console.error('未找到微信 webview 缓存目录');
  console.error('路径应为: %APPDATA%\\Tencent\\xwechat\\radium\\web\\profiles\\webview_*');
  process.exit(1);
}

console.log(`找到 ${profiles.length} 个 webview profile\n`);

const target = profiles[vpIdx] || profiles[0];
console.log('使用 profile:', path.basename(target));

const result = extractToken(target);
if (!result) {
  console.error('\n未提取到 token。可能原因：');
  console.error('  - 微信里没有打开过这个小程序');
  console.error('  - 已退出登录');
  console.error('  - 换个 profile 试试: node src/get-token.js --vp 1');
  process.exit(1);
}

console.log('\n=== 提取结果 ===');
console.log('token:', result.token);
console.log('（在', result.total, '处匹配中出现', result.count, '次）');

const ip = extractEgressHint(target);
if (ip) console.log('出口 IP 提示:', ip);

console.log('\n用法:');
console.log(`  Windows: set NZY_TOKEN=${result.token}`);
console.log(`  bash:    export NZY_TOKEN=${result.token}`);
if (ip) console.log(`           export NZY_IP=${ip}`);
