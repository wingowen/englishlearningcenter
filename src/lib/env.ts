declare const __APP_ENV__: string

/** 构建期注入：dev / .env 里 env=local 为 local；线上构建默认 production */
export const APP_ENV: string = typeof __APP_ENV__ === 'string' ? __APP_ENV__ : 'production'

export const isLocal = APP_ENV === 'local'

/** 只在本地允许的能力（写本机语料、批量重生成、音频对齐等）统一用这句兜底提示 */
export const LOCAL_ONLY_HINT = '线上只部署静态网页，这个动作需在本地（env=local）运行'
