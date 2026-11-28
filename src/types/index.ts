export type ClothingCategory = 'top' | 'bottom' | 'shoe' | 'accessory';

/** 配饰的佩戴位置：上身配饰位于搭配长图左侧，下身配饰位于长图右侧 */
export type AccessoryPosition = 'upper' | 'lower';

export interface Clothing {
  id: string;
  name: string;
  category: ClothingCategory;
  /** 仅配饰分类使用 */
  accessoryPosition?: AccessoryPosition;
  imageUrl: string;
  createdAt: string;
}

export interface Outfit {
  id: string;
  topId?: string;
  bottomId?: string;
  shoeId?: string;
  accessoryUpperId?: string;
  accessoryLowerId?: string;
  /** 合成长图的云端地址（生成搭配时上传到对象存储后写入） */
  compositeImageUrl?: string;
  createdAt: string;
}

export interface Inspiration {
  id: string;
  imageUrl: string;
  note: string;
  createdAt: string;
  /**
   * 图片主色调（3~4 个色段），录入时由浏览器 canvas 从像素中提取。
   * 提取失败（跨域/解码异常等）为 undefined，界面静默降级为不显示色条。
   */
  palette?: PaletteColor[];
}

/** 灵感卡片底部「主色条」里的一个色段 */
export interface PaletteColor {
  /** 规范化后的色值（#RRGGBB），已做莫兰迪纪律处理（饱和度封顶、明度收窄） */
  hex: string;
  /** 中文颜色名（黑/白/灰/米/驼/棕/红/粉/黄/绿/蓝/紫），搜索关键词 */
  name: string;
  /** 该颜色在图中的占比（0~1），决定色段宽度 */
  ratio: number;
}
