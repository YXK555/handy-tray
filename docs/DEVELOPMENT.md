# 开发与验证

使用 Node.js 24，在本仓库根目录执行：

```powershell
npm ci
npm test
npm start
npm run dist
```

此应用独立构建，依赖锁定在 `package-lock.json`；构建使用 Electron 45.5.0 和 electron-builder 26.18.0。产物位于 `release/`。

集成检查需指定独立测试资料目录，避免收录日常数据：

```powershell
npm start -- --smoke-test --user-data-dir="$PWD\.smoke-profile"
```

检查使用自生成样本，测试后台文字/图片收集、截图目录、文件原件与拖出副本、窗口桥接和截图；原剪贴板只保存在内存并在结束时恢复。结果位于测试目录的 `.test-output\report.json`，窗口截图为 `orb.png` 和 `panel.png`。外部原生拖放和微信待发送附件不属于自动检查的通过项。

仅检查窗口动画和交接时使用 `--smoke-window` 代替 `--smoke-test`，该模式不访问剪贴板。`--record-motion` 为可选开发诊断，需要另行安装 `python -m pip install --target .tools pillow==13.0.0 imageio-ffmpeg==0.8.2`，并在独立测试目录运行；录屏仅留在本机。普通启动无需这些 Python 依赖。

详细历史验证记录见 [VALIDATION.md](../VALIDATION.md)。
