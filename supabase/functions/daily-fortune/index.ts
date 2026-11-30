// ============================================================
// STYLE DIARY · Edge Function：每日穿搭签（daily-fortune）
//
// 作用：输入主人的星座、城市与当天天气（文本摘要），调用
//       DeepSeek 生成今天的幸运色 + 小猫口吻签文。
//
// 分工（与其他 AI 函数同一哲学）：
//   AI 只写「没有真值」的部分——运势是娱乐内容，无对错可言；
//   天气数字、星座计算、衣橱匹配全部由前端算法完成。
//   幸运色仍走 12 色名白名单（与色点筛选/单品属性同一集合，
//   保证算法匹配环节能对得上）。
//
// 防滥用（成本护栏，与另三个 AI 函数共用 ai_usage 计数）：
//   1. 必须携带有效登录态（JWT）；
//   2. 每账号每日上限 50 次（前端的当日缓存让实际用量 ≈ 每天 1 次）。
//
// 部署（密钥已配置过，无需重新 set）：
//   supabase functions deploy daily-fortune
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';

/** 请求 DeepSeek 的最长等待时间 */
const MODEL_TIMEOUT_MS = 20_000;
/** 每账号每日上限（与另三个 AI 函数共用计数） */
const DAILY_LIMIT = 50;
/** 输出色名白名单：与前端色点快捷筛选一一对应 */
const VALID_NAMES = ['黑', '白', '灰', '米', '驼', '棕', '红', '粉', '黄', '绿', '蓝', '紫'];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface FortuneResult {
  color: string;
  copy: string;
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

  // ---------- 2. 解析请求体 ----------
  let day: string;
  let zodiac: string;
  let city: string;
  let weather: string | null;
  try {
    ({ day, zodiac, city, weather } = await req.json());
  } catch {
    return json(400, { error: '请求体不是合法 JSON' });
  }
  if (typeof day !== 'string' || day === '') {
    return json(400, { error: '缺少 day' });
  }
  // 星座与城市只作为文案引子，做基本清洗防止 prompt 注入垃圾
  zodiac = typeof zodiac === 'string' ? zodiac.trim().slice(0, 12) : '';
  city = typeof city === 'string' ? city.trim().slice(0, 24) : '';
  weather = typeof weather === 'string' ? weather.trim().slice(0, 40) : null;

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

  // ---------- 4. 调用 DeepSeek ----------
  const apiKey = Deno.env.get('DEEPSEEK_API_KEY');
  if (!apiKey) {
    return json(500, { error: '服务端未配置 DEEPSEEK_API_KEY' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);

  let result: FortuneResult;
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
                type: 'text',
                text: [
                  '你是「签签」，一只温柔的穿搭灵感小猫，每天给主人抽一支穿搭签。',
                  `今天是 ${day}，主人在${city}，${weather ? `天气 ${weather}，` : ''}主人是${zodiac}。`,
                  '',
                  '请为今天抽一支签，输出两个字段：',
                  '- color：今天的幸运色，只能从这 12 个里选（用字面值）：',
                  '  黑、白、灰、米、驼、棕、红、粉、黄、绿、蓝、紫',
                  '- copy：60 字以内的签文。小猫对主人说话的口吻：温柔、松弛、正向，',
                  '  只说吉不制造焦虑、不下任何预言；可以轻轻呼应星座或天气，',
                  '  有一点点画面感，不用感叹号，不要连续叠字卖萌。',
                  '',
                  '只输出 JSON，格式：',
                  '{"color":"红","copy":"签文文字"}',
                ].join('\n'),
              },
            ],
          },
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
        // 推理模型思考计入输出 token，上限给足防止答案被挤空
        max_tokens: 2000,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('DeepSeek API 返回错误：', response.status, detail);
      return json(502, { error: '签签暂时打不开签筒，请稍后再试' });
    }

    const completion = await response.json();
    const content: string = completion?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelOutput(content);
    if (!parsed) {
      console.warn('模型输出无法解析为有效签文：', content.slice(0, 200));
      return json(502, { error: '这支签没抽好，请再点一次' });
    }
    result = parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return json(504, { error: '抽签超时，请再点一次' });
    }
    console.error('调用 DeepSeek 失败：', err);
    return json(502, { error: '签签暂时打不开签筒，请稍后再试' });
  } finally {
    clearTimeout(timer);
  }

  return json(200, result);
});

/** 解析模型输出：色名白名单 + 签文去空截断 */
function parseModelOutput(content: string): FortuneResult | null {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null;
  }

  if (!VALID_NAMES.includes(parsed.color as string)) return null;

  const copy =
    typeof parsed.copy === 'string' && parsed.copy.trim() !== ''
      ? parsed.copy.trim().slice(0, 80)
      : '';

  return { color: parsed.color as string, copy };
}
