import { supabase } from './supabase';
import type { AccessoryPosition, ClothingCategory } from '../types';

/** AI 识别建议：只做「预选 + 预填」，用户随时可改，绝不是最终裁决 */
export interface ClassifySuggestion {
  category: ClothingCategory;
  accessoryPosition: AccessoryPosition | null;
  name: string;
}

/** 前端等待识别结果的时限；超时按失败处理，静默回退手动选择 */
const CLIENT_TIMEOUT_MS = 20_000;

/**
 * 请求 Edge Function 识别单品图片
 *
 * 设计原则：**这一步永远不允许阻断录入流程**。
 * 网络失败 / 超时 / 未部署函数 / 未配密钥，全部返回 null，
 * 界面回到纯手动选择——AI 是加速器，不是单点故障。
 */
export async function classifyClothing(imageUrl: string): Promise<ClassifySuggestion | null> {
  try {
    const invokePromise = supabase.functions.invoke<ClassifySuggestion>('classify-clothing', {
      body: { imageUrl },
    });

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
    };
  } catch (err) {
    console.warn('AI 识别请求异常（已回退手动选择）：', err);
    return null;
  }
}
