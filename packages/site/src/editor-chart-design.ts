import type { EditorSession } from '@web-ppt/editor';
import type { ChartDataset } from '@web-ppt/editor/chart';
import type {
  ChartDataTable,
  ChartDesign,
  ChartErrorBars,
  ChartTrendline,
  ErrorValueType,
  TrendlineType,
} from '@web-ppt/edit-core/chart-design';
import { message, type SiteNotice } from './i18n/message';
import { setText } from './i18n/runtime';
import type { Message } from './i18n/messages';

type Label = Exclude<Message, `${string}{${string}`>;
type Module = typeof import('@web-ppt/edit-core/chart-design');

const ANALYSIS_EN = {
  分析元素: 'Analysis Elements',
  趋势线: 'Trendline',
  移除全部: 'Remove all',
  启用趋势线: 'Enable trendline',
  目标系列: 'Target series',
  趋势线类型: 'Trendline type',
  线性: 'Linear',
  指数: 'Exponential',
  对数: 'Logarithmic',
  多项式: 'Polynomial',
  乘幂: 'Power',
  移动平均: 'Moving average',
  多项式阶数: 'Polynomial order (2–6)',
  平均周期: 'Period (≥2)',
  前推周期: 'Forward',
  后推周期: 'Backward',
  固定截距: 'Intercept',
  显示公式: 'Display equation',
  '显示 R²': 'Display R²',
  趋势线名称: 'Trendline name',
  线色: 'Line color',
  误差线: 'Error bars',
  启用误差线: 'Enable error bars',
  误差量类型: 'Error amount type',
  固定值: 'Fixed value',
  百分比: 'Percentage',
  标准差: 'Standard deviation',
  标准误差: 'Standard error',
  自定义: 'Custom',
  误差量值: 'Error value',
  误差方向: 'Direction',
  垂直Y: 'Vertical (Y)',
  水平X: 'Horizontal (X)',
  双向XY: 'Both (X & Y)',
  偏差范围: 'Bar style',
  正负偏差: 'Both',
  正偏差: 'Plus',
  负偏差: 'Minus',
  无线端帽: 'No end cap',
  '正偏差值（逗号分隔）': 'Custom plus (comma-separated)',
  '负偏差值（逗号分隔）': 'Custom minus (comma-separated)',
  数据表: 'Data table',
  显示数据表: 'Show data table',
  隐藏数据表: 'Hide data table',
  显示图例项标示: 'Show legend keys',
  水平框线: 'Horizontal borders',
  垂直框线: 'Vertical borders',
  外边框: 'Outline border',
  保留原设置: 'Keep original',
} as const;

type AnalysisKey = keyof typeof ANALYSIS_EN;

const isEnglish = (): boolean => (document.documentElement.lang || '').toLowerCase().startsWith('en');
const localText = (key: AnalysisKey): string => (isEnglish() ? ANALYSIS_EN[key] : key);

function parseOptionalNumber(raw: string, label: string): number | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) throw new Error(`${label}必须是有限数字`);
  return value;
}

function parseOptionalNumberList(raw: string, label: string): (number | null)[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.split(/[,，\s]+/).map((token) => {
    if (!token || token === '-') return null;
    const value = Number(token);
    if (!Number.isFinite(value)) throw new Error(`${label}包含无效数字：${token}`);
    return value;
  });
}

function normalizeOptionalColor(raw: string): string | undefined {
  const trimmed = raw.trim();
  return trimmed ? trimmed : undefined;
}

export function chartDesignControls(
  module: Module,
  session: EditorSession,
  data: ChartDataset,
  writable: boolean,
  current: () => boolean,
  notice: SiteNotice,
): HTMLElement {
  const editor = module.createChartDesignEditor(session.editor),
    state = editor.query(data.chartId);
  const form = document.createElement('form');
  form.dataset.chartDesign = '';
  const fields: Partial<
    Record<'type' | 'horizontal' | 'grouping' | 'legend' | 'labels' | 'title' | 'palette', HTMLInputElement | HTMLSelectElement>
  > = {};
  const field = (
    name: 'type' | 'horizontal' | 'grouping' | 'legend' | 'labels' | 'title' | 'palette',
    title: Label,
    control: HTMLInputElement | HTMLSelectElement,
  ) => {
    const label = document.createElement('label'),
      text = document.createElement('span');
    setText(text, title);
    control.name = name;
    control.disabled = !writable;
    label.append(text, control);
    form.append(label);
    fields[name] = control;
    return control;
  };
  const select = (
    name: 'type' | 'horizontal' | 'grouping' | 'legend' | 'labels',
    title: Label,
    options: readonly (readonly [string, Label])[],
    value?: string,
  ) => {
    const control = document.createElement('select');
    for (const [key, label] of options) {
      const option = document.createElement('option');
      option.value = key;
      setText(option, label);
      control.append(option);
    }
    control.value = value ?? '';
    return field(name, title, control);
  };
  const input = (name: 'title' | 'palette', title: Label, value: string) => {
    const control = document.createElement('input');
    control.value = value;
    return field(name, title, control);
  };
  const kinds = [
    ['bar', '柱形'],
    ['line', '折线'],
    ['area', '面积'],
    ['pie', '饼图'],
    ['doughnut', '环形'],
    ['radar', '雷达'],
    ['scatter', '散点'],
    ['bubble', '气泡'],
  ] as const;
  select(
    'type',
    '图表类型',
    [
      ['', '保留原设置'],
      ...kinds.filter(
        ([kind]) => (kind === 'scatter' || kind === 'bubble') === (data.kind === 'xy') && (kind !== 'pie' || data.series.length === 1),
      ),
    ],
    state.type,
  );
  select(
    'horizontal',
    '柱形方向',
    [
      ['', '保留原设置'],
      ['false', '纵向'],
      ['true', '横向'],
    ],
    state.horizontal?.toString(),
  );
  select(
    'grouping',
    '系列排列',
    [
      ['', '保留原设置'],
      ['standard', '并列'],
      ['stacked', '堆积'],
      ['percentStacked', '百分比堆积'],
    ],
    state.grouping,
  );
  select(
    'legend',
    '图例位置',
    [
      ['', '保留原设置'],
      ['none', '隐藏'],
      ['left', '左侧'],
      ['right', '右侧'],
      ['top', '上方'],
      ['bottom', '下方'],
    ],
    state.legend,
  );
  select(
    'labels',
    '数据标签',
    [
      ['', '保留原设置'],
      ['true', '显示'],
      ['false', '隐藏'],
    ],
    state.labels?.toString(),
  );
  input('title', '图表标题', state.title ?? '');
  input('palette', '配色（十六进制，逗号分隔）', state.palette?.join(', ') ?? '');

  // ---------- 003：趋势线、误差线与数据表 ----------
  const analysisBox = document.createElement('fieldset');
  analysisBox.dataset.chartAnalysis = '';
  const analysisLegend = document.createElement('legend');
  analysisLegend.textContent = localText('分析元素');
  analysisBox.append(analysisLegend);

  const mkRow = <T extends HTMLInputElement | HTMLSelectElement>(
    parent: HTMLElement,
    name: string,
    title: AnalysisKey,
    control: T,
  ): { row: HTMLLabelElement; control: T } => {
    const row = document.createElement('label');
    const span = document.createElement('span');
    span.textContent = localText(title);
    control.name = name;
    control.disabled = !writable;
    row.append(span, control);
    parent.append(row);
    return { row, control };
  };

  const mkSelect = (
    parent: HTMLElement,
    name: string,
    title: AnalysisKey,
    options: readonly (readonly [string, string])[],
    value: string,
  ) => {
    const control = document.createElement('select');
    for (const [k, text] of options) {
      const opt = document.createElement('option');
      opt.value = k;
      opt.textContent = text;
      control.append(opt);
    }
    control.value = value;
    return mkRow(parent, name, title, control);
  };

  const mkInput = (
    parent: HTMLElement,
    name: string,
    title: AnalysisKey,
    value: string,
    type: 'text' | 'number' | 'checkbox' = 'text',
    checked = false,
  ) => {
    const control = document.createElement('input');
    control.type = type;
    if (type === 'checkbox') control.checked = checked;
    else control.value = value;
    return mkRow(parent, name, title, control);
  };

  const seriesOptions: readonly (readonly [string, string])[] = data.series.length
    ? data.series.map((s, idx) => [String(idx), `${idx + 1}. ${s.name}`] as const)
    : [['0', '1'] as const];

  // 1) 趋势线
  const trendState = state.trendlines?.[0];
  const initialTrendMode = state.trendlines === undefined ? '' : state.trendlines.length === 0 ? 'none' : 'set';
  const trendMode = mkSelect(
    analysisBox,
    'trendlineMode',
    '趋势线',
    [
      ['', localText('保留原设置')],
      ['set', localText('启用趋势线')],
      ['none', localText('移除全部')],
    ],
    initialTrendMode,
  ).control;
  const trendGroup = document.createElement('div');
  trendGroup.dataset.chartTrendlineFields = '';
  const trendSeries = mkSelect(trendGroup, 'trendlineSeries', '目标系列', seriesOptions, String(trendState?.series ?? 0)).control;
  const trendType = mkSelect(
    trendGroup,
    'trendlineType',
    '趋势线类型',
    [
      ['linear', localText('线性')],
      ['exponential', localText('指数')],
      ['logarithmic', localText('对数')],
      ['poly', localText('多项式')],
      ['power', localText('乘幂')],
      ['movingAvg', localText('移动平均')],
    ],
    trendState?.type ?? 'linear',
  ).control;
  const trendOrderRow = mkInput(trendGroup, 'trendlineOrder', '多项式阶数', String(trendState?.order ?? 2), 'number');
  trendOrderRow.control.min = '2';
  trendOrderRow.control.max = '6';
  trendOrderRow.control.step = '1';
  const trendPeriodRow = mkInput(trendGroup, 'trendlinePeriod', '平均周期', String(trendState?.period ?? 2), 'number');
  trendPeriodRow.control.min = '2';
  trendPeriodRow.control.step = '1';
  const trendForward = mkInput(
    trendGroup,
    'trendlineForward',
    '前推周期',
    trendState?.forward !== undefined ? String(trendState.forward) : '',
    'number',
  ).control;
  trendForward.min = '0';
  trendForward.step = 'any';
  const trendBackward = mkInput(
    trendGroup,
    'trendlineBackward',
    '后推周期',
    trendState?.backward !== undefined ? String(trendState.backward) : '',
    'number',
  ).control;
  trendBackward.min = '0';
  trendBackward.step = 'any';
  const trendInterceptRow = mkInput(
    trendGroup,
    'trendlineIntercept',
    '固定截距',
    trendState?.intercept !== undefined ? String(trendState.intercept) : '',
    'number',
  );
  trendInterceptRow.control.step = 'any';
  const trendEquationRow = mkInput(trendGroup, 'trendlineEquation', '显示公式', '', 'checkbox', !!trendState?.equation);
  const trendRSquareRow = mkInput(trendGroup, 'trendlineRSquare', '显示 R²', '', 'checkbox', !!trendState?.rSquare);
  const trendName = mkInput(trendGroup, 'trendlineName', '趋势线名称', trendState?.name ?? '').control;
  const trendColor = mkInput(trendGroup, 'trendlineColor', '线色', trendState?.color ?? '').control;
  trendColor.placeholder = '#3366CC';
  analysisBox.append(trendGroup);

  // 2) 误差线
  const errState = state.errorBars?.[0];
  const initialErrMode = state.errorBars === undefined ? '' : state.errorBars.length === 0 ? 'none' : 'set';
  const errMode = mkSelect(
    analysisBox,
    'errorBarsMode',
    '误差线',
    [
      ['', localText('保留原设置')],
      ['set', localText('启用误差线')],
      ['none', localText('移除全部')],
    ],
    initialErrMode,
  ).control;
  const errGroup = document.createElement('div');
  errGroup.dataset.chartErrorBarsFields = '';
  const errSeries = mkSelect(errGroup, 'errorBarsSeries', '目标系列', seriesOptions, String(errState?.series ?? 0)).control;
  const errValueType = mkSelect(
    errGroup,
    'errorBarsValueType',
    '误差量类型',
    [
      ['fixedVal', localText('固定值')],
      ['percentage', localText('百分比')],
      ['stdDev', localText('标准差')],
      ['stdErr', localText('标准误差')],
      ['cust', localText('自定义')],
    ],
    errState?.valueType ?? 'fixedVal',
  ).control;
  const errValueRow = mkInput(
    errGroup,
    'errorBarsValue',
    '误差量值',
    errState?.value !== undefined ? String(errState.value) : '5',
    'number',
  );
  errValueRow.control.min = '0';
  errValueRow.control.step = 'any';
  const errDirection = mkSelect(
    errGroup,
    'errorBarsDirection',
    '误差方向',
    [
      ['y', localText('垂直Y')],
      ...(data.kind === 'xy'
        ? ([
            ['x', localText('水平X')],
            ['both', localText('双向XY')],
          ] as const)
        : []),
    ],
    errState?.direction ?? 'y',
  ).control;
  const errAmount = mkSelect(
    errGroup,
    'errorBarsAmount',
    '偏差范围',
    [
      ['both', localText('正负偏差')],
      ['plus', localText('正偏差')],
      ['minus', localText('负偏差')],
    ],
    errState?.amount ?? 'both',
  ).control;
  const errNoEndCap = mkInput(errGroup, 'errorBarsNoEndCap', '无线端帽', '', 'checkbox', !!errState?.noEndCap).control;
  const errPlusRow = mkInput(
    errGroup,
    'errorBarsPlus',
    '正偏差值（逗号分隔）',
    errState?.plus ? errState.plus.map((v) => (v === null ? '' : String(v))).join(', ') : '',
  );
  const errMinusRow = mkInput(
    errGroup,
    'errorBarsMinus',
    '负偏差值（逗号分隔）',
    errState?.minus ? errState.minus.map((v) => (v === null ? '' : String(v))).join(', ') : '',
  );
  const errColor = mkInput(errGroup, 'errorBarsColor', '线色', errState?.color ?? '').control;
  errColor.placeholder = '#666666';
  analysisBox.append(errGroup);

  // 3) 数据表
  const dtState = state.dataTable;
  const initialDtMode = dtState === undefined ? '' : dtState === null ? 'none' : 'show';
  const dtMode = mkSelect(
    analysisBox,
    'dataTableMode',
    '数据表',
    [
      ['', localText('保留原设置')],
      ['show', localText('显示数据表')],
      ['none', localText('隐藏数据表')],
    ],
    initialDtMode,
  ).control;
  const dtGroup = document.createElement('div');
  dtGroup.dataset.chartDataTableFields = '';
  const dtKeys = mkInput(dtGroup, 'dataTableKeys', '显示图例项标示', '', 'checkbox', dtState?.keys ?? true).control;
  const dtHorz = mkInput(dtGroup, 'dataTableHorizontalBorders', '水平框线', '', 'checkbox', dtState?.horizontalBorders ?? true).control;
  const dtVert = mkInput(dtGroup, 'dataTableVerticalBorders', '垂直框线', '', 'checkbox', dtState?.verticalBorders ?? true).control;
  const dtOutline = mkInput(dtGroup, 'dataTableOutline', '外边框', '', 'checkbox', dtState?.outline ?? true).control;
  analysisBox.append(dtGroup);

  const syncAnalysisVisibility = () => {
    const showTrend = trendMode.value === 'set';
    trendGroup.hidden = !showTrend;
    const tType = trendType.value as TrendlineType;
    trendOrderRow.row.hidden = tType !== 'poly';
    trendPeriodRow.row.hidden = tType !== 'movingAvg';
    trendInterceptRow.row.hidden = tType !== 'linear' && tType !== 'exponential';
    trendEquationRow.row.hidden = tType === 'movingAvg';
    trendRSquareRow.row.hidden = tType === 'movingAvg';

    const showErr = errMode.value === 'set';
    errGroup.hidden = !showErr;
    const eType = errValueType.value as ErrorValueType;
    errValueRow.row.hidden = eType === 'stdErr' || eType === 'cust';
    errPlusRow.row.hidden = eType !== 'cust';
    errMinusRow.row.hidden = eType !== 'cust';

    dtGroup.hidden = dtMode.value !== 'show';
  };
  for (const el of [trendMode, trendType, errMode, errValueType, dtMode]) {
    el.addEventListener('change', syncAnalysisVisibility);
  }
  syncAnalysisVisibility();
  form.append(analysisBox);

  const apply = document.createElement('button');
  apply.type = 'submit';
  setText(apply, '应用图表样式');
  apply.disabled = !writable;
  const reset = document.createElement('button');
  reset.type = 'button';
  setText(reset, '恢复原图表样式');
  reset.disabled = !writable;
  form.append(apply, reset);

  const act = (value: ChartDesign | null) => {
    if (!current() || !writable) return;
    try {
      editor.set(data.chartId, value);
      notice(message('图表样式已更新'), 'success');
    } catch (error) {
      notice(message('图表样式修改失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
    }
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const next: ChartDesign = {};
      for (const key of ['type', 'horizontal', 'grouping', 'legend', 'labels'] as const) {
        const value = fields[key]!.value;
        if (value) Object.assign(next, { [key]: key === 'horizontal' || key === 'labels' ? value === 'true' : value });
      }
      const title = fields.title!.value;
      if (title || state.title !== undefined || fields.title!.dataset.changed) next.title = title;
      const palette = fields.palette!.value.trim();
      if (palette) next.palette = palette.split(/[,，\s]+/).filter(Boolean);

      if (trendMode.value === 'none') {
        next.trendlines = [];
      } else if (trendMode.value === 'set') {
        const type = trendType.value as TrendlineType;
        const entry: ChartTrendline = {
          series: Number(trendSeries.value),
          type,
          ...(type === 'poly' ? { order: Math.round(parseOptionalNumber(trendOrderRow.control.value, '多项式阶数') ?? 2) } : {}),
          ...(type === 'movingAvg' ? { period: Math.round(parseOptionalNumber(trendPeriodRow.control.value, '平均周期') ?? 2) } : {}),
          ...(parseOptionalNumber(trendForward.value, '前推周期') !== undefined
            ? { forward: parseOptionalNumber(trendForward.value, '前推周期') }
            : {}),
          ...(parseOptionalNumber(trendBackward.value, '后推周期') !== undefined
            ? { backward: parseOptionalNumber(trendBackward.value, '后推周期') }
            : {}),
          ...((type === 'linear' || type === 'exponential')
          && parseOptionalNumber(trendInterceptRow.control.value, '固定截距') !== undefined
            ? { intercept: parseOptionalNumber(trendInterceptRow.control.value, '固定截距') }
            : {}),
          ...(type !== 'movingAvg' && trendEquationRow.control.checked ? { equation: true } : {}),
          ...(type !== 'movingAvg' && trendRSquareRow.control.checked ? { rSquare: true } : {}),
          ...(trendName.value.trim() ? { name: trendName.value.trim() } : {}),
          ...(normalizeOptionalColor(trendColor.value) ? { color: normalizeOptionalColor(trendColor.value) } : {}),
        };
        // 若已有额外趋势线条目，保留其余条目避免静默覆盖。
        next.trendlines = [entry, ...(state.trendlines?.slice(1) ?? [])];
      }

      if (errMode.value === 'none') {
        next.errorBars = [];
      } else if (errMode.value === 'set') {
        const valueType = errValueType.value as ErrorValueType;
        const val = valueType !== 'stdErr' && valueType !== 'cust' ? parseOptionalNumber(errValueRow.control.value, '误差量值') : undefined;
        const plus = valueType === 'cust' ? parseOptionalNumberList(errPlusRow.control.value, '正偏差值') : undefined;
        const minus = valueType === 'cust' ? parseOptionalNumberList(errMinusRow.control.value, '负偏差值') : undefined;
        const entry: ChartErrorBars = {
          series: Number(errSeries.value),
          direction: errDirection.value as 'x' | 'y' | 'both',
          amount: errAmount.value as 'both' | 'plus' | 'minus',
          valueType,
          ...(val !== undefined ? { value: val } : {}),
          ...(plus ? { plus } : {}),
          ...(minus ? { minus } : {}),
          ...(errNoEndCap.checked ? { noEndCap: true } : {}),
          ...(normalizeOptionalColor(errColor.value) ? { color: normalizeOptionalColor(errColor.value) } : {}),
        };
        next.errorBars = [entry, ...(state.errorBars?.slice(1) ?? [])];
      }

      if (dtMode.value === 'none') {
        next.dataTable = null;
      } else if (dtMode.value === 'show') {
        const table: ChartDataTable = {
          keys: dtKeys.checked,
          horizontalBorders: dtHorz.checked,
          verticalBorders: dtVert.checked,
          outline: dtOutline.checked,
        };
        next.dataTable = table;
      }

      act(next);
    } catch (error) {
      notice(message('图表样式修改失败：{detail}', { detail: error instanceof Error ? error.message : String(error) }), 'error');
    }
  });
  fields.title!.addEventListener('input', () => {
    fields.title!.dataset.changed = 'true';
  });
  reset.addEventListener('click', () => act(null));
  return form;
}
