# 依赖、素材和使用范围

这是非官方的 Codex++ 拓展源码。下载源码不代表获得游戏素材或第三方软件的使用及分发许可。请先阅读各项目的许可条款，并确认你有权使用相应组件、服务和素材。本文不替权利人授予许可。

| 项目 | 用途 | 来源 |
| --- | --- | --- |
| Spine Runtimes / spine-pixi-v7 | 人物和技能骨骼动画 | [许可条款](https://esotericsoftware.com/spine-runtimes-license) |
| PixiJS / @pixi/unsafe-eval | 画面渲染及兼容适配 | [项目](https://github.com/pixijs/pixijs) |
| Lucide | 图标 | [许可证](https://lucide.dev/license) |
| esbuild | 本地构建 | [项目](https://github.com/evanw/esbuild) |
| BD2 L2D Viewer | 可选的第三方素材目录 | [网站](https://bd2l2dviewer.jelosus1.dev/) · [源码](https://github.com/Jelosus2/BD2-L2D-Viewer) |

源码包仅提供依赖清单和锁文件，不含上述运行库的编译产物、游戏模型、贴图包、技能文件或用户图库。构建时 npm 会联网安装依赖。`dist` 中的构建结果含运行库，供个人本地使用；不要直接将它或 `node_modules` 当作源码包再次发布。

截图为功能示例，包含第三方游戏画面。封面是 AI 生成的示意图，不是附赠角色。游戏名称、画面及其他第三方内容归各自权利人所有。公开转载前请单独核对权利范围。没有额外授予代码的再分发或商业许可。
