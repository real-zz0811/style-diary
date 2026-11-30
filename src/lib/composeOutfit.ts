import type { OutfitSlotKey } from '../constants/categories';
import { mainSlotKeys } from '../constants/categories';
import type { Clothing } from '../types';

/* ------------------------------------------------------------------
 * 搭配长图合成（原搭配工坊页的绘制逻辑，抽成公共模块）
 *
 * 输入五个槽位的单品，输出合成长图的 data URL（JPEG）。
 * 主体单品（上装/下装/鞋子）竖排；配饰以白色相框浮层绘制在
 * 主体图外侧：上身靠左中上，下身靠右中下。
 *
 * 纯 canvas 确定性计算，不经过 AI —— 灵感墙「照着搭一套」与
 * 搭配工坊共用同一套合成规则，两处长图长得一模一样。
 * ------------------------------------------------------------------ */

/** 长图中主体单品的绘制尺寸 */
const MAIN_IMAGE_WIDTH = 400;
const MAIN_IMAGE_HEIGHT = 500;
/** 长图内边距与边框 */
const CANVAS_PADDING = 20;
const CANVAS_BORDER = 4;
/** 配饰浮层尺寸、圆角与白色相框留白 */
const ACCESSORY_SIZE = 150;
const ACCESSORY_RADIUS = 18;
const ACCESSORY_FRAME = 8;
/** 配饰与主体图之间的间隙：配饰绘制在主体图外侧，不遮挡主体 */
const ACCESSORY_GAP = 24;
/** 配饰垂直位置：上身位于长图上部四分之一处，下身位于下部四分之三处 */
const ACCESSORY_UPPER_RATIO = 0.25;
const ACCESSORY_LOWER_RATIO = 0.75;

/** 搭配的五个槽位（与搭配工坊页的 slots 同构） */
export type OutfitSlots = Record<OutfitSlotKey, Clothing | null>;

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });

/** 以 cover 方式居中绘制图片，保证不变形 */
function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number
) {
  const scale = Math.max(width / image.width, height / image.height);
  const scaledWidth = image.width * scale;
  const scaledHeight = image.height * scale;

  ctx.drawImage(
    image,
    x + (width - scaledWidth) / 2,
    y + (height - scaledHeight) / 2,
    scaledWidth,
    scaledHeight
  );
}

/** 圆角矩形路径，用于配饰浮层的白色相框与圆角裁剪 */
function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
) {
  const r = Math.min(radius, width / 2, height / 2);

  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * 合成搭配长图，返回 JPEG data URL。
 * 任何一张单品图加载失败都会抛错（由调用方决定跳过该套或提示重试）。
 */
export async function composeOutfitDataUrl(slots: OutfitSlots): Promise<string> {
  // 主体单品按固定顺序竖排，只绘制已选中的
  const mainItems = mainSlotKeys
    .map((key) => slots[key])
    .filter((item): item is Clothing => item !== null);

  // 配饰绘制在主体图外侧，因此按需在左右两侧预留出一条配饰列的宽度
  const accessoryColumnWidth = ACCESSORY_SIZE + ACCESSORY_GAP;
  const leftReserve = slots.accessoryUpper ? accessoryColumnWidth : 0;
  const rightReserve = slots.accessoryLower ? accessoryColumnWidth : 0;

  const contentX = CANVAS_PADDING + CANVAS_BORDER + leftReserve;
  const contentY = CANVAS_PADDING + CANVAS_BORDER;
  const contentWidth = MAIN_IMAGE_WIDTH;
  const contentHeight = MAIN_IMAGE_HEIGHT * mainItems.length;

  const totalWidth =
    contentWidth + leftReserve + rightReserve + (CANVAS_PADDING + CANVAS_BORDER) * 2;
  const totalHeight = contentHeight + (CANVAS_PADDING + CANVAS_BORDER) * 2;

  const canvas = document.createElement('canvas');
  canvas.width = totalWidth;
  canvas.height = totalHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 不可用');

  // 白色背景与阴影
  ctx.fillStyle = '#FFFFFF';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.15)';
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 10;
  ctx.fillRect(0, 0, totalWidth, totalHeight);
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  // 细边框
  ctx.strokeStyle = '#E8E8E8';
  ctx.lineWidth = CANVAS_BORDER;
  ctx.strokeRect(
    CANVAS_BORDER / 2,
    CANVAS_BORDER / 2,
    totalWidth - CANVAS_BORDER,
    totalHeight - CANVAS_BORDER
  );

  const [mainImages, accessoryUpperImage, accessoryLowerImage] = await Promise.all([
    Promise.all(mainItems.map((item) => loadImage(item.imageUrl))),
    slots.accessoryUpper ? loadImage(slots.accessoryUpper.imageUrl) : Promise.resolve(null),
    slots.accessoryLower ? loadImage(slots.accessoryLower.imageUrl) : Promise.resolve(null),
  ]);

  // 1. 主体单品竖排绘制
  mainImages.forEach((image, index) => {
    const y = contentY + index * MAIN_IMAGE_HEIGHT;

    ctx.save();
    ctx.beginPath();
    ctx.rect(contentX, y, MAIN_IMAGE_WIDTH, MAIN_IMAGE_HEIGHT);
    ctx.clip();
    drawCoverImage(ctx, image, contentX, y, MAIN_IMAGE_WIDTH, MAIN_IMAGE_HEIGHT);
    ctx.restore();

    // 单品之间的分隔线
    if (index < mainImages.length - 1) {
      ctx.strokeStyle = '#F0F0F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(contentX, y + MAIN_IMAGE_HEIGHT);
      ctx.lineTo(contentX + MAIN_IMAGE_WIDTH, y + MAIN_IMAGE_HEIGHT);
      ctx.stroke();
    }
  });

  // 2. 配饰浮层：绘制在主体图外侧，上身靠左中上，下身靠右中下
  const accessoryLayers = [
    {
      image: accessoryUpperImage,
      x: CANVAS_PADDING + CANVAS_BORDER,
      centerY: contentHeight * ACCESSORY_UPPER_RATIO,
    },
    {
      image: accessoryLowerImage,
      x: contentX + contentWidth + ACCESSORY_GAP,
      centerY: contentHeight * ACCESSORY_LOWER_RATIO,
    },
  ];

  accessoryLayers.forEach(({ image, x, centerY }) => {
    if (!image) return;

    const y = Math.round(contentY + centerY - ACCESSORY_SIZE / 2);

    // 白色相框与投影
    ctx.save();
    drawRoundRect(
      ctx,
      x - ACCESSORY_FRAME,
      y - ACCESSORY_FRAME,
      ACCESSORY_SIZE + ACCESSORY_FRAME * 2,
      ACCESSORY_SIZE + ACCESSORY_FRAME * 2,
      ACCESSORY_RADIUS + ACCESSORY_FRAME
    );
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.18)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fill();
    ctx.restore();

    // 圆角裁剪绘制配饰图
    ctx.save();
    drawRoundRect(ctx, x, y, ACCESSORY_SIZE, ACCESSORY_SIZE, ACCESSORY_RADIUS);
    ctx.clip();
    drawCoverImage(ctx, image, x, y, ACCESSORY_SIZE, ACCESSORY_SIZE);
    ctx.restore();

    // 极细描边
    drawRoundRect(ctx, x, y, ACCESSORY_SIZE, ACCESSORY_SIZE, ACCESSORY_RADIUS);
    ctx.strokeStyle = 'rgba(44, 44, 44, 0.08)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });

  return canvas.toDataURL('image/jpeg', 0.9);
}
