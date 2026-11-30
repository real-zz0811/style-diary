import { supabase } from './supabase';
import type { PaletteColor } from '../types';

/* ------------------------------------------------------------------
 * 灵感图主色调提取 · v3 混合架构
 *
 * 分工（各干擅长的事）：
 *   AI（视觉模型）→ 语义判断：「哪些颜色属于穿搭本体」。
 *     纯颜色聚类分不开相近的颜色（实测：黑白穿搭图混入街景灰绿，
 *     因为「这是衣服还是街道」是语义概念，不是色彩距离概念）。
 *   canvas（像素计算）→ 精确数值：AI 给出的每个色名都要在像素里
 *     找到「佐证」，用真实像素算出 hex 和占比（AI 说不准色值）。
 *   失败静默回退 → AI 不可用/超时/限额满时，自动退回 v2.1 启发式
 *     （边框先验 + 聚类），取色功能永远在线 —— 和项目「AI 是加速器
 *     不是必经环节」的哲学一脉相承。
 *
 * 背景剔除（v2，启发式路径与像素佐证共用）：
 *   最外圈 12% 像素估计背景指纹，中央采样时剔除接近背景的像素，
 *   画面正中 50% 双倍权重；特写图有安全网回退。
 *
 * 质感纪律（莫兰迪化）：
 *   1. 色相不动 —— 颜色身份不变，色名搜索不受影响；
 *   2. 饱和度封顶 50% —— 荧光绿压成苔绿，正红压成砖红；
 *   3. 明度压进 30%~75% 的「面料带」；
 *   4. 黑白豁免：黑白是穿搭锚色，压灰反而失真 ——
 *     黑保留真实深度（仅防死黑），白用固定柔白（比卡片米白底
 *     #F5F0E8 更亮一档，不到刺眼纯白）。
 * ------------------------------------------------------------------ */

const SAMPLE_SIZE = 64; // 缩略采样尺寸
const CENTER_RATIO = 0.15; // 只采中央 70% 区域
const CORE_RATIO = 0.25; // 画面正中 50% 区域双倍权重（穿搭主体通常居中）
const BORDER_RATIO = 0.12; // 最外圈 12% 用于估计背景色
const BG_BUCKET_SHARE = 0.06; // 占边框像素 ≥6% 的颜色才算背景指纹
const BG_DISTANCE = 52; // 与背景指纹 RGB 距离小于此值的中央像素被剔除
const BG_FALLBACK_RATIO = 0.12; // 背景剔除后剩余不足 12% 视为误伤，退回不剔除
const MERGE_DISTANCE = 56; // RGB 距离小于此值视为同色簇（0~255 标度）
const MAX_COLORS = 4; // 最多取 4 个主色
const MIN_RATIO = 0.08; // 启发式路径：占比低于 8% 的簇不进色条
const AI_MIN_RATIO = 0.01; // 混合路径：色名至少要在像素里占 1% 才算有佐证
const NEUTRAL_SATURATION = 0.09; // 低于此饱和度按黑白灰系命名

const MAX_SATURATION = 0.5;
const MIN_LIGHTNESS = 0.3;
const MAX_LIGHTNESS = 0.75;
/** 白色色段专用：比卡片米白底（#F5F0E8）更亮一档的柔白 */
const WHITE_SWATCH = '#FAF7F0';
/** 黑色豁免区间：保留真实深黑，仅防死黑（明度 8%~26%） */
const BLACK_LIGHTNESS_MIN = 0.08;
const BLACK_LIGHTNESS_MAX = 0.26;

/** 前端等待 AI 色名结果的时限；超时按失败处理，静默回退启发式 */
const CLIENT_TIMEOUT_MS = 20_000;

/** 快捷筛选色点的顺序与代表色（和 colorNameOf 的取名集合一一对应） */
export const colorChipOrder = ['黑', '白', '灰', '米', '驼', '棕', '红', '粉', '黄', '绿', '蓝', '紫'] as const;

export const colorChipHex: Record<(typeof colorChipOrder)[number], string> = {
  黑: '#2B2B30',
  白: '#FAF7F0',
  灰: '#9A9793',
  米: '#E6DCC8',
  驼: '#C8A882',
  棕: '#8A6B52',
  红: '#B3615C',
  粉: '#E3B7B4',
  黄: '#C9BC7A',
  绿: '#8FA98B',
  蓝: '#7E97A8',
  紫: '#9A8AA0',
};

type ColorName = (typeof colorChipOrder)[number];
type Bucket = { count: number; rSum: number; gSum: number; bSum: number };
type KeptPixel = { r: number; g: number; b: number; weight: number };

/* ---------------- 颜色空间转换 ---------------- */

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return [0, 0, l];

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
  else if (max === gn) h = ((bn - rn) / d + 2) * 60;
  else h = ((rn - gn) / d + 4) * 60;

  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let rgb: [number, number, number];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];

  return [Math.round((rgb[0] + m) * 255), Math.round((rgb[1] + m) * 255), Math.round((rgb[2] + m) * 255)];
}

function toHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')}`;
}

/** 色名映射：色相用原始值，饱和度用封顶后的值，明度用原始值 */
function colorNameOf(h: number, s: number, l: number): ColorName {
  if (s < NEUTRAL_SATURATION) {
    if (l >= 0.66) return '白';
    if (l >= 0.32) return '灰';
    return '黑';
  }

  const hue = h % 360;

  if (hue >= 20 && hue < 55) {
    // 暖色区（驼/米/白/棕/芥末黄）：按明度和饱和度细分。
    // 校准点：驼 #C8A882（h33 s0.39 l0.65）→ 驼；奶油米 #E6DCC8（s0.37）→ 米；
    // 暖白大衣 #EDE9E1（s0.25）→ 白（米白大衣搜「白」应命中）；
    // 芥末黄 #C4A94D（h46 s0.70）→ 黄；深棕 #6B4F3A → 棕。
    if (l >= 0.7) return s >= 0.3 ? '米' : '白';
    if (hue >= 45 && s >= 0.45) return '黄';
    if (s >= 0.42) return '棕';
    return l < 0.38 ? '棕' : '驼';
  }
  if (hue >= 55 && hue < 70) return '黄';
  if (hue >= 70 && hue < 160) return '绿';
  if (hue >= 160 && hue < 255) return '蓝';
  if (hue >= 255 && hue < 300) return '紫';

  // 红粉区（300~360 与 0~20）：偏亮为粉，偏深为红
  if (l >= 0.6) return '粉';
  return '红';
}

/** 单个像素的色名（先压饱和度再判名，与色段命名规则一致） */
function pixelColorName(r: number, g: number, b: number): ColorName {
  const [h, s, l] = rgbToHsl(r, g, b);
  return colorNameOf(h, Math.min(s, MAX_SATURATION), l);
}

/** 像素归段（量化到 4bit/通道），桶内累加原值以便还原均值色 */
function addPixelToBucket(buckets: Map<number, Bucket>, r: number, g: number, b: number, weight: number): void {
  const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
  const bucket = buckets.get(key);
  if (bucket) {
    bucket.count += weight;
    bucket.rSum += r * weight;
    bucket.gSum += g * weight;
    bucket.bSum += b * weight;
  } else {
    buckets.set(key, { count: weight, rSum: r * weight, gSum: g * weight, bSum: b * weight });
  }
}

/** 任意 RGB → 色段（莫兰迪纪律 + 黑白豁免，v2.1 规则，两条路径共用） */
function normalizeToPaletteColor(r: number, g: number, b: number, ratio: number): PaletteColor {
  const [h, s, l] = rgbToHsl(r, g, b);
  const s2 = Math.min(s, MAX_SATURATION);
  const name = colorNameOf(h, s2, l);

  // 黑白豁免：黑白是穿搭的锚色，被莫兰迪压灰反而失真
  if (name === '白') {
    return { hex: WHITE_SWATCH, name, ratio };
  }
  if (name === '黑') {
    const l2 = Math.min(Math.max(l, BLACK_LIGHTNESS_MIN), BLACK_LIGHTNESS_MAX);
    const [r2, g2, b2] = hslToRgb(h, s2, l2);
    return { hex: toHex(r2, g2, b2), name, ratio };
  }

  const l2 = Math.min(Math.max(l, MIN_LIGHTNESS), MAX_LIGHTNESS);
  const [r2, g2, b2] = hslToRgb(h, s2, l2);
  return { hex: toHex(r2, g2, b2), name, ratio };
}

/* ---------------- 图片加载与像素读取 ---------------- */

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    // 云端图片必须声明匿名跨域，否则 canvas 读像素会因污染被浏览器拒绝。
    // Supabase Storage 对 GET 请求返回 Access-Control-Allow-Origin: *，可以读。
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

/** 把图片缩到采样尺寸并读取像素；任何失败返回 null（由调用方静默降级） */
async function readPixels(imageUrl: string): Promise<Uint8ClampedArray | null> {
  try {
    const img = await loadImage(imageUrl);

    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    return ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data; // 跨域被拒时在这里抛错
  } catch {
    return null;
  }
}

/* ---------------- 背景剔除（边框先验，两条路径共用） ---------------- */

/** 用最外圈像素估计背景色指纹（街拍外圈基本是路面/天空/墙面） */
function getBackgroundColors(data: Uint8ClampedArray): { r: number; g: number; b: number }[] {
  const borderW = Math.max(3, Math.round(SAMPLE_SIZE * BORDER_RATIO));
  const borderBuckets = new Map<number, Bucket>();
  let borderTotal = 0;

  for (let y = 0; y < SAMPLE_SIZE; y++) {
    for (let x = 0; x < SAMPLE_SIZE; x++) {
      const isBorder =
        x < borderW || x >= SAMPLE_SIZE - borderW || y < borderW || y >= SAMPLE_SIZE - borderW;
      if (!isBorder) continue;

      const i = (y * SAMPLE_SIZE + x) * 4;
      if (data[i + 3] < 128) continue;
      borderTotal++;
      addPixelToBucket(borderBuckets, data[i], data[i + 1], data[i + 2], 1);
    }
  }

  return [...borderBuckets.values()]
    .sort((a, b) => b.count - a.count)
    .filter((bucket) => bucket.count / Math.max(borderTotal, 1) >= BG_BUCKET_SHARE)
    .slice(0, 8)
    .map((bucket) => ({
      r: bucket.rSum / bucket.count,
      g: bucket.gSum / bucket.count,
      b: bucket.bSum / bucket.count,
    }));
}

/**
 * 收集中央区域的可用像素：剔除接近背景指纹的像素，正中区域双倍权重。
 * 安全网：特写图（衣服贴满边框）会让「背景≈主体」剔光像素，
 * 此时退回不剔除背景（仅跳过近白的老规则），宁可给整图色不给空结果。
 *
 * mode='relaxed'（佐证二审专用）：只剔半透明，不做任何背景剔除——
 * AI 已经在语义层面选过穿搭颜色，像素阶段只是找证据，不该再狠剔
 * （实测教训：竖排双图+室内暖背景会让佐证像素不足，导致 AI 明明
 * 说出了颜色却兑现不了）。
 */
function collectKeptPixels(
  data: Uint8ClampedArray,
  mode: 'standard' | 'relaxed' = 'standard'
): { pixels: KeptPixel[]; keptWeight: number } {
  const lo = Math.floor(SAMPLE_SIZE * CENTER_RATIO);
  const hi = Math.ceil(SAMPLE_SIZE * (1 - CENTER_RATIO));
  const coreLo = Math.floor(SAMPLE_SIZE * CORE_RATIO);
  const coreHi = Math.ceil(SAMPLE_SIZE * (1 - CORE_RATIO));
  const centralTotal = (hi - lo) ** 2;

  // 背景指纹匹配器：每次调用只估计一次边框指纹
  const matchBackground = buildBackgroundMatcher(data);

  const sample = (suppressBackground: boolean, skipNearWhite: boolean): KeptPixel[] => {
    const pixels: KeptPixel[] = [];
    for (let y = lo; y < hi; y++) {
      for (let x = lo; x < hi; x++) {
        const i = (y * SAMPLE_SIZE + x) * 4;
        if (data[i + 3] < 128) continue; // 半透明像素

        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];

        if (skipNearWhite) {
          const [, s, l] = rgbToHsl(r, g, b);
          if (l > 0.86 && s < 0.15) continue; // 老的白墙规则，仅退回时使用
        }
        if (suppressBackground && matchBackground(r, g, b)) continue;

        const weight = x >= coreLo && x < coreHi && y >= coreLo && y < coreHi ? 2 : 1;
        pixels.push({ r, g, b, weight });
      }
    }
    return pixels;
  };

  let pixels: KeptPixel[];
  if (mode === 'relaxed') {
    pixels = sample(false, false);
  } else {
    pixels = sample(true, false);
    // 标准模式的安全网：背景≈主体剔过头时退回老规则
    if (pixels.length < centralTotal * BG_FALLBACK_RATIO) {
      pixels = sample(false, true);
    }
  }

  const keptWeight = pixels.reduce((sum, p) => sum + p.weight, 0);
  return { pixels, keptWeight };
}

/** 由边框像素构建背景指纹匹配函数 */
function buildBackgroundMatcher(data: Uint8ClampedArray): (r: number, g: number, b: number) => boolean {
  const backgroundColors = getBackgroundColors(data);
  return (r: number, g: number, b: number) =>
    backgroundColors.some((bg) => Math.hypot(r - bg.r, g - bg.g, b - bg.b) < BG_DISTANCE);
}

/* ---------------- 启发式路径（v2.1，也是混合路径的回退） ---------------- */

/**
 * 纯算法取色：像素聚类出主色簇，不经过任何 AI。
 * 任何失败都返回 null，由调用方静默降级。
 */
export async function extractPalette(imageUrl: string): Promise<PaletteColor[] | null> {
  const data = await readPixels(imageUrl);
  if (!data) return null;

  const { pixels, keptWeight } = collectKeptPixels(data);
  if (keptWeight < 60) return null; // 有效像素太少，宁可不给建议

  // 量化入桶 → 按占比聚类
  const buckets = new Map<number, Bucket>();
  for (const p of pixels) {
    addPixelToBucket(buckets, p.r, p.g, p.b, p.weight);
  }

  const sorted = [...buckets.values()].sort((a, b) => b.count - a.count);
  const clusters: Bucket[] = [];
  for (const bucket of sorted) {
    const r = bucket.rSum / bucket.count;
    const g = bucket.gSum / bucket.count;
    const b = bucket.bSum / bucket.count;

    let merged = false;
    for (const cluster of clusters) {
      const cr = cluster.rSum / cluster.count;
      const cg = cluster.gSum / cluster.count;
      const cb = cluster.bSum / cluster.count;
      if (Math.hypot(r - cr, g - cg, b - cb) < MERGE_DISTANCE) {
        cluster.count += bucket.count;
        cluster.rSum += bucket.rSum;
        cluster.gSum += bucket.gSum;
        cluster.bSum += bucket.bSum;
        merged = true;
        break;
      }
    }
    if (!merged && clusters.length < 8) {
      clusters.push({ ...bucket });
    }
  }

  const chosen = clusters
    .map((cluster) => ({
      ratio: cluster.count / keptWeight,
      r: cluster.rSum / cluster.count,
      g: cluster.gSum / cluster.count,
      b: cluster.bSum / cluster.count,
    }))
    .filter((c) => c.ratio >= MIN_RATIO)
    .slice(0, MAX_COLORS);

  if (chosen.length === 0) return null;

  const totalRatio = chosen.reduce((sum, c) => sum + c.ratio, 0);
  return chosen.map((c) => normalizeToPaletteColor(c.r, c.g, c.b, c.ratio / totalRatio));
}

/* ---------------- AI 色名路径（v3 混合架构） ---------------- */

/** 一次 AI 调用的两份产出：穿搭主色名 + 穿搭点评 */
interface OutfitAiResult {
  colors: { name: ColorName; weight: number }[];
  /** 30~80 字点评；模型没给或没有可识别穿搭时为空串 */
  analysis: string;
}

/**
 * 请 AI 判断穿搭主色名并顺带写点评（同一次调用，双份产出不加成本）；
 * 任何失败返回 null（静默，由调用方回退启发式 / 兜底文案）
 */
async function requestOutfitAnalysis(imageUrl: string): Promise<OutfitAiResult | null> {
  try {
    const invokePromise = supabase.functions.invoke<{
      colors?: { name: string; weight: number }[];
      analysis?: string;
    }>('extract-palette', { body: { imageUrl } });

    // functions.invoke 没有超时参数，用 Promise.race 兜底
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), CLIENT_TIMEOUT_MS);
    });

    const response = await Promise.race([invokePromise, timeoutPromise]);
    if (!response) return null; // 前端等待超时

    const { data, error } = response;
    if (error || !data || !Array.isArray(data.colors)) {
      console.warn('AI 主色识别未成功（已回退启发式取色）：', error?.message ?? '返回数据无效');
      return null;
    }

    const colors = data.colors.filter(
      (c): c is { name: ColorName; weight: number } =>
        typeof c?.name === 'string' && (colorChipOrder as readonly string[]).includes(c.name)
    );

    return {
      colors,
      analysis: typeof data.analysis === 'string' ? data.analysis.trim().slice(0, 120) : '',
    };
  } catch (err) {
    console.warn('AI 主色请求异常（已回退启发式取色）：', err);
    return null;
  }
}

/**
 * 把 AI 给出的色名映射回像素：找出属于每个色名的像素集合，用真实
 * 像素算出 hex 和占比（「佐证」机制：AI 说的颜色在像素里找不到
 * （或占比不足 1%），一律不采信 —— 宁可少一个色段，也不要带着
 * AI 光环的幻觉颜色）。
 *
 * 两审制：一审标准采样（边框先验剔背景），二审放宽采样（不剔背景，
 * AI 已语义筛过、像素阶段只求证据），**覆盖更多 AI 色名的一方获胜**；
 * 打平时用一审（背景剔除更干净）。实测教训：竖排双图 + 室内暖背景
 * 时，一审会把和背景接近的衣物像素一并剔掉，AI 明明说出了颜色却
 * 兑现不了。两审都不过才返回 null 回退启发式。
 */
async function mapAiNamesToPixels(
  imageUrl: string,
  aiColors: { name: ColorName; weight: number }[]
): Promise<PaletteColor[] | null> {
  const data = await readPixels(imageUrl);
  if (!data) return null;

  const verify = (
    pixels: KeptPixel[],
    keptWeight: number
  ): { ratio: number; r: number; g: number; b: number }[] => {
    // 按像素色名聚合（权重计入）
    const byName = new Map<ColorName, Bucket>();
    for (const p of pixels) {
      const name = pixelColorName(p.r, p.g, p.b);
      const bucket = byName.get(name);
      if (bucket) {
        bucket.count += p.weight;
        bucket.rSum += p.r * p.weight;
        bucket.gSum += p.g * p.weight;
        bucket.bSum += p.b * p.weight;
      } else {
        byName.set(name, {
          count: p.weight,
          rSum: p.r * p.weight,
          gSum: p.g * p.weight,
          bSum: p.b * p.weight,
        });
      }
    }

    return aiColors
      .map(({ name }) => {
        const bucket = byName.get(name);
        if (!bucket) return null;
        const ratio = bucket.count / keptWeight;
        if (ratio < AI_MIN_RATIO) return null;
        return {
          ratio,
          r: bucket.rSum / bucket.count,
          g: bucket.gSum / bucket.count,
          b: bucket.bSum / bucket.count,
        };
      })
      .filter((c): c is { ratio: number; r: number; g: number; b: number } => c !== null)
      .slice(0, MAX_COLORS);
  };

  // 一审：标准采样（边框先验剔背景）；二审：放宽采样（不剔背景）
  const standard = collectKeptPixels(data);
  const standardVerified =
    standard.keptWeight >= 60 ? verify(standard.pixels, standard.keptWeight) : [];

  const relaxed = collectKeptPixels(data, 'relaxed');
  const relaxedVerified =
    relaxed.keptWeight >= 60 ? verify(relaxed.pixels, relaxed.keptWeight) : [];

  // 覆盖更多 AI 色名的一方获胜；打平用一审（背景剔除更干净）
  const verified =
    relaxedVerified.length > standardVerified.length ? relaxedVerified : standardVerified;

  if (verified.length === 0) return null;

  const totalRatio = verified.reduce((sum, c) => sum + c.ratio, 0);
  return verified.map((c) => normalizeToPaletteColor(c.r, c.g, c.b, c.ratio / totalRatio));
}

/**
 * 灵感图分析总入口（v3 混合架构，一次 AI 调用双份产出）：
 *   1. 先问 AI「这套穿搭的主色是哪几个 + 一段点评」（语义判断 + 文案）；
 *   2. AI 的每个色名回到 canvas 像素里做佐证，算出真实 hex 和占比；
 *   3. AI 不可用 / 超时 / 限额满 / 解析失败 / 佐证不通过 —— 色板一律静默
 *      回退 v2.1 启发式，取色功能永远在线；点评无算法兜底，失败就是
 *      null，由界面显示兜底文案（降级要有可见信号）。
 */
export interface PaletteAnalysis {
  /** 主色板；null = 连启发式都失败了（极少数情况），界面不显示色条 */
  palette: PaletteColor[] | null;
  /** AI 穿搭点评；null = AI 这次没给（界面走兜底文案） */
  analysis: string | null;
}

export async function getPaletteWithAnalysis(imageUrl: string): Promise<PaletteAnalysis> {
  const ai = await requestOutfitAnalysis(imageUrl);

  let palette: PaletteColor[] | null = null;
  if (ai && ai.colors.length > 0) {
    palette = await mapAiNamesToPixels(imageUrl, ai.colors);
  }
  if (!palette) {
    palette = await extractPalette(imageUrl);
  }

  // 点评只认 AI 的产出（算法写不出「优雅而利落」）；空串视为没给
  const analysis = ai && ai.analysis !== '' ? ai.analysis : null;

  return { palette, analysis };
}

/**
 * 只取 AI 点评的懒补齐入口（灵感卡翻转时触发）：
 * 一次 AI 调用返回色名 + 点评，这里只取点评——色板已有则不动
 * （缺哪个补哪个，不覆盖既有数据）。任何失败返回 null，
 * 由界面显示兜底文案（降级有可见信号）。
 */
export async function getOutfitAnalysis(imageUrl: string): Promise<string | null> {
  const ai = await requestOutfitAnalysis(imageUrl);
  return ai && ai.analysis !== '' ? ai.analysis : null;
}

/**
 * 只取色板的兼容入口（懒补齐等旧调用方）：
 * 内部同样会拿到点评，但不返回——需要点评请用 getPaletteWithAnalysis。
 */
export async function getPalette(imageUrl: string): Promise<PaletteColor[] | null> {
  return (await getPaletteWithAnalysis(imageUrl)).palette;
}
