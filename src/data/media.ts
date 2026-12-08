// 听力材料的外部音频与章节信息。音频托管在平台存储，链接不会过期。
export interface MediaInfo {
  audioUrl: string
  duration: number
  chapters: Array<{ t: number; label: string }>
}

export const MEDIA: Record<string, MediaInfo> = {
  // Section 4：The Urban Landscape and the Role of Trees（5:55，正文 00:57 起）
  'listen-t-1796632077130-ugjmco': {
    audioUrl:
      'https://media.doubao.com/space/api/box/stream/download/all_by_mount_point/HPjPbsURMo7IsRxeygXcuIw4nqb',
    duration: 355,
    chapters: [
      { t: 57, label: '正文开始' },
      { t: 255, label: '种植与结尾' },
    ],
  },
  // Section 1：Student Consultation on Assignment Extension（6:45，正文 00:40 起）
  'listen-t-1796609804514-akefn4': {
    audioUrl:
      'https://media.doubao.com/space/api/box/stream/download/all_by_mount_point/ONecbP8Bco3GInx7hcKc1joGn60',
    duration: 405,
    chapters: [
      { t: 40, label: '正文开始' },
      { t: 232, label: '换题间隙' },
    ],
  },
}
