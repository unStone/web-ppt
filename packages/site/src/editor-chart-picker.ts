import type { Editor, ElementId, SlideId } from '@web-ppt/edit-core';
import type { AddChartData, ChartKind } from '@web-ppt/edit-core/chart-authoring';
import { moveLanguageControl } from './i18n/controls';

type AddChartSeries = AddChartData['series'][number];

export type ChartPickerLanguage = 'zh-CN' | 'en';

export interface ChartPickerGroup {
  readonly id: 'bar' | 'line' | 'pie' | 'analysis' | 'modern';
  readonly kinds: readonly ChartKind[];
}

/** 全量 23 种图表（16 种 ECMA-376 经典绘图类型 + 7 种 ChartEx 现代统计/层级类型）分组目录。 */
export const CHART_PICKER_GROUPS: readonly ChartPickerGroup[] = [
  { id: 'bar', kinds: ['bar', 'bar3D'] },
  { id: 'line', kinds: ['line', 'line3D', 'area', 'area3D'] },
  { id: 'pie', kinds: ['pie', 'pie3D', 'doughnut', 'ofPie'] },
  { id: 'analysis', kinds: ['scatter', 'bubble', 'radar', 'stock', 'surface', 'surface3D'] },
  { id: 'modern', kinds: ['waterfall', 'funnel', 'treemap', 'sunburst', 'histogram', 'paretoLine', 'boxWhisker'] },
];

export const ALL_CHART_PICKER_KINDS: readonly ChartKind[] = CHART_PICKER_GROUPS.flatMap((group) => group.kinds);

export interface ChartPickerLabels {
  readonly dialogTitle: string;
  readonly dialogSubtitle: string;
  readonly titleLabel: string;
  readonly barDirLabel: string;
  readonly barDirCol: string;
  readonly barDirBar: string;
  readonly groupingLabel: string;
  readonly groupingClustered: string;
  readonly groupingStandard: string;
  readonly groupingStacked: string;
  readonly groupingPercentStacked: string;
  readonly ofPieTypeLabel: string;
  readonly ofPiePie: string;
  readonly ofPieBar: string;
  readonly dataHeading: string;
  readonly categoryColumn: string;
  readonly hierarchyColumn: string;
  readonly addRow: string;
  readonly addSeries: string;
  readonly insert: string;
  readonly cancel: string;
  readonly closeAria: string;
  readonly insertFailedPrefix: string;
  readonly invalidNumber: string;
  readonly groups: Readonly<Record<ChartPickerGroup['id'], string>>;
  readonly kinds: Readonly<Record<ChartKind, string>>;
}

const ZH_LABELS: ChartPickerLabels = {
  dialogTitle: '插入图表',
  dialogSubtitle: '支持 16 种经典图表与 7 种现代图表，自动生成内嵌工作簿',
  titleLabel: '图表标题',
  barDirLabel: '柱形方向',
  barDirCol: '纵向柱形',
  barDirBar: '横向条形',
  groupingLabel: '系列分组',
  groupingClustered: '簇状并列',
  groupingStandard: '标准',
  groupingStacked: '堆积',
  groupingPercentStacked: '百分比堆积',
  ofPieTypeLabel: '次图形态',
  ofPiePie: '复合饼图',
  ofPieBar: '复合条饼图',
  dataHeading: '初始数据',
  categoryColumn: '类别',
  hierarchyColumn: '层级路径（/ 分隔）',
  addRow: '增加行',
  addSeries: '增加系列',
  insert: '插入图表',
  cancel: '取消',
  closeAria: '关闭插入图表弹窗',
  insertFailedPrefix: '插入图表失败：',
  invalidNumber: '请输入有限数字或留空',
  groups: {
    bar: '柱形与条形',
    line: '折线与面积',
    pie: '饼图与环形',
    analysis: '坐标与曲面',
    modern: '现代统计与层级（ChartEx）',
  },
  kinds: {
    bar: '柱形 / 条形',
    bar3D: '三维柱形',
    line: '折线图',
    line3D: '三维折线',
    area: '面积图',
    area3D: '三维面积',
    pie: '饼图',
    pie3D: '三维饼图',
    doughnut: '圆环图',
    ofPie: '复合饼图',
    scatter: '散点图',
    bubble: '气泡图',
    radar: '雷达图',
    stock: '股价图（OHLC）',
    surface: '曲面图',
    surface3D: '三维曲面',
    waterfall: '瀑布图',
    funnel: '漏斗图',
    treemap: '树状图',
    sunburst: '旭日图',
    histogram: '直方图',
    paretoLine: '帕累托图',
    boxWhisker: '箱形图',
  },
};

const EN_LABELS: ChartPickerLabels = {
  dialogTitle: 'Insert Chart',
  dialogSubtitle: '16 classic OOXML charts and 7 modern ChartEx charts with embedded workbooks',
  titleLabel: 'Chart title',
  barDirLabel: 'Orientation',
  barDirCol: 'Vertical columns',
  barDirBar: 'Horizontal bars',
  groupingLabel: 'Grouping',
  groupingClustered: 'Clustered',
  groupingStandard: 'Standard',
  groupingStacked: 'Stacked',
  groupingPercentStacked: '100% stacked',
  ofPieTypeLabel: 'Secondary plot',
  ofPiePie: 'Pie of pie',
  ofPieBar: 'Bar of pie',
  dataHeading: 'Initial data',
  categoryColumn: 'Category',
  hierarchyColumn: 'Hierarchy path (/ separated)',
  addRow: 'Add row',
  addSeries: 'Add series',
  insert: 'Insert chart',
  cancel: 'Cancel',
  closeAria: 'Close insert chart dialog',
  insertFailedPrefix: 'Could not insert chart: ',
  invalidNumber: 'Enter a finite number or leave blank',
  groups: {
    bar: 'Column & Bar',
    line: 'Line & Area',
    pie: 'Pie & Doughnut',
    analysis: 'XY, Radar & Surface',
    modern: 'Modern Statistical & Hierarchy (ChartEx)',
  },
  kinds: {
    bar: 'Column / Bar',
    bar3D: '3D Column',
    line: 'Line',
    line3D: '3D Line',
    area: 'Area',
    area3D: '3D Area',
    pie: 'Pie',
    pie3D: '3D Pie',
    doughnut: 'Doughnut',
    ofPie: 'Pie of Pie',
    scatter: 'Scatter',
    bubble: 'Bubble',
    radar: 'Radar',
    stock: 'Stock (OHLC)',
    surface: 'Surface',
    surface3D: '3D Surface',
    waterfall: 'Waterfall',
    funnel: 'Funnel',
    treemap: 'Treemap',
    sunburst: 'Sunburst',
    histogram: 'Histogram',
    paretoLine: 'Pareto',
    boxWhisker: 'Box & Whisker',
  },
};

export function resolveChartPickerLabels(lang?: ChartPickerLanguage, overrides?: Partial<ChartPickerLabels>): ChartPickerLabels {
  const detected: ChartPickerLanguage =
    lang ?? ((typeof document !== 'undefined' ? document.documentElement.lang : '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN');
  const base = detected === 'en' ? EN_LABELS : ZH_LABELS;
  if (!overrides) return base;
  return {
    ...base,
    ...overrides,
    groups: { ...base.groups, ...overrides.groups },
    kinds: { ...base.kinds, ...overrides.kinds },
  };
}

/** 为 23 种图表生成符合 OOXML 与 validateChart 约束的确定性初始数据。 */
export function defaultChartSeed(kind: ChartKind, lang: ChartPickerLanguage = 'zh-CN'): AddChartData {
  const en = lang === 'en';
  const quarters = en ? ['Q1', 'Q2', 'Q3', 'Q4'] : ['一季度', '二季度', '三季度', '四季度'];
  const title = (en ? EN_LABELS : ZH_LABELS).kinds[kind];
  switch (kind) {
    case 'bar':
      return {
        kind,
        title,
        barDir: 'col',
        grouping: 'clustered',
        categories: quarters,
        series: [
          { name: en ? 'Actual' : '实际', values: [42, 58, 66, 84] },
          { name: en ? 'Target' : '目标', values: [40, 52, 60, 78] },
        ],
      };
    case 'bar3D':
      return {
        kind,
        title,
        barDir: 'col',
        grouping: 'clustered',
        categories: quarters,
        series: [{ name: en ? 'Revenue' : '营收', values: [36, 48, 55, 72] }],
      };
    case 'line':
    case 'line3D':
      return {
        kind,
        title,
        categories: quarters,
        series: [
          { name: en ? 'Growth' : '增长', values: [18, 29, 24, 41] },
          { name: en ? 'Baseline' : '基线', values: [15, 20, 22, 28] },
        ],
      };
    case 'area':
    case 'area3D':
      return {
        kind,
        title,
        grouping: 'standard',
        categories: quarters,
        series: [
          { name: en ? 'Visits' : '访问量', values: [24, 38, 46, 62] },
          { name: en ? 'Active' : '活跃度', values: [16, 25, 31, 44] },
        ],
      };
    case 'pie':
    case 'pie3D':
    case 'doughnut':
      return {
        kind,
        title,
        categories: quarters,
        series: [{ name: en ? 'Share' : '占比', values: [32, 26, 24, 18] }],
      };
    case 'ofPie':
      return {
        kind,
        title,
        ofPieType: 'pie',
        categories: quarters,
        series: [{ name: en ? 'Share' : '占比', values: [45, 28, 17, 10] }],
      };
    case 'radar':
      return {
        kind,
        title,
        categories: en ? ['Speed', 'Quality', 'Cost', 'Reach', 'Safety'] : ['速度', '质量', '成本', '覆盖', '安全'],
        series: [{ name: en ? 'Score' : '评分', values: [82, 90, 74, 86, 92] }],
      };
    case 'scatter':
      return {
        kind,
        title,
        categories: ['P1', 'P2', 'P3', 'P4'],
        series: [{ name: en ? 'Samples' : '样本', x: [1.5, 3.2, 4.8, 6.5], values: [2.4, 4.1, 3.8, 6.2] }],
      };
    case 'bubble':
      return {
        kind,
        title,
        categories: ['P1', 'P2', 'P3', 'P4'],
        series: [{ name: en ? 'Clusters' : '气泡组', x: [10, 22, 35, 48], values: [18, 34, 26, 44], sizes: [12, 26, 18, 32] }],
      };
    case 'stock':
      return {
        kind,
        title,
        categories: en ? ['D1', 'D2', 'D3', 'D4'] : ['第1日', '第2日', '第3日', '第4日'],
        series: [
          { name: en ? 'Open' : '开盘', values: [100, 104, 102, 108] },
          { name: en ? 'High' : '最高', values: [108, 111, 109, 115] },
          { name: en ? 'Low' : '最低', values: [97, 101, 99, 105] },
          { name: en ? 'Close' : '收盘', values: [104, 102, 108, 112] },
        ],
      };
    case 'surface':
    case 'surface3D':
      return {
        kind,
        title,
        categories: ['X1', 'X2', 'X3'],
        series: [
          { name: en ? 'Row 1' : '行 1', values: [12, 18, 24] },
          { name: en ? 'Row 2' : '行 2', values: [16, 26, 30] },
          { name: en ? 'Row 3' : '行 3', values: [20, 28, 36] },
        ],
      };
    case 'waterfall':
      return {
        kind,
        title,
        categories: en ? ['Start', 'Sales', 'Costs', 'Tax', 'End'] : ['期初', '收入', '成本', '税费', '期末'],
        series: [{ name: en ? 'Cashflow' : '现金流', values: [100, 48, -26, -12, 110] }],
      };
    case 'funnel':
      return {
        kind,
        title,
        categories: en ? ['Visit', 'Signup', 'Trial', 'Paid'] : ['访问', '注册', '试用', '付费'],
        series: [{ name: en ? 'Conversion' : '转化', values: [1000, 420, 180, 75] }],
      };
    case 'treemap':
    case 'sunburst':
      return {
        kind,
        title,
        categories: en ? ['East/A', 'East/B', 'North/C', 'South/D'] : ['华东/上海', '华东/南京', '华北/北京', '华南/深圳'],
        series: [{ name: en ? 'Revenue' : '销售额', values: [42, 28, 36, 31] }],
      };
    case 'histogram':
    case 'paretoLine':
      return {
        kind,
        title,
        categories: [''],
        series: [{ name: en ? 'Distribution' : '分布', values: [12, 15, 18, 18, 22, 24, 24, 29, 31, 35] }],
      };
    case 'boxWhisker':
      return {
        kind,
        title,
        categories: en ? ['Group A', 'Group B', 'Group C'] : ['甲组', '乙组', '丙组'],
        series: [
          { name: en ? 'Run 1' : '批次 1', values: [14, 21, 18] },
          { name: en ? 'Run 2' : '批次 2', values: [19, 27, 23] },
        ],
      };
  }
}

export interface ChartPickerDialogOptions {
  readonly editor: Editor;
  readonly slideId: SlideId;
  readonly signal?: AbortSignal;
  readonly valid?: () => boolean;
  readonly lang?: ChartPickerLanguage;
  readonly labels?: Partial<ChartPickerLabels>;
  readonly initialKind?: ChartKind;
  readonly openInspector?: () => void;
  readonly onInserted?: (id: ElementId, kind: ChartKind) => void;
}

const isSingleSeriesKind = (kind: ChartKind): boolean => kind === 'pie' || kind === 'pie3D' || kind === 'ofPie';
const isXYKind = (kind: ChartKind): boolean => kind === 'scatter' || kind === 'bubble';
const isDistributionKind = (kind: ChartKind): boolean => kind === 'histogram' || kind === 'paretoLine';
const isHierarchicalKind = (kind: ChartKind): boolean => kind === 'sunburst' || kind === 'treemap';
const isBarKind = (kind: ChartKind): boolean => kind === 'bar' || kind === 'bar3D';
const isAreaKind = (kind: ChartKind): boolean => kind === 'area' || kind === 'area3D';

function parseCellNumber(raw: string, errorMessage: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) throw new Error(errorMessage);
  return value;
}

const pickerCss = `
#chartPicker{width:min(780px,94vw);max-height:88vh;border:1px solid #d7dfec;border-radius:16px;padding:0;color:#17243a;background:#fff;box-shadow:0 24px 64px #0e1c3438;overflow:hidden}
#chartPicker[open]{display:flex;flex-direction:column;height:min(640px,88vh)}
#chartPicker::backdrop{background:#0e1c3452;backdrop-filter:blur(2px)}
#chartPicker [hidden]{display:none!important}
#chartPicker header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;padding:16px 20px 14px;border-bottom:1px solid #e6ecf4;flex:0 0 auto}
#chartPicker .chart-head-actions{display:flex;align-items:center;gap:10px;flex:0 0 auto}
#chartPicker button[data-close]{display:grid;place-items:center;width:30px;height:30px;padding:0;border:0;border-radius:8px;background:transparent;color:#64748b;font-size:20px;line-height:1;cursor:pointer}
#chartPicker button[data-close]:hover,#chartPicker button[data-close]:focus-visible{background:#f1f5f9;color:#0f172a}
#chartPicker h2{margin:0;font-size:17px}
#chartPicker header small{display:block;color:#5a6b84;font-size:12px;margin-top:3px}
#chartPicker form{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}
#chartPicker .chart-picker-body{display:grid;grid-template-columns:252px minmax(0,1fr);flex:1;min-height:0;overflow:hidden}
#chartPicker [data-kind-list]{overflow-y:auto;padding:14px 14px 16px 20px;border-right:1px solid #e6ecf4;background:#fafbfd}
#chartPicker .chart-group{margin-bottom:12px}
#chartPicker .chart-group:last-child{margin-bottom:0}
#chartPicker .chart-group h3{margin:0 0 6px;font-size:12px;color:#5a6b84;font-weight:600}
#chartPicker .chart-kind-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
#chartPicker .chart-kind-btn{padding:7px 8px;border:1px solid #dde4ef;border-radius:8px;background:#fff;color:#1b2c47;text-align:left;font-size:12px;cursor:pointer}
#chartPicker .chart-kind-btn:hover{border-color:#9db7e6;background:#f5f9ff}
#chartPicker .chart-kind-btn[aria-pressed="true"]{border-color:#2c62cc;background:#e9f1ff;color:#123986;font-weight:600}
#chartPicker .chart-config{display:flex;flex-direction:column;gap:10px;min-width:0;overflow-y:auto;padding:16px 20px}
#chartPicker .chart-meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px}
#chartPicker .chart-meta label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#41526d}
#chartPicker input,#chartPicker select{font:inherit;font-size:12px;padding:6px 8px;border:1px solid #cfd8e7;border-radius:7px;background:#fff;color:#17243a;min-width:0}
#chartPicker .chart-grid-wrap{overflow:auto;max-height:36vh;border:1px solid #e1e7f0;border-radius:8px}
#chartPicker table{width:100%;border-collapse:collapse;font-size:12px}
#chartPicker th,#chartPicker td{border-bottom:1px solid #eef2f8;padding:4px;text-align:left}
#chartPicker th input,#chartPicker td input{width:100%;box-sizing:border-box;padding:4px 6px}
#chartPicker .chart-grid-actions{display:flex;gap:8px;flex-wrap:wrap}
#chartPicker .chart-grid-actions button,#chartPicker footer button{font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;border:1px solid #cfd8e7;background:#fff;color:#17243a;cursor:pointer}
#chartPicker footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 20px;border-top:1px solid #e6ecf4;background:#fbfcfe;flex:0 0 auto}
#chartPicker footer button[type="submit"]{background:#ba451a;border-color:#ba451a;color:#fff}
#chartPicker output{color:#b42318;font-size:12px;min-height:1.2em;flex:1}
@media(max-width:680px){#chartPicker[open]{height:90vh}#chartPicker .chart-picker-body{grid-template-columns:1fr;overflow-y:auto}#chartPicker [data-kind-list]{overflow:visible;border-right:0;border-bottom:1px solid #e6ecf4}#chartPicker .chart-config{overflow:visible}}`;

/** 按需加载 chart-authoring 并弹出新建图表对话框；返回插入的元素 ID，取消返回 null。 */
export async function openChartPickerDialog(options: ChartPickerDialogOptions): Promise<ElementId | null> {
  if (options.signal?.aborted) return null;
  if (typeof document === 'undefined' || document.querySelector('#chartPicker')) return null;

  const lang: ChartPickerLanguage = options.lang ?? ((document.documentElement.lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh-CN');
  const labels = resolveChartPickerLabels(lang, options.labels);

  // 动态按需加载，不把 chart-authoring 静态打进编辑器首屏。
  const authoring = await import('@web-ppt/edit-core/chart-authoring');
  if (options.signal?.aborted || (options.valid && !options.valid())) return null;

  const dialog = document.createElement('dialog');
  dialog.id = 'chartPicker';
  dialog.setAttribute('aria-labelledby', 'chartPickerTitle');
  dialog.innerHTML = `<style>${pickerCss}</style>
    <header>
      <div><h2 id="chartPickerTitle"></h2><small data-subtitle></small></div>
      <div class="chart-head-actions"><span data-lang-slot></span><button type="button" data-close aria-label="">×</button></div>
    </header>
    <form>
      <div class="chart-picker-body">
        <div data-kind-list></div>
        <div class="chart-config">
          <div class="chart-meta">
            <label><span data-title-label></span><input type="text" name="title" /></label>
            <label data-bar-dir hidden><span data-bar-dir-label></span><select name="barDir"></select></label>
            <label data-grouping hidden><span data-grouping-label></span><select name="grouping"></select></label>
            <label data-of-pie hidden><span data-of-pie-label></span><select name="ofPieType"></select></label>
          </div>
          <strong data-data-heading style="font-size:12px"></strong>
          <div class="chart-grid-wrap"><table data-grid></table></div>
          <div class="chart-grid-actions">
            <button type="button" data-add-row></button>
            <button type="button" data-add-series></button>
          </div>
        </div>
      </div>
      <footer>
        <output role="alert"></output>
        <button type="button" data-cancel></button>
        <button type="submit" data-submit></button>
      </footer>
    </form>`;

  dialog.querySelector('#chartPickerTitle')!.textContent = labels.dialogTitle;
  dialog.querySelector('[data-subtitle]')!.textContent = labels.dialogSubtitle;
  const closeButton = dialog.querySelector<HTMLButtonElement>('[data-close]')!;
  closeButton.setAttribute('aria-label', labels.closeAria);
  dialog.querySelector('[data-title-label]')!.textContent = labels.titleLabel;
  dialog.querySelector('[data-bar-dir-label]')!.textContent = labels.barDirLabel;
  dialog.querySelector('[data-grouping-label]')!.textContent = labels.groupingLabel;
  dialog.querySelector('[data-of-pie-label]')!.textContent = labels.ofPieTypeLabel;
  dialog.querySelector('[data-data-heading]')!.textContent = labels.dataHeading;
  const addRowBtn = dialog.querySelector<HTMLButtonElement>('[data-add-row]')!;
  const addSeriesBtn = dialog.querySelector<HTMLButtonElement>('[data-add-series]')!;
  addRowBtn.textContent = labels.addRow;
  addSeriesBtn.textContent = labels.addSeries;
  const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-cancel]')!;
  cancelBtn.textContent = labels.cancel;
  const submitBtn = dialog.querySelector<HTMLButtonElement>('[data-submit]')!;
  submitBtn.textContent = labels.insert;

  const form = dialog.querySelector('form')!;
  const titleInput = form.querySelector<HTMLInputElement>('input[name="title"]')!;
  const addOpt = (select: HTMLSelectElement, text: string, value: string) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    select.add(option);
  };
  const barDirWrap = form.querySelector<HTMLElement>('[data-bar-dir]')!;
  const barDirSelect = form.querySelector<HTMLSelectElement>('select[name="barDir"]')!;
  addOpt(barDirSelect, labels.barDirCol, 'col');
  addOpt(barDirSelect, labels.barDirBar, 'bar');
  const groupingWrap = form.querySelector<HTMLElement>('[data-grouping]')!;
  const groupingSelect = form.querySelector<HTMLSelectElement>('select[name="grouping"]')!;
  const ofPieWrap = form.querySelector<HTMLElement>('[data-of-pie]')!;
  const ofPieSelect = form.querySelector<HTMLSelectElement>('select[name="ofPieType"]')!;
  addOpt(ofPieSelect, labels.ofPiePie, 'pie');
  addOpt(ofPieSelect, labels.ofPieBar, 'bar');
  const table = form.querySelector<HTMLTableElement>('[data-grid]')!;
  const output = form.querySelector<HTMLOutputElement>('output')!;
  const kindList = dialog.querySelector<HTMLElement>('[data-kind-list]')!;

  let currentKind: ChartKind = options.initialKind ?? 'bar';
  let draft: {
    title: string;
    barDir?: 'col' | 'bar';
    grouping?: 'clustered' | 'stacked' | 'percentStacked' | 'standard';
    ofPieType?: 'pie' | 'bar';
    categories: string[];
    series: { name: string; values: (number | null)[]; x?: (number | null)[]; sizes?: (number | null)[] }[];
  };

  const resetDraft = (kind: ChartKind) => {
    currentKind = kind;
    const seed = defaultChartSeed(kind, lang);
    draft = {
      title: seed.title ?? labels.kinds[kind],
      barDir: seed.barDir,
      grouping: seed.grouping,
      ofPieType: seed.ofPieType,
      categories: [...seed.categories],
      series: seed.series.map((s) => ({
        name: s.name,
        values: [...s.values],
        ...(s.x ? { x: [...s.x] } : {}),
        ...(s.sizes ? { sizes: [...s.sizes] } : {}),
      })),
    };
    titleInput.value = draft.title;
    barDirWrap.hidden = !isBarKind(kind);
    barDirSelect.value = draft.barDir ?? 'col';

    groupingWrap.hidden = !isBarKind(kind) && !isAreaKind(kind);
    groupingSelect.replaceChildren();
    if (isBarKind(kind)) {
      addOpt(groupingSelect, labels.groupingClustered, 'clustered');
      addOpt(groupingSelect, labels.groupingStacked, 'stacked');
      addOpt(groupingSelect, labels.groupingPercentStacked, 'percentStacked');
      groupingSelect.value = draft.grouping ?? 'clustered';
    } else if (isAreaKind(kind)) {
      addOpt(groupingSelect, labels.groupingStandard, 'standard');
      addOpt(groupingSelect, labels.groupingStacked, 'stacked');
      addOpt(groupingSelect, labels.groupingPercentStacked, 'percentStacked');
      groupingSelect.value = draft.grouping ?? 'standard';
    }

    ofPieWrap.hidden = kind !== 'ofPie';
    ofPieSelect.value = draft.ofPieType ?? 'pie';
    output.textContent = '';

    for (const btn of kindList.querySelectorAll<HTMLButtonElement>('[data-chart-kind]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.chartKind === kind));
    }
    renderGrid();
  };

  const renderGrid = () => {
    table.replaceChildren();
    const thead = table.createTHead().insertRow();
    const tbody = table.createTBody();
    const xy = isXYKind(currentKind);
    const dist = isDistributionKind(currentKind);

    addSeriesBtn.hidden = isSingleSeriesKind(currentKind) || xy || dist || currentKind === 'stock';

    if (xy) {
      const series = draft.series[0];
      const cols = currentKind === 'bubble' ? ['X', 'Y', 'Size'] : ['X', 'Y'];
      for (const col of cols) {
        const th = document.createElement('th');
        th.textContent = col;
        thead.append(th);
      }
      for (let i = 0; i < series.values.length; i++) {
        const row = tbody.insertRow();
        const xIn = document.createElement('input');
        xIn.type = 'number';
        xIn.step = 'any';
        xIn.value = series.x?.[i] === null || series.x?.[i] === undefined ? '' : String(series.x[i]);
        xIn.dataset.xyRow = String(i);
        xIn.dataset.xyField = 'x';
        row.insertCell().append(xIn);

        const yIn = document.createElement('input');
        yIn.type = 'number';
        yIn.step = 'any';
        yIn.value = series.values[i] === null || series.values[i] === undefined ? '' : String(series.values[i]);
        yIn.dataset.xyRow = String(i);
        yIn.dataset.xyField = 'y';
        row.insertCell().append(yIn);

        if (currentKind === 'bubble') {
          const sIn = document.createElement('input');
          sIn.type = 'number';
          sIn.step = 'any';
          sIn.value = series.sizes?.[i] === null || series.sizes?.[i] === undefined ? '' : String(series.sizes[i]);
          sIn.dataset.xyRow = String(i);
          sIn.dataset.xyField = 'size';
          row.insertCell().append(sIn);
        }
      }
      return;
    }

    if (dist) {
      const series = draft.series[0];
      const th = document.createElement('th');
      const nameIn = document.createElement('input');
      nameIn.value = series.name;
      nameIn.dataset.seriesName = '0';
      th.append(nameIn);
      thead.append(th);
      series.values.forEach((value, idx) => {
        const row = tbody.insertRow();
        const valIn = document.createElement('input');
        valIn.type = 'number';
        valIn.step = 'any';
        valIn.value = value === null ? '' : String(value);
        valIn.dataset.distRow = String(idx);
        row.insertCell().append(valIn);
      });
      return;
    }

    const catHead = document.createElement('th');
    catHead.textContent = isHierarchicalKind(currentKind) ? labels.hierarchyColumn : labels.categoryColumn;
    thead.append(catHead);
    draft.series.forEach((series, sIdx) => {
      const th = document.createElement('th');
      const nameIn = document.createElement('input');
      nameIn.value = series.name;
      nameIn.dataset.seriesName = String(sIdx);
      th.append(nameIn);
      thead.append(th);
    });

    draft.categories.forEach((cat, rIdx) => {
      const row = tbody.insertRow();
      const catIn = document.createElement('input');
      catIn.value = cat;
      catIn.dataset.catRow = String(rIdx);
      row.insertCell().append(catIn);
      draft.series.forEach((series, sIdx) => {
        const valIn = document.createElement('input');
        valIn.type = 'number';
        valIn.step = 'any';
        const val = series.values[rIdx];
        valIn.value = val === null || val === undefined ? '' : String(val);
        valIn.dataset.cellRow = String(rIdx);
        valIn.dataset.cellSeries = String(sIdx);
        row.insertCell().append(valIn);
      });
    });
  };

  const syncDraftFromTable = () => {
    draft.title = titleInput.value.trim() || labels.kinds[currentKind];
    if (isBarKind(currentKind)) {
      draft.barDir = barDirSelect.value as 'col' | 'bar';
      draft.grouping = groupingSelect.value as 'clustered' | 'stacked' | 'percentStacked';
    } else if (isAreaKind(currentKind)) {
      draft.grouping = groupingSelect.value as 'standard' | 'stacked' | 'percentStacked';
    }
    if (currentKind === 'ofPie') draft.ofPieType = ofPieSelect.value as 'pie' | 'bar';

    for (const nameIn of table.querySelectorAll<HTMLInputElement>('[data-series-name]')) {
      const idx = Number(nameIn.dataset.seriesName);
      if (draft.series[idx]) draft.series[idx].name = nameIn.value.trim() || `S${idx + 1}`;
    }
    if (isXYKind(currentKind)) {
      const series = draft.series[0];
      series.x ??= [];
      if (currentKind === 'bubble') series.sizes ??= [];
      for (const cell of table.querySelectorAll<HTMLInputElement>('[data-xy-row]')) {
        const r = Number(cell.dataset.xyRow);
        const val = parseCellNumber(cell.value, labels.invalidNumber);
        if (cell.dataset.xyField === 'x') series.x[r] = val;
        else if (cell.dataset.xyField === 'y') series.values[r] = val;
        else if (cell.dataset.xyField === 'size') series.sizes![r] = val;
      }
      return;
    }
    if (isDistributionKind(currentKind)) {
      const series = draft.series[0];
      for (const cell of table.querySelectorAll<HTMLInputElement>('[data-dist-row]')) {
        series.values[Number(cell.dataset.distRow)] = parseCellNumber(cell.value, labels.invalidNumber);
      }
      return;
    }
    for (const catIn of table.querySelectorAll<HTMLInputElement>('[data-cat-row]')) {
      draft.categories[Number(catIn.dataset.catRow)] = catIn.value.trim() || `C${Number(catIn.dataset.catRow) + 1}`;
    }
    for (const cell of table.querySelectorAll<HTMLInputElement>('[data-cell-row]')) {
      const r = Number(cell.dataset.cellRow);
      const s = Number(cell.dataset.cellSeries);
      draft.series[s].values[r] = parseCellNumber(cell.value, labels.invalidNumber);
    }
  };

  for (const group of CHART_PICKER_GROUPS) {
    const section = document.createElement('div');
    section.className = 'chart-group';
    const heading = document.createElement('h3');
    heading.textContent = labels.groups[group.id];
    const grid = document.createElement('div');
    grid.className = 'chart-kind-grid';
    for (const kind of group.kinds) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'chart-kind-btn';
      btn.dataset.chartKind = kind;
      btn.textContent = labels.kinds[kind];
      btn.addEventListener('click', () => resetDraft(kind));
      grid.append(btn);
    }
    section.append(heading, grid);
    kindList.append(section);
  }

  addRowBtn.addEventListener('click', () => {
    try {
      syncDraftFromTable();
      if (isXYKind(currentKind)) {
        const series = draft.series[0];
        const nextIdx = series.values.length + 1;
        draft.categories.push(`P${nextIdx}`);
        series.x = [...(series.x ?? []), nextIdx * 5];
        series.values.push(nextIdx * 6);
        if (currentKind === 'bubble') series.sizes = [...(series.sizes ?? []), 15];
      } else if (isDistributionKind(currentKind)) {
        draft.series[0].values.push(20);
      } else {
        const nextIdx = draft.categories.length + 1;
        draft.categories.push(isHierarchicalKind(currentKind) ? `Group/Item ${nextIdx}` : `${labels.categoryColumn} ${nextIdx}`);
        for (const series of draft.series) series.values.push(10 * nextIdx);
      }
      renderGrid();
      output.textContent = '';
    } catch (error) {
      output.textContent = `${labels.insertFailedPrefix}${error instanceof Error ? error.message : String(error)}`;
    }
  });

  addSeriesBtn.addEventListener('click', () => {
    try {
      syncDraftFromTable();
      const idx = draft.series.length + 1;
      draft.series.push({
        name: lang === 'en' ? `Series ${idx}` : `系列 ${idx}`,
        values: draft.categories.map((_, i) => (i + 1) * 15),
      });
      renderGrid();
      output.textContent = '';
    } catch (error) {
      output.textContent = `${labels.insertFailedPrefix}${error instanceof Error ? error.message : String(error)}`;
    }
  });

  resetDraft(currentKind);
  document.body.append(dialog);
  // 借入到独立插槽以保持「语言切换 + 关闭」紧贴右上角，避免三子项 space-between 把关闭按钮挤到中间。
  const restoreLanguage = moveLanguageControl(dialog.querySelector('[data-lang-slot]')!);

  return new Promise<ElementId | null>((resolve) => {
    let settled = false;
    let insertedId: ElementId | null = null;
    const finish = (id: ElementId | null) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      restoreLanguage();
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      dialog.remove();
      resolve(id);
    };
    const onAbort = () => finish(null);

    closeButton.addEventListener('click', () => finish(null));
    cancelBtn.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    dialog.addEventListener('close', () => finish(insertedId));
    options.signal?.addEventListener('abort', onAbort, { once: true });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (options.signal?.aborted || (options.valid && !options.valid())) {
        finish(null);
        return;
      }
      try {
        syncDraftFromTable();
        const chart: AddChartData = {
          kind: currentKind,
          title: draft.title,
          categories: draft.categories,
          series: draft.series.map(
            (s): AddChartSeries => ({
              name: s.name,
              values: s.values,
              ...(s.x ? { x: s.x } : {}),
              ...(s.sizes ? { sizes: s.sizes } : {}),
            }),
          ),
          ...(isBarKind(currentKind) && draft.barDir ? { barDir: draft.barDir } : {}),
          ...((isBarKind(currentKind) || isAreaKind(currentKind)) && draft.grouping ? { grouping: draft.grouping } : {}),
          ...(currentKind === 'ofPie' && draft.ofPieType ? { ofPieType: draft.ofPieType } : {}),
        };
        const { width, height } = options.editor.doc.meta;
        const api = authoring.createChartAuthoringEditor(options.editor);
        const id = api.add({
          type: 'AddChart',
          slideId: options.slideId,
          rect: {
            x: Math.round(width * 0.12),
            y: Math.round(height * 0.16),
            w: Math.round(width * 0.76),
            h: Math.round(height * 0.68),
          },
          chart,
        });
        insertedId = id;
        options.onInserted?.(id, currentKind);
        options.openInspector?.();
        finish(id);
      } catch (error) {
        output.textContent = `${labels.insertFailedPrefix}${error instanceof Error ? error.message : String(error)}`;
      }
    });

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  });
}
