# 设计树与草稿保存

## 三种数据不要混用

- **模板元数据**：LIMS 中的名称、编号、分类、方法关联、状态与发布版本。
- **设计草稿 PageInfo**：编辑器可继续编辑的原生组件树；`data` 通常是序列化 JSON 字符串。
- **已发布定义 / 运行实例**：发布服务转换的定义、任务填写数据及其绑定。不是把设计树直接写入运行数据表。

先用当前环境样板确认三者 ID 的对应关系。模板名称不是可靠标识，所有长 ID 从解析、传参到保存均保持字符串。

## PageInfo 与原生节点

常见结构：

```text
PageInfo
  id: string
  parentId: 当前ELN目录身份
  name, desc, type: "WebPage", ...原生元数据
  data: JSON.stringify(Base.WebPage)
    instanceKey, name: "Base.WebPage", props, ...
    slots.default[]
      instanceKey, parentInstanceKey, slotName
      name: 原生组件全名
      props: 组件配置
      slots: 子组件（仅当此原生组件支持）
      left, top, width, height, ...布局与编辑器状态
```

复制原生节点整体，再修改本次需要的业务属性。仅拼 `name + props + 坐标` 不保证编辑器接受；隐藏的布局、编辑器状态与子 slot 字段也属于原生结构。

### 克隆规则

- 页面内 `instanceKey` 唯一；容器子项同步 `parentInstanceKey` 与 `slotName`。
- 样板已有的组件引用、浮动顺序、公式引用及表格列/行/合并 ID 都要跟随身份映射。只替换组件顶层 ID 会留下悬挂引用。
- 表格列 ID 是 `cellMap` 的键；不能只改 `columnDefs[].id`。列的备用配置、公式参数和主键设置一起核对，见 [表格参考](tables-formulas.md)。
- 使用固定结构的 deep clone + 明确字段修改；保留原生字段类型，不把字符串开关、布尔值、数字和空值互换。
- 将客户说明、示例值与任务默认值分开。克隆样板时清除与本次无关的业务绑定、历史输入和自定义事件。

## 最小摩擦操作路径

| 已知条件 | 路径 |
| --- | --- |
| 未知版本 / 未知组件 | WebUI 放入最小组件 → 保存 → GET 原生样板 |
| 已有同版本代表表，需批量画制 | 字段规格 → clone 原生树 → 离线检查 → 正式草稿接口 → GET → 浏览器重开 |
| 只改个别视觉属性 | 设计器属性面板；保存后回读，避免后续脚本覆盖 |
| 无正式脚本接口 / 权限只到 UI | 原生 UI 创建与配置；导出回读留作交付基线 |
| 要求发布、启用或调整历史任务 | 使用对应生命周期入口，不以草稿写入代替 |

不要在同一草稿上让 UI 与脚本并发写。脚本保存后先重开/刷新设计器，避免旧画布再次保存覆盖脚本结果。用正常入口建立元数据与方法关联，不复制一次性 SQL 批次脚本。

## 正式草稿读写

以下是 GodAxe 常见接口；以当前实际请求核定参数与返回格式：

| 动作 | 方法与路径 | 要点 |
| --- | --- | --- |
| 读取 | `GET /eln/intermediate/pageinfo` | `id` 及当前会话用户参数；校验返回目标身份 |
| 首次建立 | `POST /eln/intermediate/pageinfo/add` | 原生 PageInfo body；仅在确认草稿尚未初始化时使用 |
| 更新已存在草稿 | `POST /eln/intermediate/pageinfo/data/meta` | 原生 PageInfo body；不能假定为 upsert |

先读取，再选 add 或 update。不要以 `data={}` 单独判定不存在：有的版本返回成功空对象，有的对尚未初始化或读取异常返回 `success=false/code=1`。必须结合刚创建的元数据、业务错误与当前服务实现确认；未知失败先诊断，不转成新增。

**首次 add 还需要有效的 `parentId` 等文件元数据。** 它是 ELN 目录身份，不是 LIMS 分类 ID；从当前设计器初始化请求或当前环境原生 PageInfo 获取。缺少它可返回“父ID不存在”。最低摩擦路径通常是正常打开一次新草稿，让设计器建立完整 PageInfo，再 GET 并走 data/meta 更新；注意打开本身可能调用 `updateTemplateMsg`，仅打开授权目标。

每次保存均检查 HTTP 和业务响应，再 GET 同一个 ID。响应超时或连接中断后先核对目标，不盲目重复写入。认证与协议适配见 [浏览器请求客户端](browser.md#请求客户端)。不要把 ELN 的 `{success,data}` 与平台的 `{code,data}` 判据混用；字符串 JSON、对象树和完整响应也须先正确解包。

## 离线速查工具

从 skill 目录调用，文件路径可为绝对路径：

```bash
python scripts/godaxe_page.py inspect native-pageinfo.json
python scripts/godaxe_page.py compare planned-pageinfo.json readback.json
python scripts/godaxe_page.py compare planned-pageinfo.json readback.json --metadata name type desc
```

- `inspect` 接受 PageInfo、服务响应或裸 `Base.WebPage` 树，列出节点路径、原生类型、可查 props、数据名、绑定及动态表列；提示重复组件键与父子关系问题。
- `compare` 要求两端都有字符串 PageInfo ID，比较同一身份与完整解析设计树。对象键顺序不重要，数组顺序重要；`null`、空字符串、布尔值与数字保持区别。退出码 `0` 相同，`1` 不同，`2` 输入不符合格式。
- `--metadata` 只增加显式指定元数据字段的检查。默认不声称已验证模板状态、方法关联或服务端版本账本。
- 工具不修复数据、不忽略任意差异，也不证明公式、打印或任务回填成功。

## 规范化与 UI/脚本等价性

部分版本会在正式保存/GET 时重算根高度、省略某些空限制及空单元格属性；UI 原样保存还可能省略空 `slots`、取整布局锚点。严格哈希不同不自动等于业务数据丢失，也不能据此忽略所有差异。

用一个自己的隔离草稿做受控往返：

1. 保存候选树，GET 为 A；列出候选→A 的每个差异。
2. 检查组件/列/行/合并身份、非空值、零值、选项、公式和绑定是否保留；逐项确认布局与空值的规范化规则。
3. 正常 UI 重开，原样保存，GET 为 B；列出 A→B 的差异。
4. 确认无业务语义改变，重开检查几何；对已确认规范化后的基线继续严格比较。未知差异保留为问题，不加入宽泛忽略列表。

比较两个独立模板时，先按已知身份映射对应组件/列/行，再比较业务语义与原生属性，不能简单删掉所有 ID 后宣称等价。
