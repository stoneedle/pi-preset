# GodAxe 组件速查

本索引对应 GodAxe 设计器 3.10.1 的 `com.jxdinfo.elncomponent` 库。下表用短名；原生全名为 `com.jxdinfo.elncomponent.<短名>`。`Base.WebPage` 是设计页根，不是拖入画布的业务组件。其他版本先按 [契约定位](contract-discovery.md) 获取实际定义。

组件库、可见 palette、步骤内字段和后端发布工厂是不同集合。组件在库里存在，不表示可以直接放在页面根，或宿主已接通其业务动作。库定义中的默认 props 键查 [component-props.json](component-props.json)；它不是全部运行属性或可直接保存的完整节点。

### 获取完整原生默认节点

正常打开授权设计页后，读取并在浏览器 evaluate 工具中执行 [capture_components.js](../scripts/capture_components.js) 的完整函数，将结果保存为工作区 JSON。它从当前已加载 registry 调用原生工厂，输出全部组件的完整内存节点，**不会插入画布、保存或发布**。用组件短名筛选所需 `entries[].instance`，再配置本次字段、身份与布局；新环境先核对输出的类型/属性与原生 UI 样板。适配入口不匹配时停止使用该脚本，按 [契约定位](contract-discovery.md) 查当前 registry。

内存工厂成功只证明可构造；按用途取得正确的宿主/slot，完成保存回读与真实渲染，才能采用该节点。

## 按需求定位

| 内容 / 交互 | 首选原生类型 | 配置重点 |
| --- | --- | --- |
| 记录名称、章节 | `JXDElH1` | `text`、`titleLevel`、`numberOrNot`；文本对齐在原生样式配置 |
| 固定说明、单位、短段落 | `Format` | `text`、`textOld`、格式；不承担结构化采集 |
| 操作步骤、纸表、富文本内填写区 | `JXDElRichTxtStepper` + 内嵌字段 | HTML 与 `slots` 双结构；见下一节 |
| 任意行的测量记录 | `EditGrid` | 列、种子行、合并、公式、绑定；见 [表格](tables-formulas.md) |
| 分析项按行/列切换的专业模型 | `EditGridPro` | 额外 `isAnalysisItemInRow`；必须核对任务初始化与发布转换 |
| 在线电子表格 | `LuckySheet` | 表格编辑器自身的 sheet 数据、公式和文件协议；不是 EditGrid 的列绑定 |
| 一组区块、条件显隐、折叠 | `JXDElVerticalContainer` | `slot.slotName`、`itemGap`、`containerHiddenCondition`、`showTitle`、`isCollapsed` |
| 页眉的并排文字/图片 | `JXDElHorizonContainer` | `itemList[].slotName/itemWidth` 与子 slot；使用页眉上下文 |
| 固定图片 / 填写上传 / 多图片 | `JXDElImage` / `JXDElImageUpload` / `MultiPicture` | 三种模型不同；详见图片与文件 |
| 设备或业务记录选择 | `JXDElEquipTable` / `JXDElCustomTable` | 宿主查询与回调；不是任意纸表布局工具 |
| 分页、页码 | `PageBreak` / `StepPageNumber` | 打印配置与页眉页脚；不是画布换行 |
| 统计图、专业报表 | `Chart` / `Report` | 数据源、选项或报表 ID；占位渲染不代表数据已接通 |

## 纸质固定表与步骤内字段

`JXDElCustomTable` 的“自定义”指业务数据表/宿主选取协议，不是任意 HTML 纸表。固定标签、横纵合并、内嵌填写区优先从 `JXDElRichTxtStepper` 原生编辑结果取样；若只需行集合和单元格合并，也可用 EditGrid，但不要混同两者的运行语义。

步骤的 `props.text` 是 HTML，内嵌字段还存在于 `slots.default`。典型输入锚点 `id="jxd_16__input"` 对应 `instanceKey="jxd_16"` 的字段节点。克隆时同步：

1. HTML 内锚点 ID、必要 class 和原生标记；
2. 字段节点的 `instanceKey`、`parentInstanceKey`、`slotName`；
3. 字段绑定与公式引用。

用当前 UI 插入一次目标字段，取得完整锚点和 slot 形态，再生成。不要只拼 HTML `<input>`，也不要把字段随意摆到根节点；它可能显示极窄、脱离富文本定位或不能参与发布。步骤的 `repeatSteps`、启用条件和容器显隐仍需业务归属，不能代替样品初始化。

## 输入字段全集

| 类型 | 适用与关键属性 | 使用边界 |
| --- | --- | --- |
| `JXDElInput` | 单行文本/数字；`dataType`、`defaultValue`、`indicatorId`、`customName`、`required`、范围与精度开关、`formula` | 数字配置不等于修改一个显示格式；字段公式与 EditGrid 列公式分开取样 |
| `JXDElDateTimePicker` | 日期/日期时间/范围；`format`、`select`、`valueType`、`isRange`、`formula` | 确认存储值、显示格式与时区，不填算例日期作默认 |
| `JXDElRadioGroup` | 固定少量单选；`options`、`defaultValue`、`limitOption`、`optionVerticalArrange` | 选择值与显示名分离 |
| `JXDElCheckBoxGroup` | 固定多项勾选；`options`、`defaultValues`、`defaultValue`、`limitOption` | 多选集合格式从原生回读确定 |
| `JXDElSelect` | 下拉；`options`、`selectType`、`customLabel`、`customValue`、`isClearable` | 不直接套用 RadioGroup 或 EditGrid select 的 schema |
| `JXDElTextArea` | 多行自由描述；`autosize`、`minRows`、`readonly` | 确认它在当前步骤/页面中的可插入方式及发布支持 |
| `JXDElCheckBox` | 单个复选框；`label`、`value`、`disabled` | 与多选组不是同一种数据模型 |
| `JXDElMultiChoice` | 多选布局；`component_cols`、`options` | 默认选项常用 `{value,label}`，其他选择组件可能用 `{value,name}`；复制各自原生结构 |
| `JXDElImageUpload` | 填写时上传图片；`maximumNumber`、`backgroundSize`、`required`、`customName` | 不是固定背景图，值依赖文件服务 |
| `JXDElAttachmentInput` | 填写时上传原始文件；`customName`、`displayMode`、`isReadonly` | 需要真实上传、下载和保存重开验证 |
| `JXDElSignatureInput` | 签名字段；`indicatorId`、`customName`、`displayMode` | 宿主身份、签名采集与权限必须接通；不以普通文本或任意图片冒充受控签名 |

字段的 `isReadonly`、`readonly`、`default`、`defaultValue` 等名称并不统一，以该组件定义为准。不要把一套字段配置机械用于所有类型。

## 布局、图文与打印全集

| 类型 | 配置 / 用法 |
| --- | --- |
| `JXDElH1` | 标题，`titleLevel` 控制层级；禁用自动编号时保留原始表号/章节文字 |
| `Format` | 文本与格式化展示，按原生 `text/textOld/oldText` 的当前契约维护 |
| `JXDElRichTxtStepper` | 步骤、富文本、内嵌字段；`pasteMode`、编号替换、`editableInfo`、`required` |
| `JXDElVerticalContainer` | 子项放 `props.slot.slotName` 指定 slot，常见不是字符串 `default`；显隐、标题和折叠单独配置 |
| `JXDElHorizonContainer` | `itemList` 为各列命名 slot 和宽度，子项与列对应；页眉场景先打开页眉编辑上下文 |
| `JXDElHorizonContainerFix` | 固定宽度横向布局，`itemList`；先确认当前发布器可转换 |
| `JXDElVerticalContainerFix` | 固定高度纵向布局，`itemList`；动态内容需检查父容器裁切 |
| `JXDElImage` | 固定示意图或标识，`backgroundImage/backgroundSize/backgroundPosition`；真实上传后使用可访问原生文件引用 |
| `MultiPicture` | 多张图片与说明，`rowList[].cellList[]`、`rowImageCount`、图片尺寸、说明行位置 |
| `PageBreak` | 打印分页标记；在真实导出结果检查分页位置 |
| `StepPageNumber` | `pageNumber` 配置当前页/总页数与格式；按页眉/页脚上下文使用 |

### 图片与文件接缝

Hussar 常见文件路径为 `/eln/files/uploadImage`、`uploadFiles`、`getImage/{id}`、`getOriginalImage/{id}`、`downloadFile`。以实际请求确认方法和 multipart 字段。固定图的 CSS 引用、运行定义中的 `imageId`、上传字段值与附件元数据不是一个 schema。验证原图/缩略图、权限、保存重开及打印，而非只看占位图。

## 数据表与专业组件全集

| 类型 | 适用 / 关键接缝 |
| --- | --- |
| `EditGrid` | 行集合、列配置与按行计算；`columnDefs`、`rowData`、`group`、`statisticalRules` |
| `EditGridPro` | 专业多维数据模型；`isAnalysisItemInRow`，配合业务初始化及发布工厂 |
| `ChemicalAnalysis` | 化学分析专用列/结果，不用它承载无关工程测量 |
| `LuckySheet` | 完整电子表格编辑能力；sheet 数据不在通用 EditGrid schema 中，按其自身服务读写 |
| `JXDElEquipTable` | 仪器/设备选择，`tableData`、`selectedRows`、`tableType`；宿主弹窗与回调 |
| `JXDElCustomTable` | `tableType` 指定业务选择类型；`indicatorId`、`customName`；先确认宿主处理器 |
| `JXDElConsumablesTable` | 耗材数据表，`tableData`、`selectedRows`；业务查询与发布兼容分开确认 |
| `JXDElProcedureDocument` | 检验依据数据选择/展示，`tableData`、`selectedRows`；不把固定说明误当已关联标准 |
| `JXDElQualityStandard` | 质量标准数据选择/展示，`tableData`、`selectedRows`；确认规则/版本来源 |
| `JXDELNKetcherEditor` | 化学结构/反应；`imageInfo`、`smile`、反应物/溶剂/条件/产物列；依赖 Ketcher 与专业数据 |
| `Chart` | `chartOptions`、数据与图形配置；改变输入后验证数据源和显示更新 |
| `Report` | `reportId`、`indicatorId`、`coverImage`；拖入时可能调用 `/eln/api/addReport`，需宿主 `RemoteInvoker.addReport` 返回真实报表身份；成功响应但无有效 ID 仍不可当作已接通报表 |

## 旧模板中的其他名称

`JXDElImagePicker`、`JXDElSignatureArea`、`JXDElStepper`、`JXDElStepperNew`、`JXDElSyncBlock` 可能出现在后端工厂或历史模板中。先确认当前前端 registry、原生样板和发布器支持，再决定保留或迁移；不要把它们当成当前 palette 的新增选择。

## 选型完成条件

每个源区块已对应具体组件与数据归属，选中组件能通过当前正常入口创建，完整结构来自同版本原生节点；其保存、发布和宿主依赖分别有明确验证范围。
