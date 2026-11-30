// ============================================================
// STYLE DIARY · Edge Function：灵感图主色提取（extract-palette）
//
// 作用：接收一张已上传到 Storage 的灵感图公开网址，
//       调用 DeepSeek 视觉模型，判断「这套穿搭」的主色名，
//       并顺带写一段穿搭点评（analysis）。
//       一次调用双份产出：色名给像素佐证用，点评存库供灵感卡翻转展示。
//
// 为什么需要 AI：判断「哪些颜色属于穿搭本体、哪些属于街道背景」
// 是语义任务，纯颜色聚类算法分不开相近的颜色（实测：黑白穿搭图
// 混入街景灰绿）。但 AI 说不准精确色值 —— 所以本函数只输出色名，
// 真实 hex 和占比由前端 canvas 在像素里「佐证」后计算（见
// src/lib/palette.ts 的 getPalette：AI 出色名，算法出色值）。
//
// 防滥用（成本护栏，与 classify-clothing 同一套框架）：
//   1. 必须携带有效登录态（JWT），匿名请求直接拒绝；
//   2. 只识别属于调用者自己 Storage 目录下的图片；
//   3. 每账号每日调用上限（50 次，与 AI 辅助录入共用 ai_usage 计数）。
//
// 部署（密钥已配置过，无需重新 set）：
//   supabase functions deploy extract-palette
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';

/** 请求 DeepSeek 的最长等待时间；超时按失败处理，前端回退启发式取色 */
const MODEL_TIMEOUT_MS = 15_000;
/** 每账号每日识别次数上限（与 classify-clothing 共用计数） */
const DAILY_LIMIT = 50;
/** 输出色名白名单：与前端色点快捷筛选一一对应 */
const VALID_NAMES = ['黑', '白', '灰', '米', '驼', '棕', '红', '粉', '黄', '绿', '蓝', '紫'];
const MAX_COLORS = 4;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface OutfitColorSuggestion {
  name: string;
  weight: number;
}

/** 模型一次输出的两份结果：色名清单 + 穿搭点评 */
interface PaletteModelOutput {
  colors: OutfitColorSuggestion[];
  /** 30~80 字穿搭点评；没有可识别穿搭或模型没给时为空串 */
  analysis: string;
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

  // ---------- 2. 校验图片归属 ----------
  let imageUrl: string;
  try {
    ({ imageUrl } = await req.json());
  } catch {
    return json(400, { error: '请求体不是合法 JSON' });
  }
  if (typeof imageUrl !== 'string' || imageUrl === '') {
    return json(400, { error: '缺少 imageUrl' });
  }

  const publicPrefix = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/`;
  if (!imageUrl.startsWith(publicPrefix)) {
    return json(400, { error: '仅支持识别本项目已上传的图片' });
  }
  const pathAfterBucket = imageUrl.slice(publicPrefix.length).split('?')[0];
  const [bucket, folder, ...rest] = pathAfterBucket.split('/');
  if (bucket !== 'style-diary' || folder !== userId || rest.length === 0) {
    return json(403, { error: '只能识别自己上传的图片' });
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
    return json(429, { error: `今日 AI 识别次数已达上限（${DAILY_LIMIT} 次）` });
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

  let modelOutput: PaletteModelOutput;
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
                  '这是一张穿搭或时尚灵感图片。只关注人物穿戴的衣物和配饰',
                  '（衣服、鞋、包、帽子、首饰等），忽略街道、天空、建筑、车辆、',
                  '行人、文字和水印等一切背景。',
                  '',
                  '如果图里没有可识别的穿搭（如纯风景/纯物体），输出 {"colors":[],"analysis":""}。',
                  '',
                  '列出这套穿搭的主色，最多 4 个，按视觉占比从大到小排列。',
                  '',
                  '颜色名只能从以下 12 个里选（用字面值）：',
                  '黑、白、灰、米、驼、棕、红、粉、黄、绿、蓝、紫',
                  '',
                  '再写一段 30~80 字的中文点评（analysis），分析这套穿搭好在哪。',
                  '自由发挥，不要套模板：有的穿搭值得讲廓形与比例（如上紧下松、上短下长），',
                  '有的值得讲配色逻辑，有的值得讲氛围、场景或人设——你自己判断哪个角度',
                  '最言之有物就讲哪个，一段之内也允许组合多个角度。',
                  '口吻像时尚编辑的短评：具体、克制、有画面感，不用感叹号，不喊口号。',
                  '',
                  '只输出 JSON，格式：',
                  '{"colors":[{"name":"黑","weight":8}],"analysis":"点评文字"}',
                  'weight 是 1~10 的整数，表示该颜色在穿搭中的大致占比，越大越多。',
                ].join('\n'),
              },
            ],
          },
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
        // deepseek-flash 是推理模型：思考计入输出 token，上限给足防止答案被挤空
        max_tokens: 2000,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('DeepSeek API 返回错误：', response.status, detail);
      return json(502, { error: '识别服务暂时不可用' });
    }

    const completion = await response.json();
    const content: string = completion?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelOutput(content);
    if (!parsed) {
      // 解析失败明确报错，让前端回退启发式取色，而不是给出错误建议
      console.warn('模型输出无法解析为有效结果：', content.slice(0, 200));
      return json(502, { error: '识别结果无效' });
    }
    modelOutput = parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return json(504, { error: '识别超时' });
    }
    console.error('调用 DeepSeek 失败：', err);
    return json(502, { error: '识别服务暂时不可用' });
  } finally {
    clearTimeout(timer);
  }

  return json(200, { colors: modelOutput.colors, analysis: modelOutput.analysis });
});

/** 解析模型输出；色名白名单过滤 + 权重归一 + 去重 + 最多 4 色；点评截断防失控 */
function parseModelOutput(content: string): PaletteModelOutput | null {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }

  if (!Array.isArray(parsed.colors)) return null;

  const seen = new Set<string>();
  const result: OutfitColorSuggestion[] = [];
  for (const entry of parsed.colors) {
    if (!entry || typeof entry !== 'object') continue;
    const name = (entry as Record<string, unknown>).name;
    if (typeof name !== 'string' || !VALID_NAMES.includes(name) || seen.has(name)) continue;
    const rawWeight = Number((entry as Record<string, unknown>).weight);
    const weight = Number.isFinite(rawWeight) ? Math.min(10, Math.max(1, Math.round(rawWeight))) : 5;
    seen.add(name);
    result.push({ name, weight });
    if (result.length >= MAX_COLORS) break;
  }

  // 点评：字符串才收，去首尾空白，超长截断（防模型偶尔话痨把卡片撑爆）
  const rawAnalysis = typeof parsed.analysis === 'string' ? parsed.analysis.trim() : '';

  return { colors: result, analysis: rawAnalysis.slice(0, 120) };
}
