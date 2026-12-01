// merihari ─ features.js: 機能の切替(v0.26)。消した機能を「容易に復活できる」ように、呼び出し側はFEATURESを見るだけにする。
// 値をtrueにすればコードを足さずに戻る。設計の芯(仕様書§2)は変えない。テストからM.featuresで見える。
export const FEATURES = Object.freeze({
  /** v0.115・F35(ユーザー要望「今月の目標のような感じで、習慣化をサポートしてほしい」): 今月の習慣。隔離した実装: js/month.js・js/ui-month.jsと、ホームの「今日やること」のいちばん上の行・タスクのタブのリストの1行・アシスタントの場面3つ・settings.monthだけ。falseでどれも出ない */
  MONTH: true,
  /** v0.107・F33(ユーザー要望「YouTubeの動画のサムネイルを高画質で取りたい」): サムネイル。隔離した実装: js/thumb.js・js/ui-thumb.jsと、「今日のお楽しみ」のシートのタイル1つだけ(何も保存しない)。falseで出ない */
  THUMB: true,
  /** v0.106・F32(ユーザー要望「予定が1つあるだけで1日がつぶれるのをアプリの側から防ぐ」): ステージと出る時刻。隔離した実装: js/stage.js・js/ui-stage.jsと、ホームの「今日やること」の1行・アシスタントの場面4つ・記録を終えるときのセーブの欄・設定の1項目・settings.stage・local.stageだけ。falseでどれも出ない */
  STAGE: true,
  /** v0.103・F31(ユーザー指示「merihari-watchからの宿題: watch-digest.encの書き出しに着手」): 端末(merihari-watch)への受け渡しファイル。隔離した実装: js/watch.js・js/ui-watch.jsと、sync.jsのwriteWatchDigest。設定で有効にするまで何も書かない */
  WATCH: true,
  /** v0.98・F30(ユーザー要望・試作「RPGのように行動とタスクの進みからスキルをレベルアップ・HP / MP・今週のキャラクター。既存の設計やUIは崩さずサブ機能として」): ステータス。隔離した実装: js/rpg.js・js/ui-rpg.jsと、ホームのタイル1つ・設定の1項目・settings.rpgだけ(何も保存しない)。falseでどれも出ない */
  RPG: true,
  /** v0.97・F29(ユーザー要望「AppleのAPIで高画質のアルバムジャケットをランダムに見る・探す・保存する。今日のお楽しみに入口」): アルバムジャケット。隔離した実装: js/jacket.js・js/ui-jacket.jsと、ホームのタイル1つ・設定の1項目・settings.jacket・local.jacketだけ。falseでどれも出ない */
  JACKET: true,
  /** v0.96・F28(ユーザー要望「外部のタスクリストを任意機能として足せるように」): 外部のタスクリスト。隔離した実装: js/ext.js・js/ui-ext.jsと、ホームの今日やることの行・タスクのタブの区画・設定の1項目・settings.ext・local.extCache / extMarksだけ */
  EXT: true,
  // ▶(タスクからいまから記録。習慣・やりたいことは「区切り」つき・F5-12)。v0.26でユーザー指示により非表示。
  // 残りの見積が記録で減る仕組み(F5-3)と、記録とタスクの紐づけ(＋ のシートの「タスク」・編集の「後から記録」)は別で、そのまま残る。
  TASK_START: false,
  /**
   * v0.44(ユーザー要望「予想時間の設定と提案をなくしたい。細分化のせいでやり忘れに気づかなかった」): 期限つきタスクの「どれくらい」(残り見積)と
   * 「今日の目安」(残り÷期限までの日数・F5-2)を廃止。タスクは期限(日付+時刻)だけを持ち、タスク画面は今日が期限 / 1週間以内が期限の一覧。
   * trueに戻すと残り見積・目安・塊(chunkMin)・用事(時間なし)の区別が復活する(plan.todayShare / goals / overdueTasksはopts.estimateでも切り替えられる)。
   */
  TASK_ESTIMATE: false,
  /**
   * v0.56・F22(ユーザー要望「作業をすき間時間に自発的にやりたくなる仕組み」): 解読。作業の記録時間で、伏せられた記録(物語の断片)が開いていく。
   * 隔離した実装: js/quest.js・js/ui-quest.js・data/story.jsonと、ホームの1行(ui-today)・設定の1項目(ui-settings)・settings.questだけ。
   * falseにするとホームの行も設定の項目も出ない(データはsettings.questとlocal.questが残るだけ)。
   */
  QUEST: true,
  /**
   * v0.58・F23(ユーザー要望「作業を進めるほどピースが埋まって絵ができる・絵の情報が開いていく」): 名画のピース。作業5分で1ピース、48ピースで1枚が図録に入る。
   * 隔離した実装: js/art.js・js/ui-art.js・data/art.json・data/art/ と、ホームの1行(解読の行の横)・設定の1項目・settings.artだけ。falseでどちらも出ない。
   */
  ART: true,
  /**
   * v0.59・F24(ユーザー要望「アシスタントを成長させる。実際の機能を育てる方針で」): アシスタント。作業の合計で段が上がり、ブリーフィングに出る気づきが増える。
   * 隔離した実装: js/buddy.js・js/ui-buddy.jsと、ブリーフィングのシートの中の1節(ui-brief)だけ。falseで出ない。
   */
  BUDDY: true,
  /**
   * v0.72・F25(ユーザー要望「ポモドーロタイマーを実装し、それを用いて作業できるように」): ポモドーロ。ホームの「▶ 25分始める」とタイマーのカード・設定の1項目。
   * 隔離した実装: js/pomo.js・js/ui-pomo.jsと、ホームのカード(ui-today.nextCard)・設定の1項目・settings.pomo・local.pomoだけ。falseで「▶ 始める」(時間を決めない記録)に戻る。
   */
  POMO: true,
  /**
   * v0.83・F26(ユーザー要望「睡眠時間を記録して、アシスタントが今日は早く寝ようのように睡眠も管理。いま知りたいことの1つとして。推移をグラフで」): 睡眠の管理。
   * 隔離した実装: js/sleep.js・js/ui-sleep.jsと、ホームのタイル(ui-today.quickRow)・アシスタントの話題(ui-buddy.homeStateのsleep)・設定の1項目・settings.sleepだけ。falseでどれも出ない。
   */
  SLEEP: true,
  /** v0.84・F19-9(ユーザー要望「おすすめの今日のコーヒーやワインをアシスタントが提案。いま知りたいことの6項目めに」): ホームの「今日の一杯」のタイル。falseでタイルだけ出ない(飲み物の画面のおすすめは残る) */
  DRINK_REC: true,
  /**
   * v0.85・F27(ユーザー要望「英単語アプリtangoquestをメリハリに連携: アシスタントと一緒にメリハリの中で英単語の学習を始められる・マイ単語を足せる。必須の機能ではない」): 英単語。
   * 隔離した実装: js/vocab.js・js/ui-vocab.js・data/vocab.jsonと、ホームのタイル(ui-today.quickRow)・アシスタントの話題(ui-buddy.homeStateのvocab)・設定の1項目・settings.vocab(既定は使わない)・data.vocabだけ。falseでどれも出ない。
   */
  VOCAB: true,
});
