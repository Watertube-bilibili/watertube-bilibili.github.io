# Web Zip

[打开 Web Zip](https://watertube-bilibili.github.io/Web-Zip/) · [MIT 许可证](./LICENSE)

Web Zip 是一个在浏览器内运行的压缩与解压工具。拖入文件夹，选好格式，就能在本机创建压缩包。打开已有的压缩包后，可以下载其中一个文件，也可以保存整个目录。

## 支持的格式

| 格式 | 创建 | 解压 | 说明 |
| --- | --- | --- | --- |
| ZIP | ✓ | ✓ | 可选 AES-256 密码，支持读取传统加密 ZIP |
| 7Z | ✓ | ✓ | 支持普通 7z 压缩包 |
| TAR | ✓ | ✓ | 仅打包 |
| TAR.GZ、TAR.XZ、TAR.BZ2 | ✓ | ✓ | 支持多文件和子目录 |
| GZ | ✓ | ✓ | 单个文件 |
| XZ、BZ2 | — | ✓ | 单个文件 |
| RAR | — | ✓ | 支持普通 RAR 4 和 RAR 5 |

不支持分卷压缩包、加密 7Z 和加密 RAR。只保留普通文件，跳过符号链接和空文件夹。重名文件会自动编号。部分系统自带的解压工具不支持加密 ZIP。

单次输入合计最多 256 MiB、最多 5,000 个文件，解压结果最多 512 MiB。实际可处理的大小还取决于浏览器、设备内存和压缩格式。内存较小的设备建议分批处理。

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
- `worker.js` 调度任务。`engine/codec.js` 调用 zip.js 和 WebAssembly。
- `engine/archive.c` 连接 libarchive，只接收内存数据，不向用户的磁盘写文件。
- `sw.js` 缓存应用。静态资源更新后应一起修改其中的缓存版本号。
- 使用 Node.js 22.3 或以上版本，在本目录执行 `node --test tests/*.test.js`。测试不需要 npm 依赖。

如需重新编译 WebAssembly，请在 Linux 下启用 Emscripten SDK 7.0.5，安装 Bash、curl、make、tar 和 sha256sum 后执行 `bash engine/build.sh`。脚本下载并校验指定版本的上游源码，生成 `vendor/archive.js` 和 `vendor/archive.wasm`。可用 `BUILD_DIR` 指定独立的构建目录。

## 部署与迁移

本目录可独立作为 GitHub Pages 的静态站点根目录。复制整个目录的内容，更新页面上的 GitHub 源码、许可证链接和本文的在线地址。使用名为 `Web-Zip` 的项目仓库时，项目页面的默认路径仍是 `/Web-Zip/`。迁移时请先确认新站点可用，再处理旧路径和主页图标引用。

## 许可证与依赖

Web Zip 的原创代码和 SVG 插图采用 [MIT 许可证](./LICENSE)。第三方组件保留各自的版权及许可证，详见 [vendor](./vendor/)。

| 组件 | 版本与来源 | 许可证 |
| --- | --- | --- |
| [zip.js](https://github.com/gildas-lormeau/zip.js) | @zip.js/zip.js 2.29.0 的 index.min.js | BSD-3-Clause |
| [libarchive](https://github.com/libarchive/libarchive) | 3.8.12 | BSD |
| [XZ Utils](https://tukaani.org/xz/) 中的 liblzma | 5.8.5 | 0BSD |
| [zlib](https://zlib.net/) | 1.4 | Zlib |
| [bzip2](https://sourceware.org/bzip2/) | 1.0.8 | bzip2 |
| [Outfit](https://fontsource.org/fonts/outfit) | @fontsource-variable/outfit 6.0.0 的拉丁字符可变字体 | SIL OFL 1.1 |
