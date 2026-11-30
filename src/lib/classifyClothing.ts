import { supabase } from './supabase';
import type { AccessoryPosition, ClothingAttributes, ClothingCategory } from '../types';

/** AI 识别建议：只做「预选 + 预填」，用户随时可改，绝不是最终裁决 */
export interface ClassifySuggestion {
  category: ClothingCategory;
  accessoryPosition: AccessoryPosition | null;
  name: string;
  /** 扩展属性（主色/版型/面料/风格），与分类同一次调用产出，零额外成本 */
  attributes?: ClothingAttributes;
}

/** 前端等待识别结果的时限；超时按失败处理，静默回退手动选择 */
const CLIENT_TIMEOUT_MS = 20_000;

/** 可选属性白名单（与 Edge Function 侧保持一致）：表外值一律丢弃 */
const VALID_COLORS = ['黑', '白', '灰', '米', '驼', '棕', '红', '粉', '黄', '绿', '蓝', '紫'];
const VALID_FITS = ['修身', '宽松', 'oversize', '直筒', '阔腿', '紧身', '常规'];
const VALID_FABRICS = ['针织', '梭织', '牛仔', '皮革', '毛呢', '雪纺', '缎面', '棉', '麻', '涤纶'];
const VALID_STYLES = ['通勤', '休闲', '运动', '复古', '甜美', '街头', '极简', '优雅', '度假', '学院'];

/** 从函数返回的数据里提取扩展属性；全空时返回 undefined（不产生空对象垃圾） */
function parseAttributes(data: Record<string, unknown>): ClothingAttributes | undefined {
  const color = VALID_COLORS.includes(data.color as string) ? (data.color as string) : undefined;
  const fit = VALID_FITS.includes(data.fit as string) ? (data.fit as string) : undefined;
  const fabric = VALID_FABRICS.includes(data.fabric as string) ? (data.fabric as string) : undefined;
  const styles = Array.isArray(data.style)
    ? data.style.filter((s): s is string => typeof s === 'string' && VALID_STYLES.includes(s)).slice(0, 2)
    : [];

  if (!color && !fit && !fabric && styles.length === 0) return undefined;

  const attributes: ClothingAttributes = {};
  if (color) attributes.color = color;
  if (fit) attributes.fit = fit;
  if (fabric) attributes.fabric = fabric;
  if (styles.length > 0) attributes.styles = styles;
  return attributes;
}

/**
 * 请求 Edge Function 识别单品图片
 *
 * 设计原则：**这一步永远不允许阻断录入流程**。
 * 网络失败 / 超时 / 未部署函数 / 未配密钥，全部返回 null，
 * 界面回到纯手动选择——AI 是加速器，不是单点故障。
 */
export async function classifyClothing(imageUrl: string): Promise<ClassifySuggestion | null> {
  try {
    const invokePromise = supabase.functions.invoke<ClassifySuggestion & Record<string, unknown>>(
      'classify-clothing',
      { body: { imageUrl } }
    );

    // functions.invoke 本身没有超时参数，用 Promise.race 兜底
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), CLIENT_TIMEOUT_MS);
    });

    const response = await Promise.race([invokePromise, timeoutPromise]);
    if (!response) return null; // 前端等待超时

    const { data, error } = response;

    if (error || !data || !['top', 'bottom', 'shoe', 'accessory'].includes(data.category)) {
      // 识别失败不打扰用户：手动选择本来就在，静默降级即可
      console.warn('AI 识别未成功（已回退手动选择）：', error?.message ?? '返回数据无效');
      return null;
    }

    return {
      category: data.category,
      accessoryPosition:
        data.category === 'accessory' && (data.accessoryPosition === 'upper' || data.accessoryPosition === 'lower')
          ? data.accessoryPosition
          : null,
      name: typeof data.name === 'string' ? data.name.trim() : '',
      attributes: parseAttributes(data as Record<string, unknown>),
    };
  } catch (err) {
    console.warn('AI 识别请求异常（已回退手动选择）：', err);
    return null;
  }
}
