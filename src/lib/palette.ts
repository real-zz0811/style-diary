import type { PaletteColor } from '../types';

/* ------------------------------------------------------------------
 * 灵感图主色调提取
 *
 * 为什么用 canvas 而不用 AI：取色是确定性计算，canvas 像素级测量
 * 比视觉模型「看图说颜色」更准（拿到真实 hex）、零成本、离线可用，
 * 也不占每日 50 次的 AI 限额。AI 留给语义任务（分类、命名）。
 *
 * 怎么让色条代表「穿搭本体」而不是整张图（v2：边框先验）：
 *   1. 先用最外圈 12% 的像素估计「背景指纹」——街拍的外圈基本是
 *      路面、墙面、天空，和穿搭无关；
 *   2. 中央采样时，接近背景指纹的像素直接剔除（灰绿路面不再混入）；
 *   3. 不再无条件跳过近白像素——白色大衣不再被误当白墙剔除
 *     （只有边框本身也是白时才剔，即真·白墙场景）；
 *   4. 画面正中央 50% 双倍权重——穿搭主体通常居中；
 *   5. 安全网：特写图（衣服贴满边框）会把「背景≈主体」剔光，
 *      此时退回 v1 规则，宁可给整图色也不给空结果。
 *
 * 质感纪律（莫兰迪化，防止出现 Office 色卡式的「土」）：
 *   1. 色相不动 —— 颜色身份不变，色名搜索不受影响；
 *   2. 饱和度封顶 50% —— 荧光绿压成苔绿，正红压成砖红；
 *   3. 明度压进 30%~75% 的「面料带」—— 纯黑变深灰、刺眼白变米白；
 *   4. 黑白豁免（v2.1，用户实测反馈）：黑白是穿搭的锚色，压灰反而失真
 *     —— 黑保留真实深度（仅防死黑 #000），白用固定柔白（比卡片米白
 *     底 #F5F0E8 更亮一档、不到刺眼纯白）。
 * ------------------------------------------------------------------ */

const SAMPLE_SIZE = 64; // 缩略采样尺寸：64x64，取背景指纹和聚类都更稳
const CENTER_RATIO = 0.15; // 只采中央 70% 区域
const CORE_RATIO = 0.25; // 画面正中 50% 区域双倍权重（穿搭主体通常居中）
const BORDER_RATIO = 0.12; // 最外圈 12% 用于估计背景色
const BG_BUCKET_SHARE = 0.06; // 占边框像素 ≥6% 的颜色才算背景指纹
const BG_DISTANCE = 52; // 与背景指纹 RGB 距离小于此值的中央像素被剔除
const BG_FALLBACK_RATIO = 0.12; // 背景剔除后剩余不足 12% 视为误伤，退回 v1
const MERGE_DISTANCE = 56; // RGB 距离小于此值视为同色簇（0~255 标度）
const MAX_COLORS = 4; // 最多取 4 个主色
const MIN_RATIO = 0.08; // 占比低于 8% 的簇不进色条
const NEUTRAL_SATURATION = 0.09; // 低于此饱和度按黑白灰系命名

const MAX_SATURATION = 0.5;
const MIN_LIGHTNESS = 0.3;
const MAX_LIGHTNESS = 0.75;
/** 白色色段专用：比卡片米白底（#F5F0E8）更亮一档的柔白 */
const WHITE_SWATCH = '#FAF7F0';
/** 黑色豁免区间：保留真实深黑，仅防死黑（明度 8%~26%） */
const BLACK_LIGHTNESS_MIN = 0.08;
const BLACK_LIGHTNESS_MAX = 0.26;

type Bucket = { count: number; rSum: number; gSum: number; bSum: number };

/** 像素入桶（量化到 4bit/通道），桶内累加原值以便还原均值色 */
function addPixelToBucket(
  buckets: Map<number, Bucket>,
  r: number,
  g: number,
  b: number,
  weight: number
): void {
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

/** 色名映射：基于（已规范化的）HSL，输出值恒属于 colorChipOrder 的取名集合 */
function colorNameOf(h: number, s: number, l: number): (typeof colorChipOrder)[number] {
  if (s < NEUTRAL_SATURATION) {
    if (l >= 0.66) return '白';
    if (l >= 0.32) return '灰';
    return '黑';
  }

  const hue = h % 360;

  if (hue >= 20 && hue < 55) {
    // 暖色区（驼/米/白/棕/芥末黄）：按明度和饱和度细分。
    // 校准点：经典驼色 #C8A882 ≈ h33 s0.39 l0.65 → 驼；
    // 奶油米色 #E6DCC8（s0.37）→ 米；暖白大衣 #EDE9E1（s0.25）→ 白
    // （米白大衣搜「白」应命中，米/白分界收紧在 s0.30）；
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

/* ---------------- 图片加载 ---------------- */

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

/* ---------------- 主入口 ---------------- */

/**
 * 从图片提取主色调（3~4 个色段）。
 * 任何失败（加载失败、跨域被拒、像素太少）都返回 null，
 * 由调用方静默降级 —— 和项目「AI 是加速器不是必经环节」同一哲学。
 */
export async function extractPalette(imageUrl: string): Promise<PaletteColor[] | null> {
  try {
    const img = await loadImage(imageUrl);

    const canvas = document.createElement('canvas');
    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(img, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const { data } = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE); // 跨域被拒时在这里抛错

    /* —— 第一步：边框先验估计背景指纹 —— */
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

    const backgroundColors = [...borderBuckets.values()]
      .sort((a, b) => b.count - a.count)
      .filter((bucket) => bucket.count / Math.max(borderTotal, 1) >= BG_BUCKET_SHARE)
      .slice(0, 8)
      .map((bucket) => ({
        r: bucket.rSum / bucket.count,
        g: bucket.gSum / bucket.count,
        b: bucket.bSum / bucket.count,
      }));

    const isNearBackground = (r: number, g: number, b: number): boolean =>
      backgroundColors.some((bg) => Math.hypot(r - bg.r, g - bg.g, b - bg.b) < BG_DISTANCE);

    /* —— 第二步：中央采样（剔除接近背景的像素 + 主体居中双倍权重） —— */
    const lo = Math.floor(SAMPLE_SIZE * CENTER_RATIO);
    const hi = Math.ceil(SAMPLE_SIZE * (1 - CENTER_RATIO));
    const coreLo = Math.floor(SAMPLE_SIZE * CORE_RATIO);
    const coreHi = Math.ceil(SAMPLE_SIZE * (1 - CORE_RATIO));
    const centralTotal = (hi - lo) ** 2;

    const sampleCentral = (suppressBackground: boolean, skipNearWhite: boolean) => {
      const buckets = new Map<number, Bucket>();
      let kept = 0;

      for (let y = lo; y < hi; y++) {
        for (let x = lo; x < hi; x++) {
          const i = (y * SAMPLE_SIZE + x) * 4;
          if (data[i + 3] < 128) continue; // 半透明像素

          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];

          if (skipNearWhite) {
            const [, s, l] = rgbToHsl(r, g, b);
            if (l > 0.86 && s < 0.15) continue; // v1 的白墙规则，仅退回时使用
          }
          if (suppressBackground && isNearBackground(r, g, b)) continue;

          const weight = x >= coreLo && x < coreHi && y >= coreLo && y < coreHi ? 2 : 1;
          addPixelToBucket(buckets, r, g, b, weight);
          kept += weight;
        }
      }

      return { buckets, kept };
    };

    let { buckets, kept } = sampleCentral(true, false);

    // 安全网：衣服贴满边框的特写图会让「背景指纹≈主体色」，剔除后所剩无几，
    // 此时退回 v1 规则（不剔背景、跳过近白）—— 宁可给整图色，不给空结果
    if (kept < centralTotal * BG_FALLBACK_RATIO) {
      ({ buckets, kept } = sampleCentral(false, true));
    }

    if (kept < 60) return null; // 有效像素太少，宁可不给建议

    // 按占比降序，把相近的桶聚成色簇（最多 8 簇，取前 4 进色条）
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
        ratio: cluster.count / kept,
        r: cluster.rSum / cluster.count,
        g: cluster.gSum / cluster.count,
        b: cluster.bSum / cluster.count,
      }))
      .filter((c) => c.ratio >= MIN_RATIO)
      .slice(0, MAX_COLORS);

    if (chosen.length === 0) return null;

    const totalRatio = chosen.reduce((sum, c) => sum + c.ratio, 0);
    return chosen.map((c) => {
      const [h, s, l] = rgbToHsl(c.r, c.g, c.b);
      // 饱和度封顶对所有颜色生效；色名用「原始明度」判定（黑白不再被压进面料带）
      const s2 = Math.min(s, MAX_SATURATION);
      const name = colorNameOf(h, s2, l);

      // 黑白豁免：黑白是穿搭的锚色，被莫兰迪压灰反而失真
      if (name === '白') {
        return { hex: WHITE_SWATCH, name, ratio: c.ratio / totalRatio };
      }
      if (name === '黑') {
        const l2 = Math.min(Math.max(l, BLACK_LIGHTNESS_MIN), BLACK_LIGHTNESS_MAX);
        const [r2, g2, b2] = hslToRgb(h, s2, l2);
        return { hex: toHex(r2, g2, b2), name, ratio: c.ratio / totalRatio };
      }

      // 其余颜色照走莫兰迪纪律：压饱和度、收明度
      const l2 = Math.min(Math.max(l, MIN_LIGHTNESS), MAX_LIGHTNESS);
      const [r2, g2, b2] = hslToRgb(h, s2, l2);
      return { hex: toHex(r2, g2, b2), name, ratio: c.ratio / totalRatio };
    });
  } catch {
    // 加载失败 / canvas 被污染 / 解码异常 —— 一律静默，不给错误建议
    return null;
  }
}
