// ============================================================
// STYLE DIARY · Edge Function：AI 辅助录入（classify-clothing）
//
// 作用：接收一张已上传到 Storage 的单品图片公开网址，
//       调用 DeepSeek 视觉模型，返回分类 / 配饰位置 / 建议名称，
//       以及可选扩展属性（主色 / 版型 / 面料 / 风格，白名单校验）。
//       同一次调用多榨几个字段，为「照着搭一套」攒匹配数据，不加成本。
//
// 为什么需要这一层：视觉模型的 API Key 必须留在服务端。
// 前端环境变量是公开的，直接放前端等于把钱包挂在门口。
// 本项目的安全哲学是「边界在服务端，不在密钥」（见 README 第四节）。
//
// 防滥用（成本护栏）：
//   1. 必须携带有效登录态（JWT），匿名请求直接拒绝；
//   2. 只识别属于调用者自己 Storage 目录下的图片，
//      防止被当作免费识图代理刷接口；
//   3. 每账号每日调用上限（默认 50 次，见下方 DAILY_LIMIT），
//      计数存于 public.ai_usage 表（service role 写入，前端不可篡改）。
//
// 部署（详见 README-SETUP.md 3.6 节）：
//   supabase secrets set DEEPSEEK_API_KEY=sk-xxxxxxxx
//   supabase functions deploy classify-clothing
// ============================================================

import { createClient } from 'jsr:@supabase/supabase-js@2';

const DEEPSEEK_API_URL = 'https://api.deepseek.com/chat/completions';
const DEEPSEEK_MODEL = 'deepseek-flash';

/** 请求 DeepSeek 的最长等待时间；超时按失败处理，前端回退手动选择 */
const MODEL_TIMEOUT_MS = 15_000;
/** 每账号每日识别次数上限 */
const DAILY_LIMIT = 50;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface ClassifyResult {
  category: 'top' | 'bottom' | 'shoe' | 'accessory';
  accessoryPosition: 'upper' | 'lower' | null;
  name: string;
  /**
   * 以下为可选扩展属性（判断不清时为 null / 空数组，不硬猜）：
   * 存入 clothing.attributes，是后续「照着搭一套」匹配的数据地基。
   */
  color: string | null;
  fit: string | null;
  fabric: string | null;
  style: string[];
}

/** 可选属性的候选白名单：模型答表外值一律按 null 处理（宁缺勿错） */
const VALID_COLORS = ['黑', '白', '灰', '米', '驼', '棕', '红', '粉', '黄', '绿', '蓝', '紫'];
const VALID_FITS = ['修身', '宽松', 'oversize', '直筒', '阔腿', '紧身', '常规'];
const VALID_FABRICS = ['针织', '梭织', '牛仔', '皮革', '毛呢', '雪纺', '缎面', '棉', '麻', '涤纶'];
const VALID_STYLES = ['通勤', '休闲', '运动', '复古', '甜美', '街头', '极简', '优雅', '度假', '学院'];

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

  // 只允许识别本项目中、且位于调用者自己 Storage 目录下的图片。
  // 公开地址形如：
  //   {SUPABASE_URL}/storage/v1/object/public/style-diary/{user_id}/{文件名}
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
    return json(429, { error: `今日 AI 识别次数已达上限（${DAILY_LIMIT} 次），请改用手动选择` });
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

  let result: ClassifyResult;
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
                  '这张图片里是一件穿搭单品。请判断它的类别并命名。',
                  '',
                  '注意：图片可能包含包装盒、吊牌、包装纸，或手机截图的界面元素',
                  '（点赞/评论图标等）——这些都不是单品本身，只关注真正的穿戴物。',
                  '',
                  '类别只能是以下四个之一：',
                  '- top：上装（T恤、衬衫、外套、毛衣、连衣裙等上半身衣物）',
                  '- bottom：下装（裤子、半身裙、短裤等下半身衣物）',
                  '- shoe：鞋子（鞋、靴、拖鞋等）',
                  '- accessory：配饰（包、帽子、围巾、眼镜、首饰、腰带等）',
                  '',
                  '如果是配饰，再判断佩戴位置：upper（上身/肩部以上，如帽子、包、眼镜）或 lower（下身/腰部以下，如腰包、脚链）。',
                  '',
                  'name 用不超过 10 个字的简短中文名描述这件单品（如「白色圆领T恤」「黑色托特包」），不要加引号和标点。',
                  '',
                  '再补充几个可选属性——看不清或判断没有把握就输出 null / 空数组，不要硬猜：',
                  '- color：这件单品的主色，只能从这 12 个里选：黑、白、灰、米、驼、棕、红、粉、黄、绿、蓝、紫',
                  '- fit：版型剪裁，只能从这些里选：修身、宽松、oversize、直筒、阔腿、紧身、常规',
                  '- fabric：面料大类，只能从这些里选：针织、梭织、牛仔、皮革、毛呢、雪纺、缎面、棉、麻、涤纶',
                  '- style：风格标签，最多 2 个，只能从这些里选：通勤、休闲、运动、复古、甜美、街头、极简、优雅、度假、学院',
                  '',
                  '只输出 JSON，格式：',
                  '{"category":"top|bottom|shoe|accessory","accessoryPosition":"upper|lower 或 null","name":"单品名","color":"色名 或 null","fit":"版型 或 null","fabric":"面料 或 null","style":["风格"]}',
                  '非配饰时 accessoryPosition 必须是 null。',
                ].join('\n'),
              },
            ],
          },
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
        // deepseek-flash 是推理模型：先「思考」再作答，思考也计入输出 token。
        // 上限给太小时会「光思考就把额度花完、正式答案一个字没输出」，
        // 触发解析失败。实测一次分类约消耗 100~200 tokens（含思考），2000 留足余量。
        max_tokens: 2000,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('DeepSeek API 返回错误：', response.status, detail);
      return json(502, { error: '识别服务暂时不可用，请稍后重试或手动选择' });
    }

    const completion = await response.json();
    const content: string = completion?.choices?.[0]?.message?.content ?? '';
    const parsed = parseModelOutput(content);
    if (!parsed) {
      // 模型没给出有效答案（如输出被截断）：明确失败，让前端回退手动选择
      console.warn('模型输出无法解析为有效分类：', content.slice(0, 200));
      return json(502, { error: '识别结果无效，请手动选择分类' });
    }
    result = parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return json(504, { error: '识别超时，请手动选择分类' });
    }
    console.error('调用 DeepSeek 失败：', err);
    return json(502, { error: '识别服务暂时不可用，请手动选择分类' });
  } finally {
    clearTimeout(timer);
  }

  return json(200, result);
});

/** 解析模型输出；容忍 markdown 代码块包裹等常见噪音 */
function parseModelOutput(content: string): ClassifyResult {
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const match = cleaned.match(/\{[\s\S]*\}/);

  // 解析失败时返回 null（而不是默认成某个分类）：
  // 「没有建议」让用户手动选，远好于「给一个错的建议还带着 AI 的光环」。
  if (!match) return null as unknown as ClassifyResult;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return null as unknown as ClassifyResult;
  }

  if (!['top', 'bottom', 'shoe', 'accessory'].includes(parsed.category as string)) {
    return null as unknown as ClassifyResult;
  }
  const category = parsed.category as ClassifyResult['category'];
  const accessoryPosition =
    category === 'accessory' && ['upper', 'lower'].includes(parsed.accessoryPosition as string)
      ? (parsed.accessoryPosition as 'upper' | 'lower')
      : null;
  const name =
    typeof parsed.name === 'string' && parsed.name.trim() !== '' ? parsed.name.trim() : '';

  // 可选属性走白名单：表外值一律丢弃（宁缺勿错）。
  // 这些字段失败不影响主体识别——分类/名称才是录入的必需要素。
  const color = VALID_COLORS.includes(parsed.color as string) ? (parsed.color as string) : null;
  const fit = VALID_FITS.includes(parsed.fit as string) ? (parsed.fit as string) : null;
  const fabric = VALID_FABRICS.includes(parsed.fabric as string) ? (parsed.fabric as string) : null;
  const style = Array.isArray(parsed.style)
    ? parsed.style
        .filter((s): s is string => typeof s === 'string' && VALID_STYLES.includes(s))
        .slice(0, 2)
    : [];

  return { category, accessoryPosition, name, color, fit, fabric, style };
}
