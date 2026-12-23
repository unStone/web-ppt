import { parseChart } from './chart';
import { getChartParser, setChartParser } from './chart/hook';
import { metafileToSvg } from './image';
import { hasMetafileDecoder, setMetafileDecoder } from './metafile';

/**
 * 注册主入口与 Worker 入口共用的默认解析能力：经典图表解析器与 EMF / WMF 解码器。
 *
 * pptx 解析器只经 hook 取用这两项能力，哪个入口不注册，那个入口里的图表与图元就退回 unsupported，
 * 同一份文件在主线程与 Worker 里会得到不同的结构。解密器不在此处：它们只服务于主入口的 parse()
 * 与 .ppt 解析，Worker 入口走不到。
 *
 * 已有注册时不覆盖，所以重复调用没有副作用，宿主先于入口做过的 setChartParser / setMetafileDecoder 仍然生效；
 * 入口加载之后宿主再注册，照常替换默认实现。
 */
export function registerDefaultParsers(): void {
  if (!getChartParser()) setChartParser(parseChart);
  if (!hasMetafileDecoder()) setMetafileDecoder(metafileToSvg);
}
