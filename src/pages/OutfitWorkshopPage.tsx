import { useState } from 'react';
import { Shirt, Eye, Download, X, Loader2 } from 'lucide-react';
import { Modal } from '../components/Modal';
import { useClothingCloud, useOutfitsCloud } from '../hooks/useCloudData';
import { useLongPress } from '../hooks/useLongPress';
import { generateId } from '../lib/id';
import { uploadDataUrl } from '../lib/imageStorage';
import { composeOutfitDataUrl } from '../lib/composeOutfit';
import { useAuth } from '../contexts/AuthContext';
import {
  categoryLabels,
  clothingCategoryOrder,
  getClothingLabel,
  getSlotsForClothing,
  mainSlotKeys,
  outfitSlotLabels,
  outfitSlotOrder,
} from '../constants/categories';
import type { ClothingCategory } from '../types';
import type { OutfitSlotKey } from '../constants/categories';
import type { Clothing, Outfit } from '../types';

export function OutfitWorkshopPage() {
  const { user } = useAuth();
  const {
    items: clothing,
    isLoading: isClothingLoading,
    error: clothingError,
  } = useClothingCloud();
  const { items: outfits, add: addOutfit, remove: removeOutfit } = useOutfitsCloud();
  const [slots, setSlots] = useState<Record<OutfitSlotKey, Clothing | null>>({
    top: null,
    bottom: null,
    shoe: null,
    accessoryUpper: null,
    accessoryLower: null,
  });
  const [selectedItem, setSelectedItem] = useState<Clothing | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // 长按 / 右键历史搭配缩略图即可删除（只删长图，成分布料照片属于单品记录）
  const [deleteTarget, setDeleteTarget] = useState<Outfit | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const filledSlotCount = outfitSlotOrder.filter((key) => slots[key]).length;
  const hasMainItem = mainSlotKeys.some((key) => slots[key]);
  // 至少选择两件单品，且其中包含一件主体单品（上装 / 下装 / 鞋子）即可合成
  const canSave = filledSlotCount >= 2 && hasMainItem;
  const missingSlotCount = Math.max(0, 2 - filledSlotCount);

  const handleItemSelect = (item: Clothing) => {
    setSelectedItem(item);
  };

  const handleAssignSlot = (key: OutfitSlotKey) => {
    if (selectedItem) {
      setSlots((prev) => ({ ...prev, [key]: selectedItem }));
      setSelectedItem(null);
    }
  };

  const handleClearSlot = (key: OutfitSlotKey, e: React.MouseEvent) => {
    e.stopPropagation();
    setSlots((prev) => ({ ...prev, [key]: null }));
  };

  const handleRequestDelete = (outfit: Outfit) => {
    setDeleteError('');
    setDeleteTarget(outfit);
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
      // 只删这条搭配记录与它的合成长图，成分布料照片属于单品记录，不受影响
      await removeOutfit(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除失败，请重试');
    } finally {
      setIsDeleting(false);
    }
  };

  const renderSlot = (key: OutfitSlotKey, isAccessory = false) => (
    <div className="flex-1">
      <div
        className={`${isAccessory ? 'aspect-square' : 'aspect-[4/5]'} rounded-xl overflow-hidden relative ${
          slots[key] ? 'bg-white' : 'bg-white/50 border-2 border-dashed border-[#2C2C2C]/10'
        }`}
      >
        {slots[key] ? (
          <>
            <img
              src={slots[key]!.imageUrl}
              alt={outfitSlotLabels[key]}
              className="w-full h-full object-cover"
            />
            <button
              onClick={(e) => handleClearSlot(key, e)}
              className="absolute top-2 right-2 w-6 h-6 rounded-full bg-black/50 flex items-center justify-center"
            >
              <X className="w-3.5 h-3.5 text-white" strokeWidth={2} />
            </button>
          </>
        ) : (
          <div className="w-full h-full flex items-center justify-center px-1">
            <span className="text-xs text-[#2C2C2C]/30 text-center leading-tight">
              {outfitSlotLabels[key]}
            </span>
          </div>
        )}
      </div>
      <p className="text-center text-xs text-[#2C2C2C]/50 mt-2">{outfitSlotLabels[key]}</p>
    </div>
  );

  const handleSaveOutfit = async () => {
    if (!canSave || isSaving) return;

    if (!user) {
      setSaveError('登录状态已失效，请重新登录');
      return;
    }

    setIsSaving(true);
    setSaveError('');

    try {
      // 合成长图（绘制逻辑抽在 src/lib/composeOutfit.ts，与灵感墙共用）
      const compositeDataUrl = await composeOutfitDataUrl(slots);

      // 长图上传到云端存储，数据库里只保存网址
      const compositeImageUrl = await uploadDataUrl(compositeDataUrl, user.id);

      const newOutfit: Outfit = {
        id: generateId(),
        compositeImageUrl,
        createdAt: new Date().toISOString(),
      };
      if (slots.top) newOutfit.topId = slots.top.id;
      if (slots.bottom) newOutfit.bottomId = slots.bottom.id;
      if (slots.shoe) newOutfit.shoeId = slots.shoe.id;
      if (slots.accessoryUpper) newOutfit.accessoryUpperId = slots.accessoryUpper.id;
      if (slots.accessoryLower) newOutfit.accessoryLowerId = slots.accessoryLower.id;

      await addOutfit(newOutfit);

      setSlots({
        top: null,
        bottom: null,
        shoe: null,
        accessoryUpper: null,
        accessoryLower: null,
      });
    } catch (error) {
      console.error('生成搭配长图失败：', error);
      setSaveError(error instanceof Error ? error.message : '生成长图失败，请重试');
    } finally {
      setIsSaving(false);
    }
  };

  // 有长图的历史搭配（更早的数据可能只有记录没有图，这里自动过滤）
  const savedOutfits = outfits.filter((outfit) => outfit.compositeImageUrl);

  // 选择单品区按分类分组显示（只展示有单品的分类），避免所有单品混在一起难挑
  const groupedClothing: { category: ClothingCategory; items: Clothing[] }[] =
    clothingCategoryOrder
      .map((category) => ({
        category,
        items: clothing.filter((item) => item.category === category),
      }))
      .filter((group) => group.items.length > 0);

  return (
    <div className="min-h-full">
      <div className="px-6 py-5">
        <h2 className="font-serif text-2xl text-[#2C2C2C]">搭配工坊</h2>
      </div>

      {/* Preview Area */}
      <div className="px-4 mb-6">
        <div className="bg-[#F5F0E8] rounded-2xl p-4">
          {/* 主体：上装 / 下装 / 鞋子 */}
          <div className="flex gap-3">
            {mainSlotKeys.map((key) => renderSlot(key))}
          </div>

          {/* 配饰：位于主体图外侧，上身靠左中上，下身靠右中下 */}
          <div className="flex gap-3 mt-4 items-stretch">
            {renderSlot('accessoryUpper', true)}
            <div className="flex-1 flex items-center justify-center px-1">
              <p className="text-[10px] text-[#2C2C2C]/30 text-center leading-relaxed">
                配饰位于
                <br />
                长图两侧
              </p>
            </div>
            {renderSlot('accessoryLower', true)}
          </div>

          <button
            onClick={() => void handleSaveOutfit()}
            disabled={!canSave || isSaving}
            className="w-full mt-4 py-3 bg-[#2C2C2C] text-white rounded-full text-sm font-medium tracking-wide flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#2C2C2C]/90 transition-colors"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
                正在生成并上传…
              </>
            ) : (
              <>
                <Download className="w-4 h-4" strokeWidth={1.5} />
                保存这套搭配
              </>
            )}
          </button>

          {saveError && (
            <p className="mt-3 px-4 py-3 rounded-lg bg-white text-sm text-[#B4553F] leading-relaxed">
              {saveError}
            </p>
          )}

          {!canSave && (
            <p className="mt-3 text-center text-xs text-[#2C2C2C]/40 leading-relaxed">
              {missingSlotCount > 0
                ? `再选择 ${missingSlotCount} 件单品即可合成搭配长图`
                : '配饰需要搭配至少一件上装、下装或鞋子'}
            </p>
          )}
        </div>
      </div>

      {/* Material Area */}
      <div className="px-4">
        <h3 className="text-sm font-medium text-[#2C2C2C] mb-3">选择单品</h3>
        {isClothingLoading ? (
          <div className="flex flex-col items-center justify-center py-12 gap-3">
            <Loader2 className="w-6 h-6 text-[#2C2C2C]/30 animate-spin" strokeWidth={1.5} />
            <p className="text-sm text-[#2C2C2C]/40">正在读取衣橱…</p>
          </div>
        ) : clothingError ? (
          <div className="py-12 text-center">
            <p className="text-sm text-[#B4553F] leading-relaxed">{clothingError}</p>
          </div>
        ) : clothing.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12">
            <div className="w-16 h-16 mb-4 rounded-full bg-[#F5F0E8] flex items-center justify-center">
              <Shirt className="w-6 h-6 text-[#2C2C2C]/40" strokeWidth={1.5} />
            </div>
            <p className="text-[#2C2C2C]/50 text-sm">先去衣橱添加一些单品吧</p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedClothing.map((group) => (
              <section key={group.category}>
                <h4 className="flex items-baseline gap-1.5 mb-2">
                  <span className="text-sm font-medium text-[#2C2C2C]">
                    {categoryLabels[group.category]}
                  </span>
                  <span className="text-xs text-[#2C2C2C]/35">{group.items.length}</span>
                </h4>
                <div className="grid grid-cols-4 gap-2">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => handleItemSelect(item)}
                      className="aspect-square rounded-lg overflow-hidden bg-[#F5F0E8] hover:ring-2 ring-[#2C2C2C]/30 transition-all"
                    >
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* History */}
      {savedOutfits.length > 0 && (
        <div className="px-4 mt-8 pb-6">
          <h3 className="text-sm font-medium text-[#2C2C2C]">历史搭配记录</h3>
          <p className="mt-1 mb-3 text-xs text-[#2C2C2C]/35">长按图片（电脑上可右键）可删除</p>
          <div className="grid grid-cols-3 gap-3">
            {savedOutfits.map((outfit) => (
              <OutfitHistoryCard
                key={outfit.id}
                outfit={outfit}
                onOpen={() => setLightboxImage(outfit.compositeImageUrl!)}
                onRequestDelete={handleRequestDelete}
              />
            ))}
          </div>
        </div>
      )}

      {/* Selection Popup */}
      {selectedItem && (
        <div className="fixed inset-x-0 bottom-20 px-4 z-40">
          <div className="bg-white rounded-2xl shadow-lg p-4 animate-slide-up">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-14 h-14 rounded-lg overflow-hidden bg-[#F5F0E8]">
                <img
                  src={selectedItem.imageUrl}
                  alt={selectedItem.name}
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="flex-1">
                <p className="text-[#2C2C2C] font-medium">{selectedItem.name}</p>
                <p className="text-sm text-[#2C2C2C]/50">{getClothingLabel(selectedItem)}</p>
              </div>
              <button
                onClick={() => setSelectedItem(null)}
                className="w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#F5F0E8]"
              >
                <X className="w-4 h-4 text-[#2C2C2C]/60" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex gap-2">
              {getSlotsForClothing(selectedItem).map((key) => (
                <button
                  key={key}
                  onClick={() => handleAssignSlot(key)}
                  className="flex-1 py-2.5 rounded-full bg-[#2C2C2C] text-white text-sm font-medium hover:bg-[#2C2C2C]/90 transition-colors"
                >
                  设为{outfitSlotLabels[key]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Lightbox */}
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

      <Modal isOpen={deleteTarget !== null} onClose={handleCloseDelete} title="删除搭配">
        <div className="space-y-5">
          <p className="text-sm text-[#2C2C2C]/70 leading-relaxed">
            确定删除这条搭配记录吗？云端的长图会一起清理，此操作不可撤销。
          </p>
          <p className="text-xs text-[#2C2C2C]/40 leading-relaxed">
            组成这条搭配的单品照片属于衣橱里的单品，不会被删除。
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

function OutfitHistoryCard({
  outfit,
  onOpen,
  onRequestDelete,
}: {
  outfit: Outfit;
  onOpen: () => void;
  onRequestDelete: (outfit: Outfit) => void;
}) {
  // 手机长按图片、电脑右键图片，都会打开删除确认框
  const { longPressProps, shouldSuppressClick } = useLongPress({
    onTrigger: () => onRequestDelete(outfit),
  });

  return (
    <button
      type="button"
      {...longPressProps}
      onClick={() => {
        // 长按抬手时浏览器还会补一次 click，这里吞掉，否则会顺手打开大图
        if (shouldSuppressClick()) return;
        onOpen();
      }}
      className="longpress-area aspect-[3/4] rounded-xl overflow-hidden bg-[#F5F0E8] relative group"
    >
      <img
        src={outfit.compositeImageUrl}
        alt="搭配"
        draggable={false}
        className="w-full h-full object-cover"
      />
      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/20 transition-colors flex items-center justify-center">
        <Eye className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" strokeWidth={1.5} />
      </div>
    </button>
  );
}
