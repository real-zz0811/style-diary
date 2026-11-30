import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Images, Plus, Palette, Sparkles, Search, X } from 'lucide-react';
import { Modal } from '../components/Modal';
import { ImageUpload } from '../components/ImageUpload';
import { BatchImportModal } from '../components/BatchImportModal';
import { useClothingCloud, useOutfitsCloud } from '../hooks/useCloudData';
import { useLongPress } from '../hooks/useLongPress';
import { generateId } from '../lib/id';
import { classifyClothing } from '../lib/classifyClothing';
import {
  accessoryPositionLabels,
  categoryLabels,
  clothingCategoryOrder,
  getClothingLabel,
} from '../constants/categories';
import type { AccessoryPosition, Clothing, ClothingAttributes, ClothingCategory, Outfit } from '../types';

const accessoryPositionOrder: AccessoryPosition[] = ['upper', 'lower'];

const createEmptyForm = () => ({
  imageUrl: '',
  name: '',
  category: 'top' as ClothingCategory,
  accessoryPosition: 'upper' as AccessoryPosition,
  // AI 识别的扩展属性（主色/版型/面料/风格）：用户不可编辑，保存时随记录落库
  aiAttributes: null as ClothingAttributes | null,
});

export function WardrobePage() {
  const { items: clothing, isLoading, error, add, remove, update } = useClothingCloud();
  const { items: outfits } = useOutfitsCloud();
  const [isModalOpen, setIsModalOpen] = useState(false);
  // 批量导入弹窗（条件挂载：只在打开期间存在，平时不占请求）
  const [isBatchOpen, setIsBatchOpen] = useState(false);
  const [formData, setFormData] = useState(createEmptyForm);
  const [uploadError, setUploadError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  // AI 识别状态：classifying（识别中）→ done（已预选，可改）；识别失败静默回到 idle
  const [aiStatus, setAiStatus] = useState<'idle' | 'classifying' | 'done'>('idle');
  // 识别结果令牌：图片被换掉 / 弹窗被关掉后，过期结果不再回填表单
  const classifyTokenRef = useRef(0);
  // 老单品懒补齐的去重记录：每件每个会话只试一次，避免失败循环
  const attributesBackfillTriedRef = useRef<Set<string>>(new Set());

  // 搜索：名称 / 分类 / 佩戴位置命中即召回；同时借道召回含命中单品的搭配长图
  const [searchText, setSearchText] = useState('');
  // 搭配长图放大预览（与搭配工坊页同一交互：点击看大图，点击遮罩关闭）
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  // 长按 / 右键删除：先弹确认框，确认后再删记录并清理云端图片
  const [deleteTarget, setDeleteTarget] = useState<Clothing | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  /**
   * 图片上传完成后，异步发起 AI 识别（不阻塞用户继续填名称）。
   * 返回建议时只做「预选 + 预填」：用户随时可点别的分类覆盖，
   * 识别失败则静默回退纯手动——AI 是加速器，不是必经环节。
   */
  const handleImageChange = (url: string) => {
    setFormData((prev) => ({ ...prev, imageUrl: url, aiAttributes: null }));
    classifyTokenRef.current++; // 上一张图片的识别结果（若在途）就此作废

    if (!url) {
      setAiStatus('idle');
      return;
    }

    const token = classifyTokenRef.current;
    setAiStatus('classifying');
    void classifyClothing(url).then((suggestion) => {
      if (token !== classifyTokenRef.current) return; // 弹窗已关或图片已换，丢弃
      if (!suggestion) {
        setAiStatus('idle');
        return;
      }
      setAiStatus('done');
      setFormData((prev) => ({
        ...prev,
        category: suggestion.category,
        accessoryPosition: suggestion.accessoryPosition ?? prev.accessoryPosition,
        // 名称只在用户还没填时才预填，不覆盖已输入的内容
        name: prev.name.trim() === '' ? suggestion.name : prev.name,
        aiAttributes: suggestion.attributes ?? null,
      }));
    });
  };

  /**
   * 老单品懒补齐：扩展属性上线前的单品没有 attributes 字段。
   * 每件复用一次 AI 录入识别（同一次调用顺带产出属性），算出即写回云端。
   * 每件每个会话只试一次；失败静默，下次进页面还有机会。
   * 小并发（每批 3 件）：一件一次调用，避免瞬时打满每日限额。
   */
  useEffect(() => {
    if (isLoading) return;

    const pending = clothing.filter(
      (item) => !item.attributes && !attributesBackfillTriedRef.current.has(item.id)
    );
    if (pending.length === 0) return;

    // 先全部标记「已试」，避免 items 更新触发 effect 时重复入队
    for (const item of pending) {
      attributesBackfillTriedRef.current.add(item.id);
    }

    const queue = [...pending];
    const runBackfill = async () => {
      while (queue.length > 0) {
        const batch = queue.splice(0, 3);
        await Promise.all(
          batch.map((item) =>
            classifyClothing(item.imageUrl).then((suggestion) => {
              if (suggestion?.attributes) void update(item.id, { attributes: suggestion.attributes });
            })
          )
        );
      }
    };
    void runBackfill();
  }, [clothing, isLoading, update]);

  const resetForm = () => {
    classifyTokenRef.current++;
    setFormData(createEmptyForm());
    setUploadError('');
    setAiStatus('idle');
  };

  const handleSave = async () => {
    if (!formData.imageUrl || !formData.name.trim() || isSaving) return;

    const newItem: Clothing = {
      id: generateId(),
      name: formData.name.trim(),
      category: formData.category,
      imageUrl: formData.imageUrl,
      createdAt: new Date().toISOString(),
    };

    if (formData.category === 'accessory') {
      newItem.accessoryPosition = formData.accessoryPosition;
    }

    // AI 扩展属性（主色/版型/面料/风格）随录入落库；
    // 属性描述的是衣物本身，与用户最终选的分类并不冲突，直接保存
    if (formData.aiAttributes) {
      newItem.attributes = formData.aiAttributes;
    }

    setIsSaving(true);
    setUploadError('');
    try {
      // 先确认写入云端成功，再收起弹窗，避免"看着存上了其实没存上"
      await add(newItem);
      resetForm();
      setIsModalOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClose = () => {
    setIsModalOpen(false);
    resetForm();
  };

  const handleRequestDelete = (item: Clothing) => {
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

  /* ---------------- 搜索逻辑（数据全在内存，即时过滤） ---------------- */

  const query = searchText.trim().toLowerCase();

  // 单品命中：名称 / 分类中文名 / 佩戴位置中文名（「鞋」「配饰」都能搜到）
  const itemMatches = (item: Clothing): boolean => {
    if (!query) return false;
    if (item.name.toLowerCase().includes(query)) return true;
    if (categoryLabels[item.category].includes(query)) return true;
    if (item.category === 'accessory') {
      const position = item.accessoryPosition ?? 'upper';
      if (accessoryPositionLabels[position].includes(query)) return true;
    }
    return false;
  };

  const filteredClothing = query ? clothing.filter(itemMatches) : clothing;

  // 借道搜索：搭配自己没有文字字段，任一成员单品的名称/分类命中即召回该搭配长图
  const clothingById = useMemo(() => new Map(clothing.map((item) => [item.id, item])), [clothing]);
  const memberIds = (outfit: Outfit): string[] =>
    [outfit.topId, outfit.bottomId, outfit.shoeId, outfit.accessoryUpperId, outfit.accessoryLowerId].filter(
      (id): id is string => Boolean(id)
    );
  const relatedOutfits = query
    ? outfits.filter(
        (outfit) =>
          outfit.compositeImageUrl &&
          memberIds(outfit).some((id) => {
            const member = clothingById.get(id);
            return member ? itemMatches(member) : false;
          })
      )
    : [];

  const hasNoResults = query !== '' && filteredClothing.length === 0 && relatedOutfits.length === 0;

  /* ---------------- 渲染 ---------------- */

  return (
    <div className="min-h-full">
      <div className="px-6 py-5 flex items-center justify-between">
        <div>
          <h2 className="font-serif text-2xl text-[#2C2C2C]">我的衣橱</h2>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsBatchOpen(true)}
            title="批量导入"
            aria-label="批量导入"
            className="h-10 px-4 rounded-full bg-[#2C2C2C] flex items-center gap-1.5 hover:bg-[#2C2C2C]/90 transition-colors"
          >
            <Images className="w-4 h-4 text-white" strokeWidth={1.5} />
            <span className="text-sm text-white font-medium">批量</span>
          </button>
          <button
            onClick={() => setIsModalOpen(true)}
            aria-label="添加单品"
            title="添加单品"
            className="w-10 h-10 rounded-full bg-[#2C2C2C] flex items-center justify-center hover:bg-[#2C2C2C]/90 transition-colors"
          >
            <Plus className="w-5 h-5 text-white" strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex flex-col items-center justify-center px-8 py-20 gap-3">
          <Loader2 className="w-6 h-6 text-[#2C2C2C]/30 animate-spin" strokeWidth={1.5} />
          <p className="text-sm text-[#2C2C2C]/40">正在读取衣橱…</p>
        </div>
      ) : error ? (
        <div className="px-8 py-16 text-center">
          <p className="text-sm text-[#B4553F] leading-relaxed">{error}</p>
        </div>
      ) : clothing.length === 0 ? (
        <div className="flex flex-col items-center justify-center px-8 py-20">
          <div className="w-20 h-20 mb-8 rounded-full bg-[#F5F0E8] flex items-center justify-center">
            <Palette className="w-8 h-8 text-[#2C2C2C]/40" strokeWidth={1.5} />
          </div>
          <p className="text-[#2C2C2C]/50 text-center text-sm leading-relaxed max-w-xs">
            点击右上角添加你的第一件单品
          </p>
        </div>
      ) : (
        <>
          {/* 搜索框：输入即过滤（数据全在内存，无需防抖） */}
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
                placeholder="搜索单品名称、分类，如「西装」「鞋」"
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
          </div>

          {hasNoResults ? (
            <div className="px-8 py-16 text-center">
              <p className="text-sm text-[#2C2C2C]/50 leading-relaxed">
                没有找到「{searchText.trim()}」相关的单品或搭配
              </p>
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="mt-4 px-5 py-2.5 rounded-full border border-[#2C2C2C]/20 text-sm text-[#2C2C2C]/70 hover:border-[#2C2C2C]/40 transition-colors"
              >
                清空搜索
              </button>
            </div>
          ) : query === '' ? (
            <div className="px-4 pb-6 grid grid-cols-2 gap-3">
              {clothing.map((item) => (
                <ClothingCard key={item.id} item={item} onRequestDelete={handleRequestDelete} />
              ))}
            </div>
          ) : (
            <>
              {/* 搜索结果 · 单品 */}
              <div className="px-4 pb-6">
                <h3 className="text-sm font-medium text-[#2C2C2C] mb-3">
                  单品 · {filteredClothing.length}
                </h3>
                {filteredClothing.length > 0 ? (
                  <div className="grid grid-cols-2 gap-3">
                    {filteredClothing.map((item) => (
                      <ClothingCard
                        key={item.id}
                        item={item}
                        onRequestDelete={handleRequestDelete}
                      />
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-[#2C2C2C]/40 leading-relaxed">
                    没有匹配的单品，看看下面包含相关单品的搭配
                  </p>
                )}
              </div>

              {/* 搜索结果 · 相关搭配（借道成员单品命中） */}
              {relatedOutfits.length > 0 && (
                <div className="px-4 pb-6">
                  <h3 className="text-sm font-medium text-[#2C2C2C] mb-3">
                    相关搭配 · {relatedOutfits.length}
                  </h3>
                  <div className="grid grid-cols-3 gap-3">
                    {relatedOutfits.map((outfit) => (
                      <button
                        key={outfit.id}
                        type="button"
                        onClick={() => setLightboxImage(outfit.compositeImageUrl!)}
                        className="aspect-square rounded-xl overflow-hidden bg-[#F5F0E8] hover:ring-2 ring-[#2C2C2C]/30 transition-all"
                      >
                        <img
                          src={outfit.compositeImageUrl}
                          alt="搭配长图"
                          draggable={false}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* 搭配长图放大预览（与搭配工坊页同一交互） */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-6"
          onClick={() => setLightboxImage(null)}
        >
          <button
            className="absolute top-6 right-6 w-10 h-10 rounded-full bg-white/10 flex items-center justify-center"
            onClick={() => setLightboxImage(null)}
          >
            <X className="w-5 h-5 text-white" strokeWidth={1.5} />
          </button>
          <img
            src={lightboxImage}
            alt="搭配详情"
            className="max-w-full max-h-full rounded-lg shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      {isBatchOpen && (
        <BatchImportModal
          isOpen
          onClose={() => setIsBatchOpen(false)}
          onAdd={add}
        />
      )}

      <Modal isOpen={isModalOpen} onClose={handleClose} title="添加单品">
        <div className="space-y-5">
          <div>
            <label className="block text-sm font-medium text-[#2C2C2C] mb-2">
              图片
            </label>
            <ImageUpload
              value={formData.imageUrl}
              onChange={handleImageChange}
              onError={setUploadError}
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-[#2C2C2C] mb-2">
              名称
            </label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="如：廓形西装"
              className="w-full px-4 py-3 rounded-lg border border-[#2C2C2C]/10 bg-transparent text-[#2C2C2C] placeholder:text-[#2C2C2C]/30 focus:outline-none focus:border-[#2C2C2C]/30"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-sm font-medium text-[#2C2C2C]">分类</label>
              {aiStatus === 'classifying' && (
                <span className="flex items-center gap-1 text-xs text-[#2C2C2C]/40">
                  <Loader2 className="w-3 h-3 animate-spin" strokeWidth={2} />
                  AI 识别中…
                </span>
              )}
              {aiStatus === 'done' && (
                <span className="flex items-center gap-1 text-xs text-[#2C2C2C]/40">
                  <Sparkles className="w-3 h-3" strokeWidth={2} />
                  AI 已识别，点击可修改
                </span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {clothingCategoryOrder.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => setFormData((prev) => ({ ...prev, category }))}
                  className={`py-2.5 rounded-full border text-sm font-medium transition-all ${
                    formData.category === category
                      ? 'border-[#2C2C2C] bg-[#2C2C2C] text-white'
                      : 'border-[#2C2C2C]/20 text-[#2C2C2C]/60 hover:border-[#2C2C2C]/40'
                  }`}
                >
                  {categoryLabels[category]}
                </button>
              ))}
            </div>

            {formData.category === 'accessory' && (
              <div className="mt-4">
                <label className="block text-sm font-medium text-[#2C2C2C] mb-2">
                  佩戴位置
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {accessoryPositionOrder.map((position) => (
                    <button
                      key={position}
                      type="button"
                      onClick={() =>
                        setFormData((prev) => ({ ...prev, accessoryPosition: position }))
                      }
                      className={`py-2.5 rounded-full border text-sm font-medium transition-all ${
                        formData.accessoryPosition === position
                          ? 'border-[#2C2C2C] bg-[#2C2C2C] text-white'
                          : 'border-[#2C2C2C]/20 text-[#2C2C2C]/60 hover:border-[#2C2C2C]/40'
                      }`}
                    >
                      {accessoryPositionLabels[position]}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-[#2C2C2C]/40 leading-relaxed">
                  上身配饰会出现在搭配长图左侧，下身配饰出现在右侧
                </p>
              </div>
            )}
          </div>

          {uploadError && (
            <p className="px-4 py-3 rounded-lg bg-[#F5F0E8] text-sm text-[#B4553F] leading-relaxed">
              {uploadError}
            </p>
          )}

          <button
            onClick={() => void handleSave()}
            disabled={!formData.imageUrl || !formData.name.trim() || isSaving}
            className="w-full py-3.5 bg-[#2C2C2C] text-white rounded-full text-sm font-medium tracking-wide disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#2C2C2C]/90 transition-colors"
          >
            {isSaving ? '保存中…' : '保存'}
          </button>
        </div>
      </Modal>

      <Modal isOpen={deleteTarget !== null} onClose={handleCloseDelete} title="删除单品">
        <div className="space-y-5">
          <p className="text-sm text-[#2C2C2C]/70 leading-relaxed">
            确定删除「{deleteTarget?.name}」吗？云端图片会一起清理，此操作不可撤销。
          </p>
          <p className="text-xs text-[#2C2C2C]/40 leading-relaxed">
            用它合成过的搭配长图是独立文件，不受影响，历史搭配记录仍可正常查看。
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

function ClothingCard({
  item,
  onRequestDelete,
}: {
  item: Clothing;
  onRequestDelete: (item: Clothing) => void;
}) {
  // 手机长按图片、电脑右键图片，都会打开删除确认框
  const { longPressProps } = useLongPress({ onTrigger: () => onRequestDelete(item) });

  return (
    <div className="bg-[#F5F0E8] rounded-xl overflow-hidden">
      <div {...longPressProps} className="longpress-area aspect-[4/5] overflow-hidden">
        <img
          src={item.imageUrl}
          alt={item.name}
          draggable={false}
          className="w-full h-full object-cover"
        />
      </div>
      <div className="px-3 py-2.5">
        <p
          className="text-sm text-[#2C2C2C] font-medium leading-snug line-clamp-1"
          title={item.name}
        >
          {item.name}
        </p>
        <p className="mt-0.5 text-xs text-[#2C2C2C]/50">{getClothingLabel(item)}</p>
      </div>
    </div>
  );
}
