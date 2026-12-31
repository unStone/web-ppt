/** 实时协作、精准打点批注、多流程动画播控与按动画步骤展开导出的英文词条。 */
export const liveMessages = {
  // 实时协作状态与工具栏
  '实时协作': 'Live collaboration',
  '正在连接房间 {room}…': 'Connecting to room {room}…',
  '实时同步中 · {count} 人在线': 'Live · {count} online',
  '协作重连中…': 'Reconnecting…',
  '协作连接已断开': 'Collaboration disconnected',
  '协作连接失败：{detail}': 'Collaboration failed: {detail}',
  '房间快照已更新：{summary}': 'Room snapshot updated: {summary}',
  '房间快照已更新': 'Room snapshot updated',
  'AI 改动：{summary}': 'AI update: {summary}',
  '跳转查看': 'View slide',
  '房间尚无演示文稿，等待协作者或 AI 推送…': 'Waiting for a presentation snapshot in this room…',
  '在线协作者': 'Online peers',
  'AI 助手': 'AI Agent',
  '复制锚点': 'Copy anchor',
  '复制当前选区精准锚点': 'Copy precise selection anchor',
  '已复制锚点：{anchor}': 'Copied anchor: {anchor}',
  '无法复制锚点，请手动复制：{anchor}': 'Could not copy anchor automatically: {anchor}',
  '打点批注': 'Pin review',
  '在画布上点击任意元素或位置发起精准批注': 'Click any element or position on the canvas to add a pinned review comment',

  // 多人指点批注图钉与线程
  '点击画布上的元素或空白处放置批注图钉（按 Esc 取消）': 'Click an element or position on the canvas to place a review pin (Esc to cancel)',
  '新建图钉批注': 'New review pin',
  '目标锚点：{anchor}': 'Target anchor: {anchor}',
  '关联动画步（可选）': 'Animation step (optional)',
  '不限定步骤': 'Any step',
  '第 {step} 步': 'Step {step}',
  '你的称呼': 'Your name',
  '写下修改建议或批注内容…': 'Write feedback or revision notes…',
  '提交批注': 'Post comment',
  '批注图钉 #{index}': 'Review pin #{index}',
  '未解决': 'Open',
  '已解决': 'Resolved',
  '标记已解决': 'Mark resolved',
  '重新打开': 'Reopen',
  '写下回复…': 'Write a reply…',
  '发送回复': 'Reply',
  '定位元素': 'Select element',
  '仅看未解决': 'Open only',
  '显示全部图钉': 'Show all pins',
  'AI 回复': 'AI reply',
  '已添加批注图钉': 'Review pin added',
  '批注已标记为已解决': 'Comment marked as resolved',
  '批注已重新打开': 'Comment reopened',
  '回复已发送': 'Reply posted',

  // 多流程动画播控
  '动画步骤播控': 'Animation step controls',
  '步骤 {done} / {total}': 'Step {done} / {total}',
  '重播本步': 'Replay step',
  '重播当前动画步骤': 'Replay current animation step',
  '跳到第 {step} 步': 'Jump to step {step}',

  // 按动画步骤展开导出补充
  'PNG ZIP': 'PNG ZIP',
  '批量导出 PNG 图片压缩包；勾选按动画步骤展开可将每步动画导成独立静帧。':
    'Export slides as a PNG ZIP archive. Expand animation steps to export each animation click step as its own static frame.',
  '单页导出 JPEG，批量导出保留原页码的 ZIP；勾选按动画步骤展开可将每步动画导成独立静帧。':
    'Export one JPEG or a ZIP with original slide numbers. Expand animation steps to export each animation click step as its own static frame.',
} as const;
