import { supabase } from './supabase';
import type { OutfitSlots } from './composeOutfit';
import type { Clothing, Inspiration } from '../types';

/* ------------------------------------------------------------------
 * 「照着搭一套」前端调用层
 *
 * 分工：算法筛候选（颜色呼应优先，类别齐备兜底），AI 组套（语义
 * 判断"哪几件像这张灵感"），返回后做与 Edge Function 同一套
 * 白名单校验（双重保险——模型幻觉的单品在这里也会被拦下）。
 *
 * 失败哲学与项目一致：函数不可用/超时/限额满 → 抛错给界面显示，
 * 绝不静默给出错建议。
 * ------------------------------------------------------------------ */

/** 每类单品最多送进 AI 的数量（控制 prompt 体积） */
const MAX_PER_CATEGORY = 10;

export interface OutfitProposal {
  /** 该套的槽位分配（未填的槽位为 null） */
  slots: OutfitSlots;
  /** AI 给的一句话理由（≤60 字） */
  reason: string;
}

export interface ProposeResult {
  outfits: OutfitProposal[];
  /** 凑不出任何一套时，衣橱缺什么（AI 的一句话，含替代建议） */
  missing: string;
}

/** 前端等待搭配结果的时限（组套比取色费脑子，给长一点） */
const CLIENT_TIMEOUT_MS = 35_000;

/**
 * 候选筛选与排序：与灵感主色有呼应的单品优先送进 AI。
 * 没有颜色数据的单品也保留（按名称描述给 AI 判断），只排后面。
 */
function selectCandidates(inspiration: Inspiration, wardrobe: Clothing[]): Clothing[] {
  const inspirationColors = new Set((inspiration.palette ?? []).map((color) => color.name));

  const byCategory = new Map<string, Clothing[]>();
  for (const item of wardrobe) {
    const list = byCategory.get(item.category) ?? [];
    list.push(item);
    byCategory.set(item.category, list);
  }

  const score = (item: Clothing): number => {
    if (item.attributes?.color && inspirationColors.has(item.attributes.color)) return 2;
    if (item.attributes?.color) return 1; // 有颜色但不在灵感主色里
    return 0.5; // 没有颜色数据，交给 AI 看名称
  };

  const selected: Clothing[] = [];
  for (const list of byCategory.values()) {
    // 稳定排序：同分保持原有顺序（新的在前）
    selected.push(...list.slice().sort((a, b) => score(b) - score(a)).slice(0, MAX_PER_CATEGORY));
  }
  return selected;
}

/** 与 Edge Function 相同的槽位规则（双重校验，拦幻觉 id） */
function slotMatches(item: Clothing, slot: keyof OutfitSlots): boolean {
  switch (slot) {
    case 'top':
      return item.category === 'top';
    case 'bottom':
      return item.category === 'bottom';
    case 'shoe':
      return item.category === 'shoe';
    case 'accessoryUpper':
      return item.category === 'accessory' && (item.accessoryPosition ?? 'upper') === 'upper';
    case 'accessoryLower':
      return item.category === 'accessory' && item.accessoryPosition === 'lower';
    default:
      return false;
  }
}

/**
 * 照着一张灵感生成搭配。
 * 抛错 = 整个功能不可用（网络/超时/限额/解析失败），由界面提示重试。
 */
export async function proposeOutfit(
  inspiration: Inspiration,
  wardrobe: Clothing[]
): Promise<ProposeResult> {
  const candidates = selectCandidates(inspiration, wardrobe);

  const invokePromise = supabase.functions.invoke<{
    outfits?: Record<string, unknown>[];
    missing?: string;
  }>('propose-outfit', {
    body: {
      imageUrl: inspiration.imageUrl,
      items: candidates.map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        position: item.category === 'accessory' ? item.accessoryPosition ?? 'upper' : null,
        color: item.attributes?.color ?? null,
        fit: item.attributes?.fit ?? null,
        fabric: item.attributes?.fabric ?? null,
        style: item.attributes?.styles ?? [],
      })),
    },
  });

  const timeoutPromise = new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), CLIENT_TIMEOUT_MS);
  });

  const response = await Promise.race([invokePromise, timeoutPromise]);
  if (!response) throw new Error('搭配生成超时，请重试');

  const { data, error } = response;
  if (error) throw new Error(error.message || '搭配服务暂时不可用，请重试');
  if (!data || !Array.isArray(data.outfits)) throw new Error('搭配结果无效，请重试');

  const byId = new Map(wardrobe.map((item) => [item.id, item]));

  const pick = (entry: Record<string, unknown>, slot: keyof OutfitSlots): Clothing | null => {
    const value = entry[slot];
    if (typeof value !== 'string' || value === '' || value === 'null') return null;
    const item = byId.get(value);
    if (!item || !slotMatches(item, slot)) return null;
    return item;
  };

  const outfits: OutfitProposal[] = [];
  for (const raw of data.outfits) {
    if (!raw || typeof raw !== 'object') continue;

    const slots: OutfitSlots = {
      top: pick(raw, 'top'),
      bottom: pick(raw, 'bottom'),
      shoe: pick(raw, 'shoe'),
      accessoryUpper: pick(raw, 'accessoryUpper'),
      accessoryLower: pick(raw, 'accessoryLower'),
    };

    const filled = Object.values(slots).filter((item) => item !== null);
    const hasMain = slots.top !== null || slots.bottom !== null || slots.shoe !== null;
    if (filled.length < 2 || !hasMain) continue; // 幻觉或残缺的整套丢弃

    outfits.push({
      slots,
      reason: typeof raw.reason === 'string' ? raw.reason.trim().slice(0, 60) : '',
    });
    if (outfits.length >= 3) break;
  }

  return {
    outfits,
    missing: typeof data.missing === 'string' ? data.missing.trim().slice(0, 60) : '',
  };
}
