export type ClothingCategory = 'top' | 'bottom' | 'shoe' | 'accessory';

/** 配饰的佩戴位置：上身配饰位于搭配长图左侧，下身配饰位于长图右侧 */
export type AccessoryPosition = 'upper' | 'lower';

/**
 * AI 录入时顺带识别的单品扩展属性（同一次调用多榨几个字段，零额外成本）。
 * 全部走白名单校验，识别不清就是 undefined——宁缺勿错。
 * 是「照着搭一套」按颜色/版型/风格匹配衣橱的数据地基。
 */
export interface ClothingAttributes {
  /** 主色（黑/白/灰/米/驼/棕/红/粉/黄/绿/蓝/紫 之一） */
  color?: string;
  /** 版型（修身/宽松/oversize/直筒/阔腿/紧身/常规 之一） */
  fit?: string;
  /** 面料大类（针织/梭织/牛仔/皮革/毛呢/雪纺/缎面/棉/麻/涤纶 之一） */
  fabric?: string;
  /** 风格标签，最多 2 个（通勤/休闲/运动/复古/甜美/街头/极简/优雅/度假/学院） */
  styles?: string[];
}

export interface Clothing {
  id: string;
  name: string;
  category: ClothingCategory;
  /** 仅配饰分类使用 */
  accessoryPosition?: AccessoryPosition;
  /** AI 识别的扩展属性（主色/版型/面料/风格）；老数据没有，由衣橱页懒补齐 */
  attributes?: ClothingAttributes;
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
  /**
   * AI 穿搭点评（30~80 字，自由角度：廓形/配色/氛围/场景/人设皆可）。
   * 与取色同一次调用产出；AI 不可用时为 undefined，灵感卡背面走兜底文案。
   */
  analysis?: string;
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
