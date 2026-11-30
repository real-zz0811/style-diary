# STYLE DIARY · 配置与维护手册

> 这份文档记录了这个项目从「只能在自己电脑上跑」到「一个带账号、数据存云端、任何设备都能用的网站」需要做的全部事情。
> 遇到任何问题，先来这里找答案。

---

## 一、这个东西现在是什么结构

```
你的浏览器
   │
   ├── 网页界面（React + TypeScript + Tailwind）   ← 代码在 src/
   │
   └── 通过账号密钥访问 ──► Supabase 云端（新加坡 / 东京机房）
                                ├── 数据库：衣橱单品、搭配记录、灵感
                                ├── 账号系统：邮箱 + 密码
                                └── 图片存储：单品照片、搭配长图
```

**关键点**：照片和文字**都存在 Supabase 云端**，跟你的账号绑定。
所以——关掉浏览器、重启电脑、换一台设备、重装系统，只要还记得账号密码，登进去东西就都还在。

---

## 二、本地运行（开发时用）

```bash
npm install       # 第一次或换电脑后执行
npm run dev       # 启动，然后浏览器打开 http://localhost:5173/
```

其他常用命令：

```bash
npm run typecheck   # 检查类型错误
npm run build       # 打包出 dist/ 文件夹（部署用）
npm run preview     # 本地预览打包结果
```

> ⚠️ **重要**：`http://localhost:5173/` 这个地址**只有在 `npm run dev` 运行着的时候才能打开**。
> 它不是永久网址。想要一个随时能开的固定网址，看第六节「部署到公网」。

---

## 三、Supabase 配置（只需做一次）

### 3.1 注册与建项目

1. 打开 https://supabase.com ，用 GitHub 账号或邮箱注册
2. 点 **+ New project**，填写：
   - **Name**：随意，例如 `style-diary`
   - **Database Password**：点 Generate 生成后**保存好**（日常使用用不到，但别丢）
   - **Region**：⚠️ **选 `Southeast Asia (Singapore)` 或 `Northeast Asia (Tokyo)`**，离国内近，速度快
   - **Pricing Plan**：Free
3. 点 **Create new project**，等 1～2 分钟初始化完成

### 3.2 取得两个配置值

**路线 A：右上角 Connect 按钮**（最快）

1. 点项目页面右上角的 **Connect**（图标像插头/连接）
2. 左侧四个标签里点 **Framework**
3. 下方 **Follow these steps → 2 Add files** 的标签行里点 **`.env.local`**
4. 点那个代码块**右侧的复制图标**（会整段复制），或鼠标框选整段后按 Ctrl+C，粘贴到记事本就能看到完整的两行值

> ⚠️ 这个弹窗里的**框架下拉框默认可能是 Next.js**，那样变量名会显示成 `NEXT_PUBLIC_SUPABASE_URL` /
> `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`。**名字不重要，值才是重点** —— 把 `=` 后面的值复制到我们
> 项目的 `.env.local` 里对应变量即可。想看 Vite 风格的名字，把下拉框切成 `Vite`/`React` 即可。

**路线 B：直连设置页**

打开 https://supabase.com/dashboard/project/kjrudrlhcynhfnsuqfds/settings/api-keys

- 新版界面：**Publishable key** 区块就是它（`sb_publishable_…`）
- 若看不到，点同页的 **Legacy API keys** 标签，里面的 **anon / public** 那一行（`eyJ…`）也一样能用

| 要复制的 | 长什么样 | 用途 |
|---|---|---|
| **Project URL** | `https://xxxxxxxx.supabase.co` | 定位你的项目 |
| **anon / publishable** key | 以 `eyJ` 开头的一长串，或 `sb_publishable_` 开头 | 前端访问密钥 |

> ❌ **不是**这两个的，都别填：`sb_secret_…`（管理员密钥）、项目 ID（如 `kjrudrlhcynhfnsuqfds` 这种短串）、数据库密码。

> 🔒 **安全说明**：这两个值**设计上就是可以公开的**，写在前端代码里也不会让别人偷走你的数据 ——
> 真正的隔离由数据库的「行级安全策略」保证：每个账号只能读写属于自己的那些记录。
>
> ❌ 但同一个页面里的 **service_role / secret key 绝对不要外传、也不要写进前端**，那是管理员级别的万能钥匙。

### 3.3 写入本地配置文件

在项目根目录创建文件 **`.env.local`**（这个文件已被 `.gitignore` 排除，不会被上传到 GitHub）：

```ini
VITE_SUPABASE_URL=https://xxxxxxxx.supabase.co
VITE_SUPABASE_ANON_KEY=在这里粘贴你的 anon / publishable key
```

> `VITE_SUPABASE_ANON_KEY` 这个名字一直有效；如果你更喜欢新控制台的名，
> 写 `VITE_SUPABASE_PUBLISHABLE_KEY=...` 也认（两个都写时以 `ANON_KEY` 为准）。

改完必须**重启** `npm run dev` 才会生效。

### 3.4 创建数据库表和存储桶

1. Supabase 控制台左侧 → **SQL Editor** → **New query**
2. 打开本项目的 `supabase/schema.sql`，**全部内容复制粘贴进去**
3. 点 **Run**，看到 "Success. No rows returned" 就成功了

这段脚本会创建：
- 三张表：`clothing`（单品）、`outfits`（搭配）、`inspirations`（灵感）
- 每个账号只能访问自己数据的**行级安全策略**
- 一个名为 `style-diary` 的图片存储桶（含"只能上传到自己目录"的限制）

> 这个脚本可以**重复执行**，不会重复建表或报错。

### 3.5 关掉邮箱验证（建议）

左侧 **Authentication → Providers → Email** → 把 **Confirm email** **关闭**。

原因（按重要性）：

1. **内置邮件服务只允许发到"团队成员邮箱"**。未配置自定义 SMTP 时，Supabase 官方文档写明：*"Supabase Auth will refuse to deliver messages to addresses that are not part of the project's team … All other addresses will fail with the error message `Email address not authorized`"*。也就是说，除非注册用的邮箱恰好是你 Supabase 组织成员名单里的邮箱，那封确认邮件**根本发不出去** —— 账号永远停在"未确认"状态，界面看着注册成功，却一直登不进去，而且重发也没用。
2. **每小时最多 2 封**（官方 Rate limits 页：*"2 emails per hour with the built-in email provider"*），官方对送达率与可用性不做任何保证，进垃圾箱很常见。
3. **本项目没有"补发确认邮件 / 忘记密码"页面**，邮件一旦没收到就没有任何自救入口。

关掉之后，注册请求会直接带回登录会话，注册完马上就能用。

> ⚠️ 关掉它只是不再校验"这个邮箱真的属于你"。安全防线在别处：三张表的 RLS 策略（`auth.uid() = user_id`）保证每个账号只看得到自己的记录，Storage 只能写入 `{自己 user_id}/` 目录；桶上还设了**单文件 5MB 上限 + 图片类型白名单**，避免有人用注册来的账号灌满你的免费额度。

**谁来注册？两种做法，二选一：**

- **开放注册（本项目当前的选择）** —— 保持 **Allow new users to sign up** 为开启，任何拿到网址的人都能建账号。适合"自己和朋友一起用"的私人小工具：每个账号的数据互相隔离，朋友看不到你的东西；代价是大家**共享**你的免费额度（1GB 存储 / 500MB 数据库）。
- **只给自己或固定几个人用** —— 等需要的人都注册完，再到 **Authentication → Sign In / Providers → 关掉 "Allow new users to sign up"**。此后没人能注册，但**已有账号照常登录、数据一条不少**；以后想加人再开一次即可。

### 3.6 启用 AI 功能（可选，推荐）

AI 功能有**两个**，共用同一个 DeepSeek Key 和「每账号每日 50 次」限额：

- **AI 辅助录入**（classify-clothing）：上传衣服照片后自动识别分类和名称；
- **灵感主色条**（extract-palette）：灵感墙卡片底部自动提取的色卡（AI 出色名 + 浏览器像素佐证出真实色值与占比）。

**不启用也完全不影响产品使用**，录入回到纯手动选择、灵感卡不显示色条。整段流程约 10 分钟。

**它需要花一点钱吗？** 走 DeepSeek 的 API 按次计费，单次实测 110~200 tokens（约几分钱人民币），自己用 + 朋友偶尔用，一个月通常不到一块钱。已内置**每账号每日 50 次**的调用上限（两个功能共用同一份计数，存在数据库里，改不了）。

三步：

1. **拿 DeepSeek API Key**
   到 DeepSeek 开放平台（https://platform.deepseek.com）注册 → 充值几块钱（或看是否有免费额度）→ **API Keys** 页面创建一个 Key（形如 `sk-xxxxxxxx`），复制保存。Key 只显示一次，关掉页面就找不回了。

2. **把 Key 存进 Supabase（两条命令）**
   本项目根目录执行（要先装一次 CLI，见 6.4 节的说明，装过就跳过）：

   ```bash
   npx supabase login        # 只需一次：浏览器里授权你的 Supabase 账号
   ```

   然后**把本地项目关联到你的 Supabase 项目**（同样只需一次；项目 ID 就是控制台网址里 `project/` 后面那串字符）：

   ```bash
   npx supabase link --project-ref xxxxxxxxxxxxxx
   ```

   最后存入密钥：

   ```bash
   npx supabase secrets set DEEPSEEK_API_KEY=sk-你的key
   ```

   Key 存在 Edge Function 的服务端 secrets 里，**前端代码和浏览器里永远不会出现它**。

3. **部署函数 + 补一张表**

   ```bash
   npx supabase functions deploy classify-clothing
   npx supabase functions deploy extract-palette
   npx supabase functions deploy propose-outfit
   npx supabase functions deploy daily-fortune
   ```

   然后回到 Supabase 控制台 → **SQL Editor**，把 `supabase/schema.sql` **全文重跑一遍**（脚本可重复执行，本次新增的是 `ai_usage` 计数表、inspirations 的 `palette`/`analysis` 列、clothing 的 `attributes` 列，以及签签的 `fortune_profile`/`daily_fortune` 两张表，原有数据不受影响）。

**验证（录入）**：`npm run dev` 打开本地 → 登录 → 衣橱添加单品 → 传一张衣服照片 → 分类按钮区域出现「AI 识别中…」，两三秒后变成「AI 已识别，点击可修改」，且分类已预选。

**验证（色条）**：灵感墙存一张穿搭参考图 → 保存后卡片底部出现一条色卡，色段宽度与图中颜色占比大致对应；搜颜色词（如「黑」「粉」）或点色点能筛出卡片。**注意**：一张卡没有色条不算失败（AI 层静默降级到纯算法，或该图取色为空）——排查见下面第三条。

**验证（翻面与搭配）**：灵感墙点一下卡片翻到背面 → 显示一段 AI 穿搭点评（没有点评会先「生成中…」，失败显示色板速览兜底）→ 点背面的「照着搭一套」→ 底部弹出 1~3 套组合的横滑轮播（长按可删掉不想要的，剩下的点「保存到工坊」进历史搭配）。衣橱为空时提示先去添加单品。

**验证（签签）**：任意页面右下角出现一只会呼吸的悬浮猫头 → 点开后第一次是「签签」的对话式建档（选城市 → 选生日，星座会实时预览）→ 之后每次点击直接弹出今日穿搭签（星座 + 幸运色 + 签文 + 匹配到的衣橱单品；衣橱里没有幸运色单品时显示种草版）。签文带「仅为娱乐，请理性看待」的小字。AI 不可用时自动回退算法签（功能不中断，颜色和签文由本地种子随机生成，同一天结果不变）。

如果一直停在「识别中」或没出现任何标记（静默回退了手动），到浏览器控制台看 warning 日志，或检查：

- `npx supabase functions list` 里有没有 `classify-clothing`、`extract-palette`、`propose-outfit` 和 `daily-fortune`；
- secrets 是否 set 成功（命令会有输出）；
- schema.sql 是否执行过（报错会提示 `ai_usage`、`palette` 列或 `fortune_profile` 表不存在）。

**成本护栏**（已内建，不用配置）：四个函数都校验登录态、只处理调用者自己 Storage 目录下的图片（`daily-fortune` 无图片输入，仅校验登录态与限额）、每账号每天合计最多 50 次。想调整上限，改函数顶部 `supabase/functions/*/index.ts` 的 `DAILY_LIMIT` 后重新 deploy 即可。签签本身另有「一天一签」设计：当天已生成过就直接读库，不重复调 AI。

---

## 四、日常使用

1. 启动服务：`npm run dev`（或访问部署后的网址）
2. 首次使用点「注册」创建一个账号
3. 之后每次打开，只要还处于登录状态就**直接进**，不用重新登录
4. 万一登录失效（比如清过浏览器数据），重新输邮箱密码登进去，**内容一条都不会少**

右上角的 ⤴ 图标是**退出登录**。

**删除记录**：在衣橱、灵感墙、搭配工坊里，**手机长按图片**或**电脑在图片上点右键**，会弹出确认框；确认后记录和它在云端的图片会一起清理（不可撤销）。删除搭配只会删掉那条记录和它的合成长图，组成它的单品照片属于衣橱里的单品，不会被删。

**从旧版本搬数据**：如果浏览器里还留着老版本（纯本地存储）的数据，登录后页面顶部会出现一条「检测到本机有 N 条旧记录尚未上云」的横幅，点「导入到云端」即可连同图片一起搬到云账号下。全部成功才会清掉本地旧数据；中途失败会保留原数据，可以再点一次重试。

---

## 五、换设备 / 换浏览器

在任意设备打开网址 → 输入**同一个邮箱和密码** → 你的衣橱、搭配、灵感全都在。

这就是接云端账号的核心价值：数据跟着账号走，不跟着设备走。

---

## 六、部署到公网（获得固定网址）

做完这一步，你就能像用其他网站一样，不受"有没有开着 dev 服务"限制。

### 6.1 打包

```bash
npm run build      # 产出 dist/ 文件夹
```

### 6.2 托管（二选一，都免费）

**方式 A：Netlify Drop（最快，不用懂 git）**
1. 打开 https://app.netlify.com/drop
2. 把整个 **`dist` 文件夹**拖进去
3. 等几秒，得到一个固定网址，如 `https://xxxx.netlify.app`
4. 按提示**认领站点**（Claim / 登录），否则站点不可管理、也容易丢

> ✅ **你的站点已经用这个方式上线了，不用重新做**：
> - 网址：<https://peppy-starship-0a036b.netlify.app>
> - 站点名：`peppy-starship-0a036b`　Site ID：`52b4591d-245e-48ce-aa90-cf2a8ede0823`（已认领）
> - 日常更新**不用再拖文件夹**，直接用 6.4 的**方式②一条命令**即可（网址保持不变）。

> 代价：**以后每次改代码，都要重新 `npm run build` + 重新拖一次**（它不会自动更新）。

**方式 B：Vercel + GitHub（推荐长期用：改完只需 `git push`，自动上线）**

一次性投入约 10 分钟，之后日常更新只有一条命令。

1. **在 GitHub 建一个空的私有仓库**：https://github.com/new
   - Repository name 随便起，比如 `style-diary`；可见性选 **Private**
   - ⚠️ 三个初始化选项（Add a README file / Add .gitignore / Choose a license）**都不要勾**，否则会和本地已有的提交历史冲突
2. **把本地仓库连上去并首次推送**（在本项目目录执行，`你的用户名` 换成你的 GitHub 用户名）：
   ```bash
   git remote add origin https://github.com/你的用户名/style-diary.git
   git push -u origin main
   ```
   首次推送会**弹出浏览器窗口**让你登录 GitHub 并授权（本机 git 走的是 `credential.helper=manager`，不需要手动生成 token）。
3. **Vercel 导入**：https://vercel.com → 用 **Continue with GitHub** 登录 → Add New… → Project → 选中该仓库 → Import
   - Framework Preset 会自动识别为 **Vite**；确认 Build Command = `npm run build`、Output Directory = `dist`
   - 展开 **Environment Variables**，按 `.env.local` 里的**同名同值**加两条（值不要加引号）：`VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`
   - 点 **Deploy**，约 1 分钟得到 `https://xxxx.vercel.app`
4. **以后更新**：
   ```bash
   git add -A; git commit -m "改了什么"; git push
   ```
   Vercel 自动重建并部署（约 1 分钟）—— **不用本地 build，也不用再拖文件夹**。

> ⚠️ 三个容易踩的坑
> 1. `.env.local` **已被 `.gitignore` 忽略**（规则 `*.local`），密钥不会进 GitHub —— 别用 `git add -f` 把它硬推上去。
> 2. Vercel 的环境变量是**构建时**注入的，**改完变量必须 Redeploy 一次**才生效。
> 3. `*.vercel.app` / `*.netlify.app` 这类免费域名在部分地区访问可能偏慢或受干扰；朋友反馈打开慢的话，可绑自己的域名（Vercel → Settings → Domains 添加域名并按提示配 DNS），**绑完记得把新域名填进 Supabase 的 Site URL**。

> 两种方式可以**并存**：Vercel 作为日常更新用的主站，旧 Netlify 站点先留着当备份，等新站自测通过再停用。

### 6.3 部署后要做的四件事

1. **确认环境变量进了构建产物**（`VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`）
   Vite 的环境变量是**构建时**写进代码的，不是运行时读取，所以两种托管方式要求不同：
   - **Netlify Drop（拖 `dist`）**：只要拖之前 `.env.local` 里两个变量都有值、并且是**配好之后**跑的 `npm run build`，密钥就已经在包里了 —— Netlify 面板不用配任何东西。
   - **Vercel**：必须在 **Environment Variables** 里填好这两个变量再部署，否则线上只会显示「尚未接入云端账号」（改完变量要 **Redeploy** 一次才生效）。
   自检：打开线上网址能正常看到登录页，就说明变量生效了。
2. **配置回调地址**：Authentication → URL Configuration → 把线上域名（如 `https://xxxx.netlify.app`）填进 **Site URL**。
3. **确认注册策略**：本项目走**开放注册**，`Allow new users to sign up` 保持开启即可 —— 朋友打开网址 → 点「注册」→ 填邮箱密码 → 立刻能用（因为 3.5 已关掉 Confirm email，不用收邮件）。想改成一注册完就关门，见 3.5 的两种做法。
4. **确认站点是「公开访问」**（⭐ 最容易漏、后果最严重）
   Netlify 站点面板 → **Site configuration → Access & security**（新版界面可能是 **Visitor access**）→ 必须选 **Public / 任何人都能访问**。
   如果开着 **"Require login / Only team members"**（API 里的 `sso_login: true`），**外人打开你的网址只会看到一个 401 登录跳转页**，而你自己的浏览器里带着登录态、打开却一切正常 —— 极易误判成"已经上线成功了"。
   自检：用**无痕窗口**打开线上网址（或手机流量 / 另一台设备），能看到登录页才算通过。
   > 已处理：本站点的 `sso_login` 已关闭。注意 Netlify 的**账号级** `site_sso_login` 对新建站点默认仍可能是开启的，每次新建站点都要回头检查这一项。

### 6.4 以后改了代码，怎么更新线上版本？

**先记住一句话：本地改代码不会影响已经部署的站点。** 线上跑的是"你上次发布的那一份拷贝"，它不会自己变，也**不会因为你改了本地文件而失效** —— 只是**停留在旧版本**，直到你重新发布一次。

三种更新方式，按需要选：

| 方式 | 每次要做什么 | 网址会变吗 | 适合 |
|---|---|---|---|
| **① 手动重拖**（沿用现在的 Netlify 站点） | `npm run build` → 打开**你自己站点的 Deploys 页** → 把 `dist` 拖进 "Drag and drop your site output folder here" | 不变 | 偶尔改一次 |
| **② Netlify CLI**（✅ 已配好，见下方） | 在项目目录跑一条命令：`powershell -ExecutionPolicy Bypass -File .\update-online.ps1` | 不变 | 想要"一条命令"搞定，又不碰 GitHub |
| **③ Vercel + GitHub** | `git add -A; git commit -m "…"; git push` | 不变（首次上线才是新网址） | 长期维护 |

> ⚠️ **最容易踩的坑**：更新时**不要**再打开 `app.netlify.com/drop` 拖一次 —— 那会**新建一个站点、得到一个新网址**，老网址仍停在旧版本，你会以为更新了其实没有。正确入口是**你自己站点的 Deploys 页面**。
>
> ⚠️ **站点必须认领**：Netlify 的匿名拖拽部署属于临时项目（官方 CLI 文档：`--allow-anonymous` 创建的临时站点需在 **1 小时**内认领）。如果当时没登录/没认领，站点可能被回收 —— 那才是真的失效。先去 Netlify 面板确认能看到并管理这个站点。
>
> 💡 换网址/换域名**不影响数据**：账号、衣橱、图片全在 Supabase 里，跟网址无关，朋友换到新网址登录即可，数据一条不少；只是**要把新域名填进 Supabase → Authentication → URL Configuration 的 Site URL**。
>
> 💡 手动部署也有历史版本：Netlify 会保留每次 deploy，出问题可在 Deploys 列表里点 **Publish deploy** 一键回退到上一个正常版本。

#### 方式②（Netlify CLI）已经配好了 —— 以后用这一条命令

一次性配置**已完成**：`netlify-cli` 装在项目依赖里、CLI 已登录（`niao811@qq.com`）、项目已关联到站点 `peppy-starship-0a036b`（关联记录写在 `.netlify/state.json`，已被 gitignore，不进 git）。

**以后每次改完代码，在项目目录跑这一条就够了**：

```powershell
powershell -ExecutionPolicy Bypass -File .\update-online.ps1
```

它做两件事：① `npm run build` ② `npx netlify-cli deploy --prod --no-build --dir=dist`。
任一环节失败会**立刻中止**，线上仍是上一个正常版本、不会变坏；成功会打印 `Production URL: https://peppy-starship-0a036b.netlify.app`（**网址不变**）。
实测：构建约 5 秒、上传 + 上线约 20 秒。

> 💡 **脚本必须保存为 `UTF-8 with BOM`**：脚本里的中文在 Windows PowerShell 5.1 下若没有 BOM 会被按 ANSI 解码，多字节序列会吃掉后面的引号/大括号，直接报 `缺少右"}"` 之类的语法错误（内容看起来完全正常，所以很难自己发现）。用 VS Code 右下角编码菜单选 **UTF-8 with BOM** 再保存。

> 💡 **为什么加 `--no-build`**：不加的话 Netlify 侧会**再跑一遍 `npm run build`**（因为站点面板里配了构建命令），白白多花时间；我们本地已经构建好，直接上传即可。

**换电脑 / 重装系统后怎么恢复**（3 条命令，网址依然不变）：

```powershell
npm install                                                      # 装回 netlify-cli
npx netlify-cli login                                            # 浏览器里点 Authorize
npx netlify-cli link --id 52b4591d-245e-48ce-aa90-cf2a8ede0823   # 关联回原站点
```

查状态：`npx netlify-cli status`，应显示 `Current project: peppy-starship-0a036b` 与 `Project URL: https://peppy-starship-0a036b.netlify.app`。

---

## 七、必须知道的几个限制

| 事项 | 说明 |
|---|---|
| **免费额度** | 数据库 500MB、文件存储 1GB、5 万月活用户。**所有注册账号共享这一份额度**（朋友上传的照片也算在你头上）；按压缩后 200~400KB/张估算，1GB 约能放 3000 张（以官网当前条款为准） |
| **注册策略** | 默认**开放注册**：拿到网址的人都能建账号，但每个账号的数据互相隔离；桶上已设「单文件 ≤5MB + 仅图片类型」护栏，防止有人拿注册账号灌满额度。想关掉见 3.5 |
| **多账号隔离** | 三张表是 `auth.uid() = user_id` 策略，Storage 按 `{user_id}/` 目录隔离 → 朋友只能看到自己写的记录、自己传的图，看不见你的 |
| **闲置暂停** | 免费项目长期无人访问会被自动暂停，**数据不会丢**，登录控制台点一下即可唤醒 |
| **图片自动压缩** | 上传的图片和搭配长图会自动压到长边 1600px / JPEG 质量 0.85，体积减少 90% 以上，显示效果几乎无差别 |
| **删除记录** | 手机长按图片 / 电脑在图片上点右键即可删除，记录与云端图片一起清理；图片删不掉只会留一条控制台警告，不影响记录本身已删除 |
| **图片残留** | 若发现"删了记录、云端图片还在"，几乎都是 `storage.objects` 少了 select 策略（删除接口内部要先读到目标对象才会动手），把最新 `supabase/schema.sql` 重跑一遍即可。历史遗留的孤儿图片在 Supabase → Storage 里手动清理 |
| **密码** | 忘记密码目前**没有自助入口**（界面未提供，内置邮件也发不出去）。三条出路：① 让朋友务必记牢密码；② Supabase 控制台 → Authentication → Users 删掉该账号让他重新注册（表上写了 `on delete cascade`，**他的数据会一起被删**）；③ 配自定义 SMTP 后启用重置邮件，或用 service key 调管理接口改密码 |

---

## 八、常见问题

**Q：登录进去后一片空白 / 一直转圈？**
A：多半是没执行 `supabase/schema.sql`（表不存在），或者 anon key 填错了。按 F12 打开 Console 看红色报错。

**Q：注册后提示「邮箱还没验证」？**
A：第三节 3.5 没关掉 Confirm email。去 Supabase 关掉，或者去邮箱点确认链接。

**Q：删了记录之后，云端 Storage 里怎么还能看到那张图？**
A：说明 `storage.objects` 上缺少 select 策略。Storage 的删除接口会先查一次目标对象的元数据（受 RLS `select` 策略约束），查不到候选对象时它会**返回 200 + 空数组**、不报错也不删任何东西 —— 所以界面上一切正常，图片却留在了桶里。解决：把最新的 `supabase/schema.sql` 重新粘进 SQL Editor 跑一遍（脚本可重复执行），之后再删记录就会连图片一起清掉。
清理历史遗留的孤儿图片请在 Supabase → Storage → `style-diary` 界面里删，**不要用 SQL 删 `storage.objects` 的行**：官方明确说明那只删元数据，文件依旧留在底层存储里继续占额度。

**Q：朋友注册后能看到我的衣橱吗？**
A：看不到。`clothing` / `outfits` / `inspirations` 三张表的策略都是 `auth.uid() = user_id`，Storage 只能读写 `{自己 user_id}/` 目录 —— 朋友登录后看到的是一个空白、但属于他自己的日记，你的记录和图片都不会出现。唯一的例外是图片桶为 public：**任何拿到某张图完整网址的人都能打开它**，但文件名带随机串、目录也无法被列举（实测用 anon key 列举返回空），所以正常使用不会互相看到。

**Q：开放注册会不会被陌生人滥用？**
A：最坏情况是有人拿假邮箱注册一个账号 —— 他只能操作自己的数据，碰不到你的任何记录；实际影响仅限于共享的免费额度被占用，而桶上已经有「单文件 ≤5MB + 仅图片类型」的护栏。真遇到可疑账号，到 Authentication → Users 删掉它（会连带删除其数据），或直接关掉 `Allow new users to sign up`。

**Q：以前浏览器里存的数据去哪了？**
A：旧数据仍在浏览器的本地存储里，未被删除。登录后页面顶部会出现「检测到本机有 N 条旧记录尚未上云」的横幅，点「导入到云端」即可把它们连同图片一起搬到云端账号下（实现见 `src/lib/migrateLocalData.ts` 与 `src/components/LegacyMigrationBanner.tsx`）。全部导入成功才会清掉本地旧数据，失败会保留以便重试。

**Q：想删掉一条记录怎么操作？**
A：手机**长按**图片、电脑在图片上**点右键**，弹出确认框后点「删除」。如果长按没反应，试试按住别动约半秒（手指稍微移动会被当成滚动页面而取消）。

**Q：`localhost:5173` 打不开或端口变成 5174 了？**
A：5173 被别的程序占用时 Vite 会自动换端口。注意**不同端口/域名属于不同站点，登录状态不通用**，重新登录即可。

**Q：想把数据导出保存一份？**
A：可到 Supabase 控制台 → Table Editor 逐表导出 CSV，或使用 Database → Backups。

---

## 九、代码结构

```
src/
├── pages/
│   ├── LoginPage.tsx          登录 / 注册
│   ├── WardrobePage.tsx       衣橱
│   ├── OutfitWorkshopPage.tsx 搭配工坊（含长图合成）
│   └── InspirationWallPage.tsx 灵感墙
├── components/
│   ├── ImageUpload.tsx        上传（压缩 → 上传云端 → 返回网址）
│   ├── Modal.tsx
│   ├── BottomNavigation.tsx
│   └── LegacyMigrationBanner.tsx  提示把旧本地数据导入云端
├── contexts/
│   └── AuthContext.tsx        登录状态管理
├── hooks/
│   ├── useCloudData.ts        云端读写（衣橱 / 搭配 / 灵感三个 hook）
│   └── useLongPress.ts        长按 / 右键手势（删除入口）
├── lib/
│   ├── supabase.ts            Supabase 客户端
│   ├── imageStorage.ts        图片压缩、上传、删除
│   ├── classifyClothing.ts    AI 识别调用（3.6 节，失败静默回退手动）
│   ├── palette.ts             混合取色 + 穿搭点评（AI 色名 × 像素佐证，失败静默回退纯算法）
│   ├── proposeOutfit.ts       照着搭一套：候选筛选 + AI 组套 + 双重白名单校验
│   ├── composeOutfit.ts       搭配长图 canvas 合成（工坊与灵感墙共用）
│   ├── migrateLocalData.ts    旧本地数据迁移
│   ├── authErrors.ts          报错信息中文化
│   └── id.ts                  记录 id 生成
└── types/index.ts             数据类型

supabase/
├── schema.sql                 数据库建表脚本（第三节 3.4 / 3.6 用）
└── functions/classify-clothing/ AI 识别函数（3.6 节部署）
    functions/extract-palette/   取色色名函数（3.6 节部署，与识别共用限额）
```

---

## 十、搭配长图的排版参数

长图由 Canvas 在浏览器里合成（`OutfitWorkshopPage.tsx` 顶部常量）。想微调打开这个文件改常量即可：

| 常量 | 作用 |
|---|---|
| `MAIN_IMAGE_WIDTH` / `MAIN_IMAGE_HEIGHT` | 主体单品绘制尺寸（400×500） |
| `CANVAS_PADDING` / `CANVAS_BORDER` | 画布内边距与边框 |
| `ACCESSORY_SIZE` | 配饰浮层大小（150px） |
| `ACCESSORY_GAP` | 配饰与主体图的间隙。**改成负数**可得到"骑在主体边缘"的杂志叠压效果，且不会越出画布 |
| `ACCESSORY_UPPER_RATIO` / `ACCESSORY_LOWER_RATIO` | 配饰的垂直位置（0.25 = 上部四分之一处） |
