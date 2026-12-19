<p align="center">
  <a href="#宣傳影片">
    <img src="docs/media/banner-poster.jpg" alt="Velvet Hold'em" width="100%" />
  </a>
</p>

<div align="center">

<p>
  <a href="README.md">简体中文</a> &nbsp;|&nbsp; <a href="README.en.md">English</a> &nbsp;|&nbsp; <a href="README.ja.md">日本語</a> &nbsp;|&nbsp; <strong>繁體中文</strong>
</p>

<h3>將私人德州撲克俱樂部的低調質感，帶進瀏覽器</h3>

<p>
  <a href="#宣傳影片">宣傳影片</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#對局流程">對局流程</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#核心亮點">核心亮點</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#博弈與教學理念">博弈理念</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#快速體驗">快速體驗</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#合規聲明">合規聲明</a>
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
  專為親友揪團與個人德州撲克進階練習打造的 3D 即時多人無限注德州撲克。<br />
  沒有花俏廉價的桌遊彈出視窗，也沒有含糊的簡化規則——以「<strong>開啟即入座、久玩不累眼、打完有收穫</strong>」為核心，打磨每一處體驗。
</p>

</div>

<br />

## 宣傳影片

<p align="center">
  <img src="docs/media/promo.webp" alt="Velvet Hold'em 完整 1 分鐘實機宣傳影片（Three.js 3D 渲染與實際對局）" width="100%" />
  <br />
  <sub>
    完整 65 秒實機宣傳影片（全彩動態 WebP 直接預覽） · 如需 1080p 含爵士 BGM 與實體籌碼音效版本，請
    <a href="https://github.com/jianghao-jianghao-jianghao/newHoldem/raw/main/docs/media/promo.mp4"><strong>直接下載 / 播放原始影片（MP4）</strong></a>
  </sub>
</p>

<br />

<table>
  <tr>
    <td width="25%" valign="top">
      <strong>低調的 3D 俱樂部質感</strong><br />
      <sub>低飽和綠色絨布牌桌、胡桃木包邊、立體籌碼堆疊與雙視角切換；行動裝置或不支援 3D 的環境會自動無縫切換為 2D。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>嚴謹規則與適應型陪練</strong><br />
      <sub>完整遵循 WSOP / TDA 多層邊池與短碼全下規則；陪練以 GTO 為基準，隨牌桌樣本動態調整應對策略。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>賽後覆盤與個人打法分析</strong><br />
      <sub>13×13 策略矩陣、逐街 EV 損益評級、對手策略漏洞的剝削推演與六維打法雷達，邊打邊學。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>零門檻開局 · 純 CPU 部署</strong><br />
      <sub>訪客免登入即可開桌揪團；電子郵件驗證碼可跨裝置同步戰績與成就；一般電腦或輕量伺服器一鍵啟動，無需 GPU。</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/hero-table.jpg" alt="Velvet Hold'em 3D 絲絨牌桌主畫面" width="100%" />
  <br />
  <sub>桌面版 3D 綠色絨布實景牌桌 · 行動裝置或低規格環境自動切換至 2D 牌桌</sub>
</p>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 對局流程

從牌室入座、視角切換、全下攤牌到聊天與覆盤，六段實機 GIF 呈現完整對局的互動節奏：

<table>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-join.gif" alt="進入大廳並入座" width="100%" /><br />
      <strong>01 · 進廳入座</strong><br />
      <sub>3D 牌室大廳瀏覽線上牌桌，免登入一鍵入座</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-camera.gif" alt="雙視角切換" width="100%" /><br />
      <strong>02 · 雙視角切換</strong><br />
      <sub>經典 45° 與 90° 全局俯瞰平滑切換</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-allin.gif" alt="全下與贏得底池特效" width="100%" /><br />
      <strong>03 · 全下特效</strong><br />
      <sub>光刃衝擊波、籌碼飛濺與成就解鎖</sub>
    </td>
  </tr>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-showdown.gif" alt="全下攤牌" width="100%" /><br />
      <strong>04 · 全下攤牌</strong><br />
      <sub>全員全下後自動發牌，結算多層邊池</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-chat.gif" alt="牌桌聊天" width="100%" /><br />
      <strong>05 · 沙龍聊天</strong><br />
      <sub>表情符號與快捷用語合一，AI 陪練自然接話</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-analytics.gif" alt="牌局帳簿與覆盤" width="100%" /><br />
      <strong>06 · 帳簿覆盤</strong><br />
      <sub>策略矩陣、漏洞推演與手牌重播</sub>
    </td>
  </tr>
</table>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 核心亮點

<table>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/allin-burst.jpg" alt="ALL-IN 光刃與籌碼飛濺特效" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h4>低調牌桌質感 × 動態特效與物理音效</h4>
      <p>低飽和祖母綠絨面搭配胡桃木包邊與黃銅飾釘；高對比原創雙頭 <code>J / Q / K</code> 宮廷牌面與 <code>D / SB / BB</code> 掛牌清晰耐看。</p>
      <p>全下與贏得底池時，頭像上方會顯示動態光刃、雙層衝擊波及立體籌碼噴泉；每次下注依籌碼面額即時合成不同質感的碰撞音效，按 <kbd>M</kbd> 一鍵靜音音效及輕爵士 BGM。</p>
    </td>
  </tr>
  <tr>
    <td width="42%" valign="middle">
      <h4>嚴謹德州撲克規則 × 教學級覆盤工作台</h4>
      <p>完整支援 2–10 人桌、多人全下的多層邊池、未獲跟注的超額下注退還、中途離桌的死錢守恆、短碼全下不重新開放加注（Rule 47），以及局間補充籌碼與出局重買。</p>
      <p>對局結束後即可開啟覆盤工作台，查看每一街的決策品質與期望損益，在 <strong>13×13 手牌策略矩陣</strong> 中對照均衡頻率，並用 <strong>Node-Lock</strong> 推演因應不同對手策略漏洞的調整方向，把「憑感覺打牌」化為可驗證的直覺。</p>
    </td>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/showdown.jpg" alt="攤牌亮牌與動態段位光環" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/profile-achievements.jpg" alt="30 枚榮譽與趣味勳章展示" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h4>30 枚趣味勳章 × 玩家打法雷達 × 零門檻揪團</h4>
      <p>免登入即可直接開房揪團或與電腦陪練；需要跨裝置儲存戰績時，點選右上角，以<strong>電子郵件驗證碼</strong>登入即可同步個人中心，登入前訪客期間解鎖的成就也會自動合併。</p>
      <p>個人中心根據實際對局產生<strong>六維打法雷達</strong>（入池活躍度、翻前主動性、翻後進攻性、持續施壓、攤牌勝率、決策紀律）與針對性改善建議；勳章館收錄 <strong>30 枚</strong>經典德州撲克榮譽與牌桌彩蛋，頭像外圈隨青銅至鑽石段位即時流轉光環。</p>
    </td>
  </tr>
</table>

<br />

<p align="center">
  <img src="docs/media/analytics-panels.jpg" alt="牌局帳簿與覆盤面板" width="100%" />
  <br />
  <sub>牌局帳簿與覆盤 · 局內排名 · 籌碼走勢 · 各街底池 · 六維雷達與對手觀察 · 13×13 策略矩陣與剝削推演</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/topdown.jpg" alt="俯瞰全局視角" width="100%" /><br />
      <sub>俯瞰全局視角 · 立體籌碼堆疊與盲注位置指示物</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/card-showcase.png" alt="原創宮廷牌面圖鑑" width="100%" /><br />
      <sub>原創雙頭宮廷人像與內建牌型速查圖鑑</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/chat.jpg" alt="牌桌聊天" width="100%" /><br />
      <sub>極簡沙龍聊天 · 表情符號與快捷用語合一</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/lobby.jpg" alt="3D 牌室大廳" width="100%" /><br />
      <sub>3D 牌室大廳 · 自訂盲注與房間代碼邀請</sub>
    </td>
  </tr>
</table>

<details>
<summary>查看更多實機截圖（贏得底池成就通知 · 俱樂部徽章與個人形象自訂）</summary>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/win-achievement.jpg" alt="贏得底池結算與成就解鎖通知" width="100%" /><br />
      <sub>贏得底池的浮動文字與右上角成就解鎖通知</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/profile-avatar.jpg" alt="形象設定與俱樂部徽章" width="100%" /><br />
      <sub>7 款俱樂部徽章與自訂頭像上傳</sub>
    </td>
  </tr>
</table>

</details>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 博弈與教學理念

許多公開的德州撲克專案不是只有隨機出牌的簡易陪練，就是高度依賴離線求解器與 GPU 運算。Velvet Hold'em 的核心設計理念是將**均衡基準、動態剝削、覆盤回饋循環與輕量化執行**整合在同一張牌桌上：

- **以 GTO 均衡為防線**：陪練具備 6 人桌 / 單挑的位置意識、短碼推棄紀律、牌面範圍與堅果牌優勢判斷、阻擋牌選擇及幾何下注思維，避免機械式跟注或盲目全下。
- **小樣本保守、大樣本精準剝削**：參考不完全資訊博弈中的 **Restricted Nash Response（受限納許應對）** 與貝氏先驗收縮概念——剛入桌時陪練貼近均衡以避免落入陷阱，隨對局樣本累積，自動辨識過度棄牌、跟注站、過度詐唬、高頻持續下注等傾向，並平滑切換至針對性應對策略。
- **從「打完就忘」到「每局都有回饋」**：對局中自動累積手牌證據，局後直接以 13×13 策略熱圖、EV 損益評級和六維打法雷達呈現弱點；支援視需求串接外部大型語言模型，提供中文教練點評及牌桌互動，即使未設定 API 金鑰也能完整離線體驗。
- **純 CPU 輕量優先**：所有核心博弈計算、覆盤求解與資料持久化均在一般 CPU 上以毫秒級完成，個人電腦與低規格雲端主機皆可流暢執行，不以 GPU 為必要條件。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/media/architecture-light.svg" />
    <img src="docs/media/architecture-dark.svg" alt="Velvet Hold'em 系統架構圖" width="100%" />
  </picture>
  <br />
  <sub>
    提供開發者與 AI Agent 的英文架構文件、模組說明及開發規範，請參閱
    <a href="docs/ARCHITECTURE.md"><strong>Architecture Guide</strong></a> 與
    <a href="docs/DEVELOPER_GUIDE.md"><strong>Developer Handbook</strong></a>
  </sub>
</p>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 匯出手牌給 AI 覆盤

在桌面端開啟「本場牌局覆盤」。右上角的「匯出本場 JSON」會下載目前可覆盤的手牌，單一局詳情中的「匯出本手 JSON」則只下載該局。房間保留最近 50 手，匯出範圍限於你參與且仍在覆盤清單中的已結束牌局，按鈕上會顯示本次匯出的手數。

下載完全在瀏覽器本機完成。JSON 以座位編號取代暱稱與帳號 ID，保留自己的底牌及已公開的對手底牌，未亮牌的對手底牌為 `null`。分享前請留意檔案中包含你的底牌與輸贏紀錄。

- 檔案格式為 `schemaVersion: 1`，單手與多手皆採用 `hands` 陣列，金額單位為籌碼，除以 `bigBlind` 即可換算為 BB。
- `heroSeat` 與 `buttonSeat` 標記自己與莊家。`players` 記錄位置、起訖籌碼與淨盈虧，`board` 依翻牌、轉牌與河牌分列。牌面記法如 `As`、`Th`、`Qd`、`7c`，花色依序為黑桃、紅心、方塊、梅花。
- `actions` 依實際順序記錄盲注、過牌、下注、加注、跟注、棄牌與退款。`amountAdded` 為本次投入（退款為負數），`streetTotal` 為該玩家本街累計投入。全下以 `allIn` 單獨標記，跟注打光仍記為 `call`。
- 每次決策前，`toCall` 為實際可跟注額，`contestablePot` 已扣除對手超出跟注者籌碼上限的部分，`effectiveStack` 為與仍在局中最深對手之間的有效籌碼（含本街已投入部分）。`canRaise` 標記是否仍可下注或加注。僅存 `potTimeline` 的舊紀錄可能缺少過牌與棄牌。

你可以將檔案交給 AI，並附上以下提示詞：

> 請依手牌編號逐街分析我的每個決策。只使用當時可見的公共牌、我的底牌與此前的行動。先隱藏後續發牌、對手攤牌與最終輸贏，說明對手可能的範圍、位置、有效籌碼、底池賠率與阻擋牌，再比較合法選項。最後列出最值得複查的三處決策，並註明哪些結論依賴對手範圍假設。

預設翻前範圍與翻後頻率屬於訓練用估計。僅剩一名對手時，轉牌會列舉 45,540 種對手底牌與河牌組合，河牌會列舉 990 種對手底牌，並依該街假設的對手範圍加權。翻牌與多人底池採用固定種子的抽樣估算，調換底牌順序不影響結果。覆盤以決策當下為基準，棄牌 EV 為 0。僅剩一名對手且跟注後直接攤牌時，跟注 EV 等於底池份額乘以跟注後的可贏底池，再減去跟注成本；除確定平分等特殊情況外，份額取決於範圍假設。若仍有行動價值未知，EV 損失會顯示為未求解。Node-Lock 僅模擬頻率偏移，收益為啟發式估計。與外部求解器對照時，請同步核對人數、位置、籌碼深度、抽水與下注樹。

## 翻牌、轉牌與河牌的局部求解與行動 EV

機器人與桌面端覆盤共用同一套局部求解器。單挑時，若仍可加注、本街至多發生一次下注且未確定平分，系統依 [CFR+ 論文](https://arxiv.org/pdf/1407.5042) 交替更新雙方策略並使用延遲線性加權平均。多人底池、面對反加及翻牌在不利位置向翻前加注者領打等情境沿用本機策略；過牌後面對對手的首次下注可進入局部求解。

| 當前街 | 首次下注候選 | 迭代輪數 | 計算範圍 |
| --- | --- | --- | --- |
| 翻牌 | 約 33%、67% 池 | 128、256 或 384 | 12 個牌力組，允許加注與再加注。以 49 組轉河牌樣本估算攤牌收益。 |
| 轉牌 | 約 33%、75%、125% 池 | 64 或 128 | 6 個牌力組，最多一次加注。列舉全部河牌，按 8 類牌面共用後續策略。 |
| 河牌 | 約 33%、75%、125% 池 | 192 至 3,072 | 12 或 24 個牌力組，最多一次加注，完整列舉對手組合。 |

- **範圍與阻擋**：雙方範圍隨位置、籌碼深度、公共牌、行動與投入動態更新，絕不讀取對手底牌。求解先以公開資訊建構雙方策略，再依本手底牌排除衝突並計入平分，計算每個行動自此刻起的增量 EV。程序依有效籌碼封頂、合併重複尺度，且不扣抽水。
- **翻牌抽樣**：將剩餘 49 張牌以牌面決定的固定種子洗牌並首尾相連，取相鄰兩張組成 49 組樣本（每張牌出現兩次）。雙方依這些未來牌面的平均攤牌排名分組，未展開轉河牌下注樹。跟注後的權益實現依位置、剩餘籌碼與勝率估算，全下後不再折減；直接攤牌勝率則另行報告，不含此修正。
- **轉牌列舉**：自公開資訊看有 48 張可能河牌，去除本手兩張底牌後剩 46 張，再排除對手底牌後每個合法組合有 44 張河牌，合計 45,540 種結果全數納入 EV 計算。河牌依成花、配對與點數分群，每個轉牌牌力組在河牌再拆為兩個子組。轉牌過牌後的下注與河牌下注簡化為約 75% 池。
- **迭代與誤差**：當抽象樹內雙方最佳回應增益總和低於門檻或達輪數上限即停止。單獨求解河牌時，底池達 24 BB 改用 24 組；常規上限 768 輪，底池達 24 BB 或跟注額超過半池時上限 3,072 輪。該指標僅衡量抽象樹內平均策略的收斂情形，不含抽樣、範圍假設與後續頻率調整誤差。
- **頻率與評分**：具體手牌先排除落後最佳 EV 超過底池 2.5% 的行動，並對部分翻牌局面做微調（近似等價時偏向較小尺度；深籌碼過牌後面對下注，若跟注與加注皆為正 EV，則保留適量跟注與強聽牌半詐唬）。最高頻行動與估算 EV 最高行動可能不同。桌面端覆盤按實際下注金額評分，樹外尺度顯示未求解且不計入準確率；矩陣其餘格保留參考頻率。
- 單挑翻前全下且有行動歷史時，覆盤依假設範圍分層抽樣 8,192 次估算攤牌份額，比較跟注與棄牌的估算 EV。

## 複現實戰模擬

安裝相依套件後執行 `npm run test:simulation`。預設在單挑 100BB、六人 100BB 與六人 12BB 三種牌桌各模擬 1,000 手（每手重置籌碼），發牌與行動採用各自獨立的固定亂數序列，不連線資料庫或外部服務。執行 `npm run test:simulation -- 100` 可縮短至每桌 100 手，`-- 34000` 則可執行 102,000 手；底牌順序不變性檢查最多抽樣 1,000 個局面。

腳本會核對籌碼結算、行動權限與覆盤紀錄，統計大盲面對小額開池、翻牌領打與過牌加注的機會與次數，並驗證交換底牌順序後勝率與行動頻率一致。這些數據適合追蹤版本變化，不作為對真人的勝率估計。

跨版本單挑比較時，請在修改程式碼**之前**先打包保存可信的舊版機器人模組，再以新版執行換座配對測試。每副牌以 100 BB 與固定牌序／行動亂數互換座位對打，計算每百手大盲數與近似 95% 信賴區間。由於腳本會直接載入指定模組，請僅使用自行建置的可信檔案：

```bash
npx esbuild server/botAi.ts --bundle --platform=node --format=esm --outfile=before-cfr.mjs
node --import tsx scripts/compare-bots.ts ./before-cfr.mjs 50000 120000
node --import tsx scripts/compare-bots.ts ./before-cfr.mjs 50000 170000
```

### 選用 AI 建議

預設關閉。使用 DeepSeek 時請在伺服器端設定 `DEEPSEEK_API_KEY`、`AI_BOT_ENHANCEMENT=true` 與 `DEEPSEEK_BOT_MODEL=deepseek-flash` 並重啟。其他服務則以 `BOT_AI_PROVIDER` 指定，並填寫 `BOT_AI_MODEL` 與 `BOT_AI_API_KEY`。僅本機迴圈位址允許無金鑰的 HTTP，遠端端點一律要求 HTTPS 與金鑰。`BOT_AI_BASE_URL` 填寫 `/chat/completions` 之前的位址前綴，覆寫端點時需明確提供對應金鑰。

內建支援 `deepseek`、`openai`、[`gemini`](https://ai.google.dev/gemini-api/docs/openai)、[`claude`](https://platform.claude.com/docs/en/api/openai-sdk)、[`ollama`](https://docs.ollama.com/api/openai-compatibility)、[`lmstudio`](https://lmstudio.ai/docs/developer/openai-compat)、[`qwen`](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope) 與 `custom`（後兩者需設定位址前綴）。模型須支援所用的 Chat Completions 參數並回傳 JSON。金鑰僅留存於伺服器端，專案不打包模型權重。

`BOT_STRATEGY_MODE` 控制策略介入幅度：預設 `balanced` 將單類組合權重修正限制於 ±16% 內，`practice` 為 ±23%，`exploit` 為 ±30%，`gto` 則關閉畫像調整與模型建議。對手樣本偏少時系統會自動降低畫像影響。

- **資料與費用**：僅於翻後單挑、底池至少 8 BB、仍可加注且無確定攤牌結果時，伺服器才可能傳送機器人自身兩張底牌、公共牌、匿名行動線、籌碼、局部策略與對手彙總統計；絕不傳送帳號、暱稱、聊天或對手底牌。練習桌另於觀察滿 12 手後非同步更新畫像（通常每增 12 手更新一次，效期 30 分鐘，只傳送彙總統計）。兩類請求皆可能產生費用。
- **決策校驗**：模型可建議範圍權重、行動與相對底池比例。本機引擎會沿用同一亂數重算，不接受模型指定的 EV 或籌碼金額。具備局部解時，變更後的行動須在調整後保持正頻率，且於原範圍與調整後範圍下均距最佳 EV 不超過底池 1%。無局部解時則須經本機重算確認。任何非法、無效、逾時或未通過校驗的建議都會回退至本機行動。
- **耗時與部署**：翻後求解使用最多兩個背景工作執行緒（最多排隊 16 項）。先完成本機求解，再將候選尺度、行動 EV、頻率與求解範圍提供給模型。模型請求預設等待 3.3 秒（依剩餘預算縮短以預留重算時間），從輪到機器人起算的排隊、思考動畫、請求與重算總上限為 4.45 秒（臨近牌桌倒數時提前結束），屆時優先採用已有本機結果或合法保底行動。正式環境部署請保留與 `dist/server.mjs` 同目錄的 `decision-worker.mjs`。可透過 `/api/metrics` 查看逾時、回退、重算與超過 5 秒的次數。

以下兩項合成冒煙測試獨立於牌桌開關，**會實際呼叫所設定的模型並可能產生費用**。首項包含 12 次局面請求與 2 次畫像請求，第二項僅挑選本機至少兩個行動頻率各達 10% 的 12 個局面。一般單元測試與大規模模擬不會呼叫線上模型：

```bash
node --import tsx scripts/compare-advisor.ts --live 12 3300 --profiles
node --import tsx scripts/compare-advisor.ts --live 12 3300 --mixed
```

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 快速體驗

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Docker Compose（推薦 · 純 CPU）</strong><br />
      <sub>一個指令完成建置、啟動與本機資料持久化</sub>
      <pre lang="bash">git clone https://github.com/jianghao-jianghao-jianghao/newHoldem.git
cd newHoldem
cp .env.example .env
docker compose up -d --build</pre>
    </td>
    <td width="50%" valign="top">
      <strong>本機直接執行（Node.js &gt;= 22.5）</strong><br />
      <sub>無需設定即可啟動完整多人牌桌、陪練與覆盤功能</sub>
      <pre lang="bash">git clone https://github.com/jianghao-jianghao-jianghao/newHoldem.git
cd newHoldem
npm install
npm run dev</pre>
    </td>
  </tr>
</table>

啟動後在瀏覽器開啟 `http://localhost:3000`，即可直接入座或建立私人房間。

<br />

**快捷鍵與手勢**（輸入聊天訊息或開啟彈出視窗時自動暫停）：

<p>
  <kbd>F</kbd> 棄牌 &nbsp;·&nbsp;
  <kbd>C</kbd> / <kbd>Space</kbd> 過牌或跟注 &nbsp;·&nbsp;
  <kbd>R</kbd> 下注 / 加注 &nbsp;·&nbsp;
  <kbd>N</kbd> / <kbd>Enter</kbd> 下一局 &nbsp;·&nbsp;
  <kbd>T</kbd> 聊天 &nbsp;·&nbsp;
  <kbd>M</kbd> 靜音音效與配樂 &nbsp;·&nbsp;
  <kbd>Esc</kbd> 關閉面板 &nbsp;·&nbsp;
  <strong>點一下頭像</strong> 查看檔案與勳章 &nbsp;·&nbsp;
  <strong>點兩下對手</strong> 輕敲提醒
</p>

<details>
<summary>選用設定說明（電子郵件寄送 / AI 教練 / 公網反向代理）</summary>

<br />

預設不填任何金鑰即可完整遊玩、開桌與覆盤；如需啟用實際電子郵件驗證登入或大型語言模型教練，請將 `.env.example` 複製為 `.env`，再依需求填寫：

- **實際電子郵件驗證碼登入**：設定 `SMTP_*`（支援 QQ 郵箱等標準 SMTP）或 `RESEND_API_KEY`。
- **AI 打法分析 / 教練點評 / 陪練聊天**：設定 `DEEPSEEK_API_KEY` 或 `GEMINI_API_KEY`（擇一或同時設定皆可）。
- **公網 HTTPS / WSS 部署**：參考 [deploy/nginx.conf.example](deploy/nginx.conf.example)，並在 `.env` 中設定 `TRUST_PROXY=1` 與隨機長字串 `AUTH_SESSION_SECRET`。
- **Windows + WSL2 Docker 提示**：可在 `C:\Users\<使用者名稱>\.wslconfig` 的 `[wsl2]` 下加入 `vmIdleTimeout=-1`，避免 WSL2 閒置休眠導致本機連接埠中斷。

</details>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 合規聲明

本專案採用 [PolyForm Noncommercial License 1.0.0](LICENSE)（**僅限非商業用途**），專為軟體工程學習、博弈演算法研究與親友免費娛樂打造。所有籌碼與積分皆為不具貨幣價值的虛擬演練數值，不含任何支付、儲值、提領或抽水管道；**嚴禁用於任何商業營利、賭博或違法用途**，違規部署與使用的後果由行為人自行承擔。

完整條款請參閱 [合規與免責聲明（DISCLAIMER.md）](DISCLAIMER.md)。

<br />

<div align="center">
  <sub>Licensed under <a href="LICENSE">PolyForm Noncommercial 1.0.0</a> · <a href="DISCLAIMER.md">合規與免責聲明</a> · Velvet Hold'em</sub>
</div>
