<p align="center">
  <a href="#宣传片">
    <img src="docs/media/banner-poster.jpg" alt="Velvet Hold'em" width="100%" />
  </a>
</p>

<div align="center">

<p>
  <strong>简体中文</strong> &nbsp;|&nbsp; <a href="README.en.md">English</a> &nbsp;|&nbsp; <a href="README.ja.md">日本語</a> &nbsp;|&nbsp; <a href="README.zh-TW.md">繁體中文</a>
</p>

<h3>把私人德州俱乐部的克制质感，搬进浏览器</h3>

<p>
  <a href="#宣传片">宣传片</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#一局流程">一局流程</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#核心亮点">核心亮点</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#博弈与教学思路">博弈思路</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#快速体验">快速体验</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#合规说明">合规说明</a>
</p>

<p>
  <img src="https://img.shields.io/badge/3D_Salon-WebGL_%2B_2D_Fallback-D4A853?style=flat-square&labelColor=0B0E10" alt="3D Salon" />
  <img src="https://img.shields.io/badge/Poker_AI-GTO_%2B_Safe_Exploit-1E6B4B?style=flat-square&labelColor=0B0E10" alt="GTO + Safe Exploit" />
  <img src="https://img.shields.io/badge/Runtime-CPU_Only_(No_GPU)-2A332E?style=flat-square&labelColor=0B0E10" alt="CPU Only" />
  <img src="https://img.shields.io/badge/Docker-One_Click_Deploy-2496ED?style=flat-square&labelColor=0B0E10" alt="Docker Ready" />
  <img src="https://img.shields.io/badge/License-PolyForm_Noncommercial_1.0.0-2A332E?style=flat-square&labelColor=0B0E10" alt="PolyForm Noncommercial 1.0.0" />
</p>

<br />

<p>
  为亲友约局与个人德扑进阶打造的 3D 实时多人无上限德州扑克。<br />
  没有花哨廉价的棋牌弹窗，也没有含糊其辞的简化规则——围绕「<strong>打开即入局，久玩不累眼，打完有长进</strong>」打磨每一处体验。
</p>

</div>

<br />

## 宣传片

<p align="center">
  <img src="docs/media/promo.webp" alt="Velvet Hold'em 完整 1 分钟实机宣传片（Three.js 3D 渲染 + 实机对局）" width="100%" />
  <br />
  <sub>
    完整 65 秒实机宣传片（真彩动态 WebP 主页直播） · 需要 1080p 含爵士 BGM 与物理筹码原声版请
    <a href="https://github.com/jianghao-jianghao-jianghao/newHoldem/raw/main/docs/media/promo.mp4"><strong>直接下载 / 播放原片（MP4）</strong></a>
  </sub>
</p>

<br />

<table>
  <tr>
    <td width="25%" valign="top">
      <strong>克制的 3D 俱乐部质感</strong><br />
      <sub>低饱和绿绒牌桌、胡桃木包边、立体筹码堆叠与双视角切换，移动端或无 3D 环境自动无缝回退 2D。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>严谨规则与懂适应的陪练</strong><br />
      <sub>完整遵循 WSOP / TDA 多级边池与短全下规则；陪练会基于 GTO 基准并随牌桌样本动态调整反制策略。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>局后复盘与个人打法画像</strong><br />
      <sub>13×13 策略矩阵、逐街 EV 损益评级、对手漏损剥削推演与六维性格雷达，边打边学。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>零门槛开局 · 纯 CPU 部署</strong><br />
      <sub>游客免登录即可建桌约局；邮箱验证码跨端同步战绩与成就；普通电脑或轻量服务器一键启动，无需显卡。</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/hero-table.jpg" alt="Velvet Hold'em 3D 丝绒牌桌主界面" width="100%" />
  <br />
  <sub>桌面端 3D 绿绒实景牌桌 · 移动端或低配环境自动回退至 2D 牌桌</sub>
</p>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 一局流程

从牌室入座、视角切换、全押摊牌到闲聊复盘，六段实录动图呈现完整一局的交互节奏：

<table>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-join.gif" alt="进大厅入座" width="100%" /><br />
      <strong>01 · 进厅入座</strong><br />
      <sub>3D 牌室大厅浏览在线桌，免登录一键入局</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-camera.gif" alt="双视角切换" width="100%" /><br />
      <strong>02 · 双视角切换</strong><br />
      <sub>经典 45° 与 90° 全局俯瞰平滑过渡</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-allin.gif" alt="全押与赢池特效" width="100%" /><br />
      <strong>03 · 全押打击</strong><br />
      <sub>光刃冲击波、筹码溅射与成就解锁</sub>
    </td>
  </tr>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-showdown.gif" alt="全下摊牌" width="100%" /><br />
      <strong>04 · 全下摊牌</strong><br />
      <sub>全员全下自动发牌，多级边池结算</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-chat.gif" alt="牌桌闲聊" width="100%" /><br />
      <strong>05 · 沙龙闲聊</strong><br />
      <sub>表情短语合一，AI 陪练自然接话</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-analytics.gif" alt="账簿与复盘" width="100%" /><br />
      <strong>06 · 账簿复盘</strong><br />
      <sub>策略矩阵、漏损推演与手牌回放</sub>
    </td>
  </tr>
</table>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 核心亮点

<table>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/allin-burst.jpg" alt="ALL-IN 打击光刃与筹码溅射" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h4>克制牌桌质感 × 打击动效与物理声效</h4>
      <p>低饱和祖母绿绒面搭配胡桃木包边与黄铜饰钉，高对比度原创双头 <code>J / Q / K</code> 宫廷牌面与 <code>D / SB / BB</code> 指示物清晰耐看。</p>
      <p>全押与赢池时在头像上方呈现动态光刃、双层冲击波与立体筹码喷泉；每次下注按筹码面值实时合成不同质感的物理碰撞声，按 <kbd>M</kbd> 一键静音音效与轻爵士 BGM。</p>
    </td>
  </tr>
  <tr>
    <td width="42%" valign="middle">
      <h4>严谨德扑规则 × 教学级复盘工作台</h4>
      <p>完整支持 2–10 人桌、多人全下多级边池、超额未跟注退还、中途离桌死钱守恒、短全下不重开加注（Rule 47），以及局间补码与出局重买。</p>
      <p>打完即可打开复盘工作台：查看每一街的决策质量与期望损益、在 <strong>13×13 手牌策略矩阵</strong> 中对照均衡频率、用 <strong>Node-Lock</strong> 推演针对不同对手漏损的调整方向，把“凭感觉打牌”变成可验证的直觉。</p>
    </td>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/showdown.jpg" alt="摊牌亮牌与动态段位光环" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/profile-achievements.jpg" alt="30 枚荣誉与趣事勋章陈列" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h4>30 枚趣味勋章 × 玩家性格雷达 × 无门槛约局</h4>
      <p>不登录就能直接开房约局或人机练牌；需要跨设备保存战绩时，点击右上角通过<strong>邮箱验证码</strong>登录即可同步个人中心，登录前游客期解锁的成就也会自动合并。</p>
      <p>个人中心根据真实牌局生成<strong>六维打法雷达</strong>（入池活跃、翻前主动、翻后进攻、持续施压、摊牌胜率、决策纪律）与针对性改进建议；勋章馆收录 <strong>30 枚</strong>经典德扑荣誉与牌桌彩蛋，头像外圈随青铜至钻石段位实时流转光环。</p>
    </td>
  </tr>
</table>

<br />

<p align="center">
  <img src="docs/media/analytics-panels.jpg" alt="牌局账簿与复盘面板" width="100%" />
  <br />
  <sub>牌局账簿与复盘 · 局内排行 · 筹码走势 · 分街底池 · 六维雷达与对手观察 · 13×13 策略矩阵与剥削推演</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/topdown.jpg" alt="俯瞰全局视角" width="100%" /><br />
      <sub>俯瞰全局视角 · 立体筹码柱与盲位指示物</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/card-showcase.png" alt="原创宫廷牌面图鉴" width="100%" /><br />
      <sub>原创双头宫廷人像与内置牌型速查图鉴</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/chat.jpg" alt="牌桌闲聊" width="100%" /><br />
      <sub>极简沙龙闲聊 · 表情与快捷短语合一</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/lobby.jpg" alt="3D 牌室大厅" width="100%" /><br />
      <sub>3D 牌室大厅 · 自定义盲注与房号邀约</sub>
    </td>
  </tr>
</table>

<details>
<summary>查看更多实机截图（赢池成就弹窗 · 俱乐部徽章与形象定制）</summary>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/win-achievement.jpg" alt="赢池结算与成就解锁通知" width="100%" /><br />
      <sub>赢池飘字与右上角成就解锁通知</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/profile-avatar.jpg" alt="形象设置与俱乐部徽章" width="100%" /><br />
      <sub>7 款俱乐部徽章与自定义头像上传</sub>
    </td>
  </tr>
</table>

</details>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 博弈与教学思路

市面上大多数开源德扑项目要么只做到随机出牌的“玩具陪练”，要么重度依赖离线求解器与显卡算力。Velvet Hold'em 的核心设计思路是把**均衡底线、动态剥削、复盘闭环与轻量化运行**放到同一张牌桌上：

- **以 GTO 均衡作为防线**：陪练具备 6 人桌 / 单挑位置意识、短码推弃纪律、牌面范围/坚果优势判断、阻断牌选择与几何下注思维，避免机械跟注或无脑全下。
- **小样本保守、大样本精准剥削**：参考不完全信息博弈中的 **Restricted Nash Response（受限纳什应对）** 与贝叶斯先验收缩思想——刚入桌时陪练贴近均衡防止被钓鱼，随着牌局样本累积，自动识别过度弃牌、跟注站、疯狂偷鸡、高频持续下注等倾向并平滑切入针对性反制。
- **从“打完就忘”到“每局有反馈”**：对局中自动沉淀手牌证据，局后直接以 13×13 策略热力图、EV 损益评级和六维性格雷达呈现短板；支持按需接入外部大模型提供中文教练点评与牌桌互动，不配置密钥也能完整离线体验。
- **纯 CPU 轻量优先**：所有核心博弈计算、复盘求解与数据持久化都在普通 CPU 上毫秒级完成，个人电脑与低配云主机均可流畅运行，不把 GPU 当作前提条件。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/media/architecture-light.svg" />
    <img src="docs/media/architecture-dark.svg" alt="Velvet Hold'em 系统架构图" width="100%" />
  </picture>
  <br />
  <sub>
    面向开发者与 AI Agent 的英文架构文档、模块说明及开发规范请移步
    <a href="docs/ARCHITECTURE.md"><strong>Architecture Guide</strong></a> 与
    <a href="docs/DEVELOPER_GUIDE.md"><strong>Developer Handbook</strong></a>
  </sub>
</p>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 导出手牌给 AI 复盘

在 PC 端打开「本场牌局复盘」。右上角的「导出本场 JSON」下载当前可复盘的手牌，某一局详情里的「导出本手 JSON」只下载该局。房间保留最近 50 手，导出范围限于你参与且仍在复盘列表中的已结束牌局。按钮显示本次导出的手数。

下载在浏览器本地完成。JSON 使用座位号代替昵称和账号 ID，保留自己的底牌及已公开的对手底牌，未亮牌的对手底牌为 `null`。分享前请留意文件中包含你的底牌和输赢。

- 文件格式为 `schemaVersion: 1`，单手和多手都使用 `hands` 数组，金额单位为筹码，除以 `bigBlind` 可换算为 BB。
- `heroSeat` 和 `buttonSeat` 标记自己和庄家。`players` 记录位置、起止筹码和净盈亏，`board` 按翻牌、转牌和河牌分开。牌面如 `As`、`Th`、`Qd`、`7c`，花色依次为黑桃、红桃、方片、草花。
- `actions` 按实际顺序记录盲注、过牌、下注、加注、跟注、弃牌和退款。`amountAdded` 是本次投入，退款为负数。`streetTotal` 是该玩家本街累计投入。全下用 `allIn` 单独标记，跟注打光仍记为 `call`。
- 每次决策前，`toCall` 是实际可跟注额，`contestablePot` 扣除了对手超出跟注者筹码上限的部分，`effectiveStack` 是与仍在局中最深对手的有效筹码，含本街已投入部分。`canRaise` 标记是否还能下注或加注。旧记录若只有 `potTimeline`，可能缺少过牌和弃牌。

可以把文件交给 AI，并附上这段要求。

> 按手牌编号逐街分析我的每个决策。只使用当时可见的公共牌、我的底牌和此前的行动。先隐藏后续发牌、对手摊牌和最终输赢，说明对手可能的范围、位置、有效筹码、底池赔率与阻断牌，再比较可选行动。最后列出最值得复查的三处决策，注明哪些结论依赖对手范围假设。

默认翻前范围和翻后频率是训练用估计。仅剩一名对手时，转牌会枚举 45,540 种对手底牌和河牌组合，河牌会枚举 990 种对手底牌。组合权重取决于当前街假设的对手范围。翻牌和多人底池使用固定种子的抽样估算，调换底牌顺序不影响结果。复盘以决策时点为基准，弃牌 EV 为 0。仅剩一名对手且跟注后直接摊牌时，跟注 EV 等于底池份额乘以跟注后的可赢底池，再减去跟注成本。除确定平分等特殊情况外，份额取决于范围假设。若仍有行动的价值未知，EV 损失显示为未求解。Node-Lock 只模拟频率偏移，收益为启发式估计。对照求解器时，请同时核对人数、位置、筹码深度、抽水和下注树。

## 翻牌、转牌和河牌的局部求解与行动 EV

机器人和 PC 复盘共用局部求解器。单挑时，若仍能加注、当前街至多发生一次下注且未确定平分，程序按 [CFR+ 论文](https://arxiv.org/pdf/1407.5042) 交替更新双方策略，使用延迟线性加权平均。多人底池、面对反加以及翻牌在不利位置向翻前加注者领打等场景沿用本地策略。过牌后面对对手的首次下注可以进入局部求解。

| 当前街 | 首次下注候选 | 迭代轮数 | 计算范围 |
| --- | --- | --- | --- |
| 翻牌 | 约 33%、67% 池 | 128、256 或 384 | 12 个牌力组，允许加注及再加注。以 49 组转河牌样本估算摊牌收益。 |
| 转牌 | 约 33%、75%、125% 池 | 64 或 128 | 6 个牌力组，最多一次加注。枚举全部河牌，按 8 类牌面共用后续策略。 |
| 河牌 | 约 33%、75%、125% 池 | 192 至 3,072 | 12 或 24 个牌力组，最多一次加注，完整枚举对手组合。 |

- **范围和阻断**　双方范围随位置、筹码深度、公共牌、行动与投入更新，不读取对手底牌。求解先按公共信息构建双方的策略，再按当前手牌排除冲突、计入平分，计算每个行动从此刻起的增量 EV。程序按有效筹码封顶，合并重复尺度，不扣抽水。
- **翻牌抽样**　将剩余 49 张牌按牌面确定的随机种子打乱，首尾相连，取相邻的两张牌组成样本。每张牌出现两次。双方按这些未来牌面的平均摊牌排名分组。模型未展开转牌和河牌的下注过程。跟注后的权益实现按位置、剩余筹码与对局胜率估算，全下后不再折减。直接摊牌胜率单独报告，不含这项修正。
- **转牌枚举**　从公共信息看有 48 张可能的河牌，去掉本手两张底牌后剩 46 张。再排除对手底牌，每个合法对手组合有 44 张河牌，合计 45,540 种结果。每个组合都参与行动 EV 计算。河牌按成花、配对和点数分组，每个转牌牌力组在河牌再拆为两个子组。转牌过牌后对手的下注以及河牌下注简化为约 75% 池。
- **迭代与误差**　树内双方最优回应增益合计达到阈值或轮数到达上限时停止。单独求解河牌时，底池达到 24 BB 改用 24 组。常规上限 768 轮，底池达到 24 BB 或跟注额超过半池时上限 3,072 轮。该指标只衡量当前抽象树内平均策略的收敛情况，不含抽样、范围假设与后续频率调整造成的误差。
- **频率与评分**　具体手牌先排除距最佳 EV 超过底池 2.5% 的行动，再对部分翻牌局面调整频率。近似等价时偏向较小下注。深筹码过牌后遇到下注，若跟注和加注均有正 EV，保留适量跟注及强听牌半诈唬。最高频行动与估算 EV 最高的行动可能不同。PC 复盘按实际金额评分，树外尺度显示未求解，不计入准确率。矩阵其余格保留参考频率。
- 单挑翻前全下且有行动历史时，复盘按假设范围分层抽样 8,192 次估算摊牌份额，按跟注与弃牌的估算 EV 比较。

## 复现实战模拟

安装依赖后运行 `npm run test:simulation`。默认在单挑 100BB、六人 100BB 和六人 12BB 三种牌桌各模拟 1,000 手，每手重置筹码。发牌和行动各用独立的固定随机序列，不连接数据库或外部服务。运行 `npm run test:simulation -- 100` 可以缩短到每桌 100 手，使用 `npm run test:simulation -- 34000` 可跑 102,000 手。底牌顺序检查最多抽取 1,000 个局面。

脚本核对筹码结算、行动权限和复盘记录，统计大盲面对小额开池、翻牌领打及过牌加注的机会与次数，并验证交换底牌顺序后胜率和行动频率一致。这些数据适合检查版本变化，不用于估算对真人的胜率。

跨版本单挑时，在修改代码**之前**保存可信的旧版机器人模块，然后用新版执行换座测试。第二条命令跳过前 120,000 副牌，用后续 50,000 副牌各打两次。第三条命令再用不重叠的 50,000 副牌复测。每次重置为 100 BB，固定牌序和各座位的随机流。以一副牌换座后的平均净收益作为一个样本，计算每百手大盲数和近似 95% 置信区间。脚本会直接加载指定模块，请只使用自己的可信构建。

    npx esbuild server/botAi.ts --bundle --platform=node --format=esm --outfile=before-cfr.mjs
    node --import tsx scripts/compare-bots.ts ./before-cfr.mjs 50000 120000
    node --import tsx scripts/compare-bots.ts ./before-cfr.mjs 50000 170000

### 可选 AI 建议

默认关闭。使用 DeepSeek 时在服务端设置 `DEEPSEEK_API_KEY`、`AI_BOT_ENHANCEMENT=true` 和 `DEEPSEEK_BOT_MODEL=deepseek-flash` 后重启。其他服务用 `BOT_AI_PROVIDER` 选择，填写 `BOT_AI_MODEL` 和 `BOT_AI_API_KEY`。本机回环地址允许无密钥的 HTTP，远程地址要求 HTTPS 和密钥。`BOT_AI_BASE_URL` 填写 `/chat/completions` 前的地址前缀，覆盖地址时请显式提供对应服务的密钥。

提供 `deepseek`、`openai`、[`gemini`](https://ai.google.dev/gemini-api/docs/openai)、[`claude`](https://platform.claude.com/docs/en/api/openai-sdk)、[`ollama`](https://docs.ollama.com/api/openai-compatibility)、[`lmstudio`](https://lmstudio.ai/docs/developer/openai-compat)、[`qwen`](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) 和 `custom` 配置。后两者需要指定地址前缀。模型须支持所用的 Chat Completions 请求参数并返回 JSON。密钥只在服务端使用，项目不打包模型权重。

`BOT_STRATEGY_MODE` 控制机器人策略。默认 `balanced` 将 AI 对单类组合的权重修正限制在 ±16% 内，`practice` 为 ±23%，`exploit` 为 ±30%。`gto` 关闭画像调整和模型建议。对手样本少时，系统会降低画像的影响。

- **数据与费用**　翻后单挑、底池至少 8 BB、仍可加注且无确定摊牌结果时，服务可发送机器人自己的两张牌、公共牌、匿名行动线、筹码、局部策略和对手汇总统计。请求不含账号、昵称、聊天或对手底牌。练习桌还会在观察满 12 手后异步更新画像，通常每增加 12 手刷新一次，有效期 30 分钟，只发送汇总统计。两类请求均可能计费。
- **决策校验**　模型可以建议范围权重、行动和相对下注尺度。本地引擎复用相同随机数重算，不接收模型指定的 EV 或筹码金额。有局部解时，新行动必须在调整后有正频率，且在原范围和调整后范围下均距最佳 EV 不超过底池 1%。没有局部解时需要本地策略确认。非法、无效、超时或未通过校验的建议回退到本地行动。
- **耗时与部署**　翻后使用最多两个后台工作线程，最多排队 16 项。先得到本地结果，已求解的局面向模型提供候选尺度、行动 EV、频率与求解范围。模型请求默认等待 3.3 秒，按剩余预算缩短，给重新求解留出时间。服务从轮到机器人开始计时，排队、思考动画、请求和重算共用最多 4.45 秒，临近牌桌倒计时时会提前结束。届时优先采用已有本地结果，必要时用合法保底行动。系统过载和网络传输可能影响实际显示时间。生产部署请保留 `dist/server.mjs` 同目录的 `decision-worker.mjs`。`/api/metrics` 可查看超时、回退、重算和超过 5 秒的次数。

以下两项合成测试独立于牌桌开关，**会调用所配置的模型，可能产生费用**。首项含 12 次局面请求和 2 次画像请求，第二项仅选取本地至少两个行动频率各达 10% 的 12 个局面。普通单元测试和大规模对打不使用线上模型。

    node --import tsx scripts/compare-advisor.ts --live 12 3300 --profiles
    node --import tsx scripts/compare-advisor.ts --live 12 3300 --mixed

## 快速体验

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Docker Compose（推荐 · 纯 CPU）</strong><br />
      <sub>一条命令完成构建、启动与本地数据持久化</sub>
      <pre lang="bash">git clone https://github.com/jianghao-jianghao-jianghao/newHoldem.git
cd newHoldem
cp .env.example .env
docker compose up -d --build</pre>
    </td>
    <td width="50%" valign="top">
      <strong>本地直接运行（Node.js &gt;= 22.5）</strong><br />
      <sub>零配置启动完整多人牌桌、陪练与复盘功能</sub>
      <pre lang="bash">git clone https://github.com/jianghao-jianghao-jianghao/newHoldem.git
cd newHoldem
npm install
npm run dev</pre>
    </td>
  </tr>
</table>

启动后浏览器打开 `http://localhost:3000` 即可直接入座或创建私人房间。

<br />

**快捷键与手势**（聊天输入或弹窗打开时自动暂停）：

<p>
  <kbd>F</kbd> 弃牌 &nbsp;·&nbsp;
  <kbd>C</kbd> / <kbd>Space</kbd> 让牌或跟注 &nbsp;·&nbsp;
  <kbd>R</kbd> 下注 / 加注 &nbsp;·&nbsp;
  <kbd>N</kbd> / <kbd>Enter</kbd> 下一局 &nbsp;·&nbsp;
  <kbd>T</kbd> 闲聊 &nbsp;·&nbsp;
  <kbd>M</kbd> 静音音效与配乐 &nbsp;·&nbsp;
  <kbd>Esc</kbd> 关闭面板 &nbsp;·&nbsp;
  <strong>单击头像</strong> 查看档案与勋章 &nbsp;·&nbsp;
  <strong>双击对手</strong> 轻敲提醒
</p>

<details>
<summary>可选配置说明（邮箱发信 / AI 教练 / 公网反代）</summary>

<br />

默认不填任何密钥即可完整游玩、建桌与复盘；如需启用真实邮箱登录或大模型教练，复制 `.env.example` 为 `.env` 按需填写即可：

- **真实邮箱验证码登录**：配置 `SMTP_*`（支持 QQ 邮箱等标准 SMTP）或 `RESEND_API_KEY`。
- **AI 性格画像 / 教练点评 / 陪练聊天**：配置 `DEEPSEEK_API_KEY` 或 `GEMINI_API_KEY`（二选一或同时配置均可）。
- **公网 HTTPS / WSS 部署**：参考 [deploy/nginx.conf.example](deploy/nginx.conf.example)，并在 `.env` 中设置 `TRUST_PROXY=1` 与随机长串 `AUTH_SESSION_SECRET`。
- **Windows + WSL2 Docker 提示**：可在 `C:\Users\<用户名>\.wslconfig` 的 `[wsl2]` 下增加 `vmIdleTimeout=-1`，避免 WSL2 闲置休眠导致本地端口断开。

</details>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 合规说明

本项目采用 [PolyForm Noncommercial License 1.0.0](LICENSE)（**仅限非商业用途**），专为软件工程学习、博弈算法研究与亲友免费娱乐打造。所有筹码与积分均为无货币价值的虚拟演练数值，不含任何支付、充值、提现或抽水通道；**严禁用于任何商业营利、赌博或违法用途**，违规部署与使用后果自负。

完整条款请参阅 [合规与免责声明（DISCLAIMER.md）](DISCLAIMER.md)。

<br />

<div align="center">
  <sub>Licensed under <a href="LICENSE">PolyForm Noncommercial 1.0.0</a> · <a href="DISCLAIMER.md">合规与免责声明</a> · Velvet Hold'em</sub>
</div>
