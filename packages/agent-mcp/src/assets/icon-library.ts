export type IconCategory = 'flow' | 'teaching' | 'science' | 'status' | 'data' | 'ui';

export interface IconDefinition {
  readonly name: string;
  readonly labelZh: string;
  readonly category: IconCategory;
  readonly aliases: readonly string[];
  readonly svg: string;
  readonly defaultStyle: 'stroke' | 'fill' | 'mixed';
}

export interface IconSearchOptions {
  readonly category?: IconCategory;
  readonly limit?: number;
}

const STROKE_WRAPPER = (body: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

/**
 * 离线内置 36 个教学与流程高频矢量图标。
 * 所有图标统一构建在 24×24 viewBox 上并采用确定性几何定义，零网络依赖，可随主题色自由换色。
 */
const RAW_ICONS: readonly IconDefinition[] = [
  {
    name: 'arrow-right',
    labelZh: '右箭头',
    category: 'flow',
    aliases: ['right', 'next', 'flow', 'step', '右箭头', '箭头', '下一步', '流向', '指向'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<line x1="4" y1="12" x2="19" y2="12"/><polyline points="13 6 19 12 13 18"/>'),
  },
  {
    name: 'arrow-down',
    labelZh: '下箭头',
    category: 'flow',
    aliases: ['down', 'step-down', '下箭头', '向下', '推导', '流程向下'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<line x1="12" y1="4" x2="12" y2="19"/><polyline points="6 13 12 19 18 13"/>'),
  },
  {
    name: 'arrow-left',
    labelZh: '左箭头',
    category: 'flow',
    aliases: ['left', 'prev', 'back', 'return', '左箭头', '向左', '返回', '回流'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<line x1="20" y1="12" x2="5" y2="12"/><polyline points="11 6 5 12 11 18"/>'),
  },
  {
    name: 'arrow-up',
    labelZh: '上箭头',
    category: 'flow',
    aliases: ['up', 'rise', 'upgrade', '上箭头', '向上', '上升', '提升'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<line x1="12" y1="20" x2="12" y2="5"/><polyline points="6 11 12 5 18 11"/>'),
  },
  {
    name: 'bulb',
    labelZh: '灵感灯泡',
    category: 'teaching',
    aliases: ['idea', 'tip', 'insight', 'lightbulb', '灯泡', '灵感', '创意', '提示', '启发', '思路'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2v.3h6v-.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2Z"/>',
    ),
  },
  {
    name: 'microscope',
    labelZh: '显微镜',
    category: 'science',
    aliases: ['lab', 'biology', 'science', 'observe', '显微镜', '实验', '生物', '科研', '观察'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<path d="M6 19h12"/><path d="M4 21h16"/><path d="M14 4l3 3-5 5-3-3 5-5Z"/><path d="M9 13h6"/><path d="M14 9a6 6 0 0 1 2 10"/>',
    ),
  },
  {
    name: 'flask',
    labelZh: '实验烧瓶',
    category: 'science',
    aliases: ['chemistry', 'beaker', 'experiment', 'potion', '烧瓶', '化学', '试剂', '实验', '化验'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<line x1="9" y1="3" x2="15" y2="3"/><path d="M10 3v5.5L5.2 17.6A2 2 0 0 0 7 20.5h10a2 2 0 0 0 1.8-2.9L14 8.5V3"/><line x1="7.5" y1="15" x2="16.5" y2="15"/>',
    ),
  },
  {
    name: 'book',
    labelZh: '教材书本',
    category: 'teaching',
    aliases: ['textbook', 'read', 'study', 'knowledge', 'course', '书本', '教材', '阅读', '知识', '课程'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<path d="M2 5h7a3 3 0 0 1 3 3v12a2.5 2.5 0 0 0-2.5-2.5H2V5Z"/><path d="M22 5h-7a3 3 0 0 0-3 3v12a2.5 2.5 0 0 1 2.5-2.5H22V5Z"/>',
    ),
  },
  {
    name: 'formula',
    labelZh: '数学公式',
    category: 'teaching',
    aliases: ['math', 'equation', 'sigma', 'calc', '公式', '数学', '函数', '计算', '推导', '定理'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<polyline points="18 5 6 5 13 12 6 19 18 19"/>'),
  },
  {
    name: 'check',
    labelZh: '正确勾选',
    category: 'status',
    aliases: ['ok', 'done', 'success', 'correct', 'pass', 'tick', '勾选', '正确', '完成', '通过', '对勾'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<circle cx="12" cy="12" r="9"/><polyline points="8 12.5 11 15.5 16.5 9.5"/>'),
  },
  {
    name: 'cross',
    labelZh: '错误叉号',
    category: 'status',
    aliases: ['close', 'error', 'wrong', 'cancel', 'fail', 'x', '叉号', '错误', '取消', '禁止', '干扰项'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<circle cx="12" cy="12" r="9"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/>'),
  },
  {
    name: 'warning',
    labelZh: '警告提示',
    category: 'status',
    aliases: ['alert', 'caution', 'risk', 'notice', '警告', '注意', '提醒', '易错点', '风险'],
    defaultStyle: 'mixed',
    svg: STROKE_WRAPPER(
      '<path d="M10.3 4.2L2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/><line x1="12" y1="9.5" x2="12" y2="14"/><circle cx="12" cy="17.3" r="0.8" fill="currentColor" stroke="none"/>',
    ),
  },
  {
    name: 'gear',
    labelZh: '机制齿轮',
    category: 'flow',
    aliases: ['settings', 'cog', 'engine', 'mechanism', 'system', '齿轮', '机制', '原理', '系统', '设置'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v2.3M12 19.2v2.3M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.3M19.2 12h2.3M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/><circle cx="12" cy="12" r="6.8"/>',
    ),
  },
  {
    name: 'target',
    labelZh: '核心目标',
    category: 'teaching',
    aliases: ['goal', 'focus', 'aim', 'objective', '目标', '靶心', '重点', '考点', '聚焦'],
    defaultStyle: 'mixed',
    svg: STROKE_WRAPPER(
      '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
    ),
  },
  {
    name: 'clock',
    labelZh: '时间时钟',
    category: 'flow',
    aliases: ['time', 'schedule', 'history', 'timer', '时钟', '时间', '计时', '历史', '阶段', '脉络'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 16 14"/>'),
  },
  {
    name: 'chart',
    labelZh: '数据图表',
    category: 'data',
    aliases: ['analytics', 'bar', 'stats', 'metrics', 'data', '图表', '数据', '统计', '柱状图', '分析'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<line x1="4" y1="20" x2="20" y2="20"/><rect x="5.5" y="12" width="3" height="8" rx="0.5"/><rect x="10.5" y="8" width="3" height="12" rx="0.5"/><rect x="15.5" y="4" width="3" height="16" rx="0.5"/>',
    ),
  },
  {
    name: 'user',
    labelZh: '单个角色',
    category: 'ui',
    aliases: ['person', 'student', 'teacher', 'profile', '用户', '学生', '老师', '人物', '角色'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<circle cx="12" cy="8" r="4"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>'),
  },
  {
    name: 'users',
    labelZh: '协作团队',
    category: 'ui',
    aliases: ['team', 'group', 'class', 'collab', '团队', '小组', '协作', '班级', '讨论', '多人'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19.5a6 6 0 0 1 12 0"/><circle cx="16.8" cy="9.5" r="2.4"/><path d="M16.5 14.2a4.5 4.5 0 0 1 4.5 5.3"/>',
    ),
  },
  {
    name: 'branch',
    labelZh: '流程分支',
    category: 'flow',
    aliases: ['fork', 'git', 'decision', 'condition', 'split', '分支', '决策', '条件', '分流', '逻辑分支'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><line x1="6" y1="8.5" x2="6" y2="15.5"/><path d="M18 10.5c0 4-3 5.5-12 5.5"/>',
    ),
  },
  {
    name: 'database',
    labelZh: '数据库',
    category: 'data',
    aliases: ['db', 'storage', 'warehouse', 'datastore', '数据库', '存储', '资料库', '知识库'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3"/>',
    ),
  },
  {
    name: 'cloud',
    labelZh: '云端网络',
    category: 'data',
    aliases: ['network', 'sync', 'online', 'server', '云端', '云计算', '网络', '同步', '服务'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<path d="M6.5 18.5h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.7 8.5a4.5 4.5 0 0 0-1.2 10Z"/>'),
  },
  {
    name: 'file',
    labelZh: '文档讲义',
    category: 'ui',
    aliases: ['doc', 'document', 'handout', 'paper', 'sheet', '文件', '文档', '讲义', '作业', '报告'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<path d="M6 3h8l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><polyline points="14 3 14 8 19 8"/><line x1="8.5" y1="13" x2="15.5" y2="13"/><line x1="8.5" y1="17" x2="13.5" y2="17"/>',
    ),
  },
  {
    name: 'star',
    labelZh: '重点星标',
    category: 'status',
    aliases: ['highlight', 'favorite', 'key', 'award', '星星', '星标', '重点', '收藏', '亮点', '优秀'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<polygon points="12 3 14.9 8.9 21.4 9.8 16.7 14.4 17.8 20.9 12 17.8 6.2 20.9 7.3 14.4 2.6 9.8 9.1 8.9"/>'),
  },
  {
    name: 'search',
    labelZh: '探索检索',
    category: 'teaching',
    aliases: ['find', 'explore', 'magnify', 'inspect', 'query', '搜索', '探究', '发现', '检索', '放大镜'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<circle cx="10.5" cy="10.5" r="6.5"/><line x1="15.5" y1="15.5" x2="20.5" y2="20.5"/>'),
  },
  {
    name: 'question',
    labelZh: '互动提问',
    category: 'teaching',
    aliases: ['quiz', 'help', 'qa', 'ask', 'faq', '问题', '提问', '疑问', '互动问答', '思考题'],
    defaultStyle: 'mixed',
    svg: STROKE_WRAPPER(
      '<circle cx="12" cy="12" r="9"/><path d="M9.3 9.2a2.8 2.8 0 0 1 5.4.9c0 1.8-2.7 2.2-2.7 3.7"/><circle cx="12" cy="17.2" r="0.8" fill="currentColor" stroke="none"/>',
    ),
  },
  {
    name: 'play',
    labelZh: '播放演示',
    category: 'ui',
    aliases: ['start', 'run', 'demo', 'video', '播放', '开始', '启动', '演示', '执行'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<polygon points="7 4.5 19.5 12 7 19.5"/>'),
  },
  {
    name: 'pause',
    labelZh: '暂停思考',
    category: 'ui',
    aliases: ['hold', 'break', 'stop', 'wait', '暂停', '停顿', '中断', '等待'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/>'),
  },
  {
    name: 'link',
    labelZh: '关联链接',
    category: 'flow',
    aliases: ['connect', 'relation', 'chain', 'bridge', '链接', '关联', '连接', '因果', '关系'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<path d="M10 13.5a4.5 4.5 0 0 0 6.4 0l2.8-2.8a4.5 4.5 0 0 0-6.4-6.4L11.3 5.8"/><path d="M14 10.5a4.5 4.5 0 0 0-6.4 0l-2.8 2.8a4.5 4.5 0 0 0 6.4 6.4l1.5-1.5"/>',
    ),
  },
  {
    name: 'layers',
    labelZh: '分层架构',
    category: 'data',
    aliases: ['stack', 'architecture', 'structure', 'tier', '图层', '分层', '架构', '结构', '层级'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<polygon points="12 3 21 7.8 12 12.6 3 7.8"/><polyline points="3 12.3 12 17.1 21 12.3"/><polyline points="3 16.5 12 21.3 21 16.5"/>',
    ),
  },
  {
    name: 'compass',
    labelZh: '探索指南',
    category: 'teaching',
    aliases: ['guide', 'direction', 'navigation', 'discover', '指南针', '方向', '导航', '探索', '引导'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<circle cx="12" cy="12" r="9"/><polygon points="15.8 8.2 13.6 13.6 8.2 15.8 10.4 10.4"/>'),
  },
  {
    name: 'atom',
    labelZh: '物理原子',
    category: 'science',
    aliases: ['physics', 'quantum', 'molecule', 'stem', '原子', '物理', '科学', '微观', '量子'],
    defaultStyle: 'mixed',
    svg: STROKE_WRAPPER(
      '<ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(30 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-30 12 12)"/><ellipse cx="12" cy="12" rx="4" ry="9"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    ),
  },
  {
    name: 'cpu',
    labelZh: '计算芯片',
    category: 'data',
    aliases: ['chip', 'compute', 'algorithm', 'processor', 'ai', '芯片', '处理器', '算法', '计算机', '算力'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="0.5"/><line x1="9" y1="2.5" x2="9" y2="6"/><line x1="15" y1="2.5" x2="15" y2="6"/><line x1="9" y1="18" x2="9" y2="21.5"/><line x1="15" y1="18" x2="15" y2="21.5"/><line x1="2.5" y1="9" x2="6" y2="9"/><line x1="2.5" y1="15" x2="6" y2="15"/><line x1="18" y1="9" x2="21.5" y2="9"/><line x1="18" y1="15" x2="21.5" y2="15"/>',
    ),
  },
  {
    name: 'flag',
    labelZh: '里程碑旗帜',
    category: 'flow',
    aliases: ['milestone', 'checkpoint', 'goal-flag', 'stage', '旗帜', '里程碑', '节点', '标志', '阶段'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<line x1="5" y1="3" x2="5" y2="21"/><path d="M5 4h12l-2.5 4.5L17 13H5"/>'),
  },
  {
    name: 'pencil',
    labelZh: '练习书写',
    category: 'teaching',
    aliases: ['edit', 'write', 'note', 'practice', 'annotate', '铅笔', '编辑', '练习', '书写', '批注'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER('<path d="M16.5 3.5l4 4L8.5 19.5 3.5 20.5l1-5L16.5 3.5Z"/><line x1="13.5" y1="6.5" x2="17.5" y2="10.5"/>'),
  },
  {
    name: 'sparkles',
    labelZh: '智能亮点',
    category: 'status',
    aliases: ['magic', 'ai-spark', 'shine', 'highlight', 'wow', '火花', '智能', '亮点', '魔法', '启发'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z"/>',
    ),
  },
  {
    name: 'scale',
    labelZh: '对比天平',
    category: 'teaching',
    aliases: ['compare', 'balance', 'versus', 'vs', 'tradeoff', '天平', '对比', '权衡', '平衡', '差异'],
    defaultStyle: 'stroke',
    svg: STROKE_WRAPPER(
      '<line x1="12" y1="3" x2="12" y2="20"/><line x1="7" y1="20" x2="17" y2="20"/><line x1="4" y1="7" x2="20" y2="7"/><polyline points="4 7 2.5 13 7.5 13 6 7"/><polyline points="18 7 16.5 13 21.5 13 20 7"/>',
    ),
  },
];

export const BUILTIN_ICONS: readonly IconDefinition[] = Object.freeze(RAW_ICONS);

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
}

const EXACT_LOOKUP = new Map<string, IconDefinition>();
for (const icon of BUILTIN_ICONS) {
  EXACT_LOOKUP.set(normalizeKey(icon.name), icon);
  EXACT_LOOKUP.set(icon.labelZh.toLowerCase(), icon);
  for (const alias of icon.aliases) {
    const key = normalizeKey(alias);
    if (!EXACT_LOOKUP.has(key)) EXACT_LOOKUP.set(key, icon);
    const rawLower = alias.trim().toLowerCase();
    if (!EXACT_LOOKUP.has(rawLower)) EXACT_LOOKUP.set(rawLower, icon);
  }
}

/** 列出全部内置教学/流程矢量图标，可按分类过滤。 */
export function listBuiltinIcons(category?: IconCategory): readonly IconDefinition[] {
  if (!category) return BUILTIN_ICONS;
  return BUILTIN_ICONS.filter((icon) => icon.category === category);
}

/** 按精确名称或中英文别名获取内置图标；找不到返回 null。 */
export function getBuiltinIcon(nameOrAlias: string): IconDefinition | null {
  if (typeof nameOrAlias !== 'string' || !nameOrAlias.trim()) return null;
  const trimmed = nameOrAlias.trim();
  return EXACT_LOOKUP.get(normalizeKey(trimmed)) ?? EXACT_LOOKUP.get(trimmed.toLowerCase()) ?? null;
}

/** 按中英文关键词和可选分类检索内置图标，按相关性确定性排序。 */
export function searchBuiltinIcons(query: string, options: IconSearchOptions = {}): readonly IconDefinition[] {
  const pool = options.category ? BUILTIN_ICONS.filter((icon) => icon.category === options.category) : BUILTIN_ICONS;
  const limit = options.limit !== undefined && options.limit > 0 ? Math.floor(options.limit) : pool.length;
  const raw = typeof query === 'string' ? query.trim() : '';
  if (!raw) return pool.slice(0, limit);

  const tokens = raw
    .toLowerCase()
    .split(/[\s,/，、]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  const fullNorm = normalizeKey(raw);

  const scored: Array<{ readonly icon: IconDefinition; readonly score: number; readonly order: number }> = [];
  pool.forEach((icon, order) => {
    const nameNorm = normalizeKey(icon.name);
    const labelLower = icon.labelZh.toLowerCase();
    const aliasNorms = icon.aliases.map((alias) => normalizeKey(alias));
    const aliasLowers = icon.aliases.map((alias) => alias.toLowerCase());
    let score = 0;

    if (nameNorm === fullNorm || labelLower === raw.toLowerCase()) score += 100;
    else if (aliasNorms.includes(fullNorm) || aliasLowers.includes(raw.toLowerCase())) score += 85;
    else if (nameNorm.startsWith(fullNorm) || labelLower.startsWith(raw.toLowerCase())) score += 60;

    for (const token of tokens) {
      const tokenNorm = normalizeKey(token);
      if (nameNorm === tokenNorm) score += 45;
      else if (nameNorm.includes(tokenNorm)) score += 25;
      if (labelLower.includes(token)) score += 30;
      if (icon.category === tokenNorm) score += 12;
      if (aliasNorms.some((a) => a === tokenNorm) || aliasLowers.some((a) => a === token)) score += 35;
      else if (aliasNorms.some((a) => a.includes(tokenNorm)) || aliasLowers.some((a) => a.includes(token))) score += 18;
    }

    if (score > 0) scored.push({ icon, score, order });
  });

  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.slice(0, limit).map((item) => item.icon);
}
