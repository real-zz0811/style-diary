import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Sparkles, Search, X } from 'lucide-react';
import { Modal } from '../components/Modal';
import { ImageUpload } from '../components/ImageUpload';
import { useInspirationsCloud } from '../hooks/useCloudData';
import { useLongPress } from '../hooks/useLongPress';
import { generateId } from '../lib/id';
import { colorChipHex, colorChipOrder, getOutfitAnalysis, getPaletteWithAnalysis } from '../lib/palette';
import type { Inspiration, PaletteColor } from '../types';

export function InspirationWallPage() {
  const {
    items: inspirations,
    isLoading,
    error: loadError,
    add,
    remove,
    update,
  } = useInspirationsCloud();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formData, setFormData] = useState({
    imageUrl: '',
    note: '',
  });
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // 搜索：文字（备注 + 色名）与色点快捷筛选共同起效
  const [searchText, setSearchText] = useState('');
  const [activeColor, setActiveColor] = useState<string | null>(null);

  // 老数据懒补齐的去重记录：每张图每个会话只试一次，避免失败循环
  const backfillTriedRef = useRef<Set<string>>(new Set());
  // 翻转触发的点评懒补齐：同样每张每会话只试一次（与色板补齐分开计）
  const analysisTriedRef = useRef<Set<string>>(new Set());

  // 长按 / 右键删除：先弹确认框，确认后再删记录并清理云端图片
  const [deleteTarget, setDeleteTarget] = useState<Inspiration | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  /**
   * 老数据懒补齐：色板功能上线前的灵感图没有 palette 字段。
   * 每张走混合取色（AI 判断穿搭主色名 → 像素佐证算出真实色值，
   * AI 不可用时自动回退纯算法），算出即写回云端，下次就是静态数据。
   * 每张图每个会话只试一次；失败静默，下次进页面还有机会。
   * 小并发（每批 3 张）：一张图一次 AI 调用，避免瞬时打满每日限额。
   */
  useEffect(() => {
    if (isLoading) return;

    const pending = inspirations.filter(
      (item) => !item.palette && !backfillTriedRef.current.has(item.id)
    );
    if (pending.length === 0) return;

    // 先全部标记「已试」，避免 items 更新触发 effect 时重复入队
    for (const item of pending) {
      backfillTriedRef.current.add(item.id);
    }

    const queue = [...pending];
    const runBackfill = async () => {
      while (queue.length > 0) {
        const batch = queue.splice(0, 3);
        await Promise.all(
          batch.map((item) =>
            // 同一次调用双份产出：补色板时顺带把点评也补上（都是老数据缺的）
            getPaletteWithAnalysis(item.imageUrl).then(({ palette, analysis }) => {
              if (palette || analysis) {
                void update(item.id, {
                  ...(palette ? { palette } : {}),
                  ...(analysis ? { analysis } : {}),
                });
              }
            })
          )
        );
      }
    };
    void runBackfill();
  }, [inspirations, isLoading, update]);

  /**
   * 灵感卡翻到背面且缺点评时触发：一次 AI 调用只补 analysis
   * （色板已有则不动——缺哪个补哪个）。每张每会话只试一次；
   * 返回是否拿到了点评，失败时卡片显示兜底文案（降级有可见信号）。
   */
  const handleRequestAnalysis = useCallback(
    async (item: Inspiration): Promise<boolean> => {
      if (analysisTriedRef.current.has(item.id)) return Boolean(item.analysis);
      analysisTriedRef.current.add(item.id);

      const analysis = await getOutfitAnalysis(item.imageUrl);
      if (analysis) {
        void update(item.id, { analysis });
        return true;
      }
      return false;
    },
    [update]
  );

  const handleSave = async () => {
    if (!formData.imageUrl || isSaving) return;

    setIsSaving(true);
    setSaveError('');
    try {
      // 保存前提取主色调 + AI 点评（一次调用双份产出）。
      // 色板提取失败静默入库（不带色板）—— 列表渲染后懒补齐还有机会补上；
      // 点评失败同样静默（界面显示时走兜底文案，降级有可见信号）。
      const { palette, analysis } = await getPaletteWithAnalysis(formData.imageUrl);

      const newItem: Inspiration = {
        id: generateId(),
        imageUrl: formData.imageUrl,
        note: formData.note.trim(),
        createdAt: new Date().toISOString(),
        ...(palette ? { palette } : {}),
        ...(analysis ? { analysis } : {}),
      };

      // 先确认写入云端成功，再收起弹窗
      await add(newItem);
      setFormData({ imageUrl: '', note: '' });
      setIsModalOpen(false);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClose = () => {
    setIsModalOpen(false);
    setFormData({ imageUrl: '', note: '' });
    setSaveError('');
  };

  const handleRequestDelete = (item: Inspiration) => {
    setDeleteError('');
    setDeleteTarget(item);
  };

  const handleCloseDelete = () => {
    if (isDeleting) return;
    setDeleteTarget(null);
    setDeleteError('');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || isDeleting) return;

    setIsDeleting(true);
    setDeleteError('');
    try {
      // 先确认云端删除成功，再收起确认框
      await remove(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除失败，请重试');
    } finally {
      setIsDeleting(false);
    }
  };

  const clearFilters = () => {
    setSearchText('');
    setActiveColor(null);
  };

  // 搜索匹配：命中备注文字，或命中任一色段的名字（「粉」↔「粉色」双向包含）
  const query = searchText.trim().toLowerCase();
  const matchesText = (item: Inspiration): boolean => {
    if (!query) return true;
    if (item.note.toLowerCase().includes(query)) return true;
    return (item.palette ?? []).some(
      (color) => color.name.includes(query) || query.includes(color.name)
    );
  };
  const matchesChip = (item: Inspiration): boolean =>
    !activeColor || (item.palette ?? []).some((color) => color.name === activeColor);

  const filtered = inspirations.filter((item) => matchesText(item) && matchesChip(item));
  const hasFilter = query !== '' || activeColor !== null;

  // Split into two columns for masonry layout
  const leftColumn: Inspiration[] = [];
  const rightColumn: Inspiration[] = [];
  filtered.forEach((item, index) => {
    if (index % 2 === 0) leftColumn.push(item);
    else rightColumn.push(item);
  });

  return (
    <div className="min-h-full">
      <div className="px-6 py-5 flex items-center justify-between">
        <div>
          <h2 className="font-serif text-2xl text-[#2C2C2C]">灵感墙</h2>
          <p className="mt-1 text-xs text-[#2C2C2C]/35">记录你感兴趣的穿搭</p>
          {inspirations.length > 0 && (
            <p className="mt-0.5 text-xs text-[#2C2C2C]/35">
              点击卡片翻面看 AI 点评，长按图片（电脑上可右键）可删除
            </p>
          )}
        </div>
        <button
          onClick={() => setIsModalOpen(true)}
          className="w-10 h-10 rounded-full bg-[#2C2C2C] flex items-center justify-center hover:bg-[#2C2C2C]/90 transition-colors"
        >
          <Plus className="w-5 h-5 text-white" strokeWidth={1.5} />
        </button>
      </div>

      {isLoading ? (
        <div className="flex flex-col items-center justify-center px-8 py-20 gap-3">
          <Loader2 className="w-6 h-6 text-[#2C2C2C]/30 animate-spin" strokeWidth={1.5} />
          <p className="text-sm text-[#2C2C2C]/40">正在读取灵感墙…</p>
        </div>
      ) : loadError ? (
        <div className="px-8 py-16 text-center">
          <p className="text-sm text-[#B4553F] leading-relaxed">{loadError}</p>
        </div>
      ) : inspirations.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-8 py-20">
          <div className="w-20 h-20 mb-8 rounded-full bg-[#F5F0E8] flex items-center justify-center">
            <Sparkles className="w-8 h-8 text-[#2C2C2C]/40" strokeWidth={1.5} />
          </div>
          <p className="text-[#2C2C2C]/50 text-center text-sm leading-relaxed max-w-xs">
            点击右上角收藏你的第一份灵感
          </p>
        </div>
      ) : (
        <>
          {/* 搜索框 + 色点快捷筛选：不打字也能按颜色筛，手机友好 */}
          <div className="px-4 mb-4">
            <div className="relative">
              <Search
                className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#2C2C2C]/35"
                strokeWidth={1.5}
              />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="搜索备注或颜色，如「粉」「驼」"
                className="w-full pl-10 pr-10 py-2.5 rounded-full border border-[#2C2C2C]/10 bg-transparent text-sm text-[#2C2C2C] placeholder:text-[#2C2C2C]/30 focus:outline-none focus:border-[#2C2C2C]/30"
              />
              {searchText && (
                <button
                  type="button"
                  onClick={() => setSearchText('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full flex items-center justify-center hover:bg-[#F5F0E8]"
                >
                  <X className="w-3.5 h-3.5 text-[#2C2C2C]/50" strokeWidth={2} />
                </button>
              )}
            </div>

            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setActiveColor(null)}
                className={`px-3.5 py-1.5 rounded-full border text-xs whitespace-nowrap transition-all ${
                  activeColor === null
                    ? 'border-[#2C2C2C] bg-[#2C2C2C] text-white'
                    : 'border-[#2C2C2C]/15 text-[#2C2C2C]/60 hover:border-[#2C2C2C]/40'
                }`}
              >
                全部
              </button>
              {colorChipOrder.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => setActiveColor((prev) => (prev === name ? null : name))}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs whitespace-nowrap transition-all ${
                    activeColor === name
                      ? 'border-[#2C2C2C] bg-[#2C2C2C] text-white'
                      : 'border-[#2C2C2C]/15 text-[#2C2C2C]/60 hover:border-[#2C2C2C]/40'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full"
                    style={{ background: colorChipHex[name] }}
                  />
                  {name}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="px-8 py-16 text-center">
              <p className="text-sm text-[#2C2C2C]/50 leading-relaxed">
                没有找到相关的灵感，换个关键词或颜色试试
              </p>
              {hasFilter && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="mt-4 px-5 py-2.5 rounded-full border border-[#2C2C2C]/20 text-sm text-[#2C2C2C]/70 hover:border-[#2C2C2C]/40 transition-colors"
                >
                  清除筛选
                </button>
              )}
            </div>
          ) : (
            <div className="px-4 pb-6 flex gap-3">
              {/* Left Column */}
              <div className="flex-1 flex flex-col gap-3">
                {leftColumn.map((item, idx) => (
                  <InspirationCard
                    key={item.id}
                    item={item}
                    index={idx * 2}
                    query={query}
                    activeColor={activeColor}
                    onRequestDelete={handleRequestDelete}
                    onRequestAnalysis={handleRequestAnalysis}
                  />
                ))}
              </div>
              {/* Right Column */}
              <div className="flex-1 flex flex-col gap-3">
                {rightColumn.map((item, idx) => (
                  <InspirationCard
                    key={item.id}
                    item={item}
                    index={idx * 2 + 1}
                    query={query}
                    activeColor={activeColor}
                    onRequestDelete={handleRequestDelete}
                    onRequestAnalysis={handleRequestAnalysis}
                  />
                ))}
              </div>
            </div>
          )}
        </>
      )}

      <Modal isOpen={isModalOpen} onClose={handleClose} title="添加灵感">
        <div className="space-y-5">
          <div>
            <label className="block text-sm font-medium text-[#2C2C2C] mb-2">
              图片
            </label>
            <ImageUpload
              value={formData.imageUrl}
              onChange={(url) => setFormData((prev) => ({ ...prev, imageUrl: url }))}
              onError={setSaveError}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-[#2C2C2C] mb-2">
              备注
            </label>
            <textarea
              value={formData.note}
              onChange={(e) => setFormData((prev) => ({ ...prev, note: e.target.value }))}
              placeholder="记录灵感来源，如《繁花》唐嫣的垫肩西装"
              rows={3}
              className="w-full px-4 py-3 rounded-lg border border-[#2C2C2C]/10 bg-transparent text-[#2C2C2C] placeholder:text-[#2C2C2C]/30 focus:outline-none focus:border-[#2C2C2C]/30 resize-none"
            />
          </div>

          {saveError && (
            <p className="px-4 py-3 rounded-lg bg-[#F5F0E8] text-sm text-[#B4553F] leading-relaxed">
              {saveError}
            </p>
          )}

          <button
            onClick={() => void handleSave()}
            disabled={!formData.imageUrl || isSaving}
            className="w-full py-3.5 bg-[#2C2C2C] text-white rounded-full text-sm font-medium tracking-wide disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#2C2C2C]/90 transition-colors"
          >
            {isSaving ? '保存中…' : '保存'}
          </button>
        </div>
      </Modal>

      <Modal isOpen={deleteTarget !== null} onClose={handleCloseDelete} title="删除灵感">
        <div className="space-y-5">
          <p className="text-sm text-[#2C2C2C]/70 leading-relaxed">
            确定删除这张灵感图吗？云端图片会一起清理，此操作不可撤销。
          </p>

          {deleteError && (
            <p className="px-4 py-3 rounded-lg bg-[#F5F0E8] text-sm text-[#B4553F] leading-relaxed">
              {deleteError}
            </p>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleCloseDelete}
              disabled={isDeleting}
              className="flex-1 py-3.5 rounded-full border border-[#2C2C2C]/20 text-sm font-medium text-[#2C2C2C]/70 hover:border-[#2C2C2C]/40 disabled:opacity-40 transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleConfirmDelete()}
              disabled={isDeleting}
              className="flex-1 py-3.5 rounded-full bg-[#B4553F] text-white text-sm font-medium tracking-wide disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#B4553F]/90 transition-colors"
            >
              {isDeleting ? '删除中…' : '删除'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function InspirationCard({
  item,
  index,
  query,
  activeColor,
  onRequestDelete,
  onRequestAnalysis,
}: {
  item: Inspiration;
  index: number;
  /** 当前搜索词（小写），用于高亮命中的色段 */
  query: string;
  /** 当前选中的色点筛选，用于高亮该颜色的色段 */
  activeColor: string | null;
  onRequestDelete: (item: Inspiration) => void;
  /** 翻到背面且缺点评时由卡片调用；返回是否拿到了点评 */
  onRequestAnalysis: (item: Inspiration) => Promise<boolean>;
}) {
  // 点击翻面：正面看图，背面看 AI 点评；再点一下翻回
  const [flipped, setFlipped] = useState(false);
  // 「照着搭一套」点击后的占位提示（搭配生成本身下一轮上线）
  const [showComingSoon, setShowComingSoon] = useState(false);
  // 点评懒补齐状态：idle → loading →（失败）failed，本次会话不再重试
  const [analysisState, setAnalysisState] = useState<'idle' | 'loading' | 'failed'>('idle');

  // Alternate between different aspect ratios for masonry effect
  const aspectRatios = ['3/4', '4/5', '1/1', '4/3'];
  const aspectRatio = aspectRatios[index % aspectRatios.length];

  // 手机长按图片、电脑右键图片，都会打开删除确认框
  const { longPressProps, shouldSuppressClick } = useLongPress({
    onTrigger: () => onRequestDelete(item),
  });

  // 翻到背面且还没有点评：发起一次懒补齐（AI 出文案，不动已有色板）
  useEffect(() => {
    if (!flipped || item.analysis || analysisState !== 'idle') return;
    setAnalysisState('loading');
    void onRequestAnalysis(item).then((ok) => {
      // 成功时 update 会带来新的 item.analysis；失败保持 failed 显示兜底
      if (!ok) setAnalysisState('failed');
    });
  }, [flipped, item, analysisState, onRequestAnalysis]);

  // 色段命中 = 搜索词包含该色名（或反之），或正按该色名做色点筛选
  const isSegmentHit = (color: PaletteColor): boolean => {
    if (activeColor) return color.name === activeColor;
    if (!query) return false;
    return color.name.includes(query) || query.includes(color.name);
  };

  // 兜底点评：AI 没给时用色板拼一句速览（确定性算法兜底，降级有可见信号）
  const fallbackAnalysis = (() => {
    const names = (item.palette ?? []).map((color) => color.name);
    if (names.length === 0) return null;
    if (names.length === 1) return `这套穿搭的主色是${names[0]}。`;
    const main = names.slice(0, 2).join('与');
    const accents = names.slice(2).join('、');
    return `这套穿搭的主色是${main}${accents ? `，${accents}作点缀` : ''}。`;
  })();

  const handleSceneClick = () => {
    // 长按删除抬手后浏览器补发的 click，吞掉，避免顺手翻面
    if (shouldSuppressClick()) return;
    const next = !flipped;
    setFlipped(next);
    if (!next) setShowComingSoon(false);
  };

  return (
    <div
      className="flip-scene bg-[#F5F0E8] rounded-xl overflow-hidden cursor-pointer"
      onClick={handleSceneClick}
    >
      <div className={`flip-inner ${flipped ? 'flipped' : ''}`}>
        {/* 正面：原图 + 主色条 + 备注（占正常文档流，决定卡片高度） */}
        <div className="flip-face">
          <div
            {...longPressProps}
            className="longpress-area overflow-hidden"
            style={{ aspectRatio }}
          >
            <img
              src={item.imageUrl}
              alt={item.note || '灵感'}
              draggable={false}
              className="w-full h-full object-cover"
            />
          </div>

          {/* 主色条：宽度按占比分段（色卡即配色档案），搜索/筛选命中时该段描边高亮 */}
          {item.palette && item.palette.length > 0 && (
            <div className="flex h-2.5" aria-label="主色调">
              {item.palette.map((color, i) => (
                <div
                  key={i}
                  style={{ width: `${Math.round(color.ratio * 100)}%`, background: color.hex }}
                  className={isSegmentHit(color) ? 'ring-2 ring-inset ring-[#2C2C2C]/60' : undefined}
                  title={color.name}
                />
              ))}
            </div>
          )}

          {item.note && (
            <div className="px-3 py-2.5">
              <p className="text-sm text-[#2C2C2C] leading-relaxed line-clamp-2">
                {item.note}
              </p>
            </div>
          )}
        </div>

        {/* 背面：AI 点评 + 主色点 + 呼吸提示（点击提示不翻面，点其余区域翻回正面） */}
        <div className="flip-face flip-face-back bg-[#FAF7F0] flex flex-col">
          <div className="flex-1 min-h-0 flex items-center justify-center px-5 py-4">
            <div className="max-h-full overflow-y-auto">
              {item.analysis ? (
                <p className="text-[13px] text-[#2C2C2C]/85 leading-relaxed text-center">
                  {item.analysis}
                </p>
              ) : analysisState === 'loading' ? (
                <div className="flex flex-col items-center gap-2">
                  <Loader2 className="w-4 h-4 text-[#2C2C2C]/30 animate-spin" strokeWidth={1.5} />
                  <p className="text-xs text-[#2C2C2C]/40">AI 点评生成中…</p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-center">
                  <p className="text-[13px] text-[#2C2C2C]/60 leading-relaxed">
                    {fallbackAnalysis ?? 'AI 点评暂不可用'}
                  </p>
                  {fallbackAnalysis && (
                    <p className="text-[10px] text-[#2C2C2C]/35">AI 点评暂不可用 · 以上为色板速览</p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* 主色点：与正面色条同源，翻面也能对上颜色 */}
          {item.palette && item.palette.length > 0 && (
            <div className="flex justify-center gap-1.5 px-4 mb-2">
              {item.palette.map((color, i) => (
                <span
                  key={i}
                  className="w-3 h-3 rounded-full"
                  style={{ background: color.hex }}
                  title={color.name}
                />
              ))}
            </div>
          )}

          {/* 呼吸提示：轻微缩放起伏；点击后暂以占位文案示意（生成功能下一轮上线） */}
          <div className="pb-3.5 flex justify-center">
            {showComingSoon ? (
              <p className="text-xs text-[#2C2C2C]/40">搭配生成 · 下一轮上线</p>
            ) : (
              <button
                type="button"
                className="breathe-hint text-xs text-[#2C2C2C]/70 tracking-widest py-1"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowComingSoon(true);
                }}
              >
                照着搭一套
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
