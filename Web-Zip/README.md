# Web Zip

[打开 Web Zip](https://watertube-bilibili.github.io/Web-Zip/) · [MIT 许可证](./LICENSE)

Web Zip 是一个在浏览器内运行的压缩与解压工具。拖入文件夹，选好格式，就能在本机创建压缩包。打开已有的压缩包后，可以下载其中一个文件，也可以保存整个目录。

## 支持的格式

| 格式 | 创建 | 解压 | 说明 |
| --- | --- | --- | --- |
| ZIP | ✓ | ✓ | 可选 AES-256 密码，支持读取传统加密 ZIP |
| 7Z | ✓ | ✓ | 支持普通 7z 压缩包 |
| TAR.ZST | ✓ | ✓ | 用 Zstandard 整包压缩，适合内容相似的文件 |
| TAR | ✓ | ✓ | 仅打包 |
| TAR.GZ、TAR.XZ、TAR.BZ2 | ✓ | ✓ | 支持多文件和子目录 |
| GZ | ✓ | ✓ | 单个文件 |
| XZ、BZ2、ZST | — | ✓ | 单个文件 |
| RAR | — | ✓ | 支持普通 RAR 4 和 RAR 5 |

不支持分卷压缩包、加密 7Z 和加密 RAR。只保留普通文件，跳过符号链接和空文件夹。重名文件会自动编号。部分系统自带的解压工具不支持加密 ZIP。

单次输入合计最多 256 MiB、最多 5,000 个文件，解压结果最多 512 MiB。实际可处理的大小还取决于浏览器、设备内存和压缩格式。内存较小的设备建议分批处理。

## 选择压缩方式

- 日常分享默认使用标准 ZIP。追求速度时可选「快速」。选「高压缩」会花更多时间搜索重复内容，体积不一定更小。
- 源码和日志等文件常有重复片段。TAR.ZST 先把文件串成一个 TAR 数据流，再用 Zstandard 压缩，可以利用不同文件间的重复内容。请用 Web Zip 或支持 Zstandard 的工具解压。
- JPEG、MP4、现有压缩包等文件通常已经压缩过。只想合成一个文件时，选择 ZIP「仅打包」可以省去压缩时间。文件名和目录信息也占空间，因此压缩包可能比原文件稍大。
- 结果页显示原始大小、压缩后大小、体积变化和耗时。计时从启动压缩任务开始，包含引擎加载、读取文件和构建压缩包的时间，不包含下载时间。比较速度时可先预热一次，再用同一批文件和同一设置多次测量，取中位数。

## 本地处理与隐私

- 网页、字体、图标和压缩引擎均由同一静态站点提供，无需上传接口、第三方 CDN 或分析服务。
- 每个任务在单独的 Web Worker 中执行。取消任务会终止对应的 Worker。文件内容和密码不会发送到服务器。
- 浏览器支持时，Service Worker 会缓存列入清单的静态文件，供后续离线使用。网页不持久化用户选择的文件或密码。隐私说明中可查看缓存就绪状态。
- 支持目录写入的浏览器可将解压结果保存到一个新文件夹。其他浏览器会以独立下载的方式保存文件，可能需要允许多文件下载。

## 本地运行

本目录已包含运行所需的静态资源，无需安装 Node.js 或构建项目。在本目录启动静态 HTTP 服务即可。

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

打开 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)。直接双击 HTML 文件打开会受到浏览器对模块、Worker 和 WebAssembly 的限制。部署时请使用 HTTPS，并确保服务器将 .wasm 文件作为 `application/wasm` 返回。

## 开发与测试

- `app.js`、`files.js` 和 `io.js` 管理界面、路径、文件选择及保存。
- `worker.js` 调度任务。`engine/codec.js` 调用压缩引擎。加密 ZIP 和 ZIP 读取使用 zip.js。
- `engine/zip.js` 与 `engine/deflater.js` 使用 libdeflate 生成普通 ZIP 和 GZ。小文件按批读取。大文件以 2 MiB 为单位分块，在支持并行的多核设备上最多使用四个工作线程。按原顺序计算 CRC32 和拼接输出，生成标准的 DEFLATE 数据流。非末尾的块通过 `engine/continuation.patch` 加入字节对齐的空块。
- 「快速」和「标准」会采样部分数据，跳过难以压缩的数据块，或降低其压缩等级。判断依据为数据内容，扩展名只用于界面提示。「高压缩」不做采样。对于普通 ZIP，若某项压缩后没有变小，就按原样存储该项。
- `engine/archive.c` 连接 libarchive，只接收内存数据，不向用户的磁盘写文件。
- `sw.js` 缓存应用。静态资源更新后应一起修改其中的缓存版本号。
- 使用 Node.js 22.3 或以上版本，在本目录执行 `node --test tests/*.test.js`。测试不需要 npm 依赖。

如需重新编译 WebAssembly，请在 Linux 下启用 Emscripten SDK 7.0.5，安装 Bash、curl、make、patch、tar 和 sha256sum，依次执行以下命令。

```sh
bash engine/build-deflate.sh
bash engine/build.sh
```

脚本会下载并校验指定版本的上游源码，在 `vendor/` 下生成 deflate 和 archive 两组 JS 与 WASM 文件。可用 `BUILD_DIR` 指定独立的构建目录。升级依赖时请使用新的构建目录。

## 部署与迁移

本目录可独立作为 GitHub Pages 的静态站点根目录。复制整个目录的内容，更新页面上的 GitHub 源码、许可证链接和本文的在线地址。使用名为 `Web-Zip` 的项目仓库时，项目页面的默认路径仍是 `/Web-Zip/`。迁移时请先确认新站点可用，再处理旧路径和主页图标引用。

## 许可证与依赖

Web Zip 的原创代码和 SVG 插图采用 [MIT 许可证](./LICENSE)。第三方组件保留各自的版权及许可证，详见 [vendor](./vendor/)。

| 组件 | 版本与来源 | 许可证 |
| --- | --- | --- |
| [zip.js](https://github.com/gildas-lormeau/zip.js) | @zip.js/zip.js 2.29.0 的 index.min.js | BSD-3-Clause |
| [libdeflate](https://github.com/ebiggers/libdeflate) | 1.27，含本项目的分块输出补丁 | MIT |
| [Zstandard](https://github.com/facebook/zstd) | 1.6.0 | BSD-3-Clause |
| [libarchive](https://github.com/libarchive/libarchive) | 3.8.12 | BSD |
| [XZ Utils](https://tukaani.org/xz/) 中的 liblzma | 5.8.5 | 0BSD |
| [zlib](https://zlib.net/) | 1.4 | Zlib |
| [bzip2](https://sourceware.org/bzip2/) | 1.0.8 | bzip2 |
| [Outfit](https://fontsource.org/fonts/outfit) | @fontsource-variable/outfit 6.0.0 的拉丁字符可变字体 | SIL OFL 1.1 |
