import { useRef, useState } from 'react';
import { Check, Images, Loader2, Sparkles, X } from 'lucide-react';
import { Modal } from './Modal';
import { useAuth } from '../contexts/AuthContext';
import { generateId } from '../lib/id';
import { classifyClothing, type ClassifySuggestion } from '../lib/classifyClothing';
import { uploadImageFile, removeImageByUrl } from '../lib/imageStorage';
import {
  accessoryPositionLabels,
  categoryLabels,
  clothingCategoryOrder,
} from '../constants/categories';
import type { AccessoryPosition, Clothing, ClothingCategory } from '../types';

/* ------------------------------------------------------------------
 * 批量导入 · 一次选多张（最多 20 张），自动上传 + AI 识别，
 * 然后逐张快速确认入库（AI 预填名称与分类，扫一眼改一下即可）。
 *
 * 分工与其他链路同一哲学：
 *   AI 只做「预选 + 预填」，用户随时可改；识别失败不阻塞——
 *   那张图照进确认流，名称和分类手动补。
 *   跳过的图会把已上传的云端文件一并清理，不留孤儿。
 * ------------------------------------------------------------------ */

/** 单次导入上限：防手滑全选相册，也防一口气吃光每日 AI 额度 */
const MAX_BATCH = 20;
/** 上传 + 识别的并发数：快而不打爆浏览器与函数限额 */
const CONCURRENCY = 3;

interface BatchItem {
  key: string;
  file: File;
  /** 本地预览（objectURL，仅显示用） */
  localUrl: string;
  status: 'queued' | 'uploading' | 'classifying' | 'ready' | 'failed';
  /** 上传成功后的云端公开网址；上传失败为 null */
  remoteUrl: string | null;
  /** AI 识别建议；识别失败为 null（不阻塞，手动整理） */
  suggestion: ClassifySuggestion | null;
  uploadError: string;
}

type Phase = 'select' | 'processing' | 'review' | 'done';

interface Draft {
  name: string;
  category: ClothingCategory;
  accessoryPosition: AccessoryPosition;
}

const createDraft = (item: BatchItem | undefined): Draft => ({
  name: item?.suggestion?.name ?? '',
  category: item?.suggestion?.category ?? 'top',
  accessoryPosition: item?.suggestion?.accessoryPosition ?? 'upper',
});

export function BatchImportModal({
  isOpen,
  onClose,
  onAdd,
}: {
  isOpen: boolean;
  onClose: () => void;
  /** 由衣橱页传入 useCloudData 的 add（共用同一数据实例，入库后列表即时可见） */
  onAdd: (item: Clothing) => Promise<void>;
}) {
  const { user } = useAuth();

  const [phase, setPhase] = useState<Phase>('select');
  const [items, setItems] = useState<BatchItem[]>([]);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [draft, setDraft] = useState<Draft>(createDraft(undefined));
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [result, setResult] = useState({ imported: 0, skipped: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const objectUrlsRef = useRef<string[]>([]);

  /* ---------------- 阶段一：选图 → 进入自动处理 ---------------- */

  const startBatch = (fileList: FileList | File[]) => {
    if (!user) return;
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
    if (files.length === 0) return;

    const accepted = files.slice(0, MAX_BATCH);
    const batch: BatchItem[] = accepted.map((file) => {
      const localUrl = URL.createObjectURL(file);
      objectUrlsRef.current.push(localUrl);
      return {
        key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        localUrl,
        status: 'queued',
        remoteUrl: null,
        suggestion: null,
        uploadError: '',
      };
    });

    setItems(batch);
    setPhase('processing');
    void processBatch(batch);
  };

  /** 上传 + 识别流水线（并发 3）；结束后无论成败全部进入确认流 */
  const processBatch = async (batch: BatchItem[]) => {
    const queue = [...batch];

    const patchItem = (key: string, patch: Partial<BatchItem>) => {
      setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...patch } : it)));
    };

    const worker = async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        if (!item) break;

        patchItem(item.key, { status: 'uploading' });
        try {
          const remoteUrl = await uploadImageFile(item.file, user!.id);
          patchItem(item.key, { status: 'classifying', remoteUrl });
          const suggestion = await classifyClothing(remoteUrl);
          patchItem(item.key, { status: 'ready', suggestion });
        } catch (err) {
          patchItem(item.key, {
            status: 'failed',
            uploadError: err instanceof Error ? err.message : '上传失败',
          });
        }
      }
    };

    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

    setReviewIndex(0);
    setDraft(createDraft(batch[0]));
    setPhase('review');
  };

  /* ---------------- 阶段二：逐张确认 ---------------- */

  const advance = (patch: { imported?: number; skipped?: number }) => {
    setResult((prev) => ({
      imported: prev.imported + (patch.imported ?? 0),
      skipped: prev.skipped + (patch.skipped ?? 0),
    }));

    const nextIndex = reviewIndex + 1;
    if (nextIndex >= items.length) {
      setPhase('done');
      return;
    }
    setReviewIndex(nextIndex);
    setDraft(createDraft(items[nextIndex]));
    setSaveError('');
  };

  const handleConfirm = async () => {
    const item = items[reviewIndex];
    if (!item?.remoteUrl || !draft.name.trim() || isSaving) return;

    const newItem: Clothing = {
      id: generateId(),
      name: draft.name.trim(),
      category: draft.category,
      imageUrl: item.remoteUrl,
      createdAt: new Date().toISOString(),
    };
    if (draft.category === 'accessory') {
      newItem.accessoryPosition = draft.accessoryPosition;
    }
    // AI 扩展属性（主色/版型/面料/风格）随录入落库，与单张录入同规则
    if (item.suggestion?.attributes) {
      newItem.attributes = item.suggestion.attributes;
    }

    setIsSaving(true);
    setSaveError('');
    try {
      await onAdd(newItem);
      advance({ imported: 1 });
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存失败，请重试');
    } finally {
      setIsSaving(false);
    }
  };

  /** 跳过这张：不留记录，已上传的云端图片也一并清掉 */
  const handleSkip = () => {
    if (isSaving) return;
    const item = items[reviewIndex];
    if (item?.remoteUrl) void removeImageByUrl(item.remoteUrl);
    advance({ skipped: 1 });
  };

  /* ---------------- 关闭与清理 ---------------- */

  const handleClose = () => {
    if (phase === 'processing') return; // 处理中不允许关闭，避免半途状态不一致
    if (phase === 'review') {
      // 未整理的图（含当前张）全部丢弃并清理云端文件
      for (const item of items.slice(reviewIndex)) {
        if (item.remoteUrl) void removeImageByUrl(item.remoteUrl);
      }
    }
    cleanup();
  };

  const cleanup = () => {
    for (const url of objectUrlsRef.current) URL.revokeObjectURL(url);
    objectUrlsRef.current = [];
    setItems([]);
    setReviewIndex(0);
    setDraft(createDraft(undefined));
    setSaveError('');
    setResult({ imported: 0, skipped: 0 });
    setPhase('select');
    onClose();
  };

  const current = items[reviewIndex];
  const attributes = current?.suggestion?.attributes;
  const attributeSummary = attributes
    ? [
        attributes.color,
        attributes.fabric,
        attributes.fit,
        attributes.styles?.join('/'),
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  /* ---------------- 渲染 ---------------- */

  const title =
    phase === 'select' || phase === 'processing'
      ? '批量导入'
      : phase === 'review'
        ? `整理单品（${reviewIndex + 1} / ${items.length}）`
        : '导入完成';

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={title}>
      {phase === 'select' && (
        <div>
          <div
            className={`relative w-full aspect-[4/5] rounded-xl border-2 border-dashed transition-all overflow-hidden flex flex-col items-center justify-center gap-3 ${
              isDragging ? 'border-[#2C2C2C] bg-[#F5F0E8]' : 'border-[#2C2C2C]/20 hover:border-[#2C2C2C]/40'
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              startBatch(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
          >
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) startBatch(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="w-12 h-12 rounded-full bg-[#F5F0E8] flex items-center justify-center">
              <Images className="w-6 h-6 text-[#2C2C2C]/40" strokeWidth={1.5} />
            </div>
            <p className="text-sm text-[#2C2C2C]/40">点击选择或拖入多张图片</p>
          </div>
          <p className="mt-3 text-xs text-[#2C2C2C]/40 leading-relaxed">
            一次最多 {MAX_BATCH} 张。每张会自动上传并 AI 识别（与其他 AI 功能共用每日额度），
            之后逐张快速确认——名称和分类会预先填好，扫一眼改一下即可。
          </p>
        </div>
      )}

      {phase === 'processing' && (
        <div>
          <p className="mb-3 flex items-center gap-2 text-sm text-[#2C2C2C]/60">
            <Loader2 className="w-4 h-4 animate-spin" strokeWidth={2} />
            正在上传并识别，请稍候…
          </p>
          <div className="grid grid-cols-4 gap-2">
            {items.map((item) => (
              <div
                key={item.key}
                className="relative aspect-square rounded-lg overflow-hidden bg-[#F5F0E8]"
              >
                <img src={item.localUrl} alt="" className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-black/5 flex items-center justify-center">
                  {item.status === 'uploading' && (
                    <Loader2 className="w-5 h-5 text-white drop-shadow animate-spin" strokeWidth={2} />
                  )}
                  {item.status === 'classifying' && (
                    <Sparkles className="w-5 h-5 text-white drop-shadow animate-pulse" strokeWidth={2} />
                  )}
                  {item.status === 'ready' && (
                    <span className="w-6 h-6 rounded-full bg-[#2C2C2C] flex items-center justify-center">
                      <Check className="w-3.5 h-3.5 text-white" strokeWidth={2.5} />
                    </span>
                  )}
                  {item.status === 'failed' && (
                    <span className="w-6 h-6 rounded-full bg-[#B4553F] flex items-center justify-center">
                      <X className="w-3.5 h-3.5 text-white" strokeWidth={2.5} />
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-[#2C2C2C]/40 text-center">
            完成后自动进入逐张确认；上传失败的图片也可以稍后手动整理
          </p>
        </div>
      )}

      {phase === 'review' && current && (
        <div className="space-y-4">
          <div className="relative w-full aspect-[4/5] rounded-xl overflow-hidden bg-[#F5F0E8]">
            <img src={current.localUrl} alt="" className="w-full h-full object-cover" />
            {current.suggestion && (
              <span className="absolute top-2 left-2 flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/50 text-[10px] text-white">
                <Sparkles className="w-3 h-3" strokeWidth={2} />
                AI 已预填
              </span>
            )}
            {current.status === 'failed' && (
              <span className="absolute top-2 left-2 px-2.5 py-1 rounded-full bg-[#B4553F] text-[10px] text-white">
                上传失败，无法入库
              </span>
            )}
          </div>

          <input
            type="text"
            value={draft.name}
            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="单品名称，如：廓形西装"
            className="w-full px-4 py-3 rounded-lg border border-[#2C2C2C]/10 bg-transparent text-sm text-[#2C2C2C] placeholder:text-[#2C2C2C]/30 focus:outline-none focus:border-[#2C2C2C]/30"
          />

          <div className="grid grid-cols-4 gap-2">
            {clothingCategoryOrder.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, category }))}
                className={`py-2.5 rounded-full border text-sm font-medium transition-all ${
                  draft.category === category
                    ? 'border-[#2C2C2C] bg-[#2C2C2C] text-white'
                    : 'border-[#2C2C2C]/20 text-[#2C2C2C]/60 hover:border-[#2C2C2C]/40'
                }`}
              >
                {categoryLabels[category]}
              </button>
            ))}
          </div>

          {draft.category === 'accessory' && (
            <div className="grid grid-cols-2 gap-2">
              {(['upper', 'lower'] as AccessoryPosition[]).map((position) => (
                <button
                  key={position}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, accessoryPosition: position }))}
                  className={`py-2.5 rounded-full border text-sm font-medium transition-all ${
                    draft.accessoryPosition === position
                      ? 'border-[#2C2C2C] bg-[#2C2C2C] text-white'
                      : 'border-[#2C2C2C]/20 text-[#2C2C2C]/60 hover:border-[#2C2C2C]/40'
                  }`}
                >
                  {accessoryPositionLabels[position]}
                </button>
              ))}
            </div>
          )}

          {attributeSummary && (
            <p className="text-xs text-[#2C2C2C]/40 leading-relaxed">
              AI 标注：{attributeSummary}（将随入库保存，用于搭配与穿搭签推荐）
            </p>
          )}

          {saveError && (
            <p className="px-4 py-3 rounded-lg bg-[#F5F0E8] text-sm text-[#B4553F] leading-relaxed">
              {saveError}
            </p>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={handleSkip}
              disabled={isSaving}
              className="flex-1 py-3.5 rounded-full border border-[#2C2C2C]/20 text-sm font-medium text-[#2C2C2C]/70 hover:border-[#2C2C2C]/40 disabled:opacity-40 transition-colors"
            >
              跳过这张
            </button>
            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={!current.remoteUrl || !draft.name.trim() || isSaving}
              className="flex-1 py-3.5 rounded-full bg-[#2C2C2C] text-white text-sm font-medium tracking-wide disabled:opacity-40 disabled:cursor-not-allowed hover:bg-[#2C2C2C]/90 transition-colors"
            >
              {isSaving ? '保存中…' : '确认入库'}
            </button>
          </div>

          <p className="text-center text-xs text-[#2C2C2C]/35">
            已入库 {result.imported} 件 · 剩余 {items.length - reviewIndex} 件
          </p>
        </div>
      )}

      {phase === 'done' && (
        <div className="py-6 text-center">
          <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-[#F5F0E8] flex items-center justify-center">
            <Check className="w-7 h-7 text-[#2C2C2C]/60" strokeWidth={2} />
          </div>
          <p className="text-sm text-[#2C2C2C]/80">
            已导入 {result.imported} 件{result.skipped > 0 ? `，跳过 ${result.skipped} 件` : ''}
          </p>
          <button
            type="button"
            onClick={cleanup}
            className="mt-5 px-8 py-3 rounded-full bg-[#2C2C2C] text-white text-sm font-medium tracking-wide hover:bg-[#2C2C2C]/90 transition-colors"
          >
            完成
          </button>
        </div>
      )}
    </Modal>
  );
}
