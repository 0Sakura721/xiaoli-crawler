# 小力学伴 · 学习数据爬取工具

从微信小程序「小力学伴」抓取个人学习数据的完整工具链。抓取考试记录、试卷题目、答题卡扫描件，按学期与科目自动归档。

> 仅用于导出自己的学习数据。请自行确认使用边界。

## 数据源

后端是 `m.nicezhuanye.com` 的 H5 服务，小程序本身是个 webview 壳。

请求需要两个关键凭证：

- **nzyToken** — 存在微信 webview 的 Session Storage 里，登录时下发
- **function 签名** — `md5("c7d2186b-" + 毫秒时间戳 + "-" + 出口IP + "-e61e5de967c5")`

签名里的出口 IP 必须和请求时的公网 IP 一致，所以脚本会先探测一次。

## 环境要求

- Node.js ≥ 18
- Windows（仅 `get-token.js` 需要，它读微信本地缓存）
- 微信已登录并打开过该小程序

## 快速开始

```bash
# 1. 提取 token（Windows，需微信已登录小程序）
node src/get-token.js

# 2. 设置环境变量
export NZY_TOKEN=你的token
export NZY_IP=你的出口IP      # 可选，00-init 会自动探测

# 3. 按顺序执行
node src/00-init.js           # 校验 token，拉学生信息
node src/01-discover-exams.js # 枚举全部考试
node src/02-crawl-exams.js    # 抓取科目数据（最耗时）
node src/03-organize.js       # 归档 + 生成 README
node src/04-selfcheck.js      # 自检
```

## 各步骤做什么

| 步骤 | 脚本 | 说明 |
|---|---|---|
| -1 | `get-token.js` | 从微信 leveldb 抠 nzyToken，解析 Session Storage |
| 0 | `00-init.js` | 探测出口 IP、校验 token、拉学生身份 |
| 1 | `01-discover-exams.js` | 双路并集枚举考试（成绩等级列表 + 错题本滚动窗口） |
| 2 | `02-crawl-exams.js` | 逐场逐科抓取：作答、解析、正确答案、整卷题目、答题卡 |
| 3 | `03-organize.js` | 按学期/科目性质/科目/考试分层，生成各级 README |
| 4 | `04-selfcheck.js` | 完整性报告 |

## 输出结构

```
output/
├─ README.md
├─ _identity.json          学生身份与出口 IP
├─ _exams.json             考试清单
├─ _index.json             抓取索引与统计
└─ 考试记录/
   └─ <学年-学期>/
      ├─ 必考科目/   语文 数学 英语
      ├─ 选考科目/   物理 化学 地理
      └─ 学考科目/   其余
         └─ <科目>/
            └─ <日期>_<考试名>/
               ├─ 00_作答与成绩.json
               ├─ 01_试卷题目/  题目.json · 试卷.html · 图片/
               ├─ 02_答题卡/    整卡_第N页.jpg · 整卡信息.json
               └─ 03_题型分析.json
```

## 考试枚举的原理

小程序没有"列出我所有考试"的接口。考试 ID 散落在两个地方，需要取并集：

**A. 成绩等级列表** — `/api/analysis/data/exam/student/weChat/scoreLevel`

传一个锚点 examId + 科目，返回该科有成绩的全部历史考试。锚点用 `plan/student/latest` 拿最新一场即可。

**B. 错题本** — `/api/exam/own/wrong/student/list`

按科目查错题，返回按考试分组的结果。这个接口限制单次时间跨度不超过 180 天，所以要从最早时间开始滚动扫窗口。

两路结果按 examId 去重合并。单靠 A 会漏掉没出成绩的考试，单靠 B 会漏掉全对的考试。

## 关键接口

| 用途 | 接口 |
|---|---|
| 学生信息 | `/api/base/data/export/student/common/info` |
| 考试列表（锚点） | `/api/exam/plan/student/latest` |
| 成绩等级 | `/api/analysis/data/exam/student/weChat/scoreLevel` |
| 错题本 | `/api/exam/own/wrong/student/list` |
| 考试报告可用性 | `/api/analysis/data/exam/student/weChat/info` |
| 科目 paperId | `/api/analysis/data/exam/student/weChat/courseInfo` |
| 本人作答 | `/api/analysis/data/exam/student/weChat/paper/question` |
| 逐题解析 | `/api/analysis/data/exam/student/weChat/result/question/analysis` |
| 正确答案 | `/api/analysis/data/monitor/exam/item/student/question/error/analysis` |
| **整卷题目** | `/api/tiku/own/paper/detail` |
| 得分率 | `/api/analysis/data/monitor/exam/student/scoreRate` |
| **答题卡（发起）** | `/api/exam/answerCard/view/student/new/async` |
| **答题卡（轮询）** | `/api/common/my/async?uuid=xxx` |

## 几个容易踩的坑

**statId 不是固定的**

同一场考试可能有多个统计口径（`statId` 0/1/2/3），部分会被撤回返回 `10024`。脚本按 0→3 逐个探测，取第一个可用的。

**classId 会变**

学生升年级后 `classId` 变了，但历史考试记录仍挂在旧 classId 下。必须用 `weChat/info` 返回的 `classId`，不能用当前的。

**题干拿不到多半是数据源没有**

`/api/tiku/own/paper/detail` 返回的 `question.stem` 是否为空，取决于 `questionStatus`：

- `questionStatus=1` — 原卷已录入题库，有题干
- `questionStatus=0` — 只上传了答题卡，题库里没有题目

这种情况下换任何接口都拿不到，不是抓取方法的问题。

**答题卡要两步**

```js
// 发起任务
POST /api/exam/answerCard/view/student/new/async  → 返回 uuid
// 轮询（注意不是原接口）
GET  /api/common/my/async?uuid=xxx                → status=40 时拿 answerCardList
```

拿到的是 `answerCardList[].filePath`，指向 `upload/answerCard/correct/...`，是整页扫描件。不要用逐题的 `saveFileUrl`，那是切片，大部分没生成。

## 配置

全部走环境变量，或改 `lib/config.js`：

| 变量 | 说明 | 默认 |
|---|---|---|
| `NZY_TOKEN` | 登录 token | 必填 |
| `NZY_IP` | 出口 IP | 自动探测 |
| `NZY_BASE` | 后端地址 | `https://m.nicezhuanye.com` |
| `NZY_CDN` | 文件 CDN | `https://cdn.dongni100.com` |
| `OUTPUT_ROOT` | 输出目录 | `./output` |
| `CHOSEN_COURSES` | 选考科目 | `物理,化学,地理` |
| `DELAY_API` | 接口间隔(ms) | `120` |

## 兼容性

接口可能随小程序版本变化。如果某个步骤报参数校验错误，用 `--limit 1` 先跑单场调试，对照 `src/02-crawl-exams.js` 里的字段名。

调试技巧：所有响应都是 `{status, message, data, error}` 结构。`status=0` 成功，`10001` 参数错误（`message` 里会列出缺哪个字段），`10024` 报告撤回，`10051` 登录过期，`10056` 角色切换，`10057` 无权限。
