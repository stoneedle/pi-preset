# 绘制、调整与排障

## 从现象选一段查

| 现象 | 从哪里追 | 到哪里可以停 |
|---|---|---|
| 画布能配，运行没变 | 同一张单的任务 → 定义 ID → 部署资源 → 当时的节点配置 | 确认差异在设计源、已发布定义还是在途实例，不靠再发布试错 |
| 接口示例和项目写法不一致 | 正在使用的办理入口 → 实际注入的 Service → 当前构建解析的依赖 → 具体实现 | 确认参数最终怎样被解释、成功响应哪一项才是业务结果 |
| 自定义值为空 | 变量的消费位置 → 引用 → 发布生成差异 → 实际加载的 Visitor → 同一业务 ID 的返回值 | 找到第一处与业务事实不符的值，不在调用端另传一次 |
| 回填没生效 | 已发布事件绑定 → 本地回调 → 写入条件 → 事务结束后的消费页面 | 分清未触发、没写中、回滚和被后续写入覆盖 |

实现藏在依赖里时，从当前构建的 classpath 找 JAR，而不是挑本机缓存中版本号最大的文件。没有源码可用 `javap -p` 查真实类型，只有参数语义仍不清时才用 `javap -c -p` 看调用点。静态工具、远程接口和本地 Service 即使同名，也可能接收不同形状的数据。

## 画布：按对象找配置，不记菜单路径

| 要改的对象 | 在界面上辨认 | 核对结果 |
|---|---|---|
| 整条流程 | 选画布空白或流程根，核对模块与流程标识 | 流程级描述、执行监听器不误配到节点 |
| 人工节点 | 选节点名，看属性区是否切到对应节点 | 参与者条件区别于允许指定参与者、传阅和协办；[表单与待办](forms.md)核对实际打开场景 |
| 连线 | 选中连接线，核对起点、终点与方向 | 分支表达式用到的变量在该位置可取 |
| 取值 | 从使用位置的选择器看内置变量、模型项、自定义变量 | 已声明不等于已引用；复制节点尤其要查残留引用 |
| 回调 | 按事件归属选任务监听器或流程执行监听器 | 事件、实现名、同步方式与 Java 入口一致 |

**Playwright 定位**：先看当前页签、frame 和快照。树与画布同名，用属性区的标识确认选中了谁。快照里没有节点，先查可见节点文字的宿主，再判断用 DOM、SVG 还是视口坐标；有 canvas 不代表节点画在上面，可能只是标尺。连接点常在悬停后才出现，先 hover 再定位；只有图形时按当前缩放和视口边界拖动。完成标志是方向正确、两端接到预期节点，而不是鼠标动作成功。

## 设计、发布与装载分别查

1. **设计源**：原生保存后重开，核对模块、流程标识、对象和属性。只读排查不为探路保存发布。
2. **执行定义**：从运行任务反查，不用最新版本号猜。传统 MySQL 工程查 `bpm_act_re_procdef` 的部署引用，按部署和资源名找 `bpm_act_ge_bytearray` 的执行图；用 `bpm_act_process_file.PROCESS_ID` 对照版本文件。工作稿和 `.meta.version` 都不是实例证据。“发布成功”但仍只有 `temp-wfd` 更新时，核对发布日志、正式 `wfd` 和部署资源；例如已有设计的版本字段为空，后端可能在解析版本时退出。新版本不会自动迁移旧实例；支持原地调整的版本又可能在定义 ID 未变时更新部署资源。
3. **应用代码**：查实际加载的组件、路由和权限。引擎保留旧定义，不会替你保留旧应用。升版后新单正常、旧单失败，先查旧定义依赖的节点、Bean 和地址是否还在。

同一流程有多个原生入口时，先对照各自打开的版本和模型身份。9.5.2 曾出现可视化设计器带空版本、`GodAxeModelServiceImpl.saveWorkflow` 在清理临时稿时解析失败，而流程中心打开的同一流程有正确的已发布版本。先核对工作稿差异，再从能识别原模型和版本的画布发布。两个入口不一定都生成后端代码，不能只查数据库或手改元数据补版本号。

### 为什么明明生成了 Visitor 却没取到值

- **没生成或只生成占位**：先按[变量方法](../SKILL.md)分清声明和引用。再查该环境 `visitor_generate_type`，这里的 listener 是另一种变量生成模式，与事件监听器无关。传统 MySQL 可从 `WorkFlowVisitorServiceImpl.visitorGeneration` 追到 `code_bpm_generator_new.ftl`，查模型按哪个 ID 加载、字段何时赋 null。
- **生成了但不进方法**：从消费端看实际请求的组件名。标题、参与者、节点变量可分别搜 `StartProcessInstanceCmd`、`AnalyticalModelUtil`、`GodAxeDefaultListener`。跟到 `CommonCodeUtil` 的流程级与节点级取名逻辑，再看 `AssemblyVariablesImpl → HussarVisitorBeanUtil` 查到了哪个实现。9.5.2 的 `ModelMapper.getRealVersion` 优先取 REAL_VERSION，空才取 VERSION_；界面 v2 找 v1 不一定错。特殊节点还会转换标识，不能按类名拼一个替代组件。
- **上版有值，升版后消失**：从 `BackPublishServiceImpl.publishBpmActivityVisitorCode` 核对生成合并结果。发布可能三方合并，不保证手写委托一定继承。`last_publish.version` 是合并基线，不是运行版本。保留旧入口，在新生成方法内解决差异。

## 提交：找到本次任务，再预检，再完成

从业务提交追到平台的 `StandardInstanceEngineApiService.startProcessInstance` 和 `StandardTaskEngineApiService.completeTask`。先辨认已有封装是“只启动”还是“启动并完成”，否则容易把第二个节点也办掉。

- **第一次提交**：先让引擎按 businessId 能读到本次输入。只启动的 API 要从启动响应按提交节点标识取首任务 ID，或按本次实例查引擎的当前任务，再在本次提交中办理；不要依赖数组第一项、节点显示名或回填时机。
- **审批和重提**：直接使用当前可办任务。退回后仍是同一业务对象和实例，taskId 却是退回后新产生的那一个，不是首次提交或刚办结的审批任务。

### 接收人预检：查询成功、命中路径、有人接收是三个判断

在服务端实际完成任务前，查项目是否已有 `checkNextNodeAssignee` 的封装。沿预检和完成两次调用核对同一任务、服务端用户和本次业务数据。只用流程键做的启动前预览，不能证明当前任务按本次输入会送给谁。封装名叫“启动并完成”也要查内部是否做到；做不到就用同事务启动 → 取首任务 → 预检 → 完成。

| 看实际响应中的什么 | 如何处理 |
|---|---|
| 平台返回失败 | 先处理失败；不要把取值失败当成正常结束 |
| 本次命中的人工任务（常见 type=userTask） | 每个都核对可接收的人员 ID。无人就阻止提交，告诉用户哪个节点无人接收。不同路径可能分别返回 name 或 taskDefinitionName，别让错误提示变成 null |
| 多出口、可指定参与者 | 区分候选路径和实际命中路径；逐个查本次需要派单的人工节点。允许指定不代表已指定，见[选人规则](advanced.md) |
| 网关、服务任务、接收任务、子流程、汇聚等待、正常结束 | 本身没有人员数组不代表失败；继续看返回中的人工任务。结果为空也不是结束证明，结合当前执行图和平台返回语义确认 |

**最容易漏的是失败后的第二次点击。** 若启动成功、预检失败，检查启动和首任务办理是否同一事务。修复配置后再提交，应从未启动状态发起或继续已有首任务，不能生成第二个实例。审批中预检失败，当前待办应仍可办。预检通过也不关闭引擎正式授权和空参与者校验；查 `isAuditAuthority`、`notNeedCheckAssignee` 的实际用法，注意后者是否定语义。

### 示例：9.5.2 串行人工任务与能解析实际出口的单选分支

适用于本次出口只可能是人工任务或明确结束、无指定人、没有汇聚等待的流程。调用方在同一业务事务内保存本次输入，传入已核对归属的真实任务 ID、服务端登录人和意见。`tasks` 是 `StandardTaskEngineApiService`，JSON 类型来自 Fastjson。失败抛出事务回滚异常，不在业务方法内吞掉。

旧版封装可能只按流程键预览首提，或在未指定人时才调用预览。它能提示配置问题，不能据此认定退回重提、指定人员和后续任务也已预检。本版 `TaskEngineServiceImpl.checkNextNodeAssignee` 在部分无法定位任务节点的路径也会返回成功空数组；`getUserTaskByCondition` 会输出 `endEvent`；`AssigneeChooseServiceImpl.getUserListByUserIdWithSelect` 返回的人员键是 `id`。因此本例要求至少一个明确出口，不用“空即结束”。遇到网关，先用分别命中不同分支的业务输入核对预览与实际派单。若本版实现只取第一条出线或只返回候选，不应用下面的出口判据。预检和完成各用独立参数容器，业务变量按[原生取值规则](../SKILL.md)提供。

```java
    public void complete(String taskId, String userId, String comment) {
        CheckNextNodeAssigneeDto check = new CheckNextNodeAssigneeDto();
        check.setTaskId(taskId);
        check.setUserId(userId);
        check.setMap(new HashMap<>());
        BpmResponseResult preview = tasks.checkNextNodeAssignee(check);
        requireSuccess(preview);
        requireRecipients(preview.getResult());

        CompleteTaskDto dto = new CompleteTaskDto();
        dto.setTaskId(taskId);
        dto.setUserId(userId);
        dto.setComment(comment);
        dto.setIsAuditAuthority(true);
        dto.setNotNeedCheckAssignee(false);
        dto.setAssigneeMap(new HashMap<>());
        dto.setMap(new HashMap<>());
        requireSuccess(tasks.completeTask(dto));
    }

    // 当前定义只有串行任务和单选分支；引擎明确返回 userTask 或 endEvent。
    static void requireRecipients(JSONArray nodes) {
        boolean resolved = false;
        if (nodes != null) for (int i = 0; i < nodes.size(); i++) {
            JSONObject node = nodes.getJSONObject(i);
            String type = node.getString("type");
            if ("endEvent".equals(type)) {
                resolved = true;
            } else if ("userTask".equals(type)) {
                String name = node.getString("name");
                if (blank(name)) name = node.getString("taskDefinitionName");
                if (blank(name)) name = node.getString("id");
                JSONArray users = node.getJSONArray("assignee");
                boolean found = false;
                if (users != null) for (int j = 0; j < users.size(); j++) {
                    JSONObject user = users.getJSONObject(j);
                    if (user != null && !blank(user.getString("id"))) {
                        found = true;
                        break;
                    }
                }
                if (!found) throw new IllegalArgumentException(
                        (blank(name) ? "下一审批节点" : "节点「" + name + "」") + "没有可用办理人，请检查平台流程配置");
                resolved = true;
            }
        }
        if (!resolved) throw new IllegalArgumentException("未能确认流程下一步，请检查当前任务和流程配置");
    }

    private static boolean blank(String value) {
        return value == null || value.trim().isEmpty();
    }

    private static void requireSuccess(BpmResponseResult response) {
        if (response == null || !"1".equals(response.getCode())) {
            throw new IllegalArgumentException(response == null ? "流程服务未返回结果" : response.getMsg());
        }
    }
```

**不要把示例的出口判据移植到其他拓扑。** 会签未达门槛、汇聚等待、异步停留等，本次可能确实不派新任务。用引擎对本次执行的明确结果确认该情形，不要求未来节点现在就有人；如果接口只给候选路径或空数组，不能据此宣称预检通过，也不要自己重写网关。改查能区分本次去向的原生入口；确实无法判定时说明缺失的证据。指定人员时还要校验实际选择，不能因为传了人就跳过其他分支。

可分别验证有人送达、缺人被拦、正常结束和无法判定四种结果。若先保存 A、改成 B 后直提却仍按 A 分配，检查业务保存顺序与事务可见性，不向办理 Map 塞 B。

## 退回：目标节点、接收人、重提去向分开查

1. 从审批表单的退回动作查平台允许的前序目标。传统版本搜 `queryRejectNode`，看查询是否跨主子流程。业务指定固定目标时，取平台允许范围与业务要求的交集；唯一合法目标无需再选。并行和循环下，画布上相邻的节点不一定可退。
2. 追到 `rejectToAnyTask` 或项目使用的原生退回接口。当前 taskId 表示正在办哪一项，backActivityId 是退到的节点 ID，不是历史任务 ID。核对是否指定退给提交人、服务端用户、办理资格及意见。不要凭 `isSubmit` 的名字把它当确认提交。
3. 重提是否直达原驳回节点看该次任务的原生规则，可从 `querySubmitToRejectNode` 查。不能在业务按钮中直接跳转。意见随平台办理记录走。

用实际修改人从退回待办打开原单，保存后重开，按新 taskId 重提并预检。核对旧任务不可办和下一张待办收件人。

## 已有待办换人：原生转办

平台自带转办，普通人工任务不需要为了转办在画布增节点或配参与者。先看当前用户能否用平台入口处理。业务要求在责任人变化时自动交接，才接原生 `transferTask`：限于确实需要交接的在途任务，按本版本 `TransferDto` 和原生操作核对操作者、接收人、任务及候选关系。以新旧用户的实际可办资格判断交接，不要求 `ASSIGNEE_` 一定有值。

例如甲提交后项目改由乙负责。若正在技术审批，不转技术审批人的任务；**以后退回**按业务要求判断原生退回策略能否分给乙，不能才给再次进入的提交节点配置当前负责人规则。若**已退回给甲**才换负责人，修改参与者规则不能交接现有待办，需要转办。

## 回填：查绑定的事件，不从按钮倒推结果

- **选事件**：工作项创建看节点的任务监听器；整个实例结束看流程级执行监听器。两处可能都叫“添加监听器”。离开一项任务不等于审批通过；流程结束还要看 `endType` 等实际结束原因。
- **找实现**：只读核对已发布节点或流程的事件、调用模式、实现名和同步方式。传统本地模式从 `HussarWorkflowListener.notify` 的调用方查如何取实例和事件参数。即使配置中写着 `implementationType=class`，实际也可能按 Spring 组件名查找，不是 Java 全限定名。生成回调在原处委托；自注册时让配置的绑定名只解析到一个实现。
- **定位丢失**：没进回调查实际定义和事件作用域；进了却更新零行，核对事件业务主键、实例与更新条件是否错误依赖上一步状态；已更新又变回去，检查引擎返回后是否把调用前读到的整行旧值写了回去，以及事务是否回滚。到真实消费页面核对，不给业务按钮再补一次写入。
