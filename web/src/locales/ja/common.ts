/** Texts more than one page uses: actor's own steps, a task's states, the words on buttons. */
export const common = {
  steps: {
    prepare: "環境",
    review: "確認",
    publish: "PR",
  },
  status: {
    queued: "待機中",
    preparing: "環境の準備中",
    running: "実行中",
    review: "確認待ち",
    publishing: "PR 作成中",
    done: "完了",
    failed: "失敗",
    discarded: "破棄",
  },
  pull: {
    waiting: "マージ待ち",
    merged: "マージ済み",
    closed: "マージせず終了",
  },
  format: {
    justNow: "たった今",
    seconds: "{{seconds}} 秒",
    minutes: "{{minutes}} 分 {{seconds}} 秒",
    hours: "{{hours}} 時間 {{minutes}} 分",
  },
  list: {
    separator: "、",
    and: "と",
  },
  save: "保存",
  copy: "コピー",
  saved: "保存しました。",
  attention: "設定が要ります",
  reorder: {
    handle: "「{{name}}」を動かす",
    how: "ドラッグするか、↑ ↓ キーで動かします",
    moved: "「{{name}}」を {{count}} 個のうち {{position}} 番目に動かしました。",
    cancelled: "「{{name}}」を動かすのをやめました。",
  },
  copied: "コピーしました",
  checking: "確認中…",
  recheck: "確認し直す",
  close: "閉じる",
  defaultModel: "既定のモデル",
  spend: { start: "実行する", cancel: "やめる", stop: "止める" },
}
