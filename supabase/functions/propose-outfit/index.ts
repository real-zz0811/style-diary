// ============================================================
// STYLE DIARY · Edge Function：搭配建议（propose-outfit）
//
// 作用：接收一张灵感图公开网址 + 用户衣橱单品的文字清单
//       （id/名称/类别/主色/版型/面料/风格），调用 DeepSeek
//       视觉模型，从衣橱里组 1~3 套贴近灵感的搭配。
//
// 分工（与取色同哲学）：
//   AI（看图 + 推理）→ 「哪几件组合起来像这张灵感」，语义任务；
//   前端（确定性计算）→ 候选筛选、ID 白名单校验（模型编造的
//   衣橱里不存在的单品一律丢弃）、长图合成（canvas）。
//
// 防滥用（成本护栏，与 classify-clothing / extract-palette 同一套框架）：
//   1. 必须携带有效登录态（JWT），匿名请求直接拒绝；
//   2. 灵感图必须属于调用者自己的 Storage 目录；
//   3. 每账号每日调用上限（50 次，与前两个函数共用 ai_usage 计数）。
//
// 部署（密钥已配置过，无需重新 set）：
//   supabase functions deploy propose-outfit
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';

/** 请求 DeepSeek 的最长等待时间；超时按失败处理 */
const MODEL_TIMEOUT_MS = 30_000;
/** 每账号每日调用上限（与另两个 AI 函数共用计数） */
const DAILY_LIMIT = 50;
/** 单次请求最多接收的衣橱单品数（前端也做同样截断，双保险） */
const MAX_ITEMS = 40;
/** 最多生成几套搭配 */
const MAX_OUTFITS = 3;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/** 槽位 → 允许的单品类别（配饰槽位还要求佩戴位置匹配） */
interface WardrobeItem {
  id: string;
  name: string;
  category: 'top' | 'bottom' | 'shoe' | 'accessory';
  accessoryPosition?: 'upper' | 'lower' | null;
  color?: string | null;
  fit?: string | null;
  fabric?: string | null;
  style?: string[];
}

interface ProposedOutfit {
  top: string | null;
  bottom: string | null;
  shoe: string | null;
  accessoryUpper: string | null;
  accessoryLower: string | null;
  reason: string;
}

interface ProposeResult {
  outfits: ProposedOutfit[];
  /** 凑不出任何一套时，一句话说明缺什么（含替代建议） */
  missing: string;
}

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json(405, { error: '仅支持 POST' });
  }

  // ---------- 1. 验证登录态 ----------
  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return json(401, { error: '缺少登录凭证' });
  }

  const supabaseAdmin = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  const { data: userData, error: userError } = await supabaseAdmin.auth.getUser(
    authHeader.replace('Bearer ', '')
  );
  const userId = userData?.user?.id;
  if (userError || !userId) {
    return json(401, { error: '登录状态无效，请重新登录' });
  }

  // ---------- 2. 解析请求体并校验灵感图归属 ----------
  let imageUrl: string;
  let items: WardrobeItem[];
  try {
    ({ imageUrl, items } = await req.json());
  } catch {
    return json(400, { error: '请求体不是合法 JSON' });
  }
  if (typeof imageUrl !== 'string' || imageUrl === '') {
    return json(400, { error: '缺少 imageUrl' });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return json(400, { error: '衣橱清单为空' });
  }

  const publicPrefix = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/`;
  if (!imageUrl.startsWith(publicPrefix)) {
    return json(400, { error: '仅支持识别本项目已上传的图片' });
  }
  const pathAfterBucket = imageUrl.slice(publicPrefix.length).split('?')[0];
  const [bucket, folder, ...rest] = pathAfterBucket.split('/');
  if (bucket !== 'style-diary' || folder !== userId || rest.length === 0) {
    return json(403, { error: '只能使用自己上传的图片' });
  }

  // 衣橱清单规范化：只保留合法条目（id/名称/类别必填），数量封顶
  const validCategories = ['top', 'bottom', 'shoe', 'accessory'];
  const wardrobe: WardrobeItem[] = [];
  const seenIds = new Set<string>();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!id || !name || seenIds.has(id)) continue;
    if (!validCategories.includes(raw.category)) continue;
    seenIds.add(id);
    wardrobe.push({
      id,
      name: name.slice(0, 20),
      category: raw.category,
      accessoryPosition:
        raw.category === 'accessory' && ['upper', 'lower'].includes(raw.accessoryPosition)
          ? raw.accessoryPosition
          : null,
      color: typeof raw.color === 'string' ? raw.color : null,
      fit: typeof raw.fit === 'string' ? raw.fit : null,
      fabric: typeof raw.fabric === 'string' ? raw.fabric : null,
      style: Array.isArray(raw.style)
        ? raw.style.filter((s): s is string => typeof s === 'string').slice(0, 2)
        : [],
    });
    if (wardrobe.length >= MAX_ITEMS) break;
  }
  if (wardrobe.length === 0) {
    return json(400, { error: '衣橱清单里没有有效单品' });
  }

  // ---------- 3. 每日调用限额 ----------
  const today = new Date().toISOString().slice(0, 10);
  const { data: usage } = await supabaseAdmin
    .from('ai_usage')
    .select('calls')
    .eq('user_id', userId)
    .eq('day', today)
    .maybeSingle();

  if ((usage?.calls ?? 0) >= DAILY_LIMIT) {
    return json(429, { error: `今日 AI 次数已达上限（${DAILY_LIMIT} 次）` });
  }
  if (usage) {
    await supabaseAdmin.rpc('increment_ai_usage', { p_user_id: userId, p_day: today });
  } else {
    await supabaseAdmin.from('ai_usage').insert({ user_id: userId, day: today, calls: 1 });
  }

  // ---------- 4. 调用 DeepSeek 视觉模型 ----------
  const apiKey = Deno.env.get('DEEPSEEK_API_KEY');
  if (!apiKey) {
    return json(500, { error: '服务端未配置 DEEPSEEK_API_KEY' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);

  let result: ProposeResult;
  try {
    const response = await fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: DEEPSEEK_MODEL,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'image_url',
                image_url: { url: imageUrl },
              },
              {
                type: 'text',
                text: [
                  '这是一张穿搭灵感图，用户想用自己的衣服照着搭一套。',
                  '',
                  '用户衣橱清单（JSON，字段：id、name、category、position、color、fit、fabric、style）：',
                  JSON.stringify(
                    wardrobe.map((item) => ({
                      id: item.id,
                      name: item.name,
                      category: item.category,
                      position: item.accessoryPosition,
                      color: item.color,
                      fit: item.fit,
                      fabric: item.fabric,
                      style: item.style,
                    }))
                  ),
                  '',
                  '任务：从清单里挑单品，组成最多 3 套贴近灵感图的搭配。要求：',
                  '- 每套给出各槽位的单品 id：top（上装）、bottom（下装）、shoe（鞋）、',
                  '  accessoryUpper（上身配饰，如帽子/包/眼镜）、accessoryLower（下身配饰，如腰包）；',
                  '  用不上的槽位填 null。id 必须来自清单，类别和 position 必须与槽位匹配。',
                  '- 每套至少两件非空，且 top/bottom/shoe 至少占一席。',
                  '- 相似即可、不必完全复刻：颜色、廓形或风格有呼应就算贴近；',
                  '  衣橱里没有灵感图的单品类型时，用风格相近的替代。',
                  '- reason 用不超过 40 个字说明这套为什么贴近灵感（讲配色/廓形/风格的呼应点）。',
                  '- 若一件都凑不出来，outfits 给空数组，missing 用不超过 40 个字说明',
                  '  衣橱缺什么类型（如「缺一件短款夹克」），可以顺带给替代建议。',
                  '',
                  '只输出 JSON，格式：',
                  '{"outfits":[{"top":"id或null","bottom":"...","shoe":"...","accessoryUpper":"...","accessoryLower":"...","reason":"理由"}],"missing":""}',
                ].join('\n'),
              },
            ],
          },
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
        // 推理模型思考计入输出 token；组套比取色更费脑子，上限给足
        max_tokens: 2500,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('DeepSeek API 返回错误：', response.status, detail);
      return json(502, { error: '搭配服务暂时不可用，请稍后重试' });
    }

    const completion = await response.json();
    const content: string = completion?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelOutput(content, wardrobe);
    if (!parsed) {
      console.warn('模型输出无法解析为有效搭配：', content.slice(0, 200));
      return json(502, { error: '搭配结果无效，请重试' });
    }
    result = parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return json(504, { error: '搭配超时，请重试' });
    }
    console.error('调用 DeepSeek 失败：', err);
    return json(502, { error: '搭配服务暂时不可用，请重试' });
  } finally {
    clearTimeout(timer);
  }

  return json(200, result);
});

/**
 * 解析模型输出 + 白名单校验：
 * 每个 id 都必须来自提交的衣橱清单、类别/佩戴位置必须匹配槽位；
 * 每套至少两件非空且含一件主体单品，不满足的整套丢弃（防幻觉）。
 */
function parseModelOutput(content: string, wardrobe: WardrobeItem[]): ProposeResult | null {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed.outfits)) return null;

  const byId = new Map(wardrobe.map((item) => [item.id, item]));

  const slotRules: Record<string, (item: WardrobeItem) => boolean> = {
    top: (item) => item.category === 'top',
    bottom: (item) => item.category === 'bottom',
    shoe: (item) => item.category === 'shoe',
    accessoryUpper: (item) => item.category === 'accessory' && item.accessoryPosition === 'upper',
    accessoryLower: (item) => item.category === 'accessory' && item.accessoryPosition === 'lower',
  };

  const readSlot = (entry: Record<string, unknown>, slot: string): string | null => {
    const value = entry[slot];
    if (typeof value !== 'string' || value === '' || value === 'null') return null;
    const item = byId.get(value);
    if (!item || !slotRules[slot](item)) return null; // 幻觉 id / 类别不匹配 → 丢弃
    return value;
  };

  const outfits: ProposedOutfit[] = [];
  for (const raw of parsed.outfits) {
    if (!raw || typeof raw !== 'object' || outfits.length >= MAX_OUTFITS) continue;
    const entry = raw as Record<string, unknown>;

    const outfit: ProposedOutfit = {
      top: readSlot(entry, 'top'),
      bottom: readSlot(entry, 'bottom'),
      shoe: readSlot(entry, 'shoe'),
      accessoryUpper: readSlot(entry, 'accessoryUpper'),
      accessoryLower: readSlot(entry, 'accessoryLower'),
      reason:
        typeof entry.reason === 'string' && entry.reason.trim() !== ''
          ? entry.reason.trim().slice(0, 60)
          : '',
    };

    // 每套至少两件非空且含一件主体单品，否则整套丢弃
    const filled = [outfit.top, outfit.bottom, outfit.shoe, outfit.accessoryUpper, outfit.accessoryLower]
      .filter((id) => id !== null);
    const hasMain = outfit.top !== null || outfit.bottom !== null || outfit.shoe !== null;
    if (filled.length < 2 || !hasMain) continue;

    outfits.push(outfit);
  }

  const missing =
    typeof parsed.missing === 'string' ? parsed.missing.trim().slice(0, 60) : '';

  return { outfits, missing };
}
