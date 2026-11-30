import { supabase } from './supabase';
import { colorChipOrder } from './palette';
import type { Clothing } from '../types';

/* ------------------------------------------------------------------
 * 签签 · 每日穿搭签的数据层
 *
 * 分工（与其他 AI 链路同一哲学）：
 *   算法 → 星座计算（生日是事实）、天气取数（Open-Meteo 免费
 *          无需密钥）、城市坐标搜索（Open-Meteo 地理编码）、
 *          幸运色→衣橱匹配（颜色 + 面料贴合温度，种子随机）、
 *          当日缓存读取（数据库 daily_fortune 表）。
 *   AI   → 只写签文文案（娱乐内容无真值），失败时静默回退
 *          算法签（颜色用种子抽取、签文用模板句）。
 * ------------------------------------------------------------------ */

/** 签签的用户档案（首次点击猫头时对话式建档） */
export interface FortuneProfile {
  /** 'MM-DD' */
  birthday: string;
  zodiac: string;
  cityName: string;
  cityLat: number;
  cityLon: number;
}

/** 一张已生成的每日签 */
export interface FortuneView {
  /** 'YYYY-MM-DD'（客户端本地日期） */
  day: string;
  /** 主人的星座（档案带出，仅作展示） */
  zodiac: string;
  luckyColor: string;
  copy: string;
  /** 天气快照（如 '26°C · 晴'）；建档失败或未取到为 null */
  weather: string | null;
  /** 匹配到的推荐单品；null = 种草版（衣橱里还没有幸运色单品） */
  item: Clothing | null;
  /** 签签陪主人抽过多少支签（含今天） */
  daysTogether: number;
}

/** 前端等待签文生成的时限 */
const CLIENT_TIMEOUT_MS = 25_000;

/* ---------------- 星座（纯算法） ---------------- */

const ZODIAC_RANGES: [string, number, number][] = [
  ['摩羯座', 101, 119],
  ['水瓶座', 120, 218],
  ['双鱼座', 219, 320],
  ['白羊座', 321, 419],
  ['金牛座', 420, 520],
  ['双子座', 521, 621],
  ['巨蟹座', 622, 722],
  ['狮子座', 723, 822],
  ['处女座', 823, 922],
  ['天秤座', 923, 1023],
  ['天蝎座', 1024, 1122],
  ['射手座', 1123, 1221],
  ['摩羯座', 1222, 1231],
];

/** 由 'MM-DD' 推算星座（跨年的摩羯座靠首尾两条区间覆盖；月/日越界返回 null 不猜） */
export function zodiacFromBirthday(birthday: string): string | null {
  const match = birthday.match(/^(\d{2})-(\d{2})$/);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const value = month * 100 + day;
  const hit = ZODIAC_RANGES.find(([, start, end]) => value >= start && value <= end);
  return hit ? hit[0] : null;
}

/* ---------------- 天气（Open-Meteo，免费无密钥） ---------------- */

/** WMO 天气码 → 中文短语（够日常用的一档粗分） */
const WMO_TEXT: Record<number, string> = {
  0: '晴', 1: '晴', 2: '多云', 3: '阴',
  45: '雾', 48: '雾',
  51: '小毛雨', 53: '小毛雨', 55: '小毛雨',
  61: '小雨', 63: '雨', 65: '大雨',
  66: '冻雨', 67: '冻雨',
  71: '小雪', 73: '雪', 75: '大雪', 77: '雪',
  80: '阵雨', 81: '阵雨', 82: '强阵雨',
  85: '阵雪', 86: '阵雪',
  95: '雷雨', 96: '雷雨', 99: '雷雨',
};

export async function fetchWeather(
  lat: number,
  lon: number
): Promise<{ text: string; tempC: number } | null> {
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,weather_code&timezone=auto';
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = await response.json();
    const current = data?.current;
    if (typeof current?.temperature_2m !== 'number') return null;

    const tempC = Math.round(current.temperature_2m);
    const desc = WMO_TEXT[current.weather_code as number] ?? '—';
    return { text: `${tempC}°C · ${desc}`, tempC };
  } catch {
    return null;
  }
}

/* ---------------- 城市搜索（Open-Meteo 地理编码） ---------------- */

export interface CityCandidate {
  name: string;
  admin1: string;
  /** 国家名（中国以外时列表会显示，避免同名城市歧义） */
  country: string;
  latitude: number;
  longitude: number;
}

/** GeoNames 只收录人口 10 万以上的「真城市」；村庄级同名小地名全部滤掉 */
const CITY_MIN_POPULATION = 100_000;

export async function searchCity(query: string): Promise<CityCandidate[]> {
  try {
    // 多取一些（20 条），在本地按人口过滤后再截前 8 条
    const url =
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}` +
      '&count=20&language=zh&format=json';
    const response = await fetch(url);
    if (!response.ok) return [];
    const data = await response.json();
    if (!Array.isArray(data?.results)) return [];

    const all = data.results
      .filter(
        (r: Record<string, unknown>) =>
          typeof r.latitude === 'number' && typeof r.longitude === 'number'
      )
      .map((r: Record<string, unknown>) => ({
        name: String(r.name ?? ''),
        admin1: String(r.admin1 ?? ''),
        country: String(r.country ?? ''),
        latitude: r.latitude as number,
        longitude: r.longitude as number,
        population: typeof r.population === 'number' ? r.population : 0,
      }));

    // 搜「上海」会带出云南/浙江的同名村庄（GeoNames 收录到村一级）：
    // 按人口过滤 + 降序排序，重名大城市永远排最前；
    // 全被滤掉时（比如搜到国外小城或无人口数据）退回原列表兜底
    const cities = all.filter((r) => r.population >= CITY_MIN_POPULATION);
    const picked = (cities.length > 0 ? cities : all)
      .sort((a, b) => b.population - a.population)
      .slice(0, 8);

    return picked.map(({ name, admin1, country, latitude, longitude }) => ({
      name,
      admin1,
      country,
      latitude,
      longitude,
    }));
  } catch {
    return [];
  }
}

/* ---------------- 幸运色 → 衣橱匹配（纯算法） ---------------- */

/** 简单字符串哈希 → [0, length) 的稳定下标（同一天内结果不变） */
function seededIndex(seed: string, length: number): number {
  let hash = 5381;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
  }
  return length > 0 ? hash % length : 0;
}

/** 偏厚面料（低温天优先）与偏薄面料（高温天优先） */
const THICK_FABRICS = ['毛呢', '针织'];
const THIN_FABRICS = ['雪纺', '缎面', '棉', '麻', '涤纶', '梭织'];

/**
 * 从衣橱里挑今天的幸运单品：先按幸运色筛，再按温度贴面料
 * （贴不出就退回纯颜色池），最后按「日期+用户」种子随机取一件
 * ——同一天翻看结果不变，不依赖穿搭记录。
 */
export function pickFortuneItem(
  luckyColor: string,
  tempC: number | null,
  wardrobe: Clothing[],
  seed: string
): Clothing | null {
  const byColor = wardrobe.filter((item) => item.attributes?.color === luckyColor);
  if (byColor.length === 0) return null;

  let pool = byColor;
  if (tempC !== null) {
    const target = tempC <= 12 ? THICK_FABRICS : tempC >= 24 ? THIN_FABRICS : null;
    if (target) {
      const fitted = byColor.filter(
        (item) => item.attributes?.fabric && target.includes(item.attributes.fabric)
      );
      if (fitted.length > 0) pool = fitted;
    }
  }

  return pool[seededIndex(seed, pool.length)] ?? null;
}

/* ---------------- 当日签：读取或生成（每天最多一次 AI） ---------------- */

/** 客户端本地日期（签按用户所在时区的“今天”计） */
function localDay(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 读档案（profile 为 null = 还没建档，触发首次对话） */
export async function loadFortuneProfile(userId: string): Promise<FortuneProfile | null> {
  const { data, error } = await supabase
    .from('fortune_profile')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return {
    birthday: String(data.birthday ?? ''),
    zodiac: String(data.zodiac ?? ''),
    cityName: String(data.city_name ?? ''),
    cityLat: Number(data.city_lat),
    cityLon: Number(data.city_lon),
  };
}

export async function saveFortuneProfile(userId: string, profile: FortuneProfile): Promise<void> {
  const { error } = await supabase.from('fortune_profile').upsert({
    user_id: userId,
    birthday: profile.birthday,
    zodiac: profile.zodiac,
    city_name: profile.cityName,
    city_lat: profile.cityLat,
    city_lon: profile.cityLon,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
}

/** 请 AI 抽签；失败返回 null（调用方回退算法签） */
async function requestFortune(params: {
  day: string;
  zodiac: string;
  city: string;
  weather: string | null;
}): Promise<{ color: string; copy: string } | null> {
  try {
    const invokePromise = supabase.functions.invoke<{ color?: string; copy?: string }>(
      'daily-fortune',
      { body: params }
    );
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => resolve(null), CLIENT_TIMEOUT_MS);
    });
    const response = await Promise.race([invokePromise, timeoutPromise]);
    if (!response) return null;

    const { data, error } = response;
    if (error || !data) {
      console.warn('签签 AI 未成功（已回退算法签）：', error?.message ?? '返回数据无效');
      return null;
    }
    if (
      !(colorChipOrder as readonly string[]).includes(data.color as string) ||
      typeof data.copy !== 'string' ||
      data.copy.trim() === ''
    ) {
      return null;
    }
    // includes 校验不会收窄 data.color 的类型，此处断言为已验证的白名单色名
    return { color: data.color as string, copy: data.copy.trim().slice(0, 80) };
  } catch (err) {
    console.warn('签签请求异常（已回退算法签）：', err);
    return null;
  }
}

/** 算法签兜底：颜色用种子抽，签文用模板句（AI 不可用时功能仍在） */
function algorithmicFortune(seed: string, weather: string | null): { color: string; copy: string } {
  const color = colorChipOrder[seededIndex(`color-${seed}`, colorChipOrder.length)] ?? '红';
  const weatherHint = weather ? '今天照着体感穿衣，舒服最重要。' : '翻开衣柜前先想好今天要去哪。';
  return { color, copy: `今天的好运藏在${color}色里，给它一个出场的机会。${weatherHint}` };
}

/** 拿到今天这张签（当天已生成则直接读库，不重复调 AI） */
export async function getTodayFortune(
  userId: string,
  profile: FortuneProfile,
  wardrobe: Clothing[]
): Promise<FortuneView> {
  const day = localDay();

  // 陪伴天数 = 已抽过的签数（含历史；今天这支随后计入）
  const { count } = await supabase
    .from('daily_fortune')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId);
  const daysTogether = (count ?? 0) + 1;

  const { data: existing } = await supabase
    .from('daily_fortune')
    .select('*')
    .eq('user_id', userId)
    .eq('day', day)
    .maybeSingle();

  if (existing) {
    return {
      day,
      zodiac: profile.zodiac,
      luckyColor: String(existing.lucky_color),
      copy: String(existing.copy),
      weather: existing.weather ? String(existing.weather) : null,
      item:
        existing.item_id
          ? wardrobe.find((item) => item.id === existing.item_id) ?? null
          : null,
      daysTogether: Math.max(daysTogether - 1, 1),
    };
  }

  // 今天还没抽：取天气 → AI 抽签（失败算法兜底）→ 匹配单品 → 落库
  const weather = await fetchWeather(profile.cityLat, profile.cityLon);
  const seed = `${userId}-${day}`;

  const fortune =
    (await requestFortune({
      day,
      zodiac: profile.zodiac,
      city: profile.cityName,
      weather: weather?.text ?? null,
    })) ?? algorithmicFortune(seed, weather?.text ?? null);

  const item = pickFortuneItem(fortune.color, weather?.tempC ?? null, wardrobe, seed);

  const row = {
    user_id: userId,
    day,
    lucky_color: fortune.color,
    copy: fortune.copy,
    weather: weather?.text ?? null,
    item_id: item?.id ?? null,
  };
  // 落库失败不打断展示（明天还有机会入档），只记日志
  const { error: insertError } = await supabase.from('daily_fortune').upsert(row);
  if (insertError) console.warn('今日签落库失败（不影响本次展示）：', insertError.message);

  return {
    day,
    zodiac: profile.zodiac,
    luckyColor: fortune.color,
    copy: fortune.copy,
    weather: weather?.text ?? null,
    item,
    daysTogether,
  };
}
