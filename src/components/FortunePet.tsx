import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { Modal } from './Modal';
import { useAuth } from '../contexts/AuthContext';
import { useClothingCloud } from '../hooks/useCloudData';
import { colorChipHex } from '../lib/palette';
import { getClothingLabel } from '../constants/categories';
import {
  getTodayFortune,
  loadFortuneProfile,
  saveFortuneProfile,
  searchCity,
  zodiacFromBirthday,
  type CityCandidate,
  type FortuneProfile,
  type FortuneView,
} from '../lib/fortune';

/* ------------------------------------------------------------------
 * 签签 · 悬浮猫头 + 每日穿搭签
 *
 * 猫头常驻右下角（底部导航上方），轻轻呼吸邀请点击；
 * 首次点击走对话式建档（城市 + 生日），之后每次点击出当天的签。
 * 当天已生成过则直接读库，不再调 AI。
 * ------------------------------------------------------------------ */

/** 签签的猫脸（头像 / 卡片 / 引导页共用同一个形象）——kawaii 贴纸风。
 *  轮廓一笔画成（左半定义、右半程序镜像生成，保证严格对称）：
 *  两颊最宽、额头收窄、短宽圆耳、平顺头顶、圆下巴。 */
function CatFace({ size = 44 }: { size?: number }) {
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} aria-hidden="true">
      <path
        d="M 18 14
           C 15 23 13 32 13 42
           C 10 55 11 72 20 86
           C 30 100 44 108 60 108
           C 76 108 90 100 100 86
           C 109 72 110 55 107 42
           C 107 32 105 23 102 14
           C 93 20 84 23 77 24
           C 71 22 66 21 60 21
           C 54 21 49 22 43 24
           C 36 23 27 20 18 14 Z"
        fill="#FFFDF2"
        stroke="#3A3226"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      {/* 大圆黑点眼（无高光无眼白，参考贴纸画法） */}
      <circle cx="43" cy="68" r="5.5" fill="#2A2520" />
      <circle cx="77" cy="68" r="5.5" fill="#2A2520" />
      {/* ω 形猫嘴 */}
      <path
        d="M 52.5 83 Q 56.5 87 60 83 Q 63.5 87 67.5 83"
        stroke="#3A3226"
        strokeWidth="2"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* 浅桃腮红 */}
      <ellipse cx="26" cy="77" rx="8.5" ry="5" fill="#F8D8A8" />
      <ellipse cx="94" cy="77" rx="8.5" ry="5" fill="#F8D8A8" />
      {/* 每侧三根扇形小胡须 */}
      <path
        d="M 15 60 L 4 55 M 14 67 L 2 67 M 15 74 L 4 79
           M 105 60 L 116 55 M 106 67 L 118 67 M 105 74 L 116 79"
        stroke="#3A3226"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** 月份与每月天数（二月按 29 算，生日不受闰年影响） */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const WEEKDAY_TEXT = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function formatDateLine(day: string, zodiac: string): string {
  const date = new Date(`${day}T00:00:00`);
  if (Number.isNaN(date.getTime())) return day;
  return `${date.getMonth() + 1}月${date.getDate()}日 · ${WEEKDAY_TEXT[date.getDay()]} · ${zodiac}`;
}

export function FortunePet({ onGoWorkshop }: { onGoWorkshop: () => void }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        aria-label="签签 · 今日穿搭签"
        title="签签 · 今日穿搭签"
        onClick={() => setOpen(true)}
        className={`fixed right-4 bottom-20 z-30 w-14 h-14 rounded-full bg-[#F5F0E8] shadow-md border border-[#2C2C2C]/5 flex items-center justify-center transition-transform hover:scale-105 ${
          open ? '' : 'breathe-pet'
        }`}
      >
        <CatFace size={46} />
      </button>

      {open && (
        <FortuneModal
          onClose={() => setOpen(false)}
          onGoWorkshop={() => {
            setOpen(false);
            onGoWorkshop();
          }}
        />
      )}
    </>
  );
}

type Phase = 'loading' | 'onboarding-city' | 'onboarding-birthday' | 'card' | 'error';

function FortuneModal({ onClose, onGoWorkshop }: { onClose: () => void; onGoWorkshop: () => void }) {
  const { user } = useAuth();
  // 衣橱只在弹窗打开时才加载（匹配幸运单品用，平时不占请求）
  const { items: clothing, isLoading: isClothingLoading } = useClothingCloud();

  const [phase, setPhase] = useState<Phase>('loading');
  const [view, setView] = useState<FortuneView | null>(null);
  const [error, setError] = useState('');

  // 建档表单：城市搜索 + 生日
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<CityCandidate[]>([]);
  const [isCitySearching, setIsCitySearching] = useState(false);
  const [selectedCity, setSelectedCity] = useState<CityCandidate | null>(null);
  const [birthMonth, setBirthMonth] = useState('');
  const [birthDay, setBirthDay] = useState('');

  // 衣橱还在加载时先挂起生成，加载完自动继续
  const pendingProfileRef = useRef<FortuneProfile | null>(null);

  const generate = useCallback(
    async (profile: FortuneProfile) => {
      if (!user) return;
      setPhase('loading');
      setError('');
      try {
        const fortune = await getTodayFortune(user.id, profile, clothing);
        setView(fortune);
        setPhase('card');
      } catch (err) {
        setPhase('error');
        setError(err instanceof Error ? err.message : '抽签失败，请稍后再试');
      }
    },
    [user, clothing]
  );

  const startFortune = useCallback(
    (profile: FortuneProfile) => {
      if (isClothingLoading) {
        pendingProfileRef.current = profile;
        setPhase('loading');
        return;
      }
      void generate(profile);
    },
    [isClothingLoading, generate]
  );

  // 衣橱加载完成后，继续挂起中的生成
  useEffect(() => {
    if (!isClothingLoading && pendingProfileRef.current) {
      const profile = pendingProfileRef.current;
      pendingProfileRef.current = null;
      void generate(profile);
    }
  }, [isClothingLoading, generate]);

  // 打开弹窗即启动：读档案 → 没建档走对话，建了直接出签
  useEffect(() => {
    if (!user) return;
    void (async () => {
      setPhase('loading');
      setError('');
      try {
        const profile = await loadFortuneProfile(user.id);
        if (!profile) {
          setPhase('onboarding-city');
          return;
        }
        startFortune(profile);
      } catch (err) {
        setPhase('error');
        setError(err instanceof Error ? err.message : '读取档案失败，请重试');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const handleCitySearch = async () => {
    const query = cityQuery.trim();
    if (!query || isCitySearching) return;
    setIsCitySearching(true);
    setCityResults([]);
    const results = await searchCity(query);
    setCityResults(results);
    setIsCitySearching(false);
  };

  const handleFinishOnboarding = async () => {
    if (!user || !selectedCity) return;
    const birthday = `${birthMonth.padStart(2, '0')}-${birthDay.padStart(2, '0')}`;
    const zodiac = zodiacFromBirthday(birthday);
    if (!zodiac) return;

    const profile: FortuneProfile = {
      birthday,
      zodiac,
      cityName: selectedCity.name,
      cityLat: selectedCity.latitude,
      cityLon: selectedCity.longitude,
    };

    try {
      await saveFortuneProfile(user.id, profile);
      startFortune(profile);
    } catch (err) {
      setPhase('error');
      setError(err instanceof Error ? err.message : '建档失败，请重试');
    }
  };

  const zodiacPreview =
    birthMonth && birthDay
      ? zodiacFromBirthday(`${birthMonth.padStart(2, '0')}-${birthDay.padStart(2, '0')}`)
      : null;

  const title =
    phase === 'onboarding-city' || phase === 'onboarding-birthday' ? '初见签签' : '今日穿搭签';

  return (
    <Modal isOpen onClose={onClose} title={title}>
      {phase === 'loading' && (
        <div className="flex flex-col items-center justify-center py-12 gap-3">
          <Loader2 className="w-6 h-6 text-[#2C2C2C]/30 animate-spin" strokeWidth={1.5} />
          <p className="text-sm text-[#2C2C2C]/40">签签正在摇签筒…</p>
        </div>
      )}

      {phase === 'error' && (
        <div className="py-8 text-center">
          <p className="text-sm text-[#B4553F] leading-relaxed">{error}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-4 px-5 py-2.5 rounded-full border border-[#2C2C2C]/20 text-sm text-[#2C2C2C]/70 hover:border-[#2C2C2C]/40 transition-colors"
          >
            重试
          </button>
        </div>
      )}

      {phase === 'onboarding-city' && (
        <div>
          <div className="flex flex-col items-center gap-3 mb-6">
            <div className="w-16 h-16 rounded-full bg-[#F5F0E8] flex items-center justify-center">
              <CatFace size={52} />
            </div>
            <p className="text-sm text-[#2C2C2C]/70 leading-relaxed text-center">
              我是签签，你的穿搭灵感小猫咪～
              <br />
              主人，你的家在哪？签签好知道每天天气。
            </p>
          </div>

          <div className="relative">
            <Search
              className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2C2C2C]/35"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={cityQuery}
              onChange={(e) => setCityQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCitySearch();
              }}
              placeholder="输入城市名，如「杭州」"
              className="w-full pl-10 pr-24 py-2.5 rounded-full border border-[#2C2C2C]/10 bg-transparent text-sm text-[#2C2C2C] placeholder:text-[#2C2C2C]/30 focus:outline-none focus:border-[#2C2C2C]/30"
            />
            <button
              type="button"
              onClick={() => void handleCitySearch()}
              disabled={!cityQuery.trim() || isCitySearching}
              className="absolute right-2 top-1/2 -translate-y-1/2 px-4 py-1.5 rounded-full bg-[#2C2C2C] text-white text-xs disabled:opacity-40"
            >
              {isCitySearching ? '搜索中…' : '搜索'}
            </button>
          </div>

          {cityResults.length > 0 && (
            <div className="mt-4 rounded-xl border border-[#2C2C2C]/5 divide-y divide-[#2C2C2C]/5 max-h-56 overflow-y-auto">
              {cityResults.map((city) => (
                <button
                  key={`${city.name}-${city.latitude}-${city.longitude}`}
                  type="button"
                  onClick={() => {
                    setSelectedCity(city);
                    setPhase('onboarding-birthday');
                  }}
                  className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#F5F0E8] transition-colors"
                >
                  <span className="text-sm text-[#2C2C2C]">{city.name}</span>
                  <span className="text-xs text-[#2C2C2C]/40">
                    {city.country && city.country !== '中国'
                      ? `${city.admin1} · ${city.country}`
                      : city.admin1}
                  </span>
                </button>
              ))}
            </div>
          )}

          {cityResults.length === 0 && !isCitySearching && cityQuery.trim() !== '' && (
            <p className="mt-3 text-center text-xs text-[#2C2C2C]/40">
              没找到这个城市，换个名字试试
            </p>
          )}
        </div>
      )}

      {phase === 'onboarding-birthday' && (
        <div>
          <div className="flex flex-col items-center gap-3 mb-6">
            <div className="w-16 h-16 rounded-full bg-[#F5F0E8] flex items-center justify-center">
              <CatFace size={52} />
            </div>
            <p className="text-sm text-[#2C2C2C]/70 leading-relaxed text-center">
              {selectedCity?.name}，记住了～
              <br />
              主人，你的生日是什么时候？签签想知道你的星座。
            </p>
          </div>

          <div className="flex gap-3">
            <select
              value={birthMonth}
              onChange={(e) => {
                setBirthMonth(e.target.value);
                setBirthDay('');
              }}
              className="flex-1 px-4 py-3 rounded-lg border border-[#2C2C2C]/10 bg-white text-sm text-[#2C2C2C] focus:outline-none focus:border-[#2C2C2C]/30"
            >
              <option value="">月份</option>
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>
                  {i + 1} 月
                </option>
              ))}
            </select>
            <select
              value={birthDay}
              onChange={(e) => setBirthDay(e.target.value)}
              disabled={!birthMonth}
              className="flex-1 px-4 py-3 rounded-lg border border-[#2C2C2C]/10 bg-white text-sm text-[#2C2C2C] disabled:opacity-40 focus:outline-none focus:border-[#2C2C2C]/30"
            >
              <option value="">日期</option>
              {birthMonth &&
                Array.from(
                  { length: MONTH_DAYS[Number(birthMonth) - 1] },
                  (_, i) => i + 1
                ).map((d) => (
                  <option key={d} value={String(d)}>
                    {d} 日
                  </option>
                ))}
            </select>
          </div>

          {zodiacPreview && (
            <p className="mt-3 text-center text-xs text-[#2C2C2C]/50">
              你是{zodiacPreview}～
            </p>
          )}

          <button
            type="button"
            onClick={() => void handleFinishOnboarding()}
            disabled={!zodiacPreview}
            className="w-full mt-6 py-3.5 bg-[#2C2C2C] text-white rounded-full text-sm font-medium tracking-wide disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#2C2C2C]/90 transition-colors"
          >
            抽第一支签
          </button>
        </div>
      )}

      {phase === 'card' && view && (
        <div className="bg-[#F5F0E8] rounded-2xl p-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-full bg-white flex items-center justify-center shrink-0">
              <CatFace size={36} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-[#2C2C2C]">今日穿搭签</p>
              <p className="text-xs text-[#2C2C2C]/45 truncate">
                {formatDateLine(view.day, view.zodiac)}
              </p>
            </div>
            {view.weather && (
              <span className="px-3 py-1.5 rounded-full bg-white border border-[#2C2C2C]/5 text-xs text-[#2C2C2C]/70 whitespace-nowrap">
                {view.weather}
              </span>
            )}
          </div>

          <div className="mt-4 flex items-center gap-2">
            <span className="text-xs text-[#2C2C2C]/50">幸运色</span>
            <span
              className="w-4 h-4 rounded-full border border-[#2C2C2C]/10"
              style={{
                background: (colorChipHex as Record<string, string>)[view.luckyColor] ?? '#CCC',
              }}
            />
            <span className="text-sm text-[#2C2C2C]">{view.luckyColor}</span>
          </div>

          <p className="mt-3 text-sm text-[#2C2C2C]/85 leading-relaxed">{view.copy}</p>

          {view.item ? (
            <div className="mt-4 bg-white rounded-xl p-3 flex items-center gap-3">
              <div className="w-14 h-14 rounded-lg overflow-hidden bg-[#F5F0E8] shrink-0">
                <img
                  src={view.item.imageUrl}
                  alt={view.item.name}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-[#2C2C2C] truncate">{view.item.name}</p>
                <p className="text-xs text-[#2C2C2C]/50">{getClothingLabel(view.item)}</p>
              </div>
            </div>
          ) : (
            <div className="mt-4 bg-white rounded-xl p-4">
              <p className="text-sm text-[#2C2C2C]/70 leading-relaxed">
                今天的幸运色是{view.luckyColor}——衣橱里还没有它，逛街时可以留意一眼。
              </p>
            </div>
          )}

          {view.item && (
            <button
              type="button"
              onClick={onGoWorkshop}
              className="w-full mt-3 py-3 bg-[#2C2C2C] text-white rounded-full text-sm font-medium tracking-wide hover:bg-[#2C2C2C]/90 transition-colors"
            >
              去搭配工坊试试它
            </button>
          )}

          <p className="mt-4 text-center text-[10px] text-[#2C2C2C]/35">
            签签陪你 {view.daysTogether} 天 · 仅为娱乐，请理性看待
          </p>
        </div>
      )}
    </Modal>
  );
}
