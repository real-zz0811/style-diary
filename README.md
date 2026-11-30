<div align="center">

# STYLE DIARY · 穿搭日记

**一个帮助你找到适配风格的在线穿搭日记本**

拍照存单品（AI 自动识别，支持批量导入）→ 搜衣服、搜颜色 → 拼一张杂志感的搭配长图 → 收集灵感参考（翻卡看 AI 点评、照着搭一套）→ 每天抽一支穿搭签

数据跟着账号走，不跟着设备走

[🌐 在线体验](https://peppy-starship-0a036b.netlify.app)　·　[📘 配置与维护手册](README-SETUP.md)　·　[🧭 已知取舍与限制](#八已知取舍与限制诚实清单)

`React 18`　`TypeScript`　`Vite`　`Tailwind CSS`　`Supabase · Postgres / Auth / Storage`　`DeepSeek Flash · AI 识别`　`Canvas`　`Netlify`

</div>

---

## 一、为什么做这个

起点是一个**只能在自己电脑上跑**的原型：数据存在浏览器 `localStorage`，用 `npm run dev` 打开。真用了一段时间后，暴露出 4 个痛点：

| # | 痛点 | 后果 |
| :-: | --- | --- |
| 1 | 换手机、清浏览器数据、重装系统 | 记录全没了 —— 数据绑在**设备**上，而不是绑在人身上 |
| 2 | 想给朋友看自己的搭配 | 只能用自己的设备，`localhost:5173` **不是网址** |
| 3 | 好不容易拼好的一套搭配 | 只能自己看，没有可交付、可分享的**产物** |

于是产品目标被压成三句话：

> **① 数据跟着账号走，不跟着设备走　② 有一个随时能打开的固定网址　③ 图片容量足够**

## 二、界面

<p align="center">
  <img src="docs/screenshots/01-wardrobe.png" width="30%" alt="衣橱：名称搜索即时过滤（搜「鞋」）" />
  <img src="docs/screenshots/02-outfit-workshop.png" width="30%" alt="搭配工坊：五槽位拼装，配饰绘于长图两侧" />
  <img src="docs/screenshots/03-inspiration-wall.png" width="30%" alt="灵感墙：瀑布流 + 12 色点快捷筛选 + 备注搜索" />
</p>

<p align="center">
  <img src="docs/screenshots/04-composite-long-image.png" width="52%" alt="合成出的搭配长图：主体竖排 + 配饰浮层" />
  <img src="docs/screenshots/05-ai-prefill.png" width="30%" alt="AI 录入：识别分类与名称并预填，可改" />
</p>

## 三、核心功能

| 模块 | 能力 | 几个刻意的设计 |
| --- | --- | --- |
| **衣橱** | 上传单品，分类为 上装 / 下装 / 鞋子 / 配饰（配饰再分上身、下身）；**搜索框**：按名称/分类即时过滤，并借道召回含命中单品的搭配长图 | 上传即压缩后上云，数据库只存 URL，不存二进制；搜索在客户端内存完成——零延迟、零后端压力 |
| **AI 辅助录入** | 图片上传后自动识别**分类 / 配饰位置 / 建议名称 + 扩展属性**（颜色/版型/面料/风格），一键预选预填 | 只做「建议」不做「裁决」：结果随时可改；识别失败**静默回退手动**，绝不阻断录入 |
| **批量导入** | 衣橱页一次选最多 **20 张**，自动上传 + AI 识别（并发 3），然后**逐张快速确认**——名称和分类已预填，扫一眼改一下即可 | AI 失败不阻塞（那张图手动补）；**跳过即清理已上传的云端图**，不留孤儿文件；处理中不可关弹窗，中途退出自动丢弃剩余 |
| **照着搭一套** | 灵感墙卡片点击**翻面**看 AI 穿搭点评（配色/廓形/氛围/场景，不套模板）→ 点「照着搭一套」→ AI 从**你的衣橱**里组 1~3 套贴近该灵感的搭配，横滑轮播预览（长按删掉不想要的），一键保存到工坊 | **服务端 + 前端双重白名单校验**：AI 报出的单品 ID 必须真在你的衣橱且类别匹配槽位，幻觉方案整套丢弃；点评缺失时翻面才触发懒补齐（省 AI 额度）；衣橱里还没有对应单品时给出「缺什么」提示 |
| **签签 · 每日穿搭签** | 悬浮小猫「签签」：首次点击**对话式建档**（选城市 → 选生日，星座实时预览）；之后每天一支签——星座 + 幸运色 + 小猫签文 + 匹配的衣橱单品（幸运色筛 + 面料贴合当日温度） | 星座、天气（Open-Meteo，免费无密钥）、城市搜索（按人口过滤同名村庄）、单品匹配全是**确定性算法**，AI 只写签文；同一天结果不变（种子随机）；AI 失败回退**算法签**，功能不中断；**一天一签**：当天已生成直接读库，不重复调 AI；带「仅为娱乐，请理性看待」小字 |
| **搭配工坊** | 3 个主体槽位 + 2 个配饰槽位 → Canvas 合成一张长图 → 保存 | 配饰**绘制在主体图外侧**不遮挡主体；约束「至少 2 件且必须含 1 件主体」；兼容更早的「只有记录没有图」的数据 |
| **灵感墙** | 双列瀑布流（交替长宽比）+ 文字备注；**主色条**：卡片底部自动提取的色段（宽度 = 颜色占比）；**搜索**：备注 + 色名双通道，12 色点快捷筛选 | 色卡统一「莫兰迪纪律」并黑白豁免，与整墙和谐并列；搜索命中色段描边高亮，确认「为什么被搜出来」 |
| **账号** | 邮箱密码注册 / 登录，会话持久（关浏览器仍在线） | 开放注册：拿到网址的人自助开通，**账号之间数据硬隔离** |
| **删除** | 手机**长按 0.55s** / 电脑**右键** → 确认框 → 删记录 + 连带清理云端图片 | 删搭配**只删自己的长图**；单品照片属于单品记录，不受影响 |
| **旧数据迁移** | 检测浏览器遗留的旧数据 → 顶部横幅 → 一键导入云端（图片一起搬） | **全部成功才清本地**，有一条失败就保留，可再点一次重试 |
| **体验兜底** | 未配置环境变量时显示引导页而不是白屏；报错全部中文化 | 网络失败 / 登录过期 / 无权限 / 图片过大，都有一句人话 |

## 四、技术亮点

### 1. 多账号隔离：安全边界在数据库，不在密钥

前端只持有 Supabase 的 **anon / publishable key** —— 这个 key **设计上就是可公开的**，所以它不承担安全职责。真正的边界是：

- 三张表都启用 **RLS**：`using (auth.uid() = user_id)` + `with check (auth.uid() = user_id)`，行级读写都只能命中自己的数据；
- Storage 策略限定路径：`(storage.foldername(name))[1] = auth.uid()::text`，每个账号只能写入自己的 `{user_id}/` 目录。

因为这条边界在数据库层而**不是**「别泄露密钥」，所以我可以放心地**开放注册**——朋友拿到网址自助注册，互相看不到对方的任何记录。

### 2. 一个决策把「免费额度够不够」从风险变成够用

手机原图动辄 3~5MB，直接上传又慢又占额度。所以统一先压缩再上传：

```ts
const MAX_IMAGE_SIZE = 1600;  // 长边上限（px）
const JPEG_QUALITY = 0.85;    // 体积与画质的甜点位
```

体积**下降 90% 以上**，显示效果肉眼无差；按 200~400KB/张估算，**1GB 免费存储 ≈ 3000 张**。同时给存储桶加了护栏：**单文件 ≤ 5MB + 仅允许 `image/jpeg|png|webp`**，防止开放注册下共享额度被灌满。

### 3. 长图排版是「参数」，不是硬编码

所有版式参数集中在 `src/pages/OutfitWorkshopPage.tsx` 顶部（并同步记录在手册第十节）：

| 常量 | 值 | 作用 |
| --- | :-: | --- |
| `MAIN_IMAGE_WIDTH / HEIGHT` | 400 × 500 | 主体单品绘制尺寸，`cover` 方式居中裁剪**不变形** |
| `CANVAS_PADDING / BORDER` | 20 / 4 | 内边距与细边框 |
| `ACCESSORY_SIZE` | 150 | 配饰浮层大小（矩形裁剪 + 白色相框 + 投影） |
| `ACCESSORY_GAP` | 24 | 配饰与主体图的间隙。**改成负数**即得「骑在主体边缘」的杂志叠压效果，且不会越出画布 |
| `ACCESSORY_UPPER / LOWER_RATIO` | 0.25 / 0.75 | 上身配饰靠左上、下身配饰靠右下 |

画布宽度是**按需预留**的：有上身配饰才在左侧加一条配饰列宽，有下身配饰才在右侧加——没有配饰时不会白白多出空白。

### 4. 长按 / 右键手势：4 个必须处理的边界

删图片是低频但高危的操作，用常显的小叉子会破坏画面，所以统一成隐藏手势（`src/hooks/useLongPress.ts`，复用三处）。真正麻烦的是边界：

1. **双触发去重** —— Android 长按会同时触发 pointer 计时器和原生 `contextmenu`，用 700ms 时间戳窗口去重，避免一次长按弹两个确认框；
2. **不干扰滚动** —— 手指位移超过 12px 立即取消计时，页面滚动完全不受影响；
3. **吞掉抬手 click** —— 长按触发后返回一次「本次点击应被忽略」，否则抬手会顺手打开大图灯箱；
4. **阻止原生弹层** —— `preventDefault()` 掉 `contextmenu`，否则移动端「存储图像」菜单会盖住我们自己的确认框。

外加 `navigator.vibrate(15)` 震动反馈（iOS 静默忽略），以及 `-webkit-touch-callout / user-select: none` 防止长按选中文字。

### 5. 静默失败治理：一次真实踩坑带来的三层修复

**现象**：删除记录后，Supabase 存储桶里的图片还在。**而且没有任何报错** —— 接口返回 200，`data` 是空数组，界面显示删除成功。

**根因**：Storage 的 `delete` 接口内部**要先 select 到目标对象的元数据**才会动手。只给 delete 策略、没给 `storage.objects` 的 `select` 策略时，它一个都不删、也不报错。

**修复分三层，我认为这是这个项目里最有价值的一段代码**：

1. **根因** —— `supabase/schema.sql` 补上 select 策略（并注明「这一条务必保留」，因为缺了会静默失效）；
2. **可观测性** —— `src/lib/imageStorage.ts` 检测「返回空数组」这一特征，打一条自解释的警告：

   ```ts
   if (!data || data.length === 0) {
     console.warn('图片没有被云端删除（Storage 可能缺少 select 策略，重跑 supabase/schema.sql 可修复）：', path);
   }
   ```

3. **文档** —— 写进手册 FAQ，并说明历史孤儿图片要在 Storage 界面删，**不要用 SQL 删 `storage.objects`** 的行（官方说明那只删元数据，文件依旧占额度）。

> 学到的一条经验：**静默失败是最坏的失败形态**——它比报错危险，因为它会让人相信一切正常。所以凡是「成功」的路径，都要反向验证一次结果真的发生了。

### 6. 旧数据迁移：幂等、可重试、不在用户数据上做不可逆操作

老版本的数据还留在浏览器里（`style-diary-clothing` / `style-diary-outfits` / `style-diary-inspirations` 等键）。迁移逻辑的取舍是**保守优先**：

- 图片压缩后上传、记录逐条写库，**逐条 try/catch**：单条失败只计入 `failed`，不中断其余；
- **全部成功才清除本地数据**；只要有一条失败就保留本地数据，用户可再点一次重试；
- 已经是云端 URL 的图片原样复用，不再重复上传。

### 7. 上线自检：把「我看着正常」变成「用户看着正常」

第一次上线后，我自己浏览器打开一切正常，但**无痕窗口打开是一个 401 登录跳转页**。原因是托管平台存在**账号级**的默认配置（站点被设为「仅团队成员可访问」），而我的浏览器带着登录态，完全看不出来。

修复之后，我把「**必须用无痕窗口 / 手机流量打开自检**」写进了上线检查清单，与其它三项并列。同样的教训还有一条：**更新线上时不要再去拖一次 `dist` 文件夹**（那会新建站点、得到新网址，老网址原地不动，极容易误判成"已更新"）。

### 8. AI 辅助录入：把「分类和命名」从手动变成一键确认

录入是衣橱的第一道门槛：拍完照还要选分类、起名字，两步都偏琐碎。现在上传完成后，系统自动调用 DeepSeek 视觉模型识别**分类 / 配饰位置 / 建议名称**，直接预选预填，用户看一眼、不对就点一下——录入只剩「拍照 → 确认」。

这个功能的设计信条是「**AI 是加速器，不是必经环节**」，三层落实：

1. **密钥不出服务端**。视觉模型的 API Key 存在 Supabase Edge Function 的 secrets 里，前端永远拿不到。与第 1 条亮点一脉相承：边界在服务端，不在密钥。
2. **只建议，不裁决**。识别结果只是预选：分类按钮、名称输入框随时可改，界面用一个小标记提示「AI 已识别，点击可修改」，不弹任何打断式的确认框。图片被换掉或弹窗被关闭时，在途的识别结果会被令牌（token）作废，不会串到新数据上。
3. **失败即静默降级**。模型超时、服务不可用、函数未部署、密钥未配置——所有失败形态统一回退到纯手动选择，**录入流程永远不会因为 AI 挂了而挂了**。

外加一道成本护栏：函数会验证登录态、确认图片属于调用者自己的 Storage 目录（防止被当作免费识图代理），并用 `ai_usage` 表做**每账号每日 50 次**的调用上限，计数由 service role 写入、前端不可篡改。

**批量导入**是这一哲学的放大应用：一次最多 20 张，上传与识别以并发 3 排队（网格里逐张显示上传中/识别中/完成/失败），然后**逐张确认**——AI 预填的名称与分类扫一眼即过，把「换季整理一叠照片」从 N × 30 秒压到选图 + 一分钟确认。两个工程细节：跳过的图会把已上传的云端文件**一并删除**（不留孤儿）；入库走页面传入的 `onAdd`（共用同一数据 Hook 实例），确认一件、衣橱列表实时多一件——这里踩过一个坑：组件自开 Hook 实例会与页面实例状态不同步，入库后列表不刷新。

### 9. 灵感主色条：四轮实测迭代出来的混合取色

灵感墙的每张卡片底部有一条色卡：**AI 判断这套搭配的主色名，canvas 像素佐证出真实色值与占比，色段宽度 = 颜色占比**。它让"颜色"第一次变成可搜索、可筛选的维度——搜"粉"、点粉色圆点，都能召回卡片。

这个功能是**被真实使用反馈逼着迭代出来的**，一个下午四轮：

| 轮次 | 我看到的真实问题 | 修复 |
| :-: | --- | --- |
| v1 纯聚类 | 黑白穿搭图色条混入街景灰绿；白大衣消失 | v2 边框先验：外圈像素估计背景指纹并剔除 |
| v2 | 黑变深灰、白变灰白——黑白被压灰失真 | v2.1 黑白豁免：白用固定柔白，黑保留真实深度 |
| v2.1 | 灰绿色段还在 | 承认天花板：「衣服还是街道」是**语义判断**，纯色彩算法分不开 → v3 混合架构 |
| v3 | 个别暖背景卡完全没有色条 | 佐证两审制：严格采样与宽松采样各验一次，覆盖更多 AI 色名者胜 |

最终形态一句话：**AI 出色名、算法出色值、失败静默降级。** 各干擅长的事——语义判断（哪些颜色是衣服）交给 DeepSeek 视觉（12 色白名单），精确数值（真实 hex 与占比）交给 canvas 确定性计算；AI 层挂了就回退纯算法，色条照常出现。

两个值得说的设计：

1. **莫兰迪纪律**。色卡不好看的根因不是颜色选错，是**满饱和 + 同亮度并列**。所以输出规则统一为：色相不动、饱和度封顶 50%、明度收窄 30–75%（黑白豁免——穿搭锚色压灰即失真）。和谐来自纪律，不来自某个颜色。
2. **佐证机制**。AI 说的颜色必须在像素里找到 ≥1% 的证据才采信，否则宁可不显示——宁可没有，不要带 AI 光环的幻觉颜色。这与亮点 5 的教训同构：静默默认是最坏的失败形态。

### 10. 搭配生成：用白名单把 AI 幻觉挡在两道门外

「照着搭一套」让 AI 看着灵感图、从你的衣橱文字清单（≤40 件，含颜色/版型/面料/风格属性）里组 1~3 套搭配。AI 报出的**单品 ID 是可以幻觉的**——它可能编造一件你根本没有的衣服。防线有两道：

- **服务端校验**（`propose-outfit` Edge Function）：每个槽位的单品 ID 必须 ∈ 提交的衣橱清单、类别/佩戴位置必须匹配槽位、每套 ≥2 件且含 1 件主体——不合规的**整套丢弃**，宁少勿错；
- **前端二次校验**（`src/lib/proposeOutfit.ts`）：拿到结果后用同一套规则再验一遍，双保险。

组合理由由 AI 自由发挥（可讲配色呼应、廓形平衡、叠穿逻辑），但「用了哪些衣服」永远由算法裁决——与主色条同一哲学：**AI 出语义，算法出确定性**。长图合成复用搭配工坊的 Canvas 逻辑（抽为公共模块 `composeOutfit.ts`）。

### 11. 签签：AI 只写「无真值」的部分

每日穿搭签（悬浮小猫）是情感向留存功能，分工切得非常干净：

| 环节 | 谁做 | 为什么 |
| --- | --- | --- |
| 星座 | 前端区间表算法 | 生日是事实，不需要 AI |
| 天气 | Open-Meteo API（免费无密钥） | 确定性数据，算法管取数 |
| 城市搜索 | Open-Meteo geocoding + **人口 ≥10 万过滤** | GeoNames 收录到村一级，搜「上海」曾带出云南的同名村庄 |
| 幸运色 → 单品匹配 | 颜色筛 + 温度贴面料 + **种子随机** | 同一天同用户结果不变（种子 = 用户 + 日期），不依赖穿搭记录频率 |
| 签文（60 字） | AI（`daily-fortune` Edge Function，小猫口吻） | 运势是娱乐内容，**没有真值**——AI 恰好擅长 |

AI 失败静默回退**算法签**（种子抽色 + 模板句），功能永不中断；当天已生成过直接读 `daily_fortune` 表，**一天一签不重复消耗额度**；签文只说吉不制造焦虑，界面带「仅为娱乐，请理性看待」。

## 五、架构

```
浏览器（React SPA · 移动端优先）
   │
   ├── 认证 ──► Supabase Auth（邮箱 + 密码，会话持久化）
   │
   ├── AI 识别 ─► Edge Function classify-clothing（持有 DeepSeek 密钥）
   │              校验登录态 + 图片归属 + 每日限额（ai_usage 表）
   │              失败静默降级 → 前端回退手动选择
   │
   ├── 取色 ──► Edge Function extract-palette（DeepSeek 视觉，12 色白名单）
   │              与录入识别共用每日限额；前端 canvas 像素佐证出真实
   │              hex / 占比（两审制），失败静默回退纯算法
   │
   ├── 搭配生成 ─► Edge Function propose-outfit（灵感图 + 衣橱清单 → ≤3 套）
   │              服务端白名单校验防幻觉（单品 ID ∈ 清单 + 槽位匹配），
   │              前端二次校验；长图合成复用工坊 Canvas 模块
   │
   ├── 每日签 ─► Edge Function daily-fortune（星座 + 城市 + 天气 → 幸运色 + 签文）
   │              无图片输入，仅登录态 + 限额；AI 失败回退算法签
   │              一天一签：当天已生成直接读库
   │
   ├── 数据 ──► Postgres × 6 表
   │              clothing（含 attributes jsonb）/ outfits / inspirations
   │              （含 palette jsonb + analysis text）/ fortune_profile /
   │              daily_fortune / ai_usage
   │              RLS: auth.uid() = user_id   ← 多账号隔离的唯一防线
   │
   └── 图片 ──► Storage 桶 style-diary
                  路径约定 {user_id}/{随机名}.jpg
                  桶级护栏：public · 单文件 ≤5MB · jpeg|png|webp

托管：Netlify（静态站点 · 一键发布 · 可回退到任意历史版本）
```

## 六、快速开始

```bash
npm install          # 安装依赖
npm run dev          # 启动，浏览器打开 http://localhost:5173/
```

首次运行前需要两件事（**详细图文步骤见 [配置与维护手册](README-SETUP.md) 第三节**）：

1. 在项目根目录创建 `.env.local`（已被 `.gitignore` 的 `*.local` 排除，不会进仓库）——复制仓库里的 **`.env.example`** 模板最快：

   ```bash
   Copy-Item .env.example .env.local        # macOS / Linux：cp .env.example .env.local
   ```

   ```ini
   VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=在这里粘贴 anon / publishable key
   ```

2. 打开 Supabase 控制台 → SQL Editor → 把 **`supabase/schema.sql`** 全文粘贴执行一次（脚本可重复执行，不会重复建表）。

3. （可选，推荐）启用 **AI 辅助录入**：需要注册 DeepSeek 开放平台拿一个 API Key，两三条命令完成部署——详细步骤见 [配置与维护手册 3.6 节](README-SETUP.md)。不配置也不影响使用，录入回到纯手动选择。

其他常用命令：

```bash
npm run typecheck    # 类型检查（当前 0 错误）
npm run build        # 打包到 dist/（产物约 336 KB）
npm run preview      # 本地预览打包结果
npm run lint         # ESLint
```

## 七、部署与日常发布

线上是 **Netlify 静态站点**。日常改完代码，在项目根目录跑**一条命令**即可（网址保持不变）：

```powershell
powershell -ExecutionPolicy Bypass -File .\update-online.ps1
```

它做两件事：`npm run build` → `npx netlify-cli deploy --prod --no-build --dir=dist`。

| 特性 | 说明 |
| --- | --- |
| 失败安全 | 任一环节失败**立刻中止**，线上仍是上一个正常版本，不会变坏 |
| 耗时 | 实测构建约 5 秒 + 上传上线约 20 秒 |
| 可回退 | Netlify 保留每次 deploy，出问题可一键回退到任意历史版本 |
| 换电脑恢复 | `npm install` → `npx netlify-cli login` → `npx netlify-cli link --id <站点ID>` |

> 长期维护也可以走 **Vercel + GitHub 自动部署**（`git push` 即上线），两种方式可并存，步骤见手册 6.2 / 6.4。

## 八、已知取舍与限制（诚实清单）

| 事项 | 现状与取舍 |
| --- | --- |
| **图片桶是 public** | 有意的取舍：省掉签名 URL 的复杂度与流量开销。缓解方式是文件名含随机串、目录不可列举。风险面是「拿到完整图片链接的人能看图」，若面向更大规模会换成 **private bucket + 签名 URL** |
| **忘记密码没有自助入口** | 界面未提供找回入口。出路：配自定义 SMTP 后启用重置邮件，或用管理接口改密码。这也是我下一步最想补的缺口 |
| **免费额度是共享的** | 所有注册账号共享 1GB 存储 / 500MB 数据库；已用「压缩 + 桶级护栏」把风险控制在可接受范围 |
| **AI 识别按次计费** | 走 DeepSeek API（单次实测 110~200 tokens，约几分钱）；两个函数（录入识别 + 取色）**共用**「登录校验 + 图片归属校验 + 每账号每日 50 次」三层护栏。函数未部署 / 密钥未配置时功能自动缺席，产品照常可用 |
| **读取是一次性全量** | 现在是一次 `select *` 拉全量并按时间倒序。数据量小的时候最简单，而且**搜索正是吃这份全量**在内存里零延迟过滤；规模上来后应先做分页 + 索引优化 |
| **没有自动化测试** | 目前靠 `tsc --noEmit`（0 错误）+ 手工验收。优先想补的是 **RLS 越权用例**（用 A 账号读写 B 的数据必须失败），因为它验证的是安全边界 |
| **免费域名与休眠** | `*.netlify.app` 在部分地区可能偏慢或受干扰；免费项目长期无访问会被暂停（数据不丢，控制台唤醒即可） |
| **降级是静默的** | AI 层挂了功能照常（回退算法顶着），但「AI 从未生效」也因此被掩盖——排障第一件事应是 F12 console 看降级警告。改进方向：色条加「算法 / AI 生成」角标 |
| **取色有一个开放案例** | 《玫瑰的故事》卡（竖排双图 + 暖背景）无色条，佐证两审制后仍未定位根因——如实披露，排查路径已记录（console → Functions Logs → 像素分布专项调参），拿到证据前不盲调参数 |
| **老单品名称不含颜色词** | AI 录入上线前的老数据搜「黑」搜不出它们——录入数据质量决定检索上限，属已知边界而非缺陷 |
| **连不了淘宝 / 唯品会** | 用户研究里呼声最高的需求之一（竞品评论区同样呼声成片），但电商平台没有面向个人开发者的「已购商品」接口——这是行业级的墙。现状「保存图片 → 上传」反而是最干净的路径：电商页截图混着价格、促销角标等杂质，还得裁剪 |
| **做不了虚拟试穿** | 用户研究高频建议，但虚拟试穿需要生成模型 + GPU 算力 + 单品标准平铺抠图，免费档的成本结构撑不起——知道边界在哪，也是能力 |
| **签签仅为娱乐** | 星座与运势没有科学依据，签文由 AI 生成、只说吉不制造焦虑，界面明确标注「仅为娱乐，请理性看待」；它提供的是「每天来看一眼」的轻互动，不是决策建议 |

## 九、项目结构

```
src/
├── pages/
│   ├── LoginPage.tsx            登录 / 注册
│   ├── WardrobePage.tsx         衣橱（搜索 + 搭配借道召回）
│   ├── OutfitWorkshopPage.tsx   搭配工坊（含 Canvas 长图合成）
│   └── InspirationWallPage.tsx  灵感墙（主色条 + 色名搜索 + 色点筛选 + 懒补齐）
├── components/
│   ├── ImageUpload.tsx          上传（压缩 → 上传云端 → 返回网址）
│   ├── BatchImportModal.tsx     批量导入（多选 → 自动处理 → 逐张确认）
│   ├── FortunePet.tsx           签签（悬浮猫头 + 对话式建档 + 每日签卡）
│   ├── Modal.tsx
│   ├── BottomNavigation.tsx
│   └── LegacyMigrationBanner.tsx 提示把旧本地数据导入云端
├── contexts/AuthContext.tsx     登录状态管理
├── hooks/
│   ├── useCloudData.ts          云端读写（一套通用 Hook 支撑全部数据表）
│   └── useLongPress.ts          长按 / 右键手势（删除入口）
├── lib/
│   ├── supabase.ts              Supabase 客户端
│   ├── imageStorage.ts          图片压缩、上传、删除
│   ├── classifyClothing.ts      AI 识别调用（超时兜底 / 失败静默降级 / 属性白名单）
│   ├── palette.ts               混合取色（边框先验 / 莫兰迪纪律 / 佐证两审制 / AI 点评）
│   ├── proposeOutfit.ts         搭配生成调用（候选筛选 + 前端二次白名单校验）
│   ├── composeOutfit.ts         搭配长图 Canvas 合成（工坊/灵感墙共用）
│   ├── fortune.ts               签签数据层（星座 / 天气 / 城市搜索 / 种子匹配）
│   ├── migrateLocalData.ts      旧本地数据迁移
│   ├── authErrors.ts            报错信息中文化
│   └── id.ts                    记录 id 生成
├── constants/categories.ts      分类与槽位定义
└── types/index.ts               数据类型

supabase/
├── schema.sql                   建表 + RLS + 存储桶策略 + AI 限额表 + 签签两表（可重复执行）
└── functions/classify-clothing/ Edge Function：AI 识别（密钥与限流都在服务端）
    functions/extract-palette/   Edge Function：取色色名 + 穿搭点评
    functions/propose-outfit/    Edge Function：搭配生成（白名单校验防幻觉）
    functions/daily-fortune/     Edge Function：每日签签文（无图，仅登录态 + 限额）
docs/screenshots/                首屏截图
public/                          站点图标与社交预览图（favicon.svg / og-cover.png）
README-SETUP.md                  配置与维护手册（370 行）
update-online.ps1                一条命令更新线上版本
```

## 十、文档

- **[README-SETUP.md](README-SETUP.md)** —— 配置与维护手册，10 个章节：结构总览 / 本地运行 / Supabase 配置 / 日常使用 / 换设备 / 部署到公网 / 必须知道的限制 / 常见问题 / 代码地图 / 长图排版参数。
  它面向**非技术使用者**编写，目标是「照着做就能跑起来、出问题能找到答案」——我把这份文档当成产品交付物的一部分，而不是附属品。

---

## English Summary

**STYLE DIARY** is a mobile-first personal outfit diary: photograph your clothing into a wardrobe, compose outfits into a magazine-style long image on a `<canvas>`, and collect inspiration images — with all data bound to an email account instead of a device.

- **Stack**: React 18 · TypeScript · Vite · Tailwind CSS · Supabase (Postgres / Auth / Storage) · Canvas · Netlify — running at **zero cost**.
- **Multi-account isolation** is enforced at the database (RLS `auth.uid() = user_id` + per-user storage folders), not by hiding keys — which is what makes self-service sign-up safe.
- **Image pipeline**: everything is downscaled to a 1600px long edge / JPEG q0.85 (>90% smaller), with a 5MB + image-only guardrail on the bucket, keeping the free 1GB tier sufficient (~3,000 photos).
- **AI-assisted input**: on upload, a DeepSeek vision model (called via a Supabase Edge Function that keeps the API key server-side) suggests category / accessory position / item name, pre-filling the form. It only suggests — never decides; any failure degrades silently to manual selection. Guardrails: auth check, own-storage-folder check, 50 calls/user/day cap.
- **Search & color palette**: in-memory client-side filtering across item names, categories, and outfit members (search a shirt → the outfits that used it come back too). Inspiration cards carry an auto-extracted color bar where segment width = color share: **AI names the colors (12-color whitelist), canvas pixels prove them** (≥1% evidence required, hallucinated colors rejected), all normalized by a Morlandi-style discipline (saturation ≤50%, lightness 30–75%, black/white exempt) — enabling color-dot filtering and color-word search, with a silent fallback to the pure algorithm.
- **"Dress like this" outfit proposals**: flip an inspiration card for an AI styling commentary, then let the AI assemble 1–3 outfits *from your own wardrobe* — with **double whitelist validation** (server + client: every proposed item ID must exist in the wardrobe and match its slot; hallucinated outfits are dropped whole).
- **Daily fortune pet**: a floating cat that builds your profile conversationally (city + birthday), then serves one fortune card a day — zodiac, lucky color, and wardrobe-item matching are all deterministic algorithms (seeded randomness: same day, same result), while the AI only writes the 60-char kitty-style copy; failures fall back to an algorithmic fortune, and each day costs at most one AI call (cached in `daily_fortune`).
- **Batch import**: pick up to 20 photos at once; they upload and classify in a concurrent queue, then you confirm them one by one with AI-prefilled names and categories — turning wardrobe onboarding from N×30s of typing into a one-minute review.
- **Ship & operate**: one command builds and publishes to production in ~25s, never corrupting the live version on failure; deploys are rollback-able; a 370-line manual lets a non-technical user configure and maintain it.

> Personal project — no license attached yet; the code is shared for reference and portfolio purposes.

