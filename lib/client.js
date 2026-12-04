// 公共模块：HTTP 请求、签名、下载、工具函数
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const config = require('./config');

const BASE = config.baseUrl;

function md5(s) { return crypto.createHash('md5').update(s).digest('hex'); }

// 按小程序前端的规则构造请求头
// 签名：md5("c7d2186b-" + 毫秒时间戳 + "-" + 出口IP + "-e61e5de967c5")
function buildHeaders(extra) {
  const ts = Date.now();
  const h = Object.assign({
    'nzyToken': config.token,
    'function': md5(`c7d2186b-${ts}-${config.egressIp}-e61e5de967c5`),
    'TIMESTAMPSS': String(ts),
    'wechatType': '',
    'Origin': BASE,
    'Referer': BASE + '/',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36 MicroMessenger/7.0.20 MiniProgramEnv/Windows',
    'Accept': 'application/json, text/plain, */*'
  }, extra || {});
  return h;
}

function qs(o) {
  return Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

// 通用请求；method 省略时按参数拼 query
function request(urlPath, method, body) {
  return new Promise((resolve) => {
    const u = new URL(urlPath.startsWith('http') ? urlPath : BASE + urlPath);
    const h = buildHeaders();
    let payload = null;
    if (body) {
      payload = JSON.stringify(body);
      h['Content-Type'] = 'application/json;charset=UTF-8';
      h['Content-Length'] = Buffer.byteLength(payload);
    }
    const r = https.request({
      hostname: u.hostname,
      path: u.pathname + u.search,
      method: method || 'GET',
      headers: h,
      timeout: 40000
    }, res => {
      let b = '';
      res.on('data', d => b += d);
      res.on('end', () => {
        let j;
        try { j = JSON.parse(b); } catch (e) { j = { _raw: b.slice(0, 800) }; }
        resolve(j);
      });
    });
    r.on('timeout', () => { r.destroy(); resolve({ status: -1, error: 'timeout' }); });
    r.on('error', e => resolve({ status: -1, error: e.message }));
    if (payload) r.write(payload);
    r.end();
  });
}

// GET + 自动注入公共参数
function api(params, urlPath, extra) {
  const p = Object.assign({
    clientType: 2,
    client_check_time: Date.now(),
    from: 'quark-study-mini',
    quarkToken: config.token
  }, params || {}, extra || {});
  return request(urlPath + '?' + qs(p));
}

// POST
function apiPost(params, urlPath, body) {
  const p = Object.assign({
    clientType: 2,
    client_check_time: Date.now(),
    from: 'quark-study-mini',
    quarkToken: config.token
  }, params || {});
  return request(urlPath + '?' + qs(p), 'POST', body);
}

// 文件下载（带缓存跳过）
function download(url, dest, minSize) {
  const min = minSize === undefined ? 512 : minSize;
  return new Promise(resolve => {
    if (fs.existsSync(dest) && fs.statSync(dest).size > min) {
      return resolve({ ok: true, cached: true, size: fs.statSync(dest).size });
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const mod = url.startsWith('https') ? https : http;
    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };
    const r = mod.get(url, {
      timeout: 30000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MicroMessenger/7.0.20 MiniProgramEnv/Windows',
        'Referer': BASE + '/'
      }
    }, res => {
      if (res.statusCode !== 200) { res.resume(); return fin({ ok: false, code: res.statusCode }); }
      const tmp = dest + '.part';
      const w = fs.createWriteStream(tmp);
      res.pipe(w);
      w.on('finish', () => {
        w.close();
        try { fs.renameSync(tmp, dest); fin({ ok: true, size: fs.statSync(dest).size }); }
        catch (e) { fin({ ok: false, code: 'rename' }); }
      });
      w.on('error', () => fin({ ok: false, code: 'write' }));
    });
    r.on('timeout', () => { r.destroy(); fin({ ok: false, code: 'timeout' }); });
    r.on('error', e => fin({ ok: false, code: e.code || 'error' }));
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// 文件名安全化（Windows 保留字符）
function safeName(s) {
  return String(s).replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function dateStr(ms) {
  return ms ? new Date(ms).toISOString().slice(0, 10) : '0000-00-00';
}

module.exports = {
  md5, buildHeaders, qs, request, api, apiPost,
  download, sleep, safeName, dateStr, BASE
};
