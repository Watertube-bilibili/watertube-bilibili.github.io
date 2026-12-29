# Web Zip 2.0

[打开网页版](https://watertube-bilibili.github.io/Web-Zip/) · [下载离线版 HTML](https://github.com/Watertube-bilibili/watertube-bilibili.github.io/raw/refs/heads/main/Web-Zip/Web-Zip.html) · [观看 40 秒宣传片](https://watertube-bilibili.github.io/Web-Zip/media/web-zip.mp4) · [实测数据](docs/benchmarks.md)

Web Zip 是一款开源的浏览器压缩工具。拖入文件或文件夹就能打包，打开压缩包可以只提取想要的文件。视频有单独的转码页面。文件、文件名和密码都留在设备上。

[![Web Zip 2.0 开源的浏览器压缩工具，点击播放宣传片](media/cover.jpg)](https://watertube-bilibili.github.io/Web-Zip/media/web-zip.mp4)

## 选一种用法

- **直接打开**　[Web Zip](https://watertube-bilibili.github.io/Web-Zip/) 由 GitHub Pages 提供静态页面。网页只在用到某种压缩格式时加载对应的引擎，无需安装软件。视频编码调用浏览器自带的编解码器。
- **离线随身带**　点网页右上角的「离线版」，或下载 [Web-Zip.html](https://github.com/Watertube-bilibili/watertube-bilibili.github.io/raw/refs/heads/main/Web-Zip/Web-Zip.html)。把这一个文件拷到 U 盘，双击，用现代浏览器打开。无需安装、解包或启动本地服务。页面、压缩引擎、视频封装库、图标、字体和许可都已内置。
- **先试试视频压缩**　在线版点「视频压缩 → 试压宣传片」。点按钮才会读取本站的示例视频。离线版为控制体积省去视频素材，可直接选自己的文件。

桌面、平板与手机共用同一套界面。部分移动系统会用文件预览器打开本地 HTML，预览器无法运行脚本时请用支持本地网页的浏览器，或打开在线版。视频处理需要当前浏览器及系统支持 WebCodecs 和所选编码。

## 选什么格式

| 需要做的事 | 建议操作 |
| --- | --- |
| 分享给别人，方便解压 | ZIP 的「标准」档。只想把照片、视频合到一起，可以选「仅打包」 |
| 打包程序、混合文件夹 | 7Z 的「标准」优先速度，「高压缩」优先体积。选择「极限」前请预留时间和内存 |
| 打包相似的源码和日志 | 用 7Z 固实压缩或 TAR.ZST 共享重复内容 |
| 让 MP4 文件变小 | 打开「视频压缩」，先试「均衡」，有需要再调分辨率、帧率和码率 |
| 只取出一部分 | 在「解压文件」里勾选「先浏览目录」，按文件名搜索、勾选并提取 |
| 改压缩格式 | 在解压结果中选择文件，点「重新打包」后更换格式 |
| 文件超过发送限制 | 在「高级选项」里设置分卷大小，接收方同时选中从 `.001` 开始的全部分卷 |

[实测的 31 个混合文件](docs/benchmarks.md)共 143.95 MB，7Z 高压缩得到 65.68 MB，体积减少 **54.4%**。同批文件用桌面 7-Zip 26.06 默认档得到 64.66 MB。程序文件占了大头，仅打包 JPEG、WebP 或 MP4 时节省的空间通常很少。每次任务都会显示实际大小变化和用时。

### 压缩和解压

| 格式 | 创建 | 读取 | 说明 |
| --- | :---: | :---: | --- |
| 7Z | ✓ | ✓ | LZMA2、LZMA、PPMd、仅打包，可选固实压缩、字典、AES-256 和隐藏文件名 |
| ZIP | ✓ | ✓ | 默认 Deflate，可设置 AES-256。读取传统加密 ZIP。文件名仍可见 |
| ZIP 高级算法 | ✓ | ✓ | Deflate64、BZip2、LZMA、PPMd，创建时与 ZIP 加密互斥。接收方建议用 Web Zip 或 7-Zip |
| TAR、TAR.GZ、TAR.ZST、TAR.BZ2、TAR.XZ | ✓ | ✓ | 多文件与子目录，裸 TAR 只打包 |
| GZ、ZST、BZ2、XZ | ✓ | ✓ | 单文件流 |
| RAR 4、RAR 5 | — | ✓ | 支持普通 RAR，暂不支持加密或原生 RAR 分卷 |
| CAB、ISO、AR、DEB、CPIO | — | ✓ | 读取支持的常规文件条目 |

- 每次最多 5,000 个文件，压缩或视频输入合计最多 1 GiB，解压总量和视频输出分别限制为 1 GiB。打开压缩包时额外预留 128 MiB 给头部等数据。可用内存和编码器限制可能更低。
- 分卷采用按字节切分的 `.001`、`.002` 格式。暂不支持跨盘 ZIP。部分系统解压工具无法读取加密 ZIP 或高级算法。
- ZIP、7Z 等可按索引读取目录。固实块和顺序压缩流可能仍需解码前面的内容。只导出普通文件，跳过可识别的链接和空目录。重名自动编号，文件权限等系统属性可能改变。
- 支持目录写入的浏览器会在所选位置新建文件夹，其他浏览器逐项下载。浏览器可能要求允许多文件下载。
- 文件列表支持排序、搜索、打包前重命名、图片和文本预览、CRC32 与 SHA-256、压缩包校验和重新打包。支持拖放、粘贴、`/` 搜索、`Ctrl / ⌘ + Enter` 开始和 `Esc` 取消。

### 视频压缩

选择 MP4、MOV、WebM 或 MKV。页面先检测本机可以使用的方式，再显示 MP4（H.264、H.265）或 WebM（VP9、VP8、AV1）选项。文件后缀相同的视频也可能用了不同编码。

视频会重新编码，画质会有损失。输出仅保留主画面和一条主音轨。音频兼容时沿用原音轨，否则尝试转换为 AAC 或 Opus。不能保留声音时会提示，只有主动选择「移除声音」才会丢弃原有音轨。字幕、章节和额外轨道不会保留。请检查结果后再决定是否保留原片。

## 文件在哪里处理

压缩和解压任务使用独立 Worker，结束或取消时释放引擎。数据分块处理，输出由 Blob 分段组装。应用不创建磁盘工作目录，不把用户文件或密码写入缓存。浏览器仍可能自行使用磁盘暂存大块数据。页面在需要时打开文件保存对话框，刷新后需重新选择文件。

项目没有上传接口、第三方 CDN 或访问统计。在线缓存只包含本站列出的静态资源。仅访问过首页的设备可能尚未缓存某些压缩引擎，完全断网使用请下载单文件版。

## 本地开发

直接使用请打开 **Web-Zip.html**。要调试分文件站点，可在本仓库的 `Web-Zip/` 目录运行以下命令，访问 [本地页面](http://127.0.0.1:4173/)。

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

提交的静态文件可以直接部署。修改源码后，在 Node.js 22.3+、npm、Python 3（含 lzma）的环境下重新构建。

```sh
npm ci
npm run verify
```

`scripts/build.mjs` 从同一套源码生成单文件版、网页脚本、Worker、许可汇总和带内容版本号的 Service Worker。若要部署到其他静态站点，请用 HTTPS，保留相对路径，并让服务器以 `application/wasm` 提供 Wasm 文件。构建后的网页无需 Node.js。

### 重新编译或替换底层引擎

仓库包括 [原版 7-Zip 26.06 源码](vendor/source/7z2606-src.tar.xz)、[浏览器适配与构建脚本](engine/seven/) 和可独立替换的 WebAssembly 模块。用 Linux、Emscripten SDK 7.0.5、Bash、Python 3、curl、make、patch、tar、xz 和 sha256sum 重新构建。

```sh
python3 engine/seven/build.py
bash engine/build-deflate.sh
bash engine/build.sh
npm ci
npm run verify
```

- **7-Zip**　构建时校验源码包，关闭 `USE_InOutTempBuffer_FILE`，选用上游的内存缓冲分支。适配层通过流接口读写 File 和 Blob，使用浏览器随机源。大块 LZMA2 在条件允许时分配给多个 Worker，程序文件使用可逆 BCJ 过滤。不开启并行时走原库写入接口。源码包本身保持原样。
- **替换方式**　可以编辑适配层，或替换源码包并更新 `engine/seven/build.py` 中的文件名、版本、哈希和模块列表。运行第一个命令生成 `vendor/seven.js`、`seven.wasm` 和 `bootstrap.wasm`，再运行 `npm run verify` 把新版本装入两种发行形式。保留 ABI 时也可直接替换对应产物后重新打包。可设置 `JOBS` 控制编译并发，修改上游代码或工具链时请用新的 `BUILD_DIR`。
- **其他格式**　普通 ZIP、GZ 由 libdeflate 处理，ZIP 密码写入用 zip.js，TAR、普通 RAR 等由 libarchive 处理。两个 Bash 脚本下载并核对指定版本的源码。构建依赖与浏览器运行时分开。
- **视频**　Mediabunny 用于容器与音画同步，原生 WebCodecs 负责编解码。没有捆绑 HandBrake 或 FFmpeg。可在 `package.json` 和锁文件中替换 Mediabunny 版本后重新构建。

### 浏览器测试

```sh
python3 -m pip install playwright
python3 -m playwright install chromium firefox webkit
python3 tests/browser.py --browser chromium firefox webkit --full
python3 tests/video.py --browser chromium firefox webkit
```

整套视频测试需要浏览器支持 H.264、AAC 解码和 VP9、Opus 编码。可通过 `--browser` 只选择一个引擎。测试机还需安装 ffmpeg 和 ffprobe，独立解码输出文件。更多复测方式见[测试报告](docs/benchmarks.md)。

## 开源许可

Web Zip 的原创网页代码、适配层和 SVG 插图使用 [MIT](LICENSE)。7-Zip 相关组件遵循 [上游许可](vendor/7zip-LICENSE.txt) 与 [LGPL 2.1 或更高版本](vendor/7zip-LGPL-2.1.txt)。本项目独立维护，与 7-Zip 官方无隶属关系。未链接 7-Zip 的 Rar* 代码。

| 组件 | 版本 | 许可 |
| --- | --- | --- |
| [7-Zip](https://github.com/ip7z/7zip/releases/tag/26.06) | 26.06 | LGPL 2.1+ 及上游列出的各文件许可 |
| [Mediabunny](https://github.com/Vanilagy/mediabunny) | [1.66.8 原始源码包](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz) | MPL 2.0 |
| [zip.js](https://github.com/gildas-lormeau/zip.js) | 2.29.0 | BSD-3-Clause |
| [libdeflate](https://github.com/ebiggers/libdeflate) | 1.27，含分块补丁 | MIT |
| [libarchive](https://github.com/libarchive/libarchive) | 3.8.12 | BSD |
| [Zstandard](https://github.com/facebook/zstd) | 1.6.0 | BSD-3-Clause |
| [XZ Utils](https://tukaani.org/xz/) | liblzma 5.8.5 | 0BSD |
| [zlib](https://zlib.net/) | 1.4 | Zlib |
| [bzip2](https://sourceware.org/bzip2/) | 1.0.8 | bzip2 |
| [Outfit](https://fontsource.org/fonts/outfit) | 6.0.0 | SIL OFL 1.1 |

各组件保留原有版权与许可，详见 [NOTICES.txt](NOTICES.txt)。在离线版里打开「开源许可 → 全部许可证」也能查看。

⭐ 如果 Web Zip 帮到了你，欢迎在 [GitHub](https://github.com/Watertube-bilibili/Web-Zip) 点一颗 Star。
