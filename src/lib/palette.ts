import type { PaletteColor } from '../types';

/* ------------------------------------------------------------------
 * 灵感图主色调提取
 *
 * 为什么用 canvas 而不用 AI：取色是确定性计算，canvas 像素级测量
 * 比视觉模型「看图说颜色」更准（拿到真实 hex）、零成本、离线可用，
 * 也不占每日 50 次的 AI 限额。AI 留给语义任务（分类、命名）。
 *
 * 质感纪律（莫兰迪化，防止出现 Office 色卡式的「土」）：
 *   1. 色相不动 —— 颜色身份不变，色名搜索不受影响；
 *   2. 饱和度封顶 50% —— 荧光绿压成苔绿，正红压成砖红；
 *   3. 明度压进 30%~75% 的「面料带」—— 纯黑变深灰、刺眼白变米白。
 * ------------------------------------------------------------------ */

const SAMPLE_SIZE = 48; // 缩略采样尺寸：48x48 已足够估算占比
const CENTER_RATIO = 0.15; // 只采中央 70% 区域：街拍背景常占像素大头
const MERGE_DISTANCE = 56; // RGB 距离小于此值视为同色簇（0~255 标度）
const MAX_COLORS = 4; // 最多取 4 个主色
const MIN_RATIO = 0.08; // 占比低于 8% 的簇不进色条
const NEUTRAL_SATURATION = 0.09; // 低于此饱和度按黑白灰系命名

const MAX_SATURATION = 0.5;
const MIN_LIGHTNESS = 0.3;
const MAX_LIGHTNESS = 0.75;

/** 快捷筛选色点的顺序与代表色（和 colorNameOf 的取名集合一一对应） */
export const colorChipOrder = ['黑', '白', '灰', '米', '驼', '棕', '红', '粉', '黄', '绿', '蓝', '紫'] as const;

export const colorChipHex: Record<(typeof colorChipOrder)[number], string> = {
  黑: '#4A4642',
  白: '#E8E4DC',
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
    // 奶油米色 #E6DCC8（s0.37）→ 米；暖白 #F2F0EC（s0.19）→ 白；
    // 芥末黄 #C4A94D（h46 s0.70）→ 黄；深棕 #6B4F3A → 棕。
    if (l >= 0.7) return s >= 0.25 ? '米' : '白';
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

    // 中央区域采样，跳过疑似背景像素（白墙/天空：高明度 + 低饱和）
    const lo = Math.floor(SAMPLE_SIZE * CENTER_RATIO);
    const hi = Math.ceil(SAMPLE_SIZE * (1 - CENTER_RATIO));

    type Bucket = { count: number; rSum: number; gSum: number; bSum: number };
    const buckets = new Map<number, Bucket>();
    let sampled = 0;

    for (let y = lo; y < hi; y++) {
      for (let x = lo; x < hi; x++) {
        const i = (y * SAMPLE_SIZE + x) * 4;
        if (data[i + 3] < 128) continue; // 半透明像素

        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const [, s, l] = rgbToHsl(r, g, b);
        if (l > 0.86 && s < 0.15) continue; // 疑似白墙/天空背景，剔除

        sampled++;
        // 量化到 4bit/通道做桶计数，桶内累加原值以便还原均值色
        const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        const bucket = buckets.get(key);
        if (bucket) {
          bucket.count++;
          bucket.rSum += r;
          bucket.gSum += g;
          bucket.bSum += b;
        } else {
          buckets.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
        }
      }
    }

    if (sampled < 60) return null; // 有效像素太少，宁可不给建议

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
        ratio: cluster.count / sampled,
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
      // 莫兰迪纪律：色相不动，压饱和度、收明度
      const s2 = Math.min(s, MAX_SATURATION);
      const l2 = Math.min(Math.max(l, MIN_LIGHTNESS), MAX_LIGHTNESS);
      const [r2, g2, b2] = hslToRgb(h, s2, l2);
      return {
        hex: toHex(r2, g2, b2),
        name: colorNameOf(h, s2, l2),
        ratio: c.ratio / totalRatio,
      };
    });
  } catch {
    // 加载失败 / canvas 被污染 / 解码异常 —— 一律静默，不给错误建议
    return null;
  }
}
