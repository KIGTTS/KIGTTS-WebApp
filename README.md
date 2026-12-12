# KIGTTS WebApp

**KIGTTS WebApp 1.0.0** —— 娃娃们的随身对白框纯前端网页版 / PWA。无需后端，所有数据本地保存在浏览器中，支持离线运行与添加到主屏幕（含 iOS / iPadOS）。

- 在线体验：**[https://kigtts.github.io/KIGTTS-WebApp/](https://kigtts.github.io/KIGTTS-WebApp/)**
- 官方网站：[kigtts.lhtstudio.com](https://kigtts.lhtstudio.com)
- Android 原版仓库：[KIGTTS/KIGTTSNEXT](https://github.com/KIGTTS/KIGTTSNEXT)

## 主要功能

- **大字幕与 LED 灯牌**：字号自适应视口、字重与九宫格对齐、180° 翻转、全屏展示、快捷手势触发，以及 Canvas 点阵 LED 灯牌模式。
- **快捷文本与分组管理**：内置 9 组 51 张常用预设，支持纯文字、图片/动图/视频、本地音频与 HTML 网页卡片，支持分阶吸附抽屉、长按排序，并与 Android 原版 `.kigcards` 归档双向兼容。
- **朗读与聆听**：基于 Web Speech API 的语音朗读（语速/音调/音量/自动朗读）与实时语音转字幕。
- **手写画板**：默认点阵底纸（支持纯色/方格本/点阵/横线与纸色）、多笔刷与橡皮擦、双指缩放平移、矢量作品集与 PNG 导出。
- **滤镜相机与拍立得相册**：横竖屏完整相机界面、专业参数条、8 套原版滤镜、贴纸叠加、临时悬浮快门，以及拍立得相框与打卡水印编辑。
- **扩列名片与收藏夹**：4 列磁贴排版（含实时缩放与拖拽重排）、多种头像框与社媒图标；支持导出/导入与 Android 原版双向兼容的 `.mhtml` 与内嵌还原码长图 PNG。
- **外观与交互细节**：Material 3 Expressive 动态配色、深浅色/AMOLED/对比度/墨水屏模式、自定义背景与字体、动态交互看板娘立绘、6 套原版多语言与全站手机风格鼠标拖动滚动。
- **离线 PWA**：支持在 Safari / Chrome 添加至主屏幕独立全屏运行，构建时自动生成离线缓存 Service Worker。

> 网页版不包含依赖系统底层的 Android 特有能力（全局悬浮球、锁屏实况通知、桌面小组件、蓝牙 AVRCP 字幕与本地原生插件引擎）；网页版配置备份（JSON）目前暂不与客户端配置互通，`.kigcards` 快捷文本和名片文件可双向互通。

## 本地开发与构建

需要 Node.js 20+。

```bash
npm install
npm run dev      # 本地开发预览 (http://localhost:5173)
npm run build    # 类型检查并生成静态产物与离线 sw.js 到 dist/
npm run preview  # 本地预览生产构建与 PWA
```

> 语音识别、摄像头与 Service Worker 在非 `localhost` 环境下需通过 **HTTPS** 访问。

## 开源许可

本项目代码采用 [MIT License](LICENSE) 开源；美术素材与第三方字体/图标遵循各自附带的许可协议。
