// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  modules: ['@nuxt/eslint', '@nuxt/ui'],

  // 認証必須の社内ツールで SEO 不要のため SPA モード（CSR のみ）。
  // SSR/CSR 境界の API 呼び出し問題（baseURL 相対パス, Cookie 転送等）を回避。
  ssr: false,

  devtools: {
    enabled: true,
  },

  css: ['~/assets/css/main.css'],

  // マスタ（ステータス/優先度/タグ）で選択可能な色を拡張。
  // Tailwind パレット名と一致する色は自動的に palette が解決される。
  ui: {
    theme: {
      colors: [
        'primary',
        'secondary',
        'success',
        'info',
        'warning',
        'error',
        'rose',
        'sky',
        'amber',
        'fuchsia',
        'emerald',
        'violet',
        'cyan',
        'indigo',
        // mauve / olive は Tailwind 標準にないカスタムパレット（main.css の @theme で定義）
        'mauve',
        'olive',
      ],
    },
  },

  // 実行環境ラベル。空ならバッジを出さない（本番想定）。
  // NUXT_PUBLIC_ENV_LABEL=local 等で上書きする。
  runtimeConfig: {
    public: {
      envLabel: '',
      // Google SSO の OAuth クライアント ID（公開値だがソースに直書きしない）。
      // NUXT_PUBLIC_GOOGLE_CLIENT_ID で環境ごとに設定する。
      // ssr: false のため値はビルド時に埋め込まれる（dev/build 実行時に env が必要）。
      googleClientId: '',
    },
  },

  // 画面で使うアイコンを JS に同梱する。既定では画面が動き出してから
  // lucide.json を通信で取りに行くため、遅い回線ではアイコンが 1 往復分遅れて出る。
  // scan はソースに書かれた `i-lucide-xxx` などの文字列を集める（Nuxt UI 自身が使う
  // 既定のアイコンは Nuxt UI が足す）。名前を文字列の組み立てで作るアイコンは拾えない
  // ので、そうしたアイコンを足したときは icons に名前を書き足すこと。
  icon: {
    clientBundle: {
      scan: true,
    },
  },

  compatibilityDate: '2025-01-15',

  eslint: {
    config: {
      stylistic: false,
    },
  },
  devServer: {
    host: '0.0.0.0',
    port: 3100,
  },
});
