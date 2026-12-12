# 演示图来源与复现

四张基础图使用 ImageGen 的新图生成模式创作，没有输入用户照片或竞品截图。以下提示词按原文保留。图像生成有随机性，复现实验请直接使用仓库内的 WebP 文件。可在[首页](https://watermarkremovernow.com/)体验示例，在[修复实验室](https://watermarkremovernow.com/repair-lab/)查看对照图。

## 文件位置

| 场景 | 编辑用基础图 | 使用位置 |
| --- | --- | --- |
| 海边露营车 | [van.webp](../public/samples/van.webp) | 首页对比、蓝天实验、挑战 |
| 金毛犬 | [pet.webp](../public/samples/pet.webp) | 角落日期、毛发与织物实验、挑战 |
| 雪山湖泊 | [summit.webp](../public/samples/summit.webp) | 日期指南、湖岸实验、挑战 |
| 运动鞋 | [studio.webp](../public/samples/studio.webp) | 入门步骤、鞋带实验、挑战 |

基础图经本地适配和压缩后以 1280 × 960 保存。`public/samples/*-sm.webp` 为小缩略图，`public/preview/` 为响应式资源。脚本以基础图为输入，版本库保留可以复核的对比图、实验裁图和选区。

- [hero-demo.mjs](../scripts/hero-demo.mjs) 使用[演示图层](../public/brand/overlay.svg)为露营车叠加示例标记，以已知选区调用站内修复算法。首页右侧展示这次运算的结果，脚本会拒绝与干净原图字节完全相同的替代品。响应式预览有额外压缩，像素评估在压缩前完成。
- [repair-lab.mjs](../scripts/repair-lab.mjs) 裁切四个场景，加入相同日期与阴影，输出实验参考图、两种选区、结果、CSV 和 ZIP。日期模板提供已知真值，用户自己描边的得分可能不同。
- [photos.ts](../components/studio/photos.ts) 创建可实际编辑的示例。首页步骤插图只解释操作顺序。挑战使用公开样图和独立的交互星标。
- [build-previews.mjs](../scripts/build-previews.mjs) 生成响应式图片。[social-card.mjs](../scripts/social-card.mjs) 生成五张 1200 × 630 分享封面。二维码和个人前后卡片由用户设备上的 [postcards.ts](../components/studio/postcards.ts) 绘制。

用 `npm run test:lab` 核对现有文件。如果有意更换基础图或修复算法，依次执行下面的命令并审核数据、文字和画面。请在项目根目录操作。

```sh
node --experimental-strip-types scripts/hero-demo.mjs
node --experimental-strip-types scripts/repair-lab.mjs
npm run images:previews
npm run cards
npm test
npm run screens
```

## 海边露营车提示词

```text
Use case: photorealistic-natural. One gorgeous full-bleed landscape travel photograph for an interactive photography tool. Aspect ratio 4:3. A sun-yellow and ivory two-tone vintage late-1960s camper van parked on a dusty golden cliff above a spectacular sparkling turquoise Mediterranean sea. The van with a simple white long surfboard strapped to its roof rack is the hero in the lower center, turned slightly toward camera, front faces RIGHT with charming round headlights. See both wheels and all of the van, it takes up 58 percent of the image width and the right front is at x=84%. Beyond it on the right rocky coastal cliffs with stone pines and layered distant headlands descending to the sea. The left half behind it is open saturated deep blue sea grading into aqua in the cove, clean azure sky with a few airy white clouds on top. Blurred wildflowers and straw colored coastal grass at the extreme foot of frame. Real analog premium summer expedition magazine photography, optimistic road-trip, warm direct late afternoon light, strong natural contrast and rich clarity. Vivid golden yellow against cobalt sky and blue water, subtle 35mm grain. Realistic proportions and beautiful composition with room around the van. No people, no graphic overlays, absolutely no letters or writing, no brand or emblem on van, no watermark, no text, no panels or frames.
```

## 其余三张图的提示词

将下面模板中的 `${subject}` 替换为对应的主体段落，分别生成三张独立图片。

```text
Use case: photorealistic-natural. A single full bleed 4:3 horizontal photo to be a demonstration image for a photography editor. ${subject} Real photography, impeccable natural rendering, bold charismatic focused composition that reads well at tiny sizes. No text, no logos, no watermark, no frame.
```

### 金毛犬

```text
Charming close-up portrait of a happy golden retriever with head tilted wearing a simple vibrant red bandana on an alpine summer meadow full of white daisies. A distant hill with blue hazy mountains, vivid sky. Looking toward viewer, face and pink tongue just right of center, fluffy ears caught in wind, eyes sparkling, real soft fur texture. Blurry green in bottom left. Warm crisp sunlight. Real cheerful modern editorial lifestyle photograph.
```

### 雪山湖泊

```text
Beautiful real expedition photograph of a tiny person wearing a bright warm orange jacket with small backpack, standing on foreground rock looking away from camera at a sublime jagged snowy pink and peach sunlit alpine mountain peak reflected in an intensely turquoise glacial lake. The mountains form a strong graphic diagonal. Luminous cool blue shadows on left, dark pine trees along shore, pastel blue sky. High-end adventure photography. Sharp and calm.
```

### 运动鞋

```text
A single modern premium cream leather and coral-orange athletic sneaker with white flat laces, pale gum sole, no branding, in perfect side profile facing to the left. Product editorial still life shot on a vivid monochrome warm peach-orange cyclorama backdrop and floor with a graphic diagonal sun shadow extending to the right. The one shoe sits on a low rectangular matching plinth, centered in frame, taking up 69% of width. Tactile suede, stitching, powerful natural daylight, pop art, striking pastel colors.
```

## 字体

本地文件使用 [Manrope](../public/fonts/manrope-license.txt)、[Inter](../public/fonts/inter-license.txt) 和 [Caveat](../public/fonts/caveat-license.txt)。各字体的版权信息和 SIL 开源字体许可随网站提供。社交分享封面的生成脚本使用依赖包中的字体。网页和个人邀请卡只在少量提示语上使用手写体。

为减小首屏字体体积，`app/caveat-600.woff2` 保留当前提示语和邀请用时所需的字形。常规编译直接使用仓库内的文件。更改这几句英文提示时，可以按下例更新字形集合后重新生成，使用 FontTools 4.69.1 和 Brotli 1.2.0。

```sh
python3 -m venv .cache/fonttools
.cache/fonttools/bin/python -m pip install 'fonttools[woff]==4.69.1' 'brotli==1.2.0'
.cache/fonttools/bin/pyftsubset node_modules/@fontsource/caveat/files/caveat-latin-600-normal.woff2 \
  --flavor=woff2 --text='Drag to compare Can you beat 0123456789.,s? How fast can you find it?' \
  --output-file=app/caveat-600.woff2
```
