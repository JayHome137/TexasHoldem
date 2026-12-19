<p align="center">
  <a href="#プロモーション映像">
    <img src="docs/media/banner-poster.jpg" alt="Velvet Hold'em" width="100%" />
  </a>
</p>

<div align="center">

<p>
  <a href="README.md">简体中文</a> &nbsp;|&nbsp; <a href="README.en.md">English</a> &nbsp;|&nbsp; <strong>日本語</strong> &nbsp;|&nbsp; <a href="README.zh-TW.md">繁體中文</a>
</p>

<h3>プライベートなポーカークラブの落ち着いた質感を、ブラウザーに</h3>

<p>
  <a href="#プロモーション映像">プロモーション映像</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#ゲームの流れ">ゲームの流れ</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#主な特徴">主な特徴</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#戦略と学習の考え方">戦略と学習</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#クイックスタート">クイックスタート</a> &nbsp;&nbsp;·&nbsp;&nbsp;
  <a href="#コンプライアンス">コンプライアンス</a>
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
  友人や家族との対戦やポーカーのスキル向上を目的とした、リアルタイム 3D マルチプレイヤーのノーリミット・テキサスホールデム。<br />
  派手なポップアップも、曖昧に簡略化されたルールもありません。「<strong>すぐに着席、長時間でも目に優しく、プレイ後には学びがある</strong>」を軸に、細部まで磨き上げています。
</p>

</div>

<br />

## プロモーション映像

<p align="center">
  <img src="docs/media/promo.webp" alt="Velvet Hold'em 約1分間の実機プロモーション映像（Three.js 3D 描画と実際の対戦）" width="100%" />
  <br />
  <sub>
    65 秒の実機プロモーション映像（フルカラーのアニメーション WebP） · ジャズ BGM とチップの効果音を含む 1080p 版はこちら：
    <a href="https://github.com/jianghao-jianghao-jianghao/newHoldem/raw/main/docs/media/promo.mp4"><strong>オリジナル映像のダウンロード / 再生（MP4）</strong></a>
  </sub>
</p>

<br />

<table>
  <tr>
    <td width="25%" valign="top">
      <strong>落ち着いた 3D クラブの質感</strong><br />
      <sub>落ち着いた緑のフェルト、ウォールナットの縁、立体的なチップの山と2つの視点。モバイル端末や 3D 非対応環境では自動で 2D に切り替わります。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>厳密なルールと適応型の練習用ボット</strong><br />
      <sub>WSOP / TDA の複数サイドポットとショートオールインのルールに対応。ボットは GTO を基準に、卓上の観測データに応じて対抗戦略を動的に調整します。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>ハンドレビューとプレイスタイル分析</strong><br />
      <sub>13×13 の戦略マトリクス、ストリート別 EV 損失評価、相手のリークに対するエクスプロイトのシミュレーション、6 軸のレーダーチャートでプレイしながら学べます。</sub>
    </td>
    <td width="25%" valign="top">
      <strong>手軽に開始 · CPU のみで稼働</strong><br />
      <sub>ゲストはログイン不要で卓を作成。メール認証コードで成績や実績を端末間で同期できます。通常の PC や小規模サーバーで手軽に起動でき、GPU は不要です。</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/hero-table.jpg" alt="Velvet Hold'em 3D ベルベットテーブルのメイン画面" width="100%" />
  <br />
  <sub>デスクトップ向け 3D フェルトテーブル · モバイルや低スペック環境では自動で 2D に切り替え</sub>
</p>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## ゲームの流れ

ロビーからの着席、視点切り替え、オールインからショーダウン、チャットやハンドレビューまで、6 本の実機 GIF で一連の流れを紹介します。

<table>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-join.gif" alt="ロビーから着席" width="100%" /><br />
      <strong>01 · ロビーから着席</strong><br />
      <sub>3D ロビーで稼働中の卓を探し、ログイン不要ですぐに参加</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-camera.gif" alt="2つの視点を切り替え" width="100%" /><br />
      <strong>02 · 視点の切り替え</strong><br />
      <sub>定番の45°視点と90°の真上からの俯瞰を滑らかに切り替え</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-allin.gif" alt="オールインとポット獲得エフェクト" width="100%" /><br />
      <strong>03 · オールインの演出</strong><br />
      <sub>光の刃、衝撃波、飛び散るチップや実績解除の演出</sub>
    </td>
  </tr>
  <tr>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-showdown.gif" alt="オールイン後のショーダウン" width="100%" /><br />
      <strong>04 · ショーダウンとサイドポット</strong><br />
      <sub>全員がオールインすると自動で残りのカードを配り、複数のサイドポットを精算</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-chat.gif" alt="テーブルチャット" width="100%" /><br />
      <strong>05 · サロンチャット</strong><br />
      <sub>絵文字と定型文を一体化。AI ボットも自然に応答</sub>
    </td>
    <td width="33.3%" align="center" valign="top">
      <img src="docs/media/flow-analytics.gif" alt="対戦記録とハンドレビュー" width="100%" /><br />
      <strong>06 · 対戦記録とレビュー</strong><br />
      <sub>戦略マトリクス、リークのシミュレーション、ハンドリプレイ</sub>
    </td>
  </tr>
</table>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 主な特徴

<table>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/allin-burst.jpg" alt="ALL-IN 時の光の刃と飛び散るチップ" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h4>落ち着いたテーブルの質感 × 迫力のある映像と物理効果音</h4>
      <p>彩度を抑えたエメラルドグリーンのフェルト、ウォールナットの縁、真鍮の装飾。視認性の高いオリジナルの双頭 <code>J / Q / K</code> 絵札と <code>D / SB / BB</code> マーカーは長時間のプレイでも見やすい設計です。</p>
      <p>オールインやポット獲得時には、アバターの上に動く光の刃、二重の衝撃波、立体的なチップの噴水が出現します。ベットごとにチップの額面に応じた衝突音をリアルタイムで合成し、<kbd>M</kbd> キーで効果音と軽やかなジャズ BGM をミュートできます。</p>
    </td>
  </tr>
  <tr>
    <td width="42%" valign="middle">
      <h4>厳密なポーカールール × 学習用レビューワークベンチ</h4>
      <p>2～10 人卓、複数人のオールインによる段階別サイドポット、コールされなかった超過ベットの返却、ハンド途中の離席時のデッドマネー保持、ショートオールインによるレイズ再開制限（Rule 47）、ハンド間のチップ追加やリバイに対応しています。</p>
      <p>プレイ後はレビューワークベンチで各ストリートの判断と期待値損益を確認し、<strong>13×13 のハンド戦略マトリクス</strong> で均衡頻度を比較し、<strong>Node-Lock</strong> で相手のさまざまなリークへの調整をシミュレーションできます。感覚的な判断を検証可能な直感へと育てます。</p>
    </td>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/showdown.jpg" alt="ショーダウンとランク別の動的な光輪" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="58%" align="center" valign="middle">
      <img src="docs/media/profile-achievements.jpg" alt="30 種類の実績バッジの一覧" width="100%" />
    </td>
    <td width="42%" valign="middle">
      <h4>30 種類の実績バッジ × プレイスタイルレーダー × ゲスト参加</h4>
      <p>ログインなしでプライベートルームの作成やボットとの練習ができます。端末間で成績を保存したいときは、右上から<strong>メール認証コード</strong>でログインするとプロフィールが同期され、ゲスト時に解除した実績も自動的に統合されます。</p>
      <p>プロフィールには実際のハンドから集計した<strong>6 軸のプレイスタイルレーダー</strong>（参加率、プリフロップの積極性、ポストフロップの攻撃性、継続的なプレッシャー、ショーダウン勝率、判断の規律）と改善提案を表示。実績ギャラリーにはポーカーならではの <strong>30 種類</strong> のバッジや遊び心があり、アバターの縁の光輪はブロンズからダイヤモンドまでのランクに応じて変化します。</p>
    </td>
  </tr>
</table>

<br />

<p align="center">
  <img src="docs/media/analytics-panels.jpg" alt="対戦記録とレビューパネル" width="100%" />
  <br />
  <sub>対戦記録とレビュー · 卓内ランキング · チップの推移 · ストリート別ポット · 6 軸レーダーと対戦相手の観察 · 13×13 戦略マトリクスとエクスプロイトのシミュレーション</sub>
</p>

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/topdown.jpg" alt="真上からの俯瞰視点" width="100%" /><br />
      <sub>真上からの俯瞰 · 立体的なチップの山とブラインドマーカー</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/card-showcase.png" alt="オリジナルの絵札ギャラリー" width="100%" /><br />
      <sub>オリジナルの双頭絵札と内蔵のハンドランキング早見表</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/chat.jpg" alt="テーブルチャット" width="100%" /><br />
      <sub>シンプルなサロンチャット · 絵文字と定型文を一体化</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/lobby.jpg" alt="3D ポーカーロビー" width="100%" /><br />
      <sub>3D ポーカーロビー · カスタムブラインドとルームコードによる招待</sub>
    </td>
  </tr>
</table>

<details>
<summary>その他の実機スクリーンショット（ポット獲得・実績通知、クラブバッジとアバター設定）</summary>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/media/win-achievement.jpg" alt="ポット獲得の精算と実績解除通知" width="100%" /><br />
      <sub>ポット獲得時のフローティングテキストと右上の実績解除通知</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/media/profile-avatar.jpg" alt="アバター設定とクラブバッジ" width="100%" /><br />
      <sub>7 種類のクラブバッジとカスタムアバターのアップロード</sub>
    </td>
  </tr>
</table>

</details>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## 戦略と学習の考え方

公開されているポーカープロジェクトの多くは、ランダムに行動する簡易ボットにとどまるか、オフラインソルバーと GPU に大きく依存します。Velvet Hold'em は、**均衡を基準にした判断、動的なエクスプロイト、レビューによる学習サイクル、軽量な実行環境** をひとつの卓に集約する設計です。

- **GTO の均衡を基準にする**：練習用ボットは 6-max / ヘッズアップのポジションを意識し、ショートスタックでのプッシュ／フォールド、レンジ／ナッツの優位性、ブロッカーの選択、幾何学的ベットサイズを考慮して、機械的なコールや無計画なオールインを避けます。
- **少ないサンプルでは慎重に、蓄積された証拠に応じて適応**：不完全情報ゲームの **Restricted Nash Response（制約付きナッシュ応答）** とベイズ事前分布による縮小推定を参考に、卓に加わった直後は相手の罠を避けるため均衡に近い戦略を採用します。観測ハンドが増えるにつれ、フォールド過多、コーリングステーション、過剰なブラフ、高頻度のコンティニュエーションベットなどの傾向を識別し、滑らかに対抗戦略へと移行します。
- **プレイするたびにフィードバック**：対戦中にハンドの証拠を自動的に蓄積し、プレイ後は 13×13 戦略ヒートマップ、EV 損失評価、6 軸のプレイスタイルレーダーで課題を可視化します。必要に応じて外部の大規模言語モデルによる中国語のコーチングコメントやテーブルでの会話を利用でき、API キーなしでもコア機能をオフラインで利用できます。
- **CPU を優先した軽量設計**：コアとなるゲーム理論の計算、レビュー用の求解処理、データの永続化は標準的な CPU 上でミリ秒単位で完了します。一般的な PC や小規模なクラウドサーバーでも動作し、GPU を前提としません。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="docs/media/architecture-light.svg" />
    <img src="docs/media/architecture-dark.svg" alt="Velvet Hold'em システムアーキテクチャ図" width="100%" />
  </picture>
  <br />
  <sub>
    開発者や AI エージェント向けの英語のアーキテクチャ文書、モジュール解説、開発規約は
    <a href="docs/ARCHITECTURE.md"><strong>Architecture Guide</strong></a> と
    <a href="docs/DEVELOPER_GUIDE.md"><strong>Developer Handbook</strong></a> を参照してください。
  </sub>
</p>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## AI レビュー用のハンド履歴エクスポート

PC 版で「セッションレビュー」を開くと、右上の「セッション JSON をエクスポート」から現在レビュー可能なハンドをまとめてダウンロードでき、各ハンドの詳細画面にある「このハンドを JSON 出力」から該当 1 ハンドのみを保存できます。ルームには直近 50 ハンドが保持され、自分が参加した終了済みハンドのうちレビュー一覧に残っているものが対象です。ボタン上に出力ハンド数が表示されます。

ダウンロードはブラウザー内で完結します。JSON ではニックネームやアカウント ID の代わりに座席番号を使用し、自分のホールカードと公開された相手のホールカードのみを保持します（非公開の相手ホールカードは `null`）。自分の手札と収支が含まれるため、外部共有時はご留意ください。

- 形式は `schemaVersion: 1` で、単一ハンド・複数ハンドとも `hands` 配列を使用します。金額単位はチップで、`bigBlind` で割ると BB 換算できます。
- `heroSeat` と `buttonSeat` が自分とディーラー位置を示します。`players` にポジション・開始／終了スタック・純損益、`board` にフロップ・ターン・リバーを記録します。カード表記は `As`、`Th`、`Qd`、`7c` のようにスート（スペード／ハート／ダイヤ／クラブ）を小文字で表します。
- `actions` はブラインド、チェック、ベット、レイズ、コール、フォールド、返金を時系列で記録します。`amountAdded` はその行動での投入額（返金は負値）、`streetTotal` は当該ストリートでの累計投入額です。オールインは `allIn` で個別にマークされ、オールインとなるコールも `call` として記録されます。
- 各意思決定時点の `toCall` は実際のコール必要額、`contestablePot` はコール側のスタック上限を超える相手ベット分を除いた獲得可能ポット、`effectiveStack` は残存する最も深い相手との有効スタック（当該ストリートの既投入分を含む）です。`canRaise` はベット／レイズ可否を示します。`potTimeline` のみ残る旧記録ではチェックやフォールドが欠ける場合があります。

出力したファイルを AI に渡す際は、以下のプロンプトを添えて利用できます。

> ハンド番号ごとにストリート順で私の各意思決定を分析してください。その時点で公開されていたコミュニティカード、私のホールカード、それ以前のアクションだけを使ってください。以降のボード展開、相手のショーダウン、最終結果は伏せたうえで、想定される相手レンジ、ポジション、有効スタック、ポットオッズ、ブロッカーを説明し、合法な選択肢を比較してください。最後に見直すべき上位 3 つの意思決定を挙げ、どの結論が相手レンジ仮定に依存するかを明記してください。

既定のプリフロップレンジとポストフロップ頻度は訓練用の推定値です。ヘッズアップ時はターンで 45,540 通りの相手手札＋リバー組合せ、リバーで 990 通りの相手手札を列挙し、そのストリートで想定される相手レンジで重み付けします。フロップとマルチウェイは固定シードのサンプリングを用い、ホールカードの順序を入れ替えても結果は変わりません。レビューは意思決定時点を基準とし、フォールド EV を 0 とします。ヘッズアップでコール後に即ショーダウンとなる場合、コール EV はポットシェア × コール後の獲得可能ポット − コール額です（引き分け確定などの例外を除きレンジ仮定に依存）。EV 未算出の選択肢が残る場合、EV 損失は「未求解」と表示されます。Node-Lock は頻度シフトのみを模擬し、利益はヒューリスティック推定です。外部ソルバーと比較する際は人数・ポジション・スタック深度・レーキ・ベットツリーを合わせて確認してください。

## フロップ・ターン・リバーの局所求解と行動 EV

練習ボットと PC レビューは同じ局所ソルバーを共有します。ヘッズアップかつレイズ可能、当該ストリートのベット回数が 1 回以下で引き分け未確定の局面では、[CFR+ 論文](https://arxiv.org/pdf/1407.5042) に基づき遅延線形重み平均で双方の戦略を交互更新します。マルチウェイ、リレイズへの対応、フロップ OOP からプリフロップ・アグレッサーへのドンクベットはローカル戦略を使い、チェック後に相手の初回ベットを受ける局面は局所求解に入ります。

| ストリート | 初回ベット候補 | 反復回数 | 計算範囲 |
| --- | --- | --- | --- |
| フロップ | 約 33%、67% ポット | 128、256 または 384 | 12 強度バケット、レイズとリレイズを許容。49 組のターン／リバー標本でショーダウン収益を推定。 |
| ターン | 約 33%、75%、125% ポット | 64 または 128 | 6 強度バケット、最大 1 回レイズ。全リバーを列挙し、8 種類のボード分類で後続戦略を共有。 |
| リバー | 約 33%、75%、125% ポット | 192 〜 3,072 | 12 または 24 強度バケット、最大 1 回レイズ、相手コンボを全列挙。 |

- **レンジとブロッカー**：双方のレンジはポジション・スタック深度・ボード・アクション・投入額に応じて更新され、相手の非公開ホールカードは一切参照しません。まず公開情報で双方の戦略を構築し、その後に自分の手札によるカード競合を除外し引き分けを考慮して増分 EV を算出します。サイズは有効スタックで上限を設け、重複を統合し、レーキは控除しません。
- **フロップ標本化**：残り 49 枚をボード固有のシードでシャッフルして環状につなぎ、隣接する 2 枚のペア 49 組を標本とします（各カードが 2 回登場）。ターン・リバーのベットツリーは展開せず、平均ショーダウン順位でバケット分けします。コール後のエクイティ実現率はポジション・残りスタック・勝率から推定し、オールイン後は割り引きません（生の勝率も別途報告）。
- **ターン全列挙**：公開情報上 48 枚のリバー候補から自分の 2 枚を除くと 46 枚、相手コンボごとに 44 枚となり、計 45,540 通りすべてを EV 計算に含めます。リバーはフラッシュ完成・ペア化・ランクで分類し、各ターンバケットをリバーで 2 分割します。ターンチェック後のベットおよびリバーベットは約 75% ポットに簡略化します。
- **反復と収束誤差**：双方の最善応答ゲイン合計が閾値以下になるか反復上限に達すると停止します。リバー単独求解ではポット 24 BB 以上で 24 バケットに切り替え、通常上限 768 回、ポット 24 BB 以上またはコール額が半ポット超では上限 3,072 回となります。この指標は抽象ツリー内の平均戦略の収束度のみを示し、標本化・レンジ仮定・後段の頻度調整誤差は含みません。
- **頻度と評価**：具体的な手札では最高 EV からポット 2.5% 超劣る行動を除外し、一部のフロップ局面で頻度を微調整します（ほぼ同値なら小さめのベットを優先、ディープスタックでのチェック後のベットに対してはコールとレイズの双方が +EV なら適度なチェックコールや強ドローのチェックレイズを残す）。最頻行動と最高 EV 行動は一致しない場合があります。PC レビューは実際のベット額で採点し、ツリー外サイズは「未求解」として精度集計から除外します。
- 行動履歴のあるヘッズアップ・プリフロップ・オールインへのコールは、想定プッシュレンジに対し 8,192 回の層化抽出でショーダウンシェアを推定し、コールとフォールドの EV を比較します。

## 再現可能な対局シミュレーション

依存関係をインストール後、`npm run test:simulation` を実行できます。既定ではヘッズアップ 100BB、6-max 100BB、6-max 12BB の 3 卓で各 1,000 ハンドを毎ハンド・スタックリセットで模擬します。配布と行動に独立した固定乱数列を使い、DB や外部通信は行いません。`npm run test:simulation -- 100` で各卓 100 ハンドに短縮でき、`-- 34000` で計 102,000 ハンドを実行します（ホールカード順序不変性の検証は最大 1,000 局面）。

チップ保存則・行動権限・レビュー記録を検証しつつ、小額オープンへの BB ディフェンス、フロップ・ドンク、チェックレイズ機会と頻度を集計し、ホールカード順入替時の一致も確認します。これらはバージョン間の変化確認用であり、対人勝率の推定には用いません。

バージョン間のヘッズアップ比較を行う場合は、コード変更**前**に信頼できる旧版ボットモジュールをビルド保存し、座席入替ペア対戦を実行します。各ペアは 100BB 固定乱数で両席を打ち分け、bb/100 と近似 95% 信頼区間を出力します。指定モジュールを直接読み込むため、必ず自身でビルドした信頼できるファイルのみを指定してください。

```bash
npx esbuild server/botAi.ts --bundle --platform=node --format=esm --outfile=before-cfr.mjs
node --import tsx scripts/compare-bots.ts ./before-cfr.mjs 50000 120000
node --import tsx scripts/compare-bots.ts ./before-cfr.mjs 50000 170000
```

### オプションの AI アドバイス

既定では無効です。DeepSeek を使う場合はサーバー側に `DEEPSEEK_API_KEY`、`AI_BOT_ENHANCEMENT=true`、`DEEPSEEK_BOT_MODEL=deepseek-flash` を設定して再起動します。他プロバイダーは `BOT_AI_PROVIDER`、`BOT_AI_MODEL`、`BOT_AI_API_KEY` を設定します。キーなしの平文 HTTP はループバックアドレスのみ許可され、リモート接続には HTTPS とキーが必要です。`BOT_AI_BASE_URL` には `/chat/completions` の手前のプレフィックスを指定し、上書き時は対応する API キーを明示してください。

対応プロバイダー：`deepseek`、`openai`、[`gemini`](https://ai.google.dev/gemini-api/docs/openai)、[`claude`](https://platform.claude.com/docs/en/api/openai-sdk)、[`ollama`](https://docs.ollama.com/api/openai-compatibility)、[`lmstudio`](https://lmstudio.ai/docs/developer/openai-compat)、[`qwen`](https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope)、`custom`（後 2 者は `BOT_AI_BASE_URL` 必須）。利用する Chat Completions パラメーターと JSON 返却に対応している必要があります。キーはサーバー側でのみ使用し、モデル重みは同梱しません。

`BOT_STRATEGY_MODE` で戦略の介入幅を制御します。既定の `balanced` は各カテゴリのレンジ重み修正を ±16% 以内、`practice` は ±23%、`exploit` は ±30% に制限し、`gto` はプロファイル調整とモデル提案を無効化します。観測ハンド数が少ない相手にはプロファイル影響を自動で縮小します。

- **送信データとコスト**：ポストフロップのヘッズアップ、ポット 8 BB 以上、レイズ可能かつ引き分け／勝利未確定の局面でのみ、ボット自身の手札・ボード・匿名化アクション履歴・スタック・局所戦略・相手の集計統計を送信します（アカウント、ニックネーム、チャット、相手の非公開手札は一切送信しません）。練習卓では 12 ハンド観測後、約 12 ハンドごとに非同期でレンジ傾向を更新します（有効期限 30 分、集計統計のみ送信）。いずれも API 課金が発生する場合があります。
- **意思決定ガードレール**：モデルはレンジ重み、行動、相対ポット比率を提案できます。ローカルエンジンは同一の乱数で再求解し、モデル返却の EV や生チップ額は採用しません。局所 CFR+ 解がある場合、行動変更には調整後に正の頻度を持ち、かつ元レンジ・調整後レンジ双方で最善 EV との差がポット 1% 以内であることが必要です。局所解がない場合はローカル再計算の確認を必須とします。不正・タイムアウト・検証落ちの提案はローカル行動にフォールバックします。
- **レイテンシとデプロイ**：ポストフロップ求解は最大 2 本のバックグラウンド・ワーカースレッド（最大待機 16 件）で実行します。先にローカル解を得て、候補サイズ・EV・頻度・求解範囲をモデルへ渡します。モデル待機上限は既定 3.3 秒（再求解時間を残して残余予算で短縮）、待機・思考演出・通信・再求解のターン全体上限は 4.45 秒（ターン締切間近は前倒し終了）です。超過時は取得済みローカル解または合法な緊急行動を採用します。本番配置時は `dist/server.mjs` と同ディレクトリに `decision-worker.mjs` を配置してください。`/api/metrics` でタイムアウト・フォールバック・再計算・5 秒超過回数を確認できます。

以下の 2 つの合成スモークテストは牌桌設定とは独立に**設定済みモデルへ実リクエストを送信し、課金が発生する場合があります**。前者は局面 12 回＋プロファイル 2 回、後者はローカル解で 10% 以上の選択肢が 2 つ以上ある 12 局面のみを対象とします。通常のユニットテストや大規模シミュレーションは外部モデルを呼びません。

```bash
node --import tsx scripts/compare-advisor.ts --live 12 3300 --profiles
node --import tsx scripts/compare-advisor.ts --live 12 3300 --mixed
```

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## クイックスタート

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Docker Compose（推奨 · CPU のみ）</strong><br />
      <sub>ビルド、起動、ローカルデータの永続化をまとめて実行</sub>
      <pre lang="bash">git clone https://github.com/jianghao-jianghao-jianghao/newHoldem.git
cd newHoldem
cp .env.example .env
docker compose up -d --build</pre>
    </td>
    <td width="50%" valign="top">
      <strong>ローカルで直接実行（Node.js &gt;= 22.5）</strong><br />
      <sub>設定不要でマルチプレイヤー、練習用ボット、レビュー機能を起動</sub>
      <pre lang="bash">git clone https://github.com/jianghao-jianghao-jianghao/newHoldem.git
cd newHoldem
npm install
npm run dev</pre>
    </td>
  </tr>
</table>

起動後、ブラウザーで `http://localhost:3000` を開くと、すぐに着席したりプライベートルームを作成したりできます。

<br />

**ショートカットとジェスチャー**（チャット入力中やモーダル表示中は自動的に無効化）：

<p>
  <kbd>F</kbd> フォールド &nbsp;·&nbsp;
  <kbd>C</kbd> / <kbd>Space</kbd> チェックまたはコール &nbsp;·&nbsp;
  <kbd>R</kbd> ベット / レイズ &nbsp;·&nbsp;
  <kbd>N</kbd> / <kbd>Enter</kbd> 次のハンド &nbsp;·&nbsp;
  <kbd>T</kbd> チャット &nbsp;·&nbsp;
  <kbd>M</kbd> 効果音と BGM のミュート &nbsp;·&nbsp;
  <kbd>Esc</kbd> パネルを閉じる &nbsp;·&nbsp;
  <strong>アバターをクリック</strong> プロフィールと実績を確認 &nbsp;·&nbsp;
  <strong>相手をダブルクリック</strong> 軽い合図を送る
</p>

<details>
<summary>オプション設定（メール送信 / AI コーチ / 公開サーバーのリバースプロキシ）</summary>

<br />

初期状態では API キーを入力しなくても対戦、ルーム作成、レビューを利用できます。実際のメール認証や LLM コーチを有効にする場合は `.env.example` を `.env` にコピーし、必要な項目を設定してください。

- **実際のメール認証コード送信**：`SMTP_*`（QQ メールなど標準 SMTP に対応）または `RESEND_API_KEY` を設定します。
- **AI によるプレイスタイル分析 / コーチング / ボットチャット**：`DEEPSEEK_API_KEY` または `GEMINI_API_KEY` を設定します（いずれか一方でも両方でも可）。
- **公開 HTTPS / WSS デプロイ**：[deploy/nginx.conf.example](deploy/nginx.conf.example) を参照し、`.env` に `TRUST_PROXY=1` と十分な長さのランダムな `AUTH_SESSION_SECRET` を設定します。
- **Windows + WSL2 Docker の注意点**：`C:\Users\<ユーザー名>\.wslconfig` の `[wsl2]` に `vmIdleTimeout=-1` を追加すると、WSL2 のアイドル時の休止によるローカルポートの切断を防げます。

</details>

<p align="center"><img src="docs/media/divider.svg" alt="" width="76%" /></p>

## コンプライアンス

本プロジェクトは [PolyForm Noncommercial License 1.0.0](LICENSE)（**非商用利用に限る**）のもと、ソフトウェア工学の学習、ゲーム理論の研究、友人や家族との無料の娯楽を目的として提供されています。すべてのチップとポイントは金銭的価値のない仮想の練習用数値であり、決済、入金、出金、レーキ（手数料の徴収）機能は一切含まれません。**営利目的の利用、賭博、その他の違法な利用は固く禁止**されており、違反するデプロイや利用の責任は行為者自身が負います。

条項の全文については [コンプライアンスおよび免責事項（DISCLAIMER.md）](DISCLAIMER.md) を参照してください。

<br />

<div align="center">
  <sub>Licensed under <a href="LICENSE">PolyForm Noncommercial 1.0.0</a> · <a href="DISCLAIMER.md">コンプライアンスと免責事項</a> · Velvet Hold'em</sub>
</div>
