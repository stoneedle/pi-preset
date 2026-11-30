# 环境与契约定位

适用于 Hussar 集成的 GodAxe ELN。其他编辑器只复用文件分析与验收方法，先定位其自己的组件和保存契约。

## 找到当前正在运行的版本

分别核对以下四层，不用单一 npm 版本代替 ELN 产品版本：

1. **门户适配层**：`package.json`、锁文件与实际安装的 `@lims/eln-comp`。追踪 `ElnEditComp.loadPage` / `ElnComp.loadPage` 的参数与 iframe 消息。
2. **设计器资源**：实际打开的 `godaxe-front/index.html`、它引用的 JS/CSS，以及同资源目录的 `version.json` / `version.js`。同目录可能放着多份 bundle，按 HTML 与网络实际加载的文件判断。
3. **运行器资源**：`eln-frontend/index.html` 及实际 JS。设计器与运行器的版本、组件能力要分别核对。
4. **后端服务与业务适配**：Maven resolved dependency、ELN jar manifest/配置、当前运行的服务，以及 LIMS 自己的模板、指标、任务初始化和发布回调实现。

开发代理、静态资源变换或项目补丁可能改变最终页面。源码版本、磁盘资源与浏览器实际行为分别确认。只有 bundle 时，可查 source map；没有 source map 时，用原生样板、网络请求与组件默认值验证结构。

## 从使用入口找接缝

在标准 Hussar 工程中先查：

```text
hussar-front/src/pages/index/views/high/eln/
  godaxe/index.vue
  template/template_list/templateList.vue
hussar-front/src/pages/index/refactor/api/eln/
```

这些是检索起点，不是每个项目必须存在的路径。跟踪当前菜单实际加载的页面，避免改到未使用的旧入口。

| 问题 | 检索词 / 入口 | 要拿到的契约 |
| --- | --- | --- |
| 设计器如何打开 | `ElnEditComp`、`loadPage`、`sourceTemplateId` | 模板 ID、名称、版本、用户上下文、iframe 地址 |
| 模板如何新建/复制/升版 | `addTemplate`、`upgradeVersionTemplate`、模板列表操作 | 元数据 DTO、方法关联、状态限制、返回的新 ID |
| 草稿如何读写 | `/eln/intermediate/pageinfo` | GET 参数、空对象含义、首次 add 与后续 data/meta |
| 如何得到原生组件 | palette、组件 definition、原生草稿 `name` 与 `props` | 完整默认结构、native 名称、父子/slot 与属性 |
| 指标如何选择 | `IndicatorInvoker`、`ELNIndicatorEnum` | 当前项目可绑定数据字典与所属层级 |
| 动态行如何产生 | `getDataListAndFieldMap`、`ElnRepeatLayout` | 表数据名、样品键、组内行键与展开规则 |
| 发布回写什么 | `publishTemplate`、`ELnRemoteInvokerImpl` | 发布版本、模板状态、指标映射与快照 |
| 任务读哪个版本 | 任务 `loadPage`、模板 ID/版本字段 | 新旧任务冻结规则、运行数据身份 |
| 文件与打印 | 上传接口、`pageSettings`、打印入口 | 文件存储格式、可访问地址、分页与纸张配置 |

## 拿一份原生样板

在授权开发环境的正常入口创建隔离草稿，放入一个所需组件并保存。分别保留：

- LIMS 模板元数据；
- GET 的完整 PageInfo；
- 解析 `PageInfo.data` 后的设计树；
- 实际保存请求（参数、Content-Type 与 body 结构）；
- 如果任务范围涉及，另取已发布定义与运行实例，保持三种格式分离。

认证优先使用当前页面已有的正常请求客户端或项目已验证的 API helper。认证、租户、防重放与签名来自当前项目协议；不把别处的 token/header 或连接配置搬入新环境。原生桥接方式见 [浏览器操作](browser.md)，草稿格式见 [PageInfo](pageinfo.md)。

完成条件：一个最小组件经正式接口保存后能 GET 回读，并能在正常设计入口重开；此后才批量生成。
